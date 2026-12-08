from alembic import context
from sqlalchemy import create_engine, pool

from app.core.config import postgres_url, settings
from app.models.tables import metadata

url = postgres_url(settings().migration_database_url or settings().database_url)
if context.is_offline_mode():
    context.configure(url=url, target_metadata=metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    with create_engine(url, poolclass=pool.NullPool).connect() as connection:
        context.configure(connection=connection, target_metadata=metadata)
        with context.begin_transaction():
            context.run_migrations()

