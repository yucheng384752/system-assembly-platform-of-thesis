"""baseline

Kit: import-pipeline-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'import_pipeline_kit_0001'
down_revision = None
branch_labels = ('import-pipeline-kit',)
depends_on = ('platform_core_kit_0001',)


def upgrade() -> None:
    op.create_table('import_jobs',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('table_id', sa.UUID(), nullable=False),
    sa.Column('schema_version_id', sa.UUID(), nullable=True),
    sa.Column('batch_id', sa.String(length=100), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('progress', sa.Integer(), nullable=False),
    sa.Column('total_files', sa.Integer(), nullable=False),
    sa.Column('total_rows', sa.Integer(), nullable=False),
    sa.Column('error_count', sa.Integer(), nullable=False),
    sa.Column('error_summary', sa.JSON(), server_default='{}', nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('scope_code', sa.String(length=50), nullable=True),
    sa.Column('started_by', sa.String(length=100), nullable=True),
    sa.Column('actor_api_key_id', sa.UUID(), nullable=True),
    sa.Column('actor_label_snapshot', sa.String(length=100), nullable=True),
    sa.Column('last_status_changed_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('last_status_actor_kind', sa.String(length=20), nullable=True),
    sa.Column('last_status_actor_api_key_id', sa.UUID(), nullable=True),
    sa.Column('last_status_actor_label_snapshot', sa.String(length=100), nullable=True),
    sa.ForeignKeyConstraint(['actor_api_key_id'], ['tenant_api_keys.id'], ),
    sa.ForeignKeyConstraint(['last_status_actor_api_key_id'], ['tenant_api_keys.id'], ),
    sa.ForeignKeyConstraint(['schema_version_id'], ['schema_versions.id'], ),
    sa.ForeignKeyConstraint(['table_id'], ['table_registry.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('batch_id')
    )
    op.create_index(op.f('ix_import_jobs_actor_api_key_id'), 'import_jobs', ['actor_api_key_id'], unique=False)
    op.create_index(op.f('ix_import_jobs_last_status_actor_api_key_id'), 'import_jobs', ['last_status_actor_api_key_id'], unique=False)
    op.create_table('flow_runs',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('upload_batch_id', sa.UUID(), nullable=True),
    sa.Column('flow_key', sa.String(length=200), nullable=False, comment='Primary key value from the anchor step'),
    sa.Column('flow_key_type', sa.String(length=100), nullable=False, comment='Column name that provided flow_key'),
    sa.Column('process_date', sa.Date(), nullable=True, comment='Display/filter only, not used for matching'),
    sa.Column('status', sa.String(length=50), nullable=False, comment='partial | completed | waiting_for_mapping'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.ForeignKeyConstraint(['upload_batch_id'], ['import_jobs.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'flow_key', 'flow_key_type', name='uq_flow_runs_tenant_key')
    )
    op.create_index('ix_flow_runs_tenant_date', 'flow_runs', ['tenant_id', 'process_date'], unique=False)
    op.create_index(op.f('ix_flow_runs_tenant_id'), 'flow_runs', ['tenant_id'], unique=False)
    op.create_index(op.f('ix_flow_runs_upload_batch_id'), 'flow_runs', ['upload_batch_id'], unique=False)
    op.create_table('import_files',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('job_id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('table_id', sa.UUID(), nullable=False),
    sa.Column('filename', sa.String(length=255), nullable=False),
    sa.Column('file_hash', sa.String(length=64), nullable=False, comment='SHA-256'),
    sa.Column('storage_path', sa.String(length=512), nullable=False),
    sa.Column('file_size', sa.Integer(), nullable=False),
    sa.Column('row_count', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['job_id'], ['import_jobs.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['table_id'], ['table_registry.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_table('flow_key_aliases',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('flow_run_id', sa.UUID(), nullable=False),
    sa.Column('key_type', sa.String(length=100), nullable=False, comment='Column name (e.g. 原料卡號)'),
    sa.Column('key_value', sa.String(length=200), nullable=False, comment='The actual key value in that step'),
    sa.Column('confirmed_by', sa.String(length=100), nullable=False, comment='auto | user_id'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['flow_run_id'], ['flow_runs.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('key_type', 'key_value', name='uq_flow_key_aliases_type_value')
    )
    op.create_index(op.f('ix_flow_key_aliases_flow_run_id'), 'flow_key_aliases', ['flow_run_id'], unique=False)
    op.create_index('ix_flow_key_aliases_lookup', 'flow_key_aliases', ['key_type', 'key_value'], unique=False)
    op.create_table('staging_rows',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('job_id', sa.UUID(), nullable=False),
    sa.Column('file_id', sa.UUID(), nullable=False),
    sa.Column('row_index', sa.Integer(), nullable=False, comment='Original row number in file (1-based)'),
    sa.Column('parsed_json', sa.JSON(), nullable=False),
    sa.Column('errors_json', sa.JSON(), nullable=True),
    sa.Column('is_valid', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['file_id'], ['import_files.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['job_id'], ['import_jobs.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_staging_rows_is_valid'), 'staging_rows', ['is_valid'], unique=False)
    op.create_index(op.f('ix_staging_rows_job_id'), 'staging_rows', ['job_id'], unique=False)
    op.create_table('trace_chains',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('flow_run_id', sa.UUID(), nullable=False),
    sa.Column('trace_uuid', sa.UUID(), nullable=False, comment='External-facing stable identifier'),
    sa.Column('chain_hash', sa.String(length=64), nullable=True, comment='SHA256 of completed step_hashes sorted by step_order'),
    sa.Column('status', sa.String(length=50), nullable=False, comment='partial | completed | waiting_for_mapping'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['flow_run_id'], ['flow_runs.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('flow_run_id'),
    sa.UniqueConstraint('trace_uuid')
    )
    op.create_table('trace_chain_steps',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('trace_chain_id', sa.UUID(), nullable=False),
    sa.Column('step_name', sa.String(length=100), nullable=False, comment='e.g. daihui_entry, daihui_material'),
    sa.Column('step_order', sa.Integer(), nullable=False, comment='Sort order; used when computing chain_hash'),
    sa.Column('step_hash', sa.String(length=64), nullable=True, comment='SHA256 of row_hashes; NULL if not uploaded'),
    sa.Column('row_count', sa.Integer(), nullable=True),
    sa.Column('source_file_id', sa.UUID(), nullable=True),
    sa.Column('status', sa.String(length=50), nullable=False, comment='pending | completed | failed'),
    sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['source_file_id'], ['import_files.id'], ),
    sa.ForeignKeyConstraint(['trace_chain_id'], ['trace_chains.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('trace_chain_id', 'step_name', name='uq_trace_chain_steps_chain_step')
    )
    op.create_index(op.f('ix_trace_chain_steps_trace_chain_id'), 'trace_chain_steps', ['trace_chain_id'], unique=False)


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
