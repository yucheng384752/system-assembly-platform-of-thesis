"""Entry-layer decisions; a downstream endpoint gate may still deny."""

def allows(*, active, readonly, role_name, access, default_roles,
           override=None, role_grant=None):
    if not active or (readonly and access == "write"):
        return False
    if override is not None:
        return override is True
    if role_grant is not None:
        return role_grant is True
    return role_name in default_roles


def builtin_admin(role_name, is_builtin):
    return role_name == "admin" and is_builtin is True


def may_set_overrides(*, actor_admin, target_readonly):
    return actor_admin and not target_readonly


def tenant_header_allowed(values, default_tenant_id):
    """Reject empty, alternate and duplicate headers; never normalize client input."""
    return not values or (len(values) == 1 and values[0] == str(default_tenant_id))


def may_manage_role(*, actor_admin, target_role, target_reach=(), actor_reach=(),
                    target_scopes=(), actor_scopes=(), target_all_scopes=False, actor_all_scopes=False):
    """A user manager who is not the administrator never touches admin or manager, and never hands out or takes over
    an account that opens an entry point they cannot open themselves. Role names alone do not say that: a custom
    role can be granted more than manager has.

    The same holds for data scopes (D209): the account's scopes must be among the manager's, and an account not limited
    by scopes needs a manager who is not limited either. Otherwise the manager could make an account of another unit,
    set its password, sign in with it and read that unit's records. The scopes compared are every scope assigned to
    the roles, switched off or not, so switching a scope back on never hands the manager more than it had.
    """
    if actor_admin:
        return True
    if target_role in {"admin", "manager"} or not set(target_reach) <= set(actor_reach):
        return False
    if target_all_scopes:
        return actor_all_scopes
    return actor_all_scopes or set(target_scopes) <= set(actor_scopes)
