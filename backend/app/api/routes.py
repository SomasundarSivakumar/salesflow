from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Annotated
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, UploadFile
from sqlalchemy import String, case, cast, func, or_, select, text

from app.core.config import settings
from app.dependencies.access import ADMIN, FINANCE, SALES, Tenant, engine, identity, memberships, tenant
from app.models import tables as t
from app.schemas import inputs as s
from app.services.analytics import dashboard, outstanding
from app.services.files import export_orders, image_upload, invoice_filename, invoice_pdf, payment_pdf, put, signed
from app.services.finance import (
    adjust, audit, collect_payment, create_order, create_payment, delete_order, edit_order, editable_order, order_edit_enabled,
)

api = APIRouter(prefix="/api/v1")
Context = Annotated[Tenant, Depends(tenant, scope="function")]
User = Annotated[UUID, Depends(identity)]
Key = Annotated[str, Header(alias="Idempotency-Key", min_length=8, max_length=128,
                            pattern=r"^[A-Za-z0-9_-]+$")]


def result(data, **meta):
    def serialize(value):
        if isinstance(value, Decimal):
            return format(value, "f")
        if isinstance(value, dict):
            return {k: serialize(v) for k, v in value.items() if k not in {"request_hash", "idempotency_key"}}
        if isinstance(value, list):
            return [serialize(entry) for entry in value]
        return value
    return {"data": serialize(data), **({"meta": meta} if meta else {})}


@api.get("/auth")
def session(user: User):
    with engine().connect() as db:
        return result({"user_id": user, "organizations": [dict(row) for row in memberships(db, user)]})


def lookup(ctx, data):
    checks = []
    for field, parent in (("shop_id", t.shops), ("product_id", t.products),
                          ("category_id", t.categories), ("tax_rate_id", t.taxes)):
        if data.get(field):
            checks.append(ctx.query(parent).where(parent.c.id == data[field]).exists())
    if checks and not all(ctx.db.execute(select(*checks)).one()):
        raise HTTPException(404, "A referenced record was not found")


def paginated(ctx, query, page, limit):
    rows = [dict(row) for row in ctx.db.execute(
        query.add_columns(func.count().over().label("_total")).limit(limit).offset((page - 1) * limit)
    ).mappings()]
    if rows:
        total = rows[0]["_total"]
        for row in rows:
            del row["_total"]
    elif page > 1:
        total = ctx.db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    else:
        total = 0
    return rows, total


