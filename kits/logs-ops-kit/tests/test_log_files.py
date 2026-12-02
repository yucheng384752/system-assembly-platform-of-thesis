"""logs-ops-kit: the system log files carried over from the source system.

A manager reads these files to find out why something failed, so three things must hold: only managers and
administrators get in, the files read are the ones the system actually writes, and a file name supplied by the caller can
never reach outside the log folder. No database is used.
"""
from __future__ import annotations

import json
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import routes_log_files as logs


def client(monkeypatch, folder, *, role=None, admin=False):
    monkeypatch.setattr(logs, "LOGS_DIR", folder)
    app = FastAPI()

    @app.middleware("http")
    async def identity(request, call_next):
        request.state.actor_role, request.state.is_admin = role, admin
        return await call_next(request)

    app.include_router(logs.router, prefix="/api/logs")
    return TestClient(app)


@pytest.fixture
def folder(tmp_path):
    lines = [{"timestamp": "2099-01-01T00:00:00", "level": "INFO", "message": "import started"},
             {"timestamp": "2099-01-01T00:00:01", "level": "ERROR", "message": "import failed for lot 9901011_01"}]
    (tmp_path / "app.log").write_text("\n".join(json.dumps(line) for line in lines) + "\n", encoding="utf-8")
    (tmp_path / "app.log.1").write_text("old\n", encoding="utf-8")
    return tmp_path


CALLS = [("get", "/api/logs/files"), ("get", "/api/logs/view/app"), ("get", "/api/logs/stats"),
         ("get", "/api/logs/search?query=failed"), ("get", "/api/logs/download/app"), ("delete", "/api/logs/cleanup")]


@pytest.mark.parametrize("method, url", CALLS)
def test_an_ordinary_user_is_refused_on_every_log_route(monkeypatch, folder, method, url):
    assert getattr(client(monkeypatch, folder, role="user"), method)(url).status_code == 403


@pytest.mark.parametrize("identity", [{"role": "manager"}, {"admin": True}])
def test_a_manager_or_an_administrator_can_list_and_read_the_files(monkeypatch, folder, identity):
    api = client(monkeypatch, folder, **identity)
    assert api.get("/api/logs/files").status_code == 200
    assert api.get("/api/logs/view/app").status_code == 200
    assert api.get("/api/logs/download/app").status_code == 200


def test_searching_finds_the_line_that_explains_the_failure(monkeypatch, folder):
    found = client(monkeypatch, folder, role="manager").get("/api/logs/search", params={"query": "9901011_01"})
    assert found.status_code == 200
    assert "import failed" in json.dumps(found.json())
    assert "import started" not in json.dumps(found.json())


@pytest.mark.parametrize("name", ["missing", "..%2F..%2Fetc%2Fpasswd", "app.log"])
def test_a_file_name_that_is_not_one_of_the_log_files_is_not_found(monkeypatch, folder, name):
    api = client(monkeypatch, folder, role="manager")
    assert api.get(f"/api/logs/view/{name}").status_code == 404
    assert api.get(f"/api/logs/download/{name}").status_code == 404


def test_the_folder_read_is_the_one_the_system_writes_to(monkeypatch, tmp_path):
    # The generated system writes its logs where LOG_DIR points. Reading any other folder would show an empty list.
    monkeypatch.setenv("LOG_DIR", str(tmp_path))
    import importlib
    reloaded = importlib.reload(logs)
    try:
        assert reloaded.LOGS_DIR == tmp_path
    finally:
        monkeypatch.delenv("LOG_DIR")
        importlib.reload(logs)


class SyncDb:
    """把同步的 SQLite 連線包成查詢函式用到的非同步介面。"""

    def __init__(self, connection):
        self.connection = connection

    async def execute(self, statement, params=None):
        return self.connection.execute(statement, params or {})


def test_the_action_filter_matches_the_typed_text_literally():
    # 意圖：action 是「部分比對」，使用者輸入的 % 與 _ 只能比對字面；否則輸入 % 就等於沒有篩選，
    # 輸入 a_b 會比對到不相干的動作名稱。
    import asyncio

    from sqlalchemy import create_engine, text

    from app.api import routes_logs

    tenant = "00000000-0000-0000-0000-000000000001"
    engine = create_engine("sqlite://")
    with engine.connect() as connection:
        connection.execute(text("CREATE TABLE system_logs (id INTEGER PRIMARY KEY, timestamp TEXT, log_type TEXT, level TEXT,"
                                " action TEXT, state TEXT, describe TEXT, metadata_json TEXT, tenant_id TEXT)"))
        for number, action in enumerate(["upload_file", "uploadXfile", "rate 50% reached", "login"]):
            connection.execute(text("INSERT INTO system_logs VALUES (:id, '2099-01-01', 'system', 'INFO', :action, '', '', '{}', :tenant)"),
                               {"id": number, "action": action, "tenant": tenant})

        def actions(term):
            found = asyncio.run(routes_logs.list_logs(SyncDb(connection), SimpleNamespace(id=tenant), log_type=None, level=None,
                                                      action=term, since=None, until=None, limit=50, offset=0))
            assert found["total"] == len(found["items"])
            return sorted(item["action"] for item in found["items"])

        assert actions("%") == ["rate 50% reached"]
        assert actions("upload_file") == ["upload_file"]
        assert actions("load") == ["uploadXfile", "upload_file"]  # 一般的部分比對不受影響
    engine.dispose()
