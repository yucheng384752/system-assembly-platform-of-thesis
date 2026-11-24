"""Who may see which records: the caller's tenant and scopes, as the common data entry needs them (D209, 3.4).

configure_entry_permission installs `access_for` as the resolver of app.form_data.access, so the Kits that serve form
records never import this Kit.
"""
from uuid import UUID

from sqlalchemy import select

from app.form_data.access import NoAccess
from app.form_data.entry import Access
from app.models.ep_role import EpRole
from app.models.ep_scope import EpRoleScope, EpScope, TenantApiKeyScope

DEFAULT_SCOPE = "default"


async def active_scopes(db):
    return frozenset((await db.scalars(select(EpScope.code).where(EpScope.is_active.is_(True)))).all())


async def role_access(db, tenant_id, role):
    """A role with all scopes holds every active scope, so the rule for a new record is the same for everyone
    (contract section 9, point 3). Otherwise the role's own scopes that are still active."""
    tenant = UUID(str(tenant_id))
    if role.all_scopes:
        return Access(tenant, await active_scopes(db), True)
    granted = (await db.scalars(select(EpRoleScope.scope_code).join(EpScope, EpScope.code == EpRoleScope.scope_code)
                                .where(EpRoleScope.role_id == role.id, EpScope.is_active.is_(True)))).all()
    return Access(tenant, frozenset(granted), False)


async def key_access(db, tenant_id, api_key_id):
    """A machine key reads and writes like a person, within the scopes given to it; a key with none is refused."""
    granted = (await db.scalars(select(TenantApiKeyScope.scope_code).join(EpScope, EpScope.code == TenantApiKeyScope.scope_code)
                                .where(TenantApiKeyScope.api_key_id == api_key_id, EpScope.is_active.is_(True)))).all()
    if not granted:
        raise NoAccess("這把機器金鑰沒有任何資料範圍，不能讀寫表單紀錄")
    return Access(UUID(str(tenant_id)), frozenset(granted), False)


async def access_for(request, db):
    """The Access of the caller of this request, from what the entry middleware left on it.

    A signed-in user: the role's scopes. A machine key: the key's scopes, found by request.state.api_key_id. Anything
    else is refused: there is no access without a known caller (D209, the addition at the end of section 8).
    """
    tenant = getattr(request.state, "auth_tenant_id", None)
    actor = getattr(request.state, "ep_actor", None)
    if tenant is None:
        raise NoAccess("無法確認呼叫者")
    if actor is not None:
        role = await db.get(EpRole, actor.role_id)
        if role is None:
            raise NoAccess("無法確認呼叫者")
        return await role_access(db, tenant, role)
    if getattr(request.state, "is_admin", False):
        key = getattr(request.state, "api_key_id", None)
        if key is None:
            raise NoAccess("無法確認是哪一把機器金鑰，不能讀寫表單紀錄")
        return await key_access(db, tenant, key)
    raise NoAccess("無法確認呼叫者")
