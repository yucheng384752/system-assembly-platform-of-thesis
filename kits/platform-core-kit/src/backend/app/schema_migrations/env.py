"""Alembic environment of the Kits' revisions: they run on the connection handed in by app.schema_migrations."""
from alembic import context

from app.schema_migrations.runner import VERSION_TABLE

context.configure(connection=context.config.attributes["connection"], target_metadata=None,
                  version_table=VERSION_TABLE, transactional_ddl=True)
with context.begin_transaction():
    context.run_migrations()
