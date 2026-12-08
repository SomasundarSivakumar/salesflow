from pathlib import Path

from alembic import op

revision = "0001_salesflow"
down_revision = None
branch_labels = None
depends_on = None

TABLES = (
    "organizations", "roles", "audit_logs", "categories", "company_settings", "notifications",
    "profiles", "sales_targets", "shops", "tax_rates", "orders", "organization_members",
    "payments", "products", "inventory_transactions", "invoices", "order_items", "product_images",
    "shop_product_prices", "invoice_items", "payment_allocations",
)
LIVE = ("orders", "payments", "inventory_transactions", "notifications", "sales_targets")
BUCKETS = {
    "product-images": 5242880, "profile-photos": 5242880, "company-logos": 5242880,
    "invoices": 10485760, "payment-receipts": 10485760, "report-exports": 20971520,
}


def upgrade():
    op.execute("""
        DO $$ BEGIN
            IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'salesflow_api') THEN
                CREATE ROLE salesflow_api NOLOGIN NOBYPASSRLS;
            END IF;
        END $$;
        GRANT USAGE ON SCHEMA public TO salesflow_api
    """)
    op.execute("SET LOCAL search_path TO public")
    schema = Path(__file__).with_name("0001_schema.sql").read_text(encoding="utf-8")
    for statement in schema.split(";"):
        if statement.strip():
            op.execute(statement.strip())
    for name in TABLES:
        op.execute(f"ALTER TABLE public.{name} ENABLE ROW LEVEL SECURITY")
        op.execute(f"REVOKE ALL ON public.{name} FROM PUBLIC, anon, authenticated, service_role")
        privileges = {
            "organizations": "SELECT", "roles": "SELECT", "profiles": "SELECT, UPDATE",
            "audit_logs": "SELECT, INSERT", "order_items": "SELECT, INSERT",
            "invoice_items": "SELECT, INSERT", "payments": "SELECT, INSERT",
            "payment_allocations": "SELECT, INSERT", "inventory_transactions": "SELECT, INSERT",
            "orders": "SELECT, INSERT", "notifications": "SELECT, INSERT",
        }.get(name, "SELECT, INSERT, UPDATE")
        op.execute(f"GRANT {privileges} ON public.{name} TO salesflow_api")
        if name in {"organizations", "profiles", "roles", "organization_members"}:
            op.execute(f"CREATE POLICY api_access ON public.{name} TO salesflow_api USING (true)")
        else:
            op.execute(f"""CREATE POLICY api_access ON public.{name} TO salesflow_api
                USING (organization_id = nullif(current_setting('salesflow.organization_id', true), '')::uuid)""")
    op.execute("""
        INSERT INTO public.roles(name) VALUES ('Super Admin'), ('Admin'), ('Salesperson'), ('Accountant');
        CREATE FUNCTION public.salesflow_sync_profile()
        RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
        AS $$
        BEGIN
            IF NEW.email IS NOT NULL THEN
                INSERT INTO public.profiles(id, name, email)
                VALUES (NEW.id, left(coalesce(nullif(NEW.raw_user_meta_data ->> 'name', ''),
                           split_part(NEW.email, '@', 1)), 200), NEW.email)
                ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, updated_at = now();
            END IF;
            RETURN NEW;
        END
        $$;
        REVOKE ALL ON FUNCTION public.salesflow_sync_profile() FROM PUBLIC;
        CREATE TRIGGER salesflow_sync_profile AFTER INSERT OR UPDATE OF email ON auth.users
          FOR EACH ROW EXECUTE FUNCTION public.salesflow_sync_profile();
        INSERT INTO public.profiles(id, name, email)
        SELECT id, left(split_part(email, '@', 1), 200), email FROM auth.users WHERE email IS NOT NULL
        ON CONFLICT (id) DO NOTHING;
        CREATE FUNCTION public.salesflow_can_read(tenant uuid, resource text)
        RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
        AS $$
            SELECT EXISTS (
                SELECT 1 FROM public.organization_members m JOIN public.roles r ON r.id = m.role_id
                WHERE m.organization_id = tenant AND m.profile_id = auth.uid() AND m.active
                  AND (resource NOT IN ('orders', 'payments') OR r.name IN ('Super Admin', 'Admin', 'Accountant'))
            )
        $$;
        REVOKE ALL ON FUNCTION public.salesflow_can_read(uuid, text) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION public.salesflow_can_read(uuid, text) TO authenticated
    """)
    for name in LIVE:
        op.execute(f"""GRANT SELECT ON public.{name} TO authenticated;
          CREATE POLICY realtime_read ON public.{name} FOR SELECT TO authenticated
          USING (public.salesflow_can_read(organization_id, '{name}'));
          ALTER PUBLICATION supabase_realtime ADD TABLE public.{name}""")
    for name, size in BUCKETS.items():
        op.execute(f"INSERT INTO storage.buckets(id, name, public, file_size_limit) VALUES ('{name}', '{name}', false, {size}) ON CONFLICT(id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit")
    bucket_ids = ", ".join(f"'{name}'" for name in BUCKETS)
    op.execute(f"""
        CREATE POLICY salesflow_storage_private ON storage.objects AS RESTRICTIVE
        TO anon, authenticated
        USING (bucket_id NOT IN ({bucket_ids}))
        WITH CHECK (bucket_id NOT IN ({bucket_ids}))
    """)


def downgrade():
    op.execute("SET LOCAL search_path TO public")
    op.execute("DROP POLICY salesflow_storage_private ON storage.objects")
    for name in LIVE:
        op.execute(f"ALTER PUBLICATION supabase_realtime DROP TABLE public.{name}")
        op.execute(f"DROP POLICY realtime_read ON public.{name}")
    op.execute("DROP FUNCTION public.salesflow_can_read(uuid, text)")
    op.execute("DROP TRIGGER salesflow_sync_profile ON auth.users")
    op.execute("DROP FUNCTION public.salesflow_sync_profile()")
    for name in reversed(TABLES):
        op.execute(f"DROP TABLE public.{name}")
    # Keep private buckets and stored objects during schema rollback.

