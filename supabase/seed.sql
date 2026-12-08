-- Run against the migrated database as the migration owner after inviting
-- and verifying the first administrator in Supabase Auth.
-- Replace both values inside the block before running it.
DO $$
DECLARE
    admin_email text := 'replace-me@example.com';
    company_name text := 'Replace with your organization name';
    admin_id uuid;
    tenant_id uuid;
BEGIN
    SELECT id INTO STRICT admin_id FROM auth.users
    WHERE lower(email) = lower(admin_email) AND email_confirmed_at IS NOT NULL;

    IF EXISTS (
        SELECT 1 FROM public.organization_members m
        JOIN public.organizations o ON o.id = m.organization_id
        WHERE m.profile_id = admin_id AND o.name = company_name
    ) THEN
        RETURN;
    END IF;

    INSERT INTO public.organizations(name) VALUES (company_name) RETURNING id INTO tenant_id;
    INSERT INTO public.organization_members(organization_id, profile_id, role_id)
    SELECT tenant_id, admin_id, id FROM public.roles WHERE name = 'Super Admin';
    INSERT INTO public.tax_rates(organization_id, name, rate)
    VALUES (tenant_id, 'Exempt / nil', 0);
END
$$;

