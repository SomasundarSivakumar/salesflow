from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, literal, select, text

from app.dependencies.access import ADMIN, FINANCE, SALES
from app.models import tables as t

ZERO = Decimal(0)


def money(value):
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def line_total(price, quantity, discount, rate):
    subtotal = money(price * quantity)
    if discount > subtotal:
        raise HTTPException(422, "Discount exceeds the line subtotal")
    taxable = subtotal - discount
    tax = money(taxable * rate / 100)
    return subtotal, tax, taxable + tax


def audit(ctx, action, entity_id):
    ctx.insert(t.audit, actor_id=ctx.user, action=action, entity_id=entity_id)


def idempotent(ctx, table, key, data):
    digest = sha256(data.model_dump_json().encode()).hexdigest()
    existing = ctx.db.execute(select(table).where(table.c.organization_id == ctx.id,
                                                  table.c.idempotency_key == key)).mappings().first()
    if existing and existing["request_hash"] != digest:
        raise HTTPException(409, "This idempotency key was used with different data")
    return digest, dict(existing) if existing else None


def allocate(ctx, invoices, amount, method, key, digest):
    balance = sum((invoice["total"] - invoice["received"] for invoice in invoices), ZERO)
    if amount > balance:
        raise HTTPException(422, "Payment exceeds the outstanding amount")
    payment = ctx.insert(t.payments, shop_id=invoices[0]["shop_id"], idempotency_key=key,
                         request_hash=digest, method=method, amount=amount)
    remaining = amount
    for invoice in invoices:
        applied = min(remaining, invoice["total"] - invoice["received"])
        if applied > ZERO:
            ctx.insert(t.allocations, payment_id=payment["id"], invoice_id=invoice["id"], amount=applied)
            ctx.update(t.invoices, invoice["id"], received=invoice["received"] + applied)
            remaining -= applied
        if not remaining:
            break
    audit(ctx, "payment.created", payment["id"])
    description = invoices[0]["number"] if len(invoices) == 1 else invoices[0]["shop_snapshot"]["name"]
    ctx.insert(t.notifications, kind="payment", message=f"Payment received for {description}")
    return payment


def create_payment(ctx, key, data):
    ctx.require(FINANCE)
    ctx.lock()
    digest, existing = idempotent(ctx, t.payments, key, data)
    if existing:
        return existing
    return allocate(ctx, [ctx.find(t.invoices, data.invoice_id)], data.amount, data.method, key, digest)


def collect_payment(ctx, key, data):
    ctx.require(FINANCE)
    ctx.lock()
    digest, existing = idempotent(ctx, t.payments, key, data)
    if existing:
        return existing
    invoices = t.invoices
    pending = ctx.db.execute(ctx.query(invoices).where(
        invoices.c.shop_id == data.shop_id, invoices.c.received < invoices.c.total,
    ).order_by(invoices.c.created_at, invoices.c.id)).mappings().all()
    if not pending:
        raise HTTPException(409, "This shop has no outstanding invoices")
    return allocate(ctx, pending, data.amount, data.method, key, digest)


def adjust(ctx, product, quantity, reason, order_id=None, *, include_archived=False):
    stock = product["stock"] + quantity
    if stock < 0:
        raise HTTPException(409, f"Insufficient stock for {product['name']}")
    if quantity == 0:
        raise HTTPException(422, "Stock adjustment must be nonzero")
    scope = t.products.c.organization_id == ctx.id if include_archived else ctx.scope(t.products)
    updated = t.products.update().where(scope, t.products.c.id == product["id"]).values(
        stock=stock
    ).returning(t.products.c.id, t.products.c.organization_id).cte("updated_stock")
    movement = t.inventory.insert().from_select(
        ["organization_id", "product_id", "order_id", "quantity", "reason"],
        select(updated.c.organization_id, updated.c.id, literal(order_id, t.inventory.c.order_id.type),
               literal(quantity, t.inventory.c.quantity.type), literal(reason, t.inventory.c.reason.type)),
    ).returning(*t.inventory.c)
    return dict(ctx.db.execute(movement).mappings().one())


