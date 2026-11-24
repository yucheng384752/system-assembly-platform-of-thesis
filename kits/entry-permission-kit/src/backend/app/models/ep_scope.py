import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

SCOPE_CODE = r"^[a-z0-9][a-z0-9_-]{0,49}$"


class EpScope(Base):
    """A unit records belong to, such as a line or a department (D209, contract 3.4). Shared by the whole deployment,
    like the roles: the entry layer serves one fixed tenant."""
    __tablename__ = "ep_scopes"
    code: Mapped[str] = mapped_column(String(50), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    # A scope that is not active is in nobody's list: its records are seen by no one but roles with all scopes.
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    __table_args__ = (CheckConstraint("code ~ '^[a-z0-9][a-z0-9_-]{0,49}$'", name="ck_ep_scope_code"),)


class EpRoleScope(Base):
    """The scopes a role may read and write."""
    __tablename__ = "ep_role_scopes"
    role_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("ep_roles.id", ondelete="CASCADE"), primary_key=True)
    scope_code: Mapped[str] = mapped_column(String(50), ForeignKey("ep_scopes.code", ondelete="RESTRICT"), primary_key=True)


class TenantApiKeyScope(Base):
    """The scopes a machine key may read and write (D209 decision 1). A key with none is refused for form records."""
    __tablename__ = "tenant_api_key_scopes"
    api_key_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenant_api_keys.id", ondelete="CASCADE"),
                                                  primary_key=True)
    scope_code: Mapped[str] = mapped_column(String(50), ForeignKey("ep_scopes.code", ondelete="RESTRICT"), primary_key=True)
