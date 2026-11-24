"""baseline

Kit: generic-forms-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'generic_forms_kit_0002'
down_revision = 'generic_forms_kit_0001'
branch_labels = None
depends_on = ('audit_edit_kit_0001',)


def upgrade() -> None:
    op.create_table('station_schemas',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('station_id', sa.UUID(), nullable=False),
    sa.Column('version', sa.Integer(), nullable=False),
    sa.Column('status', sa.String(length=20), server_default='draft', nullable=False),
    sa.Column('is_active', sa.Boolean(), nullable=False),
    sa.Column('record_fields', postgresql.JSONB(astext_type=Text()), nullable=False),
    sa.Column('item_fields', postgresql.JSONB(astext_type=Text()), nullable=True),
    sa.Column('unique_key_fields', postgresql.JSONB(astext_type=Text()), nullable=False),
    sa.Column('csv_signature_columns', postgresql.JSONB(astext_type=Text()), nullable=True),
    sa.Column('csv_filename_pattern', sa.String(length=100), nullable=True),
    sa.Column('csv_field_mapping', postgresql.JSONB(astext_type=Text()), nullable=True),
    sa.Column('reason_id', sa.UUID(), nullable=True),
    sa.Column('reason_text', sa.String(length=255), nullable=True),
    sa.Column('created_by', sa.String(length=100), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("status IN ('draft', 'published', 'retired')", name='ck_station_schemas_status'),
    sa.ForeignKeyConstraint(['reason_id'], ['edit_reasons.id'], ),
    sa.ForeignKeyConstraint(['station_id'], ['stations.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('station_id', 'version', name='uq_station_schemas_version')
    )
    op.create_index(op.f('ix_station_schemas_station_id'), 'station_schemas', ['station_id'], unique=False)
    op.create_index('uq_station_schemas_published', 'station_schemas', ['station_id'], unique=True, postgresql_where=sa.text("status = 'published'"), sqlite_where=sa.text("status = 'published'"))


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