def resource(path, table, schema=None, *, search=None, read=None, create_schema=None):
    def listing(ctx: Context, page: int = Query(1, ge=1), limit: int = Query(25, ge=1, le=100),
                q: str = Query("", max_length=120), sort: str = "created_at",
                direction: str = Query("desc", pattern="^(asc|desc)$"),
                shop_id: UUID | None = None, product_id: UUID | None = None):
        if read:
            ctx.require(read)
        statement = ctx.query(table)
        if search and q:
            match = table.c[search].icontains(q, autoescape=True)
            if table is t.products:
                match = or_(match, table.c.sku.icontains(q, autoescape=True))
            if table is t.invoices:
                match = or_(match, table.c.shop_snapshot["name"].astext.icontains(q, autoescape=True))
            statement = statement.where(match)
        if table is t.products and shop_id:
            statement = statement.outerjoin(t.prices, ctx.scope(t.prices) &
                                            (t.prices.c.shop_id == shop_id) &
                                            (t.prices.c.product_id == table.c.id)).add_columns(
                func.coalesce(t.prices.c.price, table.c.price).label("effective_price")
            )
        for field, value in (("shop_id", shop_id), ("product_id", product_id)):
            if value and field in table.c:
                statement = statement.where(table.c[field] == value)
        if sort not in {"created_at", "updated_at", search, "day"} or sort not in table.c:
            raise HTTPException(422, "Unsupported sort field")
        if table is t.orders:
            exported = ctx.query(t.audit).where(
                t.audit.c.entity_id == t.invoices.c.id, t.audit.c.action == "invoice.exported",
            ).exists()
            invoice = ctx.query(t.invoices).where(t.invoices.c.order_id == t.orders.c.id)
            shop_name = invoice.with_only_columns(t.invoices.c.shop_snapshot["name"].astext).scalar_subquery()
            statement = statement.add_columns(
                shop_name.label("shop_name"),
                invoice.where(t.invoices.c.received > 0).exists().label("payment_recorded"),
                invoice.where(exported).exists().label("invoice_exported"),
            )
            if q:
                delivery = case((t.orders.c.delivered, "Delivered"), else_="Pending delivery")
                statement = statement.where(or_(*(cast(column, String).icontains(q, autoescape=True)
                    for column in (shop_name, delivery, table.c.total, table.c.tax, table.c.initial_payment, table.c.created_at))))
        elif table is t.payments:
            shop_name = select(t.shops.c.name).where(t.shops.c.organization_id == ctx.id,
                                                     t.shops.c.id == t.payments.c.shop_id).scalar_subquery()
            statement = statement.add_columns(shop_name.label("shop_name"))
            if q:
                statement = statement.where(or_(*(cast(column, String).icontains(q, autoescape=True)
                    for column in (shop_name, table.c.method, table.c.amount, table.c.created_at))))
        elif q and not search:
            searchable = {
                t.prices: ("shop_id", "product_id", "price"), t.targets: ("day", "amount"),
            }.get(table, ())
            if searchable:
                statement = statement.where(or_(*(cast(table.c[field], String).icontains(q, autoescape=True)
                                                  for field in searchable)))
        column = table.c[sort]
        data, count = paginated(ctx, statement.order_by(column.desc() if direction == "desc" else column.asc(),
                                                        table.c.id), page, limit)
        if table is t.products and ctx.role == "Salesperson":
            for row in data:
                row.pop("cost", None)
        if table is t.orders:
            if ctx.role == "Salesperson":
                for row in data:
                    row.pop("estimated_profit", None)
            return result(data, page=page, limit=limit, total=count,
                          order_edit_enabled=ctx.role in SALES and order_edit_enabled(ctx),
                          order_delete_enabled=ctx.role in ADMIN)
        return result(data, page=page, limit=limit, total=count)

    api.add_api_route(path, listing, methods=["GET"], name=f"List {table.name}")
    if schema is None:
        return
    creation_schema = create_schema or schema

    def create(data: creation_schema, ctx: Context):
        ctx.require(ADMIN)
        ctx.lock()
        values = data.model_dump()
        opening_stock = values.pop("opening_stock", None)
        lookup(ctx, values)
        archived_price = None
        if table is t.prices:
            archived_price = ctx.db.scalar(select(table.c.id).where(
                table.c.organization_id == ctx.id, table.c.archived_at.is_not(None),
                table.c.shop_id == values["shop_id"], table.c.product_id == values["product_id"],
            ))
        if archived_price:
            row = dict(ctx.db.execute(table.update().where(
                table.c.organization_id == ctx.id, table.c.id == archived_price,
            ).values(price=values["price"], archived_at=None).returning(*table.c)).mappings().one())
        else:
            row = ctx.insert(table, **values)
        if opening_stock:
            adjustment = adjust(ctx, row, opening_stock, "Opening stock")
            audit(ctx, "inventory.adjusted", adjustment["id"])
            row = ctx.find(table, row["id"])
        audit(ctx, f"{table.name}.created", row["id"])
        return result(row)

    def update(row_id: UUID, data: schema, ctx: Context):
        ctx.require(ADMIN)
        ctx.lock()
        values = data.model_dump()
        lookup(ctx, values)
        row = ctx.update(table, row_id, **values)
        audit(ctx, f"{table.name}.updated", row_id)
        return result(row)

    api.add_api_route(path, create, methods=["POST"], name=f"Create {table.name}", status_code=201)
    api.add_api_route(path + "/{row_id}", update, methods=["PUT"], name=f"Update {table.name}")
    if "archived_at" in table.c:
        def archive(row_id: UUID, ctx: Context):
            ctx.require(ADMIN)
            ctx.lock()
            if table is t.taxes and ctx.db.scalar(
                select(func.count()).select_from(t.products).where(ctx.scope(t.products), t.products.c.tax_rate_id == row_id)
            ):
                raise HTTPException(409, "Reassign the tax rate on active products before archiving it")
            row = ctx.update(table, row_id, archived_at=func.now())
            audit(ctx, f"{table.name}.archived", row_id)
            return result(row)
        api.add_api_route(path + "/{row_id}", archive, methods=["DELETE"], name=f"Archive {table.name}")


