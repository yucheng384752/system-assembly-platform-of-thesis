"""端點權限設定檔讀不到或內容不合法時，限制不可默默消失（補掃第 3 項）。

管理者用 endpoint_permissions.json 把某些路徑限定給特定角色。手改時多打一個逗號、或檔案被移走，
原本的做法是當成「沒有任何限制」並放行，等於存取控制靜默失效。這裡檢查的是：壞掉時沿用上一次
成功載入的限制；從來沒有成功載入過就拒絕請求；只有明確寫成空物件才代表沒有限制。
"""
import asyncio
import json
import logging
import os
from types import SimpleNamespace

import pytest

from app.api import routes_admin_permissions
from app.core import permission_config
from app.core.endpoint_permission_middleware import endpoint_permission_middleware


@pytest.fixture
def config(tmp_path, monkeypatch):
    path = tmp_path / "endpoint_permissions.json"
    monkeypatch.setenv("ENDPOINT_PERMISSIONS_FILE", str(path))
    monkeypatch.setattr(permission_config, "_cache", None)
    monkeypatch.setattr(permission_config, "_cache_mtime", permission_config._UNCHECKED)
    monkeypatch.setattr(permission_config, "_cache_path", None)
    monkeypatch.setattr(permission_config, "_failure_logged", None)
    ticks = iter(range(1_000_000_000, 2_000_000_000, 10))

    def write(text):
        path.write_text(text, encoding="utf-8")
        stamp = next(ticks)  # 每次寫入都給不同的 mtime，不靠檔案系統的時間解析度
        os.utime(path, (stamp, stamp))

    return SimpleNamespace(path=path, write=write)


def request(path, role=None, is_admin=False):
    return SimpleNamespace(url=SimpleNamespace(path=path), state=SimpleNamespace(actor_role=role, is_admin=is_admin))


def call(req):
    """回傳 (狀態碼, 內容)；有走到端點時狀態碼是 200。"""
    async def endpoint(_):
        return SimpleNamespace(status_code=200, body=b"{}")

    response = asyncio.run(endpoint_permission_middleware(req, endpoint))
    return response.status_code, json.loads(response.body)


def test_a_valid_config_restricts_the_path_to_the_role(config):
    config.write('{"/api/edit": "manager"}')
    assert call(request("/api/edit/1", role="operator"))[0] == 403
    assert call(request("/api/edit/1", role="manager"))[0] == 200
    assert call(request("/api/other", role="operator"))[0] == 200


def test_a_typing_mistake_keeps_the_last_valid_restrictions_and_is_logged(config, caplog):
    config.write('{"/api/edit": "manager"}')
    assert call(request("/api/edit/1", role="operator"))[0] == 403
    config.write('{"/api/edit": "manager",}')
    with caplog.at_level(logging.ERROR, logger=permission_config.__name__):
        assert call(request("/api/edit/1", role="operator"))[0] == 403
        assert call(request("/api/edit/1", role="operator"))[0] == 403
    errors = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert len(errors) == 1 and "Keeping the last valid restrictions" in errors[0].getMessage()  # 同一個壞檔只記一次


def test_a_removed_file_keeps_the_last_valid_restrictions(config):
    config.write('{"/api/edit": "manager"}')
    assert call(request("/api/edit/1", role="operator"))[0] == 403
    config.path.unlink()
    assert call(request("/api/edit/1", role="operator"))[0] == 403


@pytest.mark.parametrize("content", [None, '{"/api/edit": "manager",}', '["/api/edit"]', '{"/api/edit": ""}',
                                     '{"/api/edit": ["manager"]}'])
def test_without_any_valid_config_requests_are_refused_with_a_reason(config, content, caplog):
    if content is not None:
        config.write(content)
    with caplog.at_level(logging.ERROR, logger=permission_config.__name__):
        status, body = call(request("/api/edit/1", role="manager"))
    assert status == 503 and "Endpoint permission configuration is unavailable" in body["detail"]
    assert any("requests are refused" in r.getMessage() for r in caplog.records)
    # system-admin 本來就不受任何限制約束，放行才有辦法修復
    assert call(request("/api/edit/1", is_admin=True))[0] == 200


def test_an_empty_object_is_the_explicit_way_to_have_no_restrictions(config):
    config.write("{}")
    assert call(request("/api/edit/1", role="operator"))[0] == 200


def test_a_repaired_file_takes_effect_on_the_next_request(config):
    config.write("not json")
    assert call(request("/api/edit/1", role="operator"))[0] == 503
    config.write('{"/api/edit": "manager"}')
    assert call(request("/api/edit/1", role="operator"))[0] == 403
    assert call(request("/api/edit/1", role="manager"))[0] == 200


def test_a_file_that_could_not_be_read_is_tried_again_without_being_touched(config, monkeypatch, caplog):
    # 檔案在、內容也對，只是當下讀不到（權限、暫時性的讀取錯誤）。修好之後檔案的 mtime 不會變，
    # 所以不能因為「這個 mtime 看過了」就不再讀：否則限制要等有人再改一次檔案或重啟才會生效。
    config.write('{"/api/edit": "manager"}')
    real_load = permission_config._load

    def unreadable(path):
        raise PermissionError("permission denied")

    monkeypatch.setattr(permission_config, "_load", unreadable)
    with caplog.at_level(logging.ERROR, logger=permission_config.__name__):
        assert call(request("/api/edit/1", role="operator"))[0] == 503
        assert call(request("/api/edit/1", role="operator"))[0] == 503
    assert len([r for r in caplog.records if r.levelno == logging.ERROR]) == 1  # 每個請求都重試，但同樣的失敗只記一次
    monkeypatch.setattr(permission_config, "_load", real_load)  # 權限修好了，檔案沒有被動過
    assert call(request("/api/edit/1", role="operator"))[0] == 403
    assert call(request("/api/edit/1", role="manager"))[0] == 200


def test_the_admin_route_reports_an_unusable_config_instead_of_no_restrictions(config):
    admin = request("/api/admin/endpoint-permissions", is_admin=True)
    with pytest.raises(routes_admin_permissions.HTTPException) as refused:
        asyncio.run(routes_admin_permissions.get_endpoint_permissions(admin))
    assert refused.value.status_code == 503 and str(config.path) in refused.value.detail
    saved = asyncio.run(routes_admin_permissions.put_endpoint_permissions(admin, {"/api/edit": "manager"}))
    assert saved["permissions"] == {"/api/edit": "manager"}
    assert asyncio.run(routes_admin_permissions.get_endpoint_permissions(admin))["permissions"] == {"/api/edit": "manager"}
