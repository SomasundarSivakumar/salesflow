from alembic import op

revision = "0003_order_edit"
down_revision = "0002_order_delivery"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("GRANT UPDATE (subtotal, discount, tax, total, estimated_profit) ON public.orders TO salesflow_api")
    op.execute("GRANT DELETE ON public.order_items, public.invoice_items TO salesflow_api")


def downgrade():
    op.execute("REVOKE DELETE ON public.order_items, public.invoice_items FROM salesflow_api")
    op.execute("REVOKE UPDATE (subtotal, discount, tax, total, estimated_profit) ON public.orders FROM salesflow_api")