for args in (
    ("/categories", t.categories, s.Category, "name"), ("/taxes", t.taxes, s.Tax, "name"),
    ("/products", t.products, s.Product, "name"), ("/shops", t.shops, s.Shop, "name"),
    ("/shop-prices", t.prices, s.Price, None), ("/targets", t.targets, s.Target, None),
    ("/orders", t.orders, None, None), ("/invoices", t.invoices, None, "number"),
    ("/payments", t.payments, None, None), ("/inventory", t.inventory, None, "reason"),
    ("/notifications", t.notifications, None, "message"),
):
    path, table, schema, search = args
    resource(path, table, schema, search=search, read=FINANCE if table is t.payments else None,
             create_schema=s.NewProduct if table is t.products else None)


@api.post("/orders", status_code=201)
def order(data: s.Order, key: Key, ctx: Context):
    row = create_order(ctx, key, data)
    if ctx.role == "Salesperson":
        row.pop("estimated_profit", None)
    return result(row)


@api.patch("/orders/{row_id}/delivery")
def order_delivery(row_id: UUID, data: s.OrderDelivery, ctx: Context):
    ctx.require(SALES)
    ctx.lock()
    # The runtime role has column-level permission for delivery changes.
    changed = ctx.db.scalar(text("""
        UPDATE public.orders SET delivered = :delivered
        WHERE organization_id = :organization_id AND id = :row_id AND archived_at IS NULL AND delivered <> :delivered
        RETURNING id
    """), {"delivered": data.delivered, "organization_id": ctx.id, "row_id": row_id})
    if changed is None:
        ctx.find(t.orders, row_id)
    else:
        audit(ctx, "order.delivered" if data.delivered else "order.delivery_pending", row_id)
    return result({"id": row_id, "delivered": data.delivered})


@api.get("/orders/{row_id}/edit")
def order_for_edit(row_id: UUID, ctx: Context):
    ctx.require(SALES)
    ctx.lock()
    order, invoice, items, products = editable_order(ctx, row_id)
    return result({
        "version": invoice["updated_at"],
        "shop": {"id": order["shop_id"], "name": invoice["shop_snapshot"]["name"]},
        "items": [{"quantity": item["quantity"], "discount": item["discount"], "product": {
            "id": item["product_id"], "name": item["name"], "effective_price": item["unit_price"],
            "stock": products[item["product_id"]]["stock"] + item["quantity"],
        }} for item in items],
    })


@api.put("/orders/{row_id}/edit")
def update_order(row_id: UUID, data: s.OrderEdit, ctx: Context):
    return result({"invoice_id": edit_order(ctx, row_id, data)})


@api.delete("/orders/{row_id}")
def remove_order(row_id: UUID, ctx: Context):
    delete_order(ctx, row_id)
    return result({"id": row_id})


@api.post("/payments", status_code=201)
def payment(data: s.Payment, key: Key, ctx: Context):
    return result(create_payment(ctx, key, data))


@api.post("/payments/collect", status_code=201)
def collection(data: s.ShopCollection, key: Key, ctx: Context):
    return result(collect_payment(ctx, key, data))


@api.get("/payments/today")
def collected_today(ctx: Context):
    ctx.require(FINANCE)
    zone = ZoneInfo(settings().app_timezone)
    today = datetime.now(zone).date()
    start = datetime.combine(today, time.min, zone)
    end = datetime.combine(today + timedelta(days=1), time.min, zone)
    payments = t.payments
    amount, count = ctx.db.execute(select(func.coalesce(func.sum(payments.c.amount), 0), func.count()).where(
        ctx.scope(payments), payments.c.created_at >= start, payments.c.created_at < end,
    )).one()
    return result({"date": today, "amount": amount, "count": count})


