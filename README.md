# SalesFlow

SalesFlow is a multi-tenant sales, stock, and invoicing workspace. The React dashboard uses a lavender Bento layout and responsive navigation. FastAPI handles business operations. Supabase provides PostgreSQL, Auth, private Storage, and Realtime.

## Set up Supabase

1. Create a Supabase project. Enable email/password and email confirmation in Auth. Invite team members from the Auth dashboard.
2. Set your frontend URL as the Auth Site URL and allow its `/reset-password` redirect. For local development also allow `http://localhost:5173/reset-password`. Use production SMTP for externally delivered invitations and password reset messages.
3. Prefer the project's asymmetric JWT signing key and set `SUPABASE_JWT_ISSUER` to the exact project issuer, usually `https://PROJECT.supabase.co/auth/v1`. Set the audience to `authenticated`. For a legacy HS256 project, set `SUPABASE_LEGACY_JWT_SECRET` on the backend only.
4. Create a dedicated runtime login in the Supabase SQL editor with a generated password. Run the role grant below **after** applying the migration. Keep the migration owner connection separate from the runtime connection.

```sql
CREATE ROLE salesflow_runtime LOGIN PASSWORD 'REPLACE_WITH_GENERATED_PASSWORD' NOBYPASSRLS;
GRANT salesflow_api TO salesflow_runtime;
```

5. Use the direct PostgreSQL connection if your host supports IPv6, or the session pooler on port 5432. Use TLS in deployed environments. For the session pooler, use the project-specific username format shown in Supabase Connect, with the runtime login in place of the migration login. URL-encode passwords in connection strings.
6. Run Alembic as the migration owner. It creates application tables, RLS, private buckets, and Realtime publication entries. Review the [policy](supabase/policies/README.md) and [Storage](supabase/storage/README.md) notes.
7. Invite and verify the initial administrator. Set their email and organization name in [seed.sql](supabase/seed.sql) and run the edited block in the SQL editor. Additional users need verified Supabase Auth accounts and active memberships. A Super Admin can assign their membership using the Auth user UUID in the Users screen.
8. Save company details, configure tax rates, create shops and products, and use Inventory to add opening stock before recording orders.

## Local development

Use Python 3.12+ and Node.js 22+ for frontend tooling. Copy `backend/.env.example` and `frontend/.env.example` to `.env` in their respective directories. The frontend uses the public Supabase key. Keep the service-role key and database credentials on the backend.

From `backend/` using a Python virtual environment:

```sh
python -m pip install -r requirements.txt
python -m alembic upgrade head
python -m uvicorn app.main:app --reload
```

Set `MIGRATION_DATABASE_URL` when running Alembic and `DATABASE_URL` for the runtime role. Leave the migration URL out of the deployed API service. The API exposes Swagger at `http://localhost:8000/docs` and process health at `/health`.

For local startup with a Supabase Auth connectivity check, run `python run_local.py` from `backend/` in a terminal with outbound HTTPS access. On Windows, use `..\.venv\tools\python.exe run_local.py` if Python is installed there. The launcher loads the Supabase signing keys before serving requests when using asymmetric signing.

From `frontend/`:

```sh
npm ci
npm run dev
npm run build
```

From `backend/`, run `python -m pytest`. Set `SALESFLOW_TEST_ORG_ID` to the UUID of a migrated test organization and configure the restricted runtime connection to enable the PostgreSQL isolation test. It rolls back its test insert. Verify authenticated Realtime, private downloads, concurrent stock updates, and duplicate request retries against a nonproduction Supabase project before rollout.

## Deploy

- **Vercel** · Set the project root to `frontend`, the build command to `npm run build`, and the output directory to `dist`. Supply the three frontend environment variables and set the API base URL to the HTTPS backend URL ending in `/api/v1`.
- **Render or Railway** · Deploy the Dockerfile with `backend` as the build context. Configure backend environment variables, set the frontend HTTPS origin in `CORS_ORIGINS`, and use `/health` for the health check. Run the Alembic upgrade as a release operation with the migration owner before rolling out the API.
- **Supabase** · Add the production frontend to the Auth redirect list and keep all six application buckets private. Set the default business timezone with `APP_TIMEZONE` and retain Asia/Kolkata for the supplied dashboard date controls.

Orders and payments accept an `Idempotency-Key` header. Repeat a request with the same key and payload if its outcome is uncertain. Order pricing, discounts, GST, stock, invoices, and payments are committed server-side in a single transaction. Discounts apply before GST and catalog prices are tax-exclusive. PDF and workbook links expire after five minutes. Sensitive API writes have a per-process rate limit, with Supabase Auth rate limits governing email and sign-in flows.

