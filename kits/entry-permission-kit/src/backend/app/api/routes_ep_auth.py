import asyncio
import secrets
from datetime import datetime, timezone
from functools import lru_cache

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.entry_permission import attempt_store
from app.entry_permission.attempts import attempt_key
from app.entry_permission.lockout import failed_attempt, is_locked
from app.entry_permission.middleware import commit, current_actor
from app.entry_permission.security import hash_password, issue_token, verify_password
from app.models.ep_user import EpUser
from app.schemas.ep_auth import ChangePassword, Login, PasswordChanged, TokenResponse, UpdateMe, UserRead

router = APIRouter(prefix="/api/auth", tags=["entry-permission-auth"])


@lru_cache(maxsize=1)
def dummy_hash():
    return hash_password(secrets.token_urlsafe(32))


@router.post("/login", response_model=TokenResponse)
async def login(body: Login, request: Request, db: AsyncSession = Depends(get_db)):
    settings = request.app.state.ep_attempts
    now = datetime.now(timezone.utc)
    key = subject = None
    if settings.login:
        address = (request.client.host if request.client else "") if settings.login_by_address else ""
        subject = attempt_key("login", request.app.state.ep_tenant_id, body.username)
        key = attempt_key("login", request.app.state.ep_tenant_id, body.username, address)
        # Asked before the password is looked at: once the failures are used up, the correct password waits as well.
        if await attempt_store.used_up(db, key, settings.login, now):
            raise HTTPException(429, "Too many failed attempts")
    # PostgreSQL row locks serialize failed-attempt updates across workers.
    user = (await db.execute(select(EpUser).where(EpUser.username == body.username)
                             .with_for_update(of=EpUser))).scalar_one_or_none()
    hashed = user.password_hash if user else await asyncio.to_thread(dummy_hash)
    valid = await asyncio.to_thread(verify_password, body.password.get_secret_value(), hashed)
    if user is None:
        if key and settings.login_counts_unknown_accounts:
            await attempt_store.record_failure(db, "login", key, subject, settings.login, now)
            await commit(db)
        raise HTTPException(401, "Invalid credentials")
    if settings.account_lockout and is_locked(user.locked_until, now):
        # Counted like any other failure. Otherwise a locked account would answer 401 for ever while a name that does
        # not exist reaches 429, and the difference would tell which names are accounts (user decision 2026-11-17).
        if key:
            await attempt_store.record_failure(db, "login", key, subject, settings.login, now)
            await commit(db)
        raise HTTPException(401, "Invalid credentials")
    if not valid or not user.is_active:
        if settings.account_lockout:
            user.failed_login_count, user.locked_until = failed_attempt(user.failed_login_count, user.locked_until, now)
        if key:
            await attempt_store.record_failure(db, "login", key, subject, settings.login, now)
        await commit(db)
        raise HTTPException(401, "Invalid credentials")
    if key:
        await attempt_store.clear(db, key)
    user.failed_login_count = 0
    user.locked_until = None
    user.last_login_at = now
    await commit(db)
    return TokenResponse(access_token=issue_token(user.id, request.app.state.ep_secret, user.password_hash),
                         must_change_password=user.must_change_password,
                         user=UserRead.model_validate(user))


@router.get("/me", response_model=UserRead)
async def me(actor=Depends(current_actor)):
    return actor


@router.patch("/me", response_model=UserRead)
async def update_me(body: UpdateMe, actor=Depends(current_actor), db: AsyncSession = Depends(get_db)):
    actor.display_name = body.display_name
    await commit(db)
    return actor


@router.post("/change-password", response_model=PasswordChanged)
async def change_password(body: ChangePassword, request: Request, actor=Depends(current_actor), db: AsyncSession = Depends(get_db)):
    settings = request.app.state.ep_attempts
    key = None
    if settings.password:
        now = datetime.now(timezone.utc)
        key = attempt_key("password", request.app.state.ep_tenant_id, str(actor.id))
        # Asked before the current password is looked at, as for login.
        if await attempt_store.used_up(db, key, settings.password, now):
            raise HTTPException(429, "Too many failed attempts")
    user = (await db.execute(select(EpUser).where(EpUser.id == actor.id)
                             .with_for_update(of=EpUser).execution_options(populate_existing=True))).scalar_one()
    current, new = body.current_password.get_secret_value(), body.new_password.get_secret_value()
    if current == new:
        # Says nothing about whether the current password was right, so it is not a failed guess.
        raise HTTPException(400, "Invalid password change")
    if not await asyncio.to_thread(verify_password, current, user.password_hash):
        if key:
            await attempt_store.record_failure(db, "password", key, key, settings.password, now)
            await commit(db)
        raise HTTPException(settings.wrong_current_password_status, "Invalid password change")
    if key:
        await attempt_store.clear(db, key)
    user.password_hash = await asyncio.to_thread(hash_password, new)
    user.must_change_password = False
    user.failed_login_count = 0
    user.locked_until = None
    await commit(db)
    # Every token issued under the old password has just stopped working, the caller's included; hand back a new one.
    return PasswordChanged(**UserRead.model_validate(user).model_dump(),
                           access_token=issue_token(user.id, request.app.state.ep_secret, user.password_hash))