def price_order(ctx, shop_id, items, existing_lines=None):
    existing_lines = existing_lines or {}
    if len({item.product_id for item in items}) != len(items):
        raise HTTPException(422, "Combine repeated products into one line")
    lines = []
    subtotal = discount = tax = total = profit = ZERO
    for item in items:
        product = ctx.find(t.products, item.product_id)
        existing = existing_lines.get(item.product_id)
        reserved = existing["quantity"] if existing else ZERO
        if item.quantity > product["stock"] + reserved:
            raise HTTPException(409, f"Insufficient stock for {product['name']}")
        if ctx.role == "Salesperson" and item.discount != (existing["discount"] if existing else ZERO):
            raise HTTPException(403, "Only administrators can apply discounts")
        if existing:
            price, rate = existing["unit_price"], existing["tax_rate"]
        else:
            override = ctx.db.execute(ctx.query(t.prices).where(
                t.prices.c.shop_id == shop_id, t.prices.c.product_id == item.product_id
            )).mappings().first()
            price = override["price"] if override else product["price"]
            rate = ctx.find(t.taxes, product["tax_rate_id"])["rate"]
        base, line_tax, line_amount = line_total(price, item.quantity, item.discount, rate)
        subtotal += base
        discount += item.discount
        tax += line_tax
        total += line_amount
        profit += base - item.discount - money(product["cost"] * item.quantity)
        description = existing if existing else product
        lines.append((product, dict(product_id=item.product_id, name=description["name"], hsn=description["hsn"],
                                    quantity=item.quantity, unit_price=price, discount=item.discount,
                                    tax_rate=rate, tax=line_tax, total=line_amount)))
    return lines, dict(subtotal=subtotal, discount=discount, tax=tax, total=total), profit


def create_order(ctx, key, data):
    ctx.require(SALES)
    ctx.lock()
    digest, existing = idempotent(ctx, t.orders, key, data)
    if existing:
        if existing["archived_at"] is not None:
            raise HTTPException(409, "This order was deleted. Start a new order to submit it again.")
        invoice = ctx.db.execute(ctx.query(t.invoices).where(t.invoices.c.order_id == existing["id"])).mappings().one()
        return {**existing, "invoice_id": invoice["id"]}
    shop = ctx.find(t.shops, data.shop_id)
    company = ctx.db.execute(ctx.query(t.company)).mappings().first()
    if company is None:
        raise HTTPException(409, "Configure company settings before creating invoices")
    lines, totals, profit = price_order(ctx, data.shop_id, data.items)
    if data.initial_payment > totals["total"]:
        raise HTTPException(422, "Initial payment exceeds the order total")
    order = ctx.insert(t.orders, shop_id=data.shop_id, idempotency_key=key, request_hash=digest,
                       estimated_profit=profit, initial_payment=data.initial_payment, **totals)
    invoice = ctx.insert(t.invoices, order_id=order["id"], shop_id=data.shop_id, number=f"SF-{uuid4().hex[:12].upper()}",
                         shop_snapshot={k: shop[k] for k in ("name", "address", "gstin")},
                         company_snapshot={k: company[k] for k in ("name", "address", "gstin", "upi_id", "logo_path")},
                         **totals)
    for product, line in lines:
        ctx.insert(t.order_items, order_id=order["id"], **line)
        ctx.insert(t.invoice_items, invoice_id=invoice["id"], **line)
        adjust(ctx, product, -line["quantity"], "Order sale", order["id"])
    if data.initial_payment:
        allocate(ctx, [invoice], data.initial_payment, data.method, "initial:" + str(order["id"]), digest)
    audit(ctx, "order.created", order["id"])
    ctx.insert(t.notifications, kind="order", message=f"Invoice {invoice['number']} issued")
    return {**order, "invoice_id": invoice["id"]}


def order_edit_enabled(ctx):
    return ctx.db.scalar(text("""
        SELECT has_column_privilege('public.orders', 'subtotal', 'UPDATE')
           AND has_table_privilege('public.order_items', 'DELETE')
           AND has_table_privilege('public.invoice_items', 'DELETE')
    """))


def order_change_lock(ctx, order, invoice):
    exported = ctx.db.scalar(select(ctx.query(t.audit).where(
        t.audit.c.entity_id == invoice["id"], t.audit.c.action == "invoice.exported",
    ).exists()))
    if order["delivered"]:
        return "The order has already been delivered"
    if invoice["received"]:
        return "A payment has been recorded for this order"
    if exported:
        return "The invoice PDF has already been exported"
    return None


