"""baseline

Kit: upload-validation-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'upload_validation_kit_0001'
down_revision = None
branch_labels = ('upload-validation-kit',)
depends_on = ('platform_core_kit_0001',)


def upgrade() -> None:
    op.create_table('pdf_uploads',
    sa.Column('process_id', sa.UUID(), nullable=False, comment='PDF process id (also used as filename key)'),
    sa.Column('tenant_id', sa.UUID(), nullable=False, comment='Tenant ID'),
    sa.Column('filename', sa.String(length=255), nullable=False, comment='Original filename'),
    sa.Column('file_size', sa.Integer(), nullable=False, comment='PDF file size in bytes'),
    sa.Column('storage_path', sa.String(length=500), nullable=False, comment='Storage path on server'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False, comment='Created time'),
    sa.Column('actor_api_key_id', sa.UUID(), nullable=True, comment='API key ID (who uploaded)'),
    sa.Column('actor_label_snapshot', sa.String(length=100), nullable=True, comment='API key label snapshot'),
    sa.ForeignKeyConstraint(['actor_api_key_id'], ['tenant_api_keys.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('process_id')
    )
    op.create_index(op.f('ix_pdf_uploads_actor_api_key_id'), 'pdf_uploads', ['actor_api_key_id'], unique=False)
    op.create_index(op.f('ix_pdf_uploads_tenant_id'), 'pdf_uploads', ['tenant_id'], unique=False)
    op.create_table('upload_jobs',
    sa.Column('id', sa.UUID(), nullable=False, comment='工作ID'),
    sa.Column('filename', sa.String(length=255), nullable=False, comment='上傳的檔案名稱'),
    sa.Column('file_content', sa.LargeBinary(), nullable=True, comment='上傳檔案的二進位內容，用於重新處理'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False, comment='建立時間'),
    sa.Column('tenant_id', sa.UUID(), nullable=True, comment='Tenant ID (for traceability)'),
    sa.Column('actor_api_key_id', sa.UUID(), nullable=True, comment='API key ID (who initiated/last updated the job)'),
    sa.Column('actor_label_snapshot', sa.String(length=100), nullable=True, comment='API key label snapshot'),
    sa.Column('last_status_changed_at', sa.DateTime(timezone=True), nullable=True, comment='When status was last changed'),
    sa.Column('last_status_actor_kind', sa.String(length=20), nullable=True, comment='Who changed status last (e.g., user/system)'),
    sa.Column('last_status_actor_api_key_id', sa.UUID(), nullable=True, comment='API key ID for last status change (if any)'),
    sa.Column('last_status_actor_label_snapshot', sa.String(length=100), nullable=True, comment='API key label snapshot for last status change'),
    sa.Column('status', postgresql.ENUM('PENDING', 'VALIDATED', 'IMPORTED', name='job_status_enum'), nullable=False, comment='處理狀態'),
    sa.Column('total_rows', sa.Integer(), nullable=True, comment='總行數'),
    sa.Column('valid_rows', sa.Integer(), nullable=True, comment='有效行數'),
    sa.Column('invalid_rows', sa.Integer(), nullable=True, comment='無效行數'),
    sa.Column('process_id', sa.UUID(), nullable=False, comment='處理流程識別碼，用於追蹤整個上傳處理過程'),
    sa.ForeignKeyConstraint(['actor_api_key_id'], ['tenant_api_keys.id'], ),
    sa.ForeignKeyConstraint(['last_status_actor_api_key_id'], ['tenant_api_keys.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_upload_jobs_actor_api_key_id'), 'upload_jobs', ['actor_api_key_id'], unique=False)
    op.create_index(op.f('ix_upload_jobs_last_status_actor_api_key_id'), 'upload_jobs', ['last_status_actor_api_key_id'], unique=False)
    op.create_index(op.f('ix_upload_jobs_process_id'), 'upload_jobs', ['process_id'], unique=True)
    op.create_index(op.f('ix_upload_jobs_tenant_id'), 'upload_jobs', ['tenant_id'], unique=False)
    op.create_table('pdf_conversion_jobs',
    sa.Column('id', sa.UUID(), nullable=False, comment='Conversion job id'),
    sa.Column('process_id', sa.UUID(), nullable=False, comment='PDF upload process id'),
    sa.Column('tenant_id', sa.UUID(), nullable=False, comment='Tenant ID'),
    sa.Column('status', postgresql.ENUM('QUEUED', 'UPLOADING', 'PROCESSING', 'COMPLETED', 'FAILED', name='pdf_conversion_status_enum'), nullable=False, comment='Conversion status'),
    sa.Column('progress', sa.Integer(), nullable=False, comment='0-100 progress'),
    sa.Column('external_job_id', sa.String(length=200), nullable=True, comment='External PDF server job id (if any)'),
    sa.Column('output_path', sa.String(length=500), nullable=True, comment='Converted output path (e.g. csv)'),
    sa.Column('output_paths', postgresql.JSONB(astext_type=Text()), nullable=True, comment='Converted output paths (e.g. multiple csv files extracted from zip)'),
    sa.Column('ingested_upload_jobs', postgresql.JSONB(astext_type=Text()), nullable=True, comment='Upload jobs created from converted outputs (for idempotency)'),
    sa.Column('error_summary', postgresql.JSONB(astext_type=Text()), nullable=True, comment='Error summary / diagnostics'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('started_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('actor_api_key_id', sa.UUID(), nullable=True, comment='API key ID (who triggered)'),
    sa.Column('actor_label_snapshot', sa.String(length=100), nullable=True, comment='API key label snapshot'),
    sa.Column('winder_number', sa.Integer(), nullable=True, comment='P2 winder number provided by user at conversion trigger time (1-20)'),
    sa.ForeignKeyConstraint(['actor_api_key_id'], ['tenant_api_keys.id'], ),
    sa.ForeignKeyConstraint(['process_id'], ['pdf_uploads.process_id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_pdf_conversion_jobs_actor_api_key_id'), 'pdf_conversion_jobs', ['actor_api_key_id'], unique=False)
    op.create_index(op.f('ix_pdf_conversion_jobs_process_id'), 'pdf_conversion_jobs', ['process_id'], unique=False)
    op.create_index(op.f('ix_pdf_conversion_jobs_tenant_id'), 'pdf_conversion_jobs', ['tenant_id'], unique=False)
    op.create_table('upload_errors',
    sa.Column('id', sa.UUID(), nullable=False, comment='錯誤記錄ID'),
    sa.Column('job_id', sa.UUID(), nullable=False, comment='關聯的上傳工作ID'),
    sa.Column('row_index', sa.Integer(), nullable=False, comment='發生錯誤的行索引（從0開始）'),
    sa.Column('field', sa.String(length=100), nullable=False, comment='發生錯誤的欄位名稱'),
    sa.Column('error_code', sa.String(length=50), nullable=False, comment='錯誤程式碼，如：INVALID_FORMAT、REQUIRED_FIELD等'),
    sa.Column('message', sa.String(length=500), nullable=False, comment='錯誤訊息描述'),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False, comment='錯誤記錄建立時間'),
    sa.ForeignKeyConstraint(['job_id'], ['upload_jobs.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_upload_errors_job_id_row_index', 'upload_errors', ['job_id', 'row_index'], unique=False, postgresql_using='btree')


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
