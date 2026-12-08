from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import literal, select

from app.dependencies.access import FINANCE, SALES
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
    existing = ctx.db.execute(ctx.query(table).where(table.c.idempotency_key == key)).mappings().first()
    if existing and existing["request_hash"] != digest:
        raise HTTPException(409, "This idempotency key was used with different data")
    return digest, dict(existing) if existing else None


def allocate(ctx, invoice, amount, method, key, digest):
    received = invoice["received"] + amount
    if received > invoice["total"]:
        raise HTTPException(422, "Payment exceeds the outstanding amount")
    payment = ctx.insert(t.payments, shop_id=invoice["shop_id"], idempotency_key=key,
                         request_hash=digest, method=method, amount=amount)
    ctx.insert(t.allocations, payment_id=payment["id"], invoice_id=invoice["id"], amount=amount)
    ctx.update(t.invoices, invoice["id"], received=received)
    audit(ctx, "payment.created", payment["id"])
    ctx.insert(t.notifications, kind="payment", message=f"Payment received for {invoice['number']}")
    return payment


def create_payment(ctx, key, data):
    ctx.require(FINANCE)
    ctx.lock()
    digest, existing = idempotent(ctx, t.payments, key, data)
    if existing:
        return existing
    return allocate(ctx, ctx.find(t.invoices, data.invoice_id), data.amount, data.method, key, digest)


def adjust(ctx, product, quantity, reason, order_id=None):
    stock = product["stock"] + quantity
    if stock < 0:
        raise HTTPException(409, f"Insufficient stock for {product['name']}")
    if quantity == 0:
        raise HTTPException(422, "Stock adjustment must be nonzero")
    updated = t.products.update().where(ctx.scope(t.products), t.products.c.id == product["id"]).values(
        stock=stock
    ).returning(t.products.c.id, t.products.c.organization_id).cte("updated_stock")
    movement = t.inventory.insert().from_select(
        ["organization_id", "product_id", "order_id", "quantity", "reason"],
        select(updated.c.organization_id, updated.c.id, literal(order_id, t.inventory.c.order_id.type),
               literal(quantity, t.inventory.c.quantity.type), literal(reason, t.inventory.c.reason.type)),
    ).returning(*t.inventory.c)
    return dict(ctx.db.execute(movement).mappings().one())


def create_order(ctx, key, data):
    ctx.require(SALES)
    ctx.lock()
    digest, existing = idempotent(ctx, t.orders, key, data)
    if existing:
        invoice = ctx.db.execute(ctx.query(t.invoices).where(t.invoices.c.order_id == existing["id"])).mappings().one()
        return {**existing, "invoice_id": invoice["id"]}
    shop = ctx.find(t.shops, data.shop_id)
    company = ctx.db.execute(ctx.query(t.company)).mappings().first()
    if company is None:
        raise HTTPException(409, "Configure company settings before creating invoices")
    if len({item.product_id for item in data.items}) != len(data.items):
        raise HTTPException(422, "Combine repeated products into one line")
    lines = []
    subtotal = discount = tax = total = profit = ZERO
    for item in data.items:
        product = ctx.find(t.products, item.product_id)
        if item.quantity > product["stock"]:
            raise HTTPException(409, f"Insufficient stock for {product['name']}")
        if item.discount and ctx.role == "Salesperson":
            raise HTTPException(403, "Only administrators can apply discounts")
        override = ctx.db.execute(ctx.query(t.prices).where(
            t.prices.c.shop_id == data.shop_id, t.prices.c.product_id == item.product_id
        )).mappings().first()
        price = override["price"] if override else product["price"]
        rate = ctx.find(t.taxes, product["tax_rate_id"])["rate"]
        base, line_tax, line_amount = line_total(price, item.quantity, item.discount, rate)
        subtotal += base
        discount += item.discount
        tax += line_tax
        total += line_amount
        profit += base - item.discount - money(product["cost"] * item.quantity)
        lines.append((product, dict(product_id=item.product_id, name=product["name"], hsn=product["hsn"],
                                    quantity=item.quantity, unit_price=price, discount=item.discount,
                                    tax_rate=rate, tax=line_tax, total=line_amount)))
    if data.initial_payment > total:
        raise HTTPException(422, "Initial payment exceeds the order total")
    totals = dict(subtotal=subtotal, discount=discount, tax=tax, total=total)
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
        allocate(ctx, invoice, data.initial_payment, data.method, "initial:" + str(order["id"]), digest)
    audit(ctx, "order.created", order["id"])
    ctx.insert(t.notifications, kind="order", message=f"Invoice {invoice['number']} issued")
    return {**order, "invoice_id": invoice["id"]}

