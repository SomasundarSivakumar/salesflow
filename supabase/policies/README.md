# Database policies

Alembic revision `0001_salesflow` owns the application schema, RLS policies, Auth profile trigger, and Realtime publication. Run that migration to install them.

Browser database access is restricted to subscribing to the published tables. Membership is looked up using the authenticated identity. Purchases of stock are recorded as inventory adjustments. The backend verifies membership before setting a transaction-local organization ID, and its repositories also filter by organization ID. The migration grants the runtime group only select, insert, and update privileges.

