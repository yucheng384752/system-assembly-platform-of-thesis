"""EP4 integration: replace the outer user API-key gate with this callable.

Pass the original API-key middleware as machine_auth, and keep the original
endpoint_permission_middleware downstream. Do not register both user auth gates.
Call configure_entry_permission during startup, before accepting requests.

機器呼叫只認管理金鑰標頭（名稱取自 ADMIN_API_KEY_HEADER，預設 X-Admin-API-Key）。啟用本 Kit 後不再接受
tenant API key（X-API-Key）：只帶該標頭的請求沒有 Bearer token，一律回 401。
"""
import logging
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database
from app.models.ep_user import EpUser
from app.models.ep_role_entry_point import EpRoleEntryPoint
from app.models.ep_user_entry_point_override import EpUserEntryPointOverride
from .attempts import load_attempt_settings
from .directory import Directory
from .policy import builtin_admin, tenant_header_allowed
from .security import binding_matches, load_secret, token_claims

log = logging.getLogger(__name__)
SELF_ROUTES = {("GET", "/api/auth/me"), ("PATCH", "/api/auth/me"),
               ("POST", "/api/auth/change-password")}
DIRECTORY_ROUTES = {("GET", "/api/entry-points"), ("GET", "/api/entry-points/me")}


def configure_entry_permission(app, *, directory_path, default_tenant_id, machine_auth):
    """Fail startup on missing/short key, unreadable attempt settings, invalid tenant, directory or machine gate."""
    secret = load_secret()
    attempts = load_attempt_settings()
    UUID(str(default_tenant_id))
    directory = Directory.load(directory_path)
    if not callable(machine_auth):
        raise ValueError("Original machine API-key middleware is required")
    from .scopes import access_for  # imported here: it needs the platform's form data package, the pure checks above do not
    from app.core.config import get_settings  # 同上：平台設定要等前面的純檢查通過後才讀
    app.state.ep_secret = secret
    app.state.ep_attempts = attempts
    # The common data entry asks this for the caller's tenant and scopes (D209).
    app.state.form_access = access_for
    app.state.ep_tenant_id = str(default_tenant_id)
    app.state.ep_directory = directory
    app.state.ep_machine_auth = machine_auth
    # 標頭名稱與原本的閘門讀同一個設定；寫死的話，部署改名後機器呼叫會全部落到 Bearer 分支而被拒。
    app.state.ep_machine_header = get_settings().admin_api_key_header


def forbidden():
    return JSONResponse(status_code=403, content={"detail": "Forbidden"})


def check_tenant(request):
    allowed = tenant_header_allowed(request.headers.getlist("x-tenant-id"), request.app.state.ep_tenant_id)
    if not allowed:
        log.warning("Entry permission rejected a tenant header")
    return allowed


async def grants_for(db, actor):
    grants = dict((await db.execute(select(EpRoleEntryPoint.entry_point, EpRoleEntryPoint.allowed)
                                   .where(EpRoleEntryPoint.role_id == actor.role_id))).all())
    overrides = dict((await db.execute(select(EpUserEntryPointOverride.entry_point, EpUserEntryPointOverride.allowed)
                                      .where(EpUserEntryPointOverride.user_id == actor.id))).all())
    return grants, overrides


async def entry_permission_middleware(request: Request, call_next):
    directory = request.app.state.ep_directory
    path, method = request.url.path, request.method.upper()
    if not (path == "/api" or path.startswith("/api/")) or directory.is_public(method, path):
        return await call_next(request)

    # Machine credentials are validated by the original gate, never by presence alone.
    if request.headers.get(request.app.state.ep_machine_header) and not request.headers.get("Authorization"):
        request.state.is_admin = False
        async def machine_next(authenticated_request):
            if not getattr(authenticated_request.state, "is_admin", False):
                return JSONResponse(status_code=401, content={"detail": "Unauthorized"})
            if not check_tenant(authenticated_request):
                return forbidden()
            return await call_next(authenticated_request)
        return await request.app.state.ep_machine_auth(request, machine_next)

    authorization = request.headers.get("Authorization", "").split()
    claims = token_claims(authorization[1], request.app.state.ep_secret) if (
        len(authorization) == 2 and authorization[0].lower() == "bearer") else None
    if claims is None:
        return JSONResponse(status_code=401, content={"detail": "Unauthorized"})
    subject, binding = claims
    async with database.async_session_factory() as db:
        actor = await db.get(EpUser, subject)
        # A token issued under an earlier password is refused: changing or resetting the password ends old sessions.
        if actor is None or not actor.is_active or not binding_matches(binding, actor.password_hash, request.app.state.ep_secret):
            return JSONResponse(status_code=401, content={"detail": "Unauthorized"})
        if not check_tenant(request):
            return forbidden()
        request.state.actor_user_id = actor.id
        request.state.actor_role = actor.role.name
        request.state.is_admin = builtin_admin(actor.role.name, actor.role.is_builtin)
        request.state.auth_tenant_id = request.app.state.ep_tenant_id
        request.state.must_change_password = actor.must_change_password
        request.state.ep_actor = actor
        if actor.must_change_password and (method, path) not in {
            ("GET", "/api/auth/me"), ("POST", "/api/auth/change-password")
        }:
            return JSONResponse(status_code=403, content={"detail": "Password change required"})
        if (method, path) not in SELF_ROUTES | DIRECTORY_ROUTES:
            grants, overrides = await grants_for(db, actor)
            if not directory.matching(method, path):
                log.warning("Entry permission encountered an uncatalogued API route")
            if not directory.request_allowed(method, path, actor, grants, overrides):
                return forbidden()
    # No role promotion, no response rewriting: the old endpoint layer can veto.
    return await call_next(request)


async def current_actor(request: Request, db: AsyncSession = Depends(database.get_db)):
    actor_id = getattr(request.state, "actor_user_id", None)
    if not getattr(request.state, "ep_actor", None) or actor_id is None:
        raise HTTPException(401, "Unauthorized")
    actor = await db.get(EpUser, actor_id)
    if actor is None or not actor.is_active:
        raise HTTPException(401, "Unauthorized")
    return actor


async def changed_actor(actor=Depends(current_actor)):
    if actor.must_change_password:
        raise HTTPException(403, "Password change required")
    return actor


async def admin_actor(actor=Depends(changed_actor)):
    if not builtin_admin(actor.role.name, actor.role.is_builtin):
        raise HTTPException(403, "Forbidden")
    return actor


async def user_manager(request: Request, actor=Depends(changed_actor), db: AsyncSession = Depends(database.get_db)):
    entry = request.app.state.ep_directory.entries.get("entry_permission.user_manage")
    grants, overrides = await grants_for(db, actor)
    if entry is None or not request.app.state.ep_directory.entry_allowed(entry, actor, grants, overrides):
        raise HTTPException(403, "Forbidden")
    return actor


async def commit(db):
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "Conflicting record") from exc
