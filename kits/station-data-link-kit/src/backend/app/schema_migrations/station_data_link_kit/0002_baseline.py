"""baseline

Kit: station-data-link-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'station_data_link_kit_0002'
down_revision = 'station_data_link_kit_0001'
branch_labels = None
depends_on = ('platform_core_kit_0001',)


def upgrade() -> None:
    op.create_table('p1_records',
    sa.Column('id', sa.UUID(), nullable=False, comment='Record ID'),
    sa.Column('lot_no_raw', sa.String(length=50), nullable=False, comment='Original Lot No (e.g. 1234567-01)'),
    sa.Column('lot_no_norm', sa.BigInteger(), nullable=False, comment='Normalized Lot No (e.g. 123456701)'),
    sa.Column('schema_version_id', sa.UUID(), nullable=True, comment='Schema Version ID'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('extras', postgresql.JSONB(astext_type=Text()), server_default='{}', nullable=False, comment='Extra fields in JSON'),
    sa.Column('tenant_id', sa.UUID(), nullable=False, comment='Tenant ID'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'lot_no_norm', name='uq_p1_tenant_lot_norm')
    )
    op.create_index(op.f('ix_p1_records_lot_no_norm'), 'p1_records', ['lot_no_norm'], unique=False)
    op.create_index(op.f('ix_p1_records_tenant_id'), 'p1_records', ['tenant_id'], unique=False)
    op.create_index('ix_p1_tenant_lot_norm', 'p1_records', ['tenant_id', 'lot_no_norm'], unique=False)
    op.create_table('p2_records',
    sa.Column('winder_number', sa.Integer(), nullable=False, comment='Winder Number (1-20)'),
    sa.Column('id', sa.UUID(), nullable=False, comment='Record ID'),
    sa.Column('lot_no_raw', sa.String(length=50), nullable=False, comment='Original Lot No (e.g. 1234567-01)'),
    sa.Column('lot_no_norm', sa.BigInteger(), nullable=False, comment='Normalized Lot No (e.g. 123456701)'),
    sa.Column('schema_version_id', sa.UUID(), nullable=True, comment='Schema Version ID'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('extras', postgresql.JSONB(astext_type=Text()), server_default='{}', nullable=False, comment='Extra fields in JSON'),
    sa.Column('tenant_id', sa.UUID(), nullable=False, comment='Tenant ID'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'lot_no_norm', 'winder_number', name='uq_p2_tenant_lot_winder')
    )
    op.create_index(op.f('ix_p2_records_lot_no_norm'), 'p2_records', ['lot_no_norm'], unique=False)
    op.create_index(op.f('ix_p2_records_tenant_id'), 'p2_records', ['tenant_id'], unique=False)
    op.create_index('ix_p2_tenant_lot_norm', 'p2_records', ['tenant_id', 'lot_no_norm'], unique=False)
    op.create_table('p3_records',
    sa.Column('production_date_yyyymmdd', sa.Integer(), nullable=False, comment='Production Date (YYYYMMDD)'),
    sa.Column('machine_no', sa.String(length=20), nullable=False, comment='Machine No (e.g. P24)'),
    sa.Column('mold_no', sa.String(length=50), nullable=False, comment='Mold No (e.g. 238-2)'),
    sa.Column('product_id', sa.String(length=100), nullable=True, comment='Derived Product ID (YYYYMMDD_machine_mold_lot)'),
    sa.Column('id', sa.UUID(), nullable=False, comment='Record ID'),
    sa.Column('lot_no_raw', sa.String(length=50), nullable=False, comment='Original Lot No (e.g. 1234567-01)'),
    sa.Column('lot_no_norm', sa.BigInteger(), nullable=False, comment='Normalized Lot No (e.g. 123456701)'),
    sa.Column('schema_version_id', sa.UUID(), nullable=True, comment='Schema Version ID'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('extras', postgresql.JSONB(astext_type=Text()), server_default='{}', nullable=False, comment='Extra fields in JSON'),
    sa.Column('tenant_id', sa.UUID(), nullable=False, comment='Tenant ID'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'production_date_yyyymmdd', 'machine_no', 'mold_no', 'lot_no_norm', name='uq_p3_composite_key')
    )
    op.create_index(op.f('ix_p3_records_lot_no_norm'), 'p3_records', ['lot_no_norm'], unique=False)
    op.create_index(op.f('ix_p3_records_product_id'), 'p3_records', ['product_id'], unique=False)
    op.create_index(op.f('ix_p3_records_tenant_id'), 'p3_records', ['tenant_id'], unique=False)
    op.create_index('ix_p3_tenant_lot_norm', 'p3_records', ['tenant_id', 'lot_no_norm'], unique=False)
    op.create_index('ix_p3_tenant_prod_machine_mold', 'p3_records', ['tenant_id', 'production_date_yyyymmdd', 'machine_no', 'mold_no'], unique=False)
    op.create_table('p2_items_v2',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('p2_record_id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('winder_number', sa.Integer(), nullable=False),
    sa.Column('production_date_yyyymmdd', sa.Integer(), nullable=True),
    sa.Column('trace_lot_no', sa.String(length=32), nullable=True),
    sa.Column('sheet_width', sa.Float(), nullable=True),
    sa.Column('thickness1', sa.Float(), nullable=True),
    sa.Column('thickness2', sa.Float(), nullable=True),
    sa.Column('thickness3', sa.Float(), nullable=True),
    sa.Column('thickness4', sa.Float(), nullable=True),
    sa.Column('thickness5', sa.Float(), nullable=True),
    sa.Column('thickness6', sa.Float(), nullable=True),
    sa.Column('thickness7', sa.Float(), nullable=True),
    sa.Column('appearance', sa.Integer(), nullable=True),
    sa.Column('rough_edge', sa.Integer(), nullable=True),
    sa.Column('slitting_result', sa.Integer(), nullable=True),
    sa.Column('row_data', postgresql.JSONB(astext_type=Text()), nullable=True),
    sa.Column('created_at', postgresql.TIMESTAMP(timezone=True), nullable=False),
    sa.Column('updated_at', postgresql.TIMESTAMP(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['p2_record_id'], ['p2_records.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('p2_record_id', 'winder_number', name='uq_p2_items_v2_record_winder')
    )
    op.create_index('ix_p2_items_v2_p2_record_id', 'p2_items_v2', ['p2_record_id'], unique=False)
    op.create_index('ix_p2_items_v2_production_date', 'p2_items_v2', ['production_date_yyyymmdd'], unique=False)
    op.create_index('ix_p2_items_v2_row_data_gin', 'p2_items_v2', ['row_data'], unique=False, postgresql_using='gin')
    op.create_index('ix_p2_items_v2_tenant_id', 'p2_items_v2', ['tenant_id'], unique=False)
    op.create_index('ix_p2_items_v2_tenant_slitting_result', 'p2_items_v2', ['tenant_id', 'slitting_result'], unique=False)
    op.create_index('ix_p2_items_v2_tenant_trace_lot_no', 'p2_items_v2', ['tenant_id', 'trace_lot_no'], unique=False)
    op.create_index('ix_p2_items_v2_winder_number', 'p2_items_v2', ['winder_number'], unique=False)
    op.create_table('p3_items_v2',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('p3_record_id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('row_no', sa.Integer(), nullable=False),
    sa.Column('product_id', sa.String(length=100), nullable=True),
    sa.Column('lot_no', sa.String(length=50), nullable=False),
    sa.Column('production_date', sa.Date(), nullable=True),
    sa.Column('machine_no', sa.String(length=20), nullable=True),
    sa.Column('mold_no', sa.String(length=50), nullable=True),
    sa.Column('production_lot', sa.Integer(), nullable=True),
    sa.Column('source_winder', sa.Integer(), nullable=True),
    sa.Column('specification', sa.String(length=100), nullable=True),
    sa.Column('bottom_tape_lot', sa.String(length=50), nullable=True),
    sa.Column('row_data', postgresql.JSONB(astext_type=Text()), nullable=True),
    sa.Column('created_at', postgresql.TIMESTAMP(timezone=True), nullable=False),
    sa.Column('updated_at', postgresql.TIMESTAMP(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['p3_record_id'], ['p3_records.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('p3_record_id', 'row_no', name='uq_p3_items_v2_record_row'),
    sa.UniqueConstraint('product_id')
    )
    op.create_index('ix_p3_items_v2_lot_no', 'p3_items_v2', ['lot_no'], unique=False)
    op.create_index('ix_p3_items_v2_machine_no', 'p3_items_v2', ['machine_no'], unique=False)
    op.create_index('ix_p3_items_v2_mold_no', 'p3_items_v2', ['mold_no'], unique=False)
    op.create_index('ix_p3_items_v2_p3_record_id', 'p3_items_v2', ['p3_record_id'], unique=False)
    op.create_index('ix_p3_items_v2_product_id', 'p3_items_v2', ['product_id'], unique=False)
    op.create_index('ix_p3_items_v2_production_date', 'p3_items_v2', ['production_date'], unique=False)
    op.create_index('ix_p3_items_v2_row_data_gin', 'p3_items_v2', ['row_data'], unique=False, postgresql_using='gin')
    op.create_index('ix_p3_items_v2_source_winder', 'p3_items_v2', ['source_winder'], unique=False)
    op.create_index('ix_p3_items_v2_tenant_id', 'p3_items_v2', ['tenant_id'], unique=False)


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
