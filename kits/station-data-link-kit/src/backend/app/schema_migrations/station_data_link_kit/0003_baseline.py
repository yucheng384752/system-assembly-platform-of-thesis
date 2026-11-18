"""baseline

Kit: station-data-link-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'station_data_link_kit_0003'
down_revision = 'station_data_link_kit_0002'
branch_labels = None
depends_on = ('generic_forms_kit_0001', 'platform_core_kit_0001')


def upgrade() -> None:
    op.create_table('form_links',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('from_station_id', sa.UUID(), nullable=False),
    sa.Column('to_station_id', sa.UUID(), nullable=False),
    sa.Column('flow_code', sa.String(length=50), nullable=False),
    sa.Column('rules', postgresql.JSONB(astext_type=Text()), nullable=False),
    sa.Column('sort_order', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['from_station_id'], ['stations.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['to_station_id'], ['stations.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'from_station_id', 'to_station_id', 'flow_code', 'sort_order', name='uq_form_links')
    )
    op.create_index(op.f('ix_form_links_tenant_id'), 'form_links', ['tenant_id'], unique=False)


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
