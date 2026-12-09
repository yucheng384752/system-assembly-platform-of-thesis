"""form links: who put a link there (D256)

Kit: station-data-link-kit
"""
from alembic import op
import sqlalchemy as sa

revision = 'station_data_link_kit_0004'
down_revision = 'station_data_link_kit_0003'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('form_links', sa.Column('created_by', sa.String(length=100), nullable=True))


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
