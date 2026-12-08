"""Links between published forms: which records of one form belong with which records of another (contract 3.6, D209)."""
import uuid
from typing import Any

from sqlalchemy import ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class FormLink(Base):
    """One link of one flow. Two forms may be linked more than once, in different flows or under different numbers."""

    __tablename__ = "form_links"
    __table_args__ = (
        UniqueConstraint("tenant_id", "from_station_id", "to_station_id", "flow_code", "sort_order", name="uq_form_links"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    from_station_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("stations.id", ondelete="CASCADE"), nullable=False)
    to_station_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("stations.id", ondelete="CASCADE"), nullable=False)
    flow_code: Mapped[str] = mapped_column(String(50), nullable=False)
    # [{"from": fieldKey of the from form, "to": fieldKey of the to form}, ...]: all pairs equal, or not linked.
    rules: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Who put the link there: "composer-delivery" for a link the installation wrote from the confirmed relations of the
    # Composer flow document (D256), empty for a link made at the site. An upgrade changes or removes only the former.
    created_by: Mapped[str | None] = mapped_column(String(100), nullable=True)
