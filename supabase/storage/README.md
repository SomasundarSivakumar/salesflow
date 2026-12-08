# Storage access

Alembic provisions private buckets and configures per-bucket limits. Its restrictive `storage.objects` policy blocks anonymous and authenticated clients from direct access to these buckets. FastAPI issues short-lived signed URLs after authorization.

Upload and export objects live below an organization UUID. The backend chooses object keys and validates image contents before uploading. Replaced images receive new object keys. The previous logo remains available to historical invoices that reference it.