@api.post("/payments/{row_id}/receipt")
def receipt(row_id: UUID, ctx: Context):
    ctx.require(FINANCE)
    entry = ctx.find(t.payments, row_id)
    invoices, allocations = t.invoices, t.allocations
    rows = ctx.db.execute(select(invoices, allocations.c.amount.label("applied_amount")).join(
        allocations, (allocations.c.invoice_id == invoices.c.id) & (allocations.c.organization_id == invoices.c.organization_id),
    ).where(ctx.scope(invoices), ctx.scope(allocations), allocations.c.payment_id == row_id)
        .order_by(invoices.c.created_at, invoices.c.id)).mappings().all()
    if not rows:
        raise HTTPException(404, "No invoices found for this payment")
    invoice = rows[0]
    content = payment_pdf(entry, invoice, invoice["company_snapshot"], rows)
    path = f"{ctx.id}/{row_id}-{uuid4().hex}.pdf"
    url = put("payment-receipts", path, content, "application/pdf")
    audit(ctx, "payment.receipt_exported", row_id)
    return result({"url": url})


@api.post("/inventory", status_code=201)
def inventory(data: s.Adjustment, ctx: Context):
    ctx.require(ADMIN)
    ctx.lock()
    row = adjust(ctx, ctx.find(t.products, data.product_id), data.quantity, data.reason)
    audit(ctx, "inventory.adjusted", row["id"])
    return result(row)


@api.get("/dashboard")
def metrics(ctx: Context, start: date | None = None, end: date | None = None):
    data = dashboard(ctx, start, end)
    if ctx.role == "Salesperson":
        for row in data["recent_orders"]:
            row.pop("estimated_profit", None)
    return result(data)


@api.get("/outstanding")
def balances(ctx: Context, page: int = Query(1, ge=1), limit: int = Query(25, ge=1, le=100),
             q: str = Query("", max_length=120), shop_id: UUID | None = None):
    query = outstanding(ctx)
    if shop_id:
        query = query.where(t.shops.c.id == shop_id)
    if q:
        totals = query.subquery()
        query = select(totals).where(or_(totals.c.name.icontains(q, autoescape=True),
                                       cast(totals.c.amount, String).icontains(q, autoescape=True)))
        query = query.order_by(totals.c.amount.desc(), totals.c.id)
    rows, count = paginated(ctx, query, page, limit)
    return result(rows, page=page, limit=limit, total=count)


@api.get("/settings")
def company(ctx: Context):
    row = ctx.db.execute(ctx.query(t.company)).mappings().first()
    return result(dict(row) if row else None)


@api.put("/settings")
def update_company(data: s.Company, ctx: Context):
    ctx.require(ADMIN)
    ctx.lock()
    row_id = ctx.db.scalar(ctx.query(t.company).with_only_columns(t.company.c.id))
    row = ctx.update(t.company, row_id, **data.model_dump()) if row_id else ctx.insert(t.company, **data.model_dump())
    audit(ctx, "settings.updated", row["id"])
    return result(row)


@api.get("/profile")
def profile(ctx: Context):
    row = ctx.db.execute(select(t.profiles).where(t.profiles.c.id == ctx.user)).mappings().one()
    return result(dict(row))


@api.put("/profile")
def edit_profile(data: s.Category, ctx: Context):
    row = ctx.db.execute(t.profiles.update().where(t.profiles.c.id == ctx.user).values(name=data.name)
                         .returning(*t.profiles.c)).mappings().one()
    audit(ctx, "profile.updated", ctx.user)
    return result(dict(row))


@api.get("/users")
def users(ctx: Context):
    ctx.require(ADMIN)
    rows = ctx.db.execute(select(t.profiles.c.id, t.profiles.c.name, t.profiles.c.email,
                                 t.roles.c.name.label("role"), t.members.c.active)
                          .select_from(t.members.join(t.profiles).join(t.roles))
                          .where(ctx.scope(t.members)).order_by(t.profiles.c.name)).mappings()
    return result([dict(row) for row in rows])


@api.put("/users")
def manage_user(data: s.Member, ctx: Context):
    ctx.require({"Super Admin"})
    ctx.lock()
    existing = ctx.db.execute(ctx.query(t.members).where(t.members.c.profile_id == data.user_id)).mappings().first()
    super_id = ctx.db.scalar(select(t.roles.c.id).where(t.roles.c.name == "Super Admin"))
    if existing and existing["role_id"] == super_id:
        raise HTTPException(403, "Super Admin membership requires database administration")
    if not ctx.db.scalar(select(t.profiles.c.id).where(t.profiles.c.id == data.user_id)):
        raise HTTPException(404, "Profile not found. Invite the user through Supabase Auth first.")
    role_id = ctx.db.scalar(select(t.roles.c.id).where(t.roles.c.name == data.role))
    if existing:
        row = ctx.update(t.members, existing["id"], role_id=role_id, active=data.active)
    else:
        row = ctx.insert(t.members, profile_id=data.user_id, role_id=role_id, active=data.active)
    audit(ctx, "membership.updated", row["id"])
    return result(row)


