"""baseline

Kit: station-data-link-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'station_data_link_kit_0001'
down_revision = None
branch_labels = ('station-data-link-kit',)
depends_on = None


def upgrade() -> None:
    op.create_table('records',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('lot_no', sa.String(length=20), nullable=False),
    sa.Column('data_type', sa.Enum('P1', 'P2', 'P3', name='datatype_enum'), nullable=False),
    sa.Column('production_date', sa.Date(), nullable=True),
    sa.Column('additional_data', sa.JSON(), nullable=True),
    sa.Column('machine_no', sa.String(length=50), nullable=True),
    sa.Column('mold_no', sa.String(length=50), nullable=True),
    sa.Column('production_lot', sa.Integer(), nullable=True),
    sa.Column('product_name', sa.String(length=200), nullable=True),
    sa.Column('quantity', sa.Integer(), nullable=True),
    sa.Column('notes', sa.String(length=1000), nullable=True),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_records_lot_no'), 'records', ['lot_no'], unique=False)
    op.create_table('p2_items',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('record_id', sa.UUID(), nullable=False),
    sa.Column('winder_number', sa.Integer(), nullable=True),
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
    sa.Column('row_data', sa.JSON(), nullable=True),
    sa.ForeignKeyConstraint(['record_id'], ['records.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_p2_items_record_id'), 'p2_items', ['record_id'], unique=False)
    op.create_table('p3_items',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('record_id', sa.UUID(), nullable=False),
    sa.Column('product_id', sa.String(length=100), nullable=True),
    sa.Column('lot_no', sa.String(length=20), nullable=True),
    sa.Column('production_lot', sa.Integer(), nullable=True),
    sa.Column('production_date', sa.Date(), nullable=True),
    sa.Column('machine_no', sa.String(length=50), nullable=True),
    sa.Column('mold_no', sa.String(length=50), nullable=True),
    sa.Column('specification', sa.String(length=200), nullable=True),
    sa.Column('bottom_tape_lot', sa.String(length=100), nullable=True),
    sa.Column('row_no', sa.Integer(), nullable=True),
    sa.Column('row_data', sa.JSON(), nullable=True),
    sa.ForeignKeyConstraint(['record_id'], ['records.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('record_id', 'product_id', name='uq_p3_item_record_product')
    )
    op.create_index(op.f('ix_p3_items_record_id'), 'p3_items', ['record_id'], unique=False)


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
