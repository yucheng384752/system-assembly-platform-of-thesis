import uuid
from datetime import datetime

from sqlalchemy import DateTime, Index, String
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class EpFailedAttempt(Base):
    """One failed login or password change that still counts toward a throttle. Kept in the database so every worker
    sees the same count; the key is a hash, so the table holds no user name or address."""
    __tablename__ = "ep_failed_attempts"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(20))
    attempt_key: Mapped[str] = mapped_column(String(64))
    # The same key without the source address. It lets a password reset give a user every failure back, whichever
    # address they were made from; when the address is not part of the key the two are equal.
    subject_key: Mapped[str] = mapped_column(String(64))
    failed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    __table_args__ = (Index("ix_ep_failed_attempts_key_time", "attempt_key", "failed_at"),
                      Index("ix_ep_failed_attempts_subject", "subject_key"),
                      Index("ix_ep_failed_attempts_kind_time", "kind", "failed_at"))
