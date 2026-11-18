"""baseline

Kit: mod-subscription-kit
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import Text
from sqlalchemy.dialects import postgresql

revision = 'mod_subscription_kit_0001'
down_revision = None
branch_labels = ('mod-subscription-kit',)
depends_on = ('platform_core_kit_0001',)


def upgrade() -> None:
    op.create_table('mod_subscriptions',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('external_subscription_id', sa.String(length=255), nullable=False),
    sa.Column('plan_code', sa.String(length=100), nullable=False),
    sa.Column('status', sa.String(length=50), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('raw_payload', postgresql.JSONB(astext_type=Text()), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'external_subscription_id', name='uq_mod_sub_tenant_external')
    )
    op.create_index('ix_mod_sub_status', 'mod_subscriptions', ['status'], unique=False)
    op.create_index(op.f('ix_mod_subscriptions_tenant_id'), 'mod_subscriptions', ['tenant_id'], unique=False)
    op.create_table('mod_subscription_events',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('subscription_id', sa.UUID(), nullable=False),
    sa.Column('event_type', sa.String(length=100), nullable=False),
    sa.Column('occurred_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('detail', postgresql.JSONB(astext_type=Text()), nullable=True),
    sa.ForeignKeyConstraint(['subscription_id'], ['mod_subscriptions.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_mod_subscription_events_subscription_id'), 'mod_subscription_events', ['subscription_id'], unique=False)


def downgrade() -> None:
    raise NotImplementedError("upgrades are undone by restoring the backup taken before them")
