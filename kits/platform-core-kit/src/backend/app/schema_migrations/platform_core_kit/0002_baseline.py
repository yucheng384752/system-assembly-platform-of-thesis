"""baseline

Kit: platform-core-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'platform_core_kit_0002'
down_revision = 'platform_core_kit_0001'
branch_labels = None
depends_on = ('generic_forms_kit_0001',)


def upgrade() -> None:
    op.create_table('form_tables',
    sa.Column('station_id', sa.UUID(), nullable=False),
    sa.Column('record_table', sa.String(length=63), nullable=False),
    sa.Column('item_table', sa.String(length=63), nullable=True),
    sa.Column('columns', postgresql.JSONB(astext_type=Text()), nullable=False),
    sa.Column('version', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['station_id'], ['stations.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('station_id'),
    sa.UniqueConstraint('record_table')
    )


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
