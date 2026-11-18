"""baseline

Kit: platform-core-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'platform_core_kit_0003'
down_revision = 'platform_core_kit_0002'
branch_labels = None
depends_on = ('generic_forms_kit_0001', 'generic_forms_kit_0002')


def upgrade() -> None:
    op.create_table('generic_records',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('station_id', sa.UUID(), nullable=False),
    sa.Column('schema_version_id', sa.UUID(), nullable=True),
    sa.Column('lot_no_raw', sa.String(length=50), nullable=False),
    sa.Column('lot_no_norm', sa.BigInteger(), nullable=False),
    sa.Column('data', postgresql.JSONB(astext_type=Text()), server_default='{}', nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['schema_version_id'], ['station_schemas.id'], ),
    sa.ForeignKeyConstraint(['station_id'], ['stations.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_generic_records_lot_norm', 'generic_records', ['tenant_id', 'lot_no_norm'], unique=False)
    op.create_index('ix_generic_records_tenant_station', 'generic_records', ['tenant_id', 'station_id'], unique=False)
    op.create_table('generic_record_items',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('record_id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('row_no', sa.Integer(), nullable=False),
    sa.Column('data', postgresql.JSONB(astext_type=Text()), server_default='{}', nullable=False),
    sa.Column('row_data', postgresql.JSONB(astext_type=Text()), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['record_id'], ['generic_records.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('record_id', 'row_no', name='uq_generic_items_record_row')
    )
    op.create_index('ix_generic_items_data', 'generic_record_items', ['data'], unique=False, postgresql_using='gin')
    op.create_index('ix_generic_items_record', 'generic_record_items', ['record_id'], unique=False)


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