@api.get("/invoices/{row_id}")
def details(row_id: UUID, ctx: Context):
    row = ctx.find(t.invoices, row_id)
    items = ctx.db.execute(ctx.query(t.invoice_items).where(t.invoice_items.c.invoice_id == row_id)).mappings()
    return result({**row, "items": [dict(item) for item in items], "outstanding": row["total"] - row["received"]})


@api.post("/invoices/{row_id}/pdf")
def document(row_id: UUID, ctx: Context, paper: str = Query("a4", pattern="^(a4|thermal)$")):
    ctx.lock()
    invoice = ctx.find(t.invoices, row_id)
    content = invoice_pdf(ctx, invoice, paper)
    filename = invoice_filename(invoice, paper)
    path = f"{ctx.id}/{uuid4().hex}/{filename}"
    url = put("invoices", path, content, "application/pdf")
    audit(ctx, "invoice.exported", row_id)
    return result({"url": url, "filename": filename})


@api.post("/reports")
def report(ctx: Context):
    ctx.require(FINANCE)
    rows = ctx.db.execute(ctx.query(t.orders).order_by(t.orders.c.created_at.desc()).limit(10000)).mappings()
    path = f"{ctx.id}/orders-{uuid4().hex}.xlsx"
    url = put("report-exports", path, export_orders(rows),
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    audit(ctx, "report.exported", ctx.id)
    return result({"url": url})


@api.get("/products/{row_id}/image")
def product_preview(row_id: UUID, ctx: Context):
    ctx.find(t.products, row_id)
    row = ctx.db.execute(ctx.query(t.images).where(t.images.c.product_id == row_id)).mappings().first()
    return result({"url": signed("product-images", row["path"])} if row else None)


@api.put("/products/{row_id}/image")
def product_image(row_id: UUID, ctx: Context, file: UploadFile = File()):
    ctx.require(ADMIN)
    ctx.lock()
    ctx.find(t.products, row_id)
    path, url = image_upload("product-images", ctx, file)
    current = ctx.db.scalar(ctx.query(t.images).with_only_columns(t.images.c.id).where(t.images.c.product_id == row_id))
    if current:
        ctx.update(t.images, current, path=path)
    else:
        ctx.insert(t.images, product_id=row_id, path=path)
    audit(ctx, "product.image_updated", row_id)
    return result({"url": url})


@api.put("/settings/logo")
def company_logo(ctx: Context, file: UploadFile = File()):
    ctx.require(ADMIN)
    ctx.lock()
    row_id = ctx.db.scalar(ctx.query(t.company).with_only_columns(t.company.c.id))
    if not row_id:
        raise HTTPException(409, "Save company settings first")
    path, url = image_upload("company-logos", ctx, file)
    ctx.update(t.company, row_id, logo_path=path)
    audit(ctx, "settings.logo_updated", row_id)
    return result({"url": url})


@api.get("/settings/logo")
def logo_preview(ctx: Context):
    path = ctx.db.scalar(ctx.query(t.company).with_only_columns(t.company.c.logo_path))
    return result({"url": signed("company-logos", path)} if path else None)


@api.get("/profile/photo")
def photo_preview(ctx: Context):
    path = ctx.db.scalar(select(t.profiles.c.photo_path).where(t.profiles.c.id == ctx.user))
    return result({"url": signed("profile-photos", path)} if path else None)


@api.put("/profile/photo")
def photo(ctx: Context, file: UploadFile = File()):
    path, url = image_upload("profile-photos", ctx, file)
    ctx.db.execute(t.profiles.update().where(t.profiles.c.id == ctx.user).values(photo_path=path))
    audit(ctx, "profile.photo_updated", ctx.user)
    return result({"url": url})

