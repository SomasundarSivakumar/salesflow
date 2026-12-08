from alembic import op

revision = "0004_order_archive"
down_revision = "0003_order_edit"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE public.orders ADD COLUMN archived_at timestamptz")
    op.execute("ALTER TABLE public.invoices ADD COLUMN archived_at timestamptz")
    op.execute("GRANT UPDATE (archived_at) ON public.orders TO salesflow_api")


def downgrade():
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM public.orders WHERE archived_at IS NOT NULL) THEN
                RAISE EXCEPTION 'Cannot roll back after orders have been archived and their stock restored';
            END IF;
        END $$
    """)
    op.execute("REVOKE UPDATE (archived_at) ON public.orders FROM salesflow_api")
    op.execute("ALTER TABLE public.invoices DROP COLUMN archived_at")
    op.execute("ALTER TABLE public.orders DROP COLUMN archived_at")
