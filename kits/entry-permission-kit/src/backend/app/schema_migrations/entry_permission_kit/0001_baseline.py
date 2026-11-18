"""baseline

Kit: entry-permission-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'entry_permission_kit_0001'
down_revision = None
branch_labels = ('entry-permission-kit',)
depends_on = None


def upgrade() -> None:
    op.create_table('ep_failed_attempts',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('kind', sa.String(length=20), nullable=False),
    sa.Column('attempt_key', sa.String(length=64), nullable=False),
    sa.Column('subject_key', sa.String(length=64), nullable=False),
    sa.Column('failed_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_ep_failed_attempts_key_time', 'ep_failed_attempts', ['attempt_key', 'failed_at'], unique=False)
    op.create_index('ix_ep_failed_attempts_kind_time', 'ep_failed_attempts', ['kind', 'failed_at'], unique=False)
    op.create_index('ix_ep_failed_attempts_subject', 'ep_failed_attempts', ['subject_key'], unique=False)
    op.create_table('ep_roles',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('name', sa.String(length=50), nullable=False),
    sa.Column('display_name', sa.String(length=100), nullable=False),
    sa.Column('is_builtin', sa.Boolean(), nullable=False),
    sa.Column('is_readonly', sa.Boolean(), nullable=False),
    sa.Column('all_scopes', sa.Boolean(), server_default='false', nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("name != 'admin' OR (is_builtin AND NOT is_readonly AND all_scopes)", name='ck_ep_admin'),
    sa.CheckConstraint("name != 'audit' OR (is_builtin AND is_readonly)", name='ck_ep_audit'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('name')
    )
    op.create_table('ep_scopes',
    sa.Column('code', sa.String(length=50), nullable=False),
    sa.Column('name', sa.String(length=100), nullable=False),
    sa.Column('is_active', sa.Boolean(), server_default='true', nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("code ~ '^[a-z0-9][a-z0-9_-]{0,49}$'", name='ck_ep_scope_code'),
    sa.PrimaryKeyConstraint('code')
    )
    op.create_table('ep_role_entry_points',
    sa.Column('role_id', sa.UUID(), nullable=False),
    sa.Column('entry_point', sa.String(length=100), nullable=False),
    sa.Column('allowed', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['role_id'], ['ep_roles.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('role_id', 'entry_point')
    )
    op.create_table('ep_role_scopes',
    sa.Column('role_id', sa.UUID(), nullable=False),
    sa.Column('scope_code', sa.String(length=50), nullable=False),
    sa.ForeignKeyConstraint(['role_id'], ['ep_roles.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['scope_code'], ['ep_scopes.code'], ondelete='RESTRICT'),
    sa.PrimaryKeyConstraint('role_id', 'scope_code')
    )
    op.create_table('ep_users',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('username', sa.String(length=100), nullable=False),
    sa.Column('password_hash', sa.String(length=255), nullable=False),
    sa.Column('display_name', sa.String(length=100), nullable=False),
    sa.Column('employee_no', sa.String(length=100), nullable=True),
    sa.Column('role_id', sa.UUID(), nullable=False),
    sa.Column('must_change_password', sa.Boolean(), nullable=False),
    sa.Column('is_active', sa.Boolean(), nullable=False),
    sa.Column('failed_login_count', sa.Integer(), nullable=False),
    sa.Column('locked_until', sa.DateTime(timezone=True), nullable=True),
    sa.Column('last_login_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('failed_login_count >= 0', name='ck_ep_login_count'),
    sa.ForeignKeyConstraint(['role_id'], ['ep_roles.id'], ondelete='RESTRICT'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('username')
    )
    op.create_index(op.f('ix_ep_users_role_id'), 'ep_users', ['role_id'], unique=False)
    op.create_table('ep_user_entry_point_overrides',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('entry_point', sa.String(length=100), nullable=False),
    sa.Column('allowed', sa.Boolean(), nullable=False),
    sa.Column('assigned_by', sa.UUID(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['assigned_by'], ['ep_users.id'], ondelete='SET NULL'),
    sa.ForeignKeyConstraint(['user_id'], ['ep_users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('user_id', 'entry_point', name='uq_ep_user_entry_point')
    )
    op.create_index(op.f('ix_ep_user_entry_point_overrides_user_id'), 'ep_user_entry_point_overrides', ['user_id'], unique=False)


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
