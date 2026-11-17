"""Failed attempts in the database. A failure stops counting once it is as old as the window."""
from sqlalchemy import delete, func, select, text

from app.models.ep_failed_attempt import EpFailedAttempt
from .attempts import lock_id


async def used_up(db, key, throttle, now):
    """Whether the key has no failures left inside the window. Attempts on one key wait for each other until the
    transaction ends, so simultaneous guesses cannot all slip in under the limit."""
    await db.execute(text("SELECT pg_advisory_xact_lock(:id)"), {"id": lock_id(key)})
    count = await db.scalar(select(func.count()).select_from(EpFailedAttempt).where(
        EpFailedAttempt.attempt_key == key, EpFailedAttempt.failed_at > now - throttle.window))
    return count >= throttle.max_failures


async def record_failure(db, kind, key, subject, throttle, now):
    """subject: the key of the same account without the source address (equal to key when no address is used)."""
    # Failures older than the window count for no key of this kind; dropping them here keeps the table no larger
    # than what one window can hold.
    await db.execute(delete(EpFailedAttempt).where(
        EpFailedAttempt.kind == kind, EpFailedAttempt.failed_at <= now - throttle.window))
    db.add(EpFailedAttempt(kind=kind, attempt_key=key, subject_key=subject, failed_at=now))


async def clear(db, key):
    await db.execute(delete(EpFailedAttempt).where(EpFailedAttempt.attempt_key == key))


async def clear_subjects(db, subjects):
    """Every failure of these accounts, from any address. For a reset by someone entitled to manage the account."""
    await db.execute(delete(EpFailedAttempt).where(EpFailedAttempt.subject_key.in_(list(subjects))))
