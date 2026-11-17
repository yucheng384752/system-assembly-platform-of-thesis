import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Integer, String, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class FormTable(Base):
    """Which physical table holds the records of a form. Written only by the publish service (D209)."""
    __tablename__ = "form_tables"
    station_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("stations.id", ondelete="CASCADE"),
                                                  primary_key=True)
    record_table: Mapped[str] = mapped_column(String(63), unique=True)
    item_table: Mapped[str | None] = mapped_column(String(63), nullable=True)
    # {"record": {fieldKey: {"column": ..., "type": ...}}, "items": {...} or null, "unique": [fieldKey, ...]}; only grows.
    columns: Mapped[dict[str, Any]] = mapped_column(JSONB)
    # Raised by every publish. A process compares it before each access and rebuilds its table mapping when it differs.
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
