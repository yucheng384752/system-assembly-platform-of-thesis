"""Settings for failed-attempt throttling and account lockout; no third-party imports.

With nothing set the Kit behaves as it did before these settings existed: no throttling, a wrong current password
answers 400, and five failed logins lock the account for 15 minutes. A site that needs another behaviour sets the
variables below; a value that cannot be read stops startup instead of being replaced by a guess.
"""
import hashlib
import json
import os
from dataclasses import dataclass
from datetime import timedelta

PREFIX = "ENTRY_PERMISSION_"
MAX_WINDOW_SECONDS = 86400
MAX_FAILURES = 1000


@dataclass(frozen=True)
class Throttle:
    """At most max_failures failures per key inside the sliding window; the next attempt is refused before it is checked."""
    window: timedelta
    max_failures: int


@dataclass(frozen=True)
class AttemptSettings:
    login: Throttle | None = None
    login_by_address: bool = False
    login_counts_unknown_accounts: bool = False
    password: Throttle | None = None
    wrong_current_password_status: int = 400
    account_lockout: bool = True


def _switch(environ, name, default=None):
    value = environ.get(PREFIX + name) or ""
    if value == "" and default is not None:
        return default
    if value not in ("on", "off"):
        raise ValueError(f"{PREFIX}{name} must be on or off")
    return value == "on"


def _whole(environ, name, maximum, required):
    value = environ.get(PREFIX + name) or ""
    if value == "" and not required:
        return None
    if not (value.isascii() and value.isdigit() and 1 <= int(value) <= maximum):
        raise ValueError(f"{PREFIX}{name} must be a whole number from 1 to {maximum}")
    return int(value)


def _throttle(environ, name):
    """A value that is given is checked even while its throttle is off: a typing mistake must not wait unseen for
    the day someone switches the throttle on."""
    on = _switch(environ, name, default=False)
    window = _whole(environ, name + "_WINDOW_SECONDS", MAX_WINDOW_SECONDS, required=on)
    limit = _whole(environ, name + "_MAX_FAILURES", MAX_FAILURES, required=on)
    return Throttle(window=timedelta(seconds=window), max_failures=limit) if on else None


def load_attempt_settings(environ=None):
    """An empty value counts as not set. A throttle that is switched on must be given its window and limit, and the
    login throttle its two choices: there is no default worth guessing for a security limit."""
    environ = os.environ if environ is None else environ
    login = _throttle(environ, "LOGIN_THROTTLE")
    status = environ.get(PREFIX + "WRONG_CURRENT_PASSWORD_STATUS") or "400"
    if status not in ("400", "401"):
        raise ValueError(f"{PREFIX}WRONG_CURRENT_PASSWORD_STATUS must be 400 or 401")
    lockout = _switch(environ, "ACCOUNT_LOCKOUT", default=True)
    if not lockout and login is None:
        # Password guessing would then be free (user decision 2026-11-17). The installer refuses the same set.
        raise ValueError(f"{PREFIX}ACCOUNT_LOCKOUT may be off only while {PREFIX}LOGIN_THROTTLE is on")
    return AttemptSettings(
        login=login,
        login_by_address=_switch(environ, "LOGIN_THROTTLE_BY_ADDRESS", default=None if login else False) and login is not None,
        login_counts_unknown_accounts=_switch(environ, "LOGIN_THROTTLE_UNKNOWN_ACCOUNTS",
                                              default=None if login else False) and login is not None,
        password=_throttle(environ, "PASSWORD_THROTTLE"),
        wrong_current_password_status=int(status),
        account_lockout=lockout)


def attempt_key(kind, tenant_id, subject, address=""):
    """One fixed-length key per (kind, tenant, subject, address). The parts are encoded as a list first, so no choice
    of user name can make two different combinations share a key."""
    return hashlib.sha256(json.dumps([kind, str(tenant_id), subject, address]).encode("utf-8")).hexdigest()


def lock_id(key):
    """The key as the signed 64-bit number PostgreSQL advisory locks take."""
    return int.from_bytes(bytes.fromhex(key[:16]), "big", signed=True)