def editable_order(ctx, row_id):
    ctx.require(SALES)
    if not order_edit_enabled(ctx):
        raise HTTPException(503, "Order editing is not enabled on this database")
    order = ctx.find(t.orders, row_id)
    invoice = ctx.db.execute(ctx.query(t.invoices).where(t.invoices.c.order_id == row_id)).mappings().one()
    reason = order_change_lock(ctx, order, invoice)
    if reason:
        raise HTTPException(409, reason)
    items = ctx.db.execute(ctx.query(t.order_items).where(t.order_items.c.order_id == row_id)
                           .order_by(t.order_items.c.created_at, t.order_items.c.id)).mappings().all()
    products = {item["product_id"]: ctx.find(t.products, item["product_id"]) for item in items}
    return order, invoice, items, products


def edit_order(ctx, row_id, data):
    ctx.require(SALES)
    ctx.lock()
    order, invoice, items, products = editable_order(ctx, row_id)
    existing = {item["product_id"]: item for item in items}
    requested = {item.product_id: (item.quantity, item.discount) for item in data.items}
    current = {item["product_id"]: (item["quantity"], item["discount"]) for item in items}
    if len(requested) == len(data.items) and requested == current:
        return invoice["id"]
    if data.version != invoice["updated_at"]:
        raise HTTPException(409, "This order changed since you opened it. Reopen it before editing.")
    lines, totals, profit = price_order(ctx, order["shop_id"], data.items, existing)
    products.update((product["id"], product) for product, _ in lines)
    for product_id, product in products.items():
        previous = current.get(product_id, (ZERO, ZERO))[0]
        next_quantity = requested.get(product_id, (ZERO, ZERO))[0]
        if previous != next_quantity:
            adjust(ctx, product, previous - next_quantity, "Order edited", row_id)

    ctx.db.execute(text("""
        UPDATE public.orders SET subtotal = :subtotal, discount = :discount, tax = :tax,
            total = :total, estimated_profit = :profit
        WHERE organization_id = :organization_id AND id = :row_id
    """), {**totals, "profit": profit, "organization_id": ctx.id, "row_id": row_id})
    ctx.update(t.invoices, invoice["id"], **totals)
    for table, parent, parent_id in ((t.order_items, "order_id", row_id),
                                    (t.invoice_items, "invoice_id", invoice["id"])):
        ctx.db.execute(table.delete().where(ctx.scope(table), table.c[parent] == parent_id))
        for _, line in lines:
            ctx.insert(table, **{parent: parent_id}, **line)
    audit(ctx, "order.edited", row_id)
    return invoice["id"]


def delete_order(ctx, row_id):
    ctx.require(ADMIN)
    ctx.lock()
    order = ctx.db.execute(select(t.orders).where(t.orders.c.organization_id == ctx.id,
                                                 t.orders.c.id == row_id)).mappings().first()
    if order is None:
        raise HTTPException(404, "Order not found")
    if order["archived_at"] is not None:
        return
    invoice = ctx.db.execute(ctx.query(t.invoices).where(t.invoices.c.order_id == row_id)).mappings().one()
    reason = order_change_lock(ctx, order, invoice)
    if reason:
        raise HTTPException(409, reason)
    items = t.order_items
    quantities = ctx.query(items).with_only_columns(items.c.product_id, func.sum(items.c.quantity)).where(
        items.c.order_id == row_id,
    ).group_by(items.c.product_id)
    for product_id, quantity in ctx.db.execute(quantities):
        product = ctx.db.execute(select(t.products).where(t.products.c.organization_id == ctx.id,
                                                          t.products.c.id == product_id)).mappings().one()
        adjust(ctx, product, quantity, "Order deleted", row_id, include_archived=True)
    ctx.update(t.invoices, invoice["id"], archived_at=func.now())
    ctx.db.execute(text("""
        UPDATE public.orders SET archived_at = now()
        WHERE organization_id = :organization_id AND id = :row_id
    """), {"organization_id": ctx.id, "row_id": row_id})
    audit(ctx, "order.deleted", row_id)

