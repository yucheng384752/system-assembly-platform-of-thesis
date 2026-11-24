"""baseline

Kit: entry-permission-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'entry_permission_kit_0002'
down_revision = 'entry_permission_kit_0001'
branch_labels = None
depends_on = ('platform_core_kit_0001',)


def upgrade() -> None:
    op.create_table('tenant_api_key_scopes',
    sa.Column('api_key_id', sa.UUID(), nullable=False),
    sa.Column('scope_code', sa.String(length=50), nullable=False),
    sa.ForeignKeyConstraint(['api_key_id'], ['tenant_api_keys.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['scope_code'], ['ep_scopes.code'], ondelete='RESTRICT'),
    sa.PrimaryKeyConstraint('api_key_id', 'scope_code')
    )


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
