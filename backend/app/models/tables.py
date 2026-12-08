from sqlalchemy import (
    Boolean, CheckConstraint, Column, Date, DateTime, ForeignKey,
    ForeignKeyConstraint, Index, MetaData, Numeric, String, Table,
    UniqueConstraint, Uuid, func, text,
)
from sqlalchemy.dialects.postgresql import JSONB

metadata = MetaData()


def amount(name, default=None, scale=2):
    return Column(name, Numeric(20, scale), nullable=False, server_default=default)


def string(name, length=200, nullable=False):
    return Column(name, String(length), nullable=nullable)


def uuid(name):
    return Column(name, Uuid, nullable=False)


def reference(field, parent, nullable=False):
    return (
        Column(field, Uuid, nullable=nullable),
        ForeignKeyConstraint(["organization_id", field], [f"{parent}.organization_id", f"{parent}.id"]),
    )


def unique(*fields):
    return UniqueConstraint("organization_id", *fields)


def table(name, *fields, tenant=True, archive=False):
    scope = [
        Column("organization_id", Uuid, ForeignKey("organizations.id"), nullable=False, index=True),
        unique("id"),
    ] if tenant else []
    archival = [Column("archived_at", DateTime(timezone=True))] if archive else []
    return Table(
        name, metadata,
        Column("id", Uuid, primary_key=True, server_default=text("gen_random_uuid()")),
        Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
        Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()),
        *scope, *archival, *fields,
    )


organizations = table("organizations", string("name"), tenant=False)
profiles = table(
    "profiles", string("name"), string("email", 320), string("photo_path", 500, True),
    ForeignKeyConstraint(["id"], ["auth.users.id"], link_to_name=True),
    tenant=False,
)
# Supabase owns this external table. Alembic excludes it from application DDL.
auth_users = Table("users", metadata, Column("id", Uuid, primary_key=True), schema="auth")
roles = table("roles", Column("name", String(40), nullable=False, unique=True), tenant=False)
members = table(
    "organization_members",
    Column("profile_id", Uuid, ForeignKey("profiles.id"), nullable=False, index=True),
    Column("role_id", Uuid, ForeignKey("roles.id"), nullable=False),
    Column("active", Boolean, nullable=False, server_default=text("true")),
    unique("profile_id"),
)
categories = table("categories", string("name"), unique("name"), archive=True)
taxes = table("tax_rates", string("name"), amount("rate", scale=4),
              CheckConstraint("rate BETWEEN 0 AND 100"), unique("name"), archive=True)
products = table(
    "products", string("name"), string("sku", 80), string("hsn", 20), *reference("category_id", "categories", True),
    *reference("tax_rate_id", "tax_rates"), amount("price"), amount("cost", "0"),
    amount("stock", "0", 3), amount("low_stock", "0", 3),
    CheckConstraint("price >= 0 AND cost >= 0 AND stock >= 0 AND low_stock >= 0"),
    unique("sku"), archive=True,
)
images = table("product_images", *reference("product_id", "products"), string("path", 500), unique("product_id"))
shops = table("shops", string("name"), string("address", 1000), string("gstin", 15, True),
              string("phone", 40, True), archive=True)
prices = table("shop_product_prices", *reference("shop_id", "shops"), *reference("product_id", "products"),
               amount("price"), CheckConstraint("price >= 0"), unique("shop_id", "product_id"), archive=True)
orders = table(
    "orders", *reference("shop_id", "shops"), string("idempotency_key", 128),
    string("request_hash", 64), amount("subtotal"), amount("discount"), amount("tax"), amount("total"),
    amount("estimated_profit"), amount("initial_payment"), unique("idempotency_key"),
    Column("delivered", Boolean, nullable=False, server_default=text("false")), archive=True,
)
order_items = table(
    "order_items", *reference("order_id", "orders"), *reference("product_id", "products"),
    string("name"), string("hsn", 20), amount("quantity", scale=3), amount("unit_price"),
    amount("discount"), amount("tax_rate", scale=4), amount("tax"), amount("total"),
)
invoices = table(
    "invoices", *reference("order_id", "orders"), *reference("shop_id", "shops"), string("number", 80),
    Column("shop_snapshot", JSONB, nullable=False), Column("company_snapshot", JSONB, nullable=False),
    amount("subtotal"), amount("discount"), amount("tax"), amount("total"), amount("received", "0"),
    CheckConstraint("received >= 0 AND received <= total"), unique("order_id"), unique("number"), archive=True,
)
invoice_items = table(
    "invoice_items", *reference("invoice_id", "invoices"), *reference("product_id", "products"),
    string("name"), string("hsn", 20), amount("quantity", scale=3), amount("unit_price"),
    amount("discount"), amount("tax_rate", scale=4), amount("tax"), amount("total"),
)
payments = table(
    "payments", *reference("shop_id", "shops"), string("idempotency_key", 128),
    string("request_hash", 64), string("method", 40), amount("amount"), unique("idempotency_key"),
    CheckConstraint("amount > 0"),
)
allocations = table(
    "payment_allocations", *reference("payment_id", "payments"), *reference("invoice_id", "invoices"),
    amount("amount"), CheckConstraint("amount > 0"), unique("payment_id", "invoice_id"),
)
inventory = table(
    "inventory_transactions", *reference("product_id", "products"), *reference("order_id", "orders", True),
    amount("quantity", scale=3), string("reason"), CheckConstraint("quantity <> 0"),
)
targets = table("sales_targets", Column("day", Date, nullable=False), amount("amount"),
                CheckConstraint("amount > 0"), unique("day"))
company = table("company_settings", string("name"), string("address", 1000), string("gstin", 15, True),
                string("upi_id", 100, True), string("logo_path", 500, True), unique())
notifications = table("notifications", string("message", 500), string("kind", 40))
audit = table("audit_logs", uuid("actor_id"), string("action", 80), uuid("entity_id"))

for entity in (orders, invoices, payments, inventory, notifications, audit):
    Index(f"ix_{entity.name}_tenant_created", entity.c.organization_id, entity.c.created_at)
for entity, field in ((order_items, "order_id"), (invoice_items, "invoice_id"), (allocations, "invoice_id")):
    Index(f"ix_{entity.name}_{field}", entity.c.organization_id, entity.c[field])

