from alembic import op

revision = "0002_order_delivery"
down_revision = "0001_salesflow"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE public.orders ADD COLUMN delivered boolean NOT NULL DEFAULT false")
    op.execute("GRANT UPDATE (delivered) ON public.orders TO salesflow_api")


def downgrade():
    op.execute("REVOKE UPDATE (delivered) ON public.orders FROM salesflow_api")
    op.execute("ALTER TABLE public.orders DROP COLUMN delivered")
