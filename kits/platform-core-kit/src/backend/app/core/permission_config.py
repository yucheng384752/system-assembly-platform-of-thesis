"""Deployed-instance endpoint permission overrides.

Lets a system-admin at a customer deployment restrict specific API paths to a role
without a code change: edit backend/app/config/endpoint_permissions.json (or point
ENDPOINT_PERMISSIONS_FILE at another path) and the next request picks it up — no
restart required.

Missing/malformed file never means "no restrictions": the last map that loaded
successfully stays in force, and if none ever loaded, get_permission_map() raises
PermissionConfigUnavailable so the middleware refuses requests (fail-closed). An
empty object ({}) is the explicit way to say "no extra restrictions".

Config shape: {"<path-prefix>": "<role>"}. "<role>" is either "system-admin"
(request.state.is_admin, set via ADMIN_API_KEYS) or a TenantUser.role value
(e.g. "manager"). The longest matching prefix wins.

Enforced by endpoint_permission_middleware.py. Read/write via
GET/PUT /api/admin/endpoint-permissions (routes_admin_permissions.py, system-admin only).
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path

logger = logging.getLogger(__name__)

_DEFAULT_PATH = Path(__file__).resolve().parents[1] / "config" / "endpoint_permissions.json"

# 尚未檢查過檔案時的 mtime 標記；None 保留給「檔案不存在」。
_UNCHECKED = object()

_cache: dict[str, str] | None = None
_cache_mtime: object = _UNCHECKED
_cache_path: Path | None = None


class PermissionConfigUnavailable(Exception):
    """設定檔讀不到或內容不合法，而且沒有先前成功載入的結果可以沿用。"""


def config_path() -> Path:
    override = os.environ.get("ENDPOINT_PERMISSIONS_FILE")
    return Path(override) if override else _DEFAULT_PATH


def _load(path: Path) -> dict[str, str]:
    """讀取並驗證設定檔；任何問題都拋出 ValueError 或 OSError，不回傳空的對照表。"""
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("config is not a JSON object")
    for prefix, role in raw.items():
        if not prefix or not isinstance(role, str) or not role.strip():
            raise ValueError(f"invalid entry for {prefix!r}: role must be a non-empty string")
    return dict(raw)


def get_permission_map() -> dict[str, str]:
    """Current path-prefix -> required-role map, reloaded whenever the file's mtime changes.

    載入失敗時沿用上一次成功載入的結果；從未成功載入過就拋出 PermissionConfigUnavailable。
    """
    global _cache, _cache_mtime, _cache_path
    path = config_path()
    try:
        mtime = path.stat().st_mtime
    except OSError:
        mtime = None
    if path != _cache_path:
        _cache = None
        _cache_mtime = _UNCHECKED
        _cache_path = path
    if mtime != _cache_mtime:
        # 檔案狀態有變才重讀，所以同一個壞檔只記錄一次，不會每個請求都寫日誌。
        _cache_mtime = mtime
        try:
            _cache = _load(path)
        except (OSError, ValueError) as exc:
            logger.error(
                "Endpoint permissions config (%s) could not be loaded: %s. %s",
                path,
                exc,
                "Keeping the last valid restrictions."
                if _cache is not None
                else "No valid config was ever loaded; requests are refused until it is restored.",
            )
    if _cache is None:
        raise PermissionConfigUnavailable(str(path))
    return _cache


def get_required_role(request_path: str) -> str | None:
    """Longest-prefix-matching required role for request_path, or None if unrestricted."""
    best_prefix = ""
    best_role: str | None = None
    for prefix, role in get_permission_map().items():
        if request_path.startswith(prefix) and len(prefix) > len(best_prefix):
            best_prefix = prefix
            best_role = role
    return best_role
