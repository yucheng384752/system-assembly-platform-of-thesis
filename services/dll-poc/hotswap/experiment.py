"""PoC-3 (D245): why a Kit is not swapped inside the running backend. A standalone experiment, never part of a product path.

Each case does the in-process thing a "hot" swap would need, on a real assembled backend (the formal assembly, untouched),
and records what goes wrong. Nothing here is a fix: the result is the negative evidence for docs/dll-adaptation.md, which
chooses a cold swap (restart the backend) instead.

    PREVIEW_PYTHON=<python> node services/package/assemble-system.mjs <dir> --recipe <recipe>
    <python> -B services/dll-poc/hotswap/experiment.py <dir> [--json <result file>]

The python needs the packages pinned in services/preview/requirements.txt (asyncpg is not needed; no database is used).
Every case reports "observed": the failure mode it looks for, as seen or not seen, so a result that no longer holds is visible.
"""
import argparse
import asyncio
import gc
import importlib
import json
import os
import sys
import tempfile
import threading
import warnings
import weakref
from pathlib import Path

ENV = {"DATABASE_URL": "postgresql+asyncpg://poc:poc@127.0.0.1:1/poc", "SECRET_KEY": "poc-only-secret-key-0123456789abcdef",
       "ENTRY_PERMISSION_JWT_SECRET": "poc-only-jwt-secret-0123456789abcdef", "DEFAULT_TENANT_ID": "00000000-0000-0000-0000-000000000001"}


def write(folder, name, text):
    path = Path(folder) / name
    path.write_text(text, encoding="utf-8")
    importlib.invalidate_caches()
    return path


def orm_reload(scratch):
    """importlib.reload of a module holding an ORM model on the platform's Base (what swapping a Kit's models needs)."""
    import app.models  # noqa: F401  every table of the system, as at start
    from app.core.database import Base
    from sqlalchemy.orm import configure_mappers

    folder = Path(scratch) / "models"
    folder.mkdir()
    app_models = sys.modules["app.models"]
    app_models.__path__.append(str(folder))
    model = 'from sqlalchemy import Column, Integer, String\nfrom app.core.database import Base\n\n' \
            'class PocHot(Base):\n    __tablename__ = "poc_hot"\n{args}    id = Column(Integer, primary_key=True)\n{extra}'
    write(folder, "poc_hot.py", model.format(args="", extra=""))
    first = importlib.import_module("app.models.poc_hot")
    old_class, old_instance = first.PocHot, first.PocHot(id=1)
    write(folder, "poc_hot.py", model.format(args="", extra="    note = Column(String)\n"))
    try:
        importlib.reload(first)
        plain = {"observed": False, "detail": "reload succeeded"}
    except Exception as error:
        plain = {"observed": True, "detail": f"{type(error).__name__}: {str(error).splitlines()[0]}"}

    # The usual work-around, extend_existing: the reload passes, but now two classes map one table.
    write(folder, "poc_hot.py", model.format(args='    __table_args__ = {"extend_existing": True}\n', extra="    note = Column(String)\n"))
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        importlib.reload(first)
    new_class = first.PocHot
    write(folder, "poc_hot_user.py", 'from sqlalchemy import Column, ForeignKey, Integer\nfrom sqlalchemy.orm import relationship\n'
          'from app.core.database import Base\n\nclass PocHotUser(Base):\n    __tablename__ = "poc_hot_user"\n'
          '    id = Column(Integer, primary_key=True)\n    hot_id = Column(ForeignKey("poc_hot.id"))\n    hot = relationship("PocHot")\n')
    importlib.import_module("app.models.poc_hot_user")
    try:
        configure_mappers()
        relation = {"observed": False, "detail": "mappers configured"}
    except Exception as error:
        relation = {"observed": True, "detail": f"{type(error).__name__}: {str(error).splitlines()[0][:200]}"}
    finally:
        # Leave the process usable for the other cases.
        for name in ("app.models.poc_hot_user", "app.models.poc_hot"):
            sys.modules.pop(name, None)
        app_models.__path__.remove(str(folder))
    return {
        "reload of a module with a declarative model": plain,
        "with extend_existing: the class has two identities (old objects are not instances of the new class)": {
            "observed": old_class is not new_class and not isinstance(old_instance, new_class),
            "detail": f"old is new: {old_class is new_class}; isinstance(old object, new class): {isinstance(old_instance, new_class)}; "
                      f"warnings: {'; '.join(sorted({str(w.message).splitlines()[0][:120] for w in caught})) or 'none'}"},
        "with extend_existing: a relationship by class name no longer resolves": relation,
        "note": "Base.metadata keeps poc_hot after this case; the process is not restarted, which is the point.",
    }


def routes_after_start(scratch, system):
    """include_router and add_middleware after the application served its first request, against the on-site self-check (D182)
    and the permission directory, both of which the real backend reads once at start."""
    from fastapi import APIRouter
    from fastapi.testclient import TestClient

    import app.main as main
    from app import selfcheck
    from app.entry_permission.directory import Directory

    manifest = json.loads((system / "system-manifest.json").read_text(encoding="utf-8"))
    contracts, _ = selfcheck.read_contracts(manifest, system / "kits")
    directory = Directory(json.loads((system / "permissions/entry_points.json").read_text(encoding="utf-8")))

    async def route_findings():
        return selfcheck.routes_consistency(contracts, directory, selfcheck.application_routes(main.app),
                                            selfcheck.owners_of(manifest), selfcheck.middleware_routes())

    state = selfcheck.SelfCheck(route_findings, path=str(Path(scratch) / "selfcheck.json"))
    at_start = asyncio.run(state.run())["status"]
    # No lifespan (there is no database), so the request itself fails inside; it still builds the middleware stack, which is
    # what "the application has started" means to Starlette.
    client = TestClient(main.app, raise_server_exceptions=False)
    client.get("/healthz")

    try:
        main.app.add_middleware(type("PocMiddleware", (), {"__init__": lambda self, app: None}))
        middleware = {"observed": False, "detail": "middleware added"}
    except RuntimeError as error:
        middleware = {"observed": True, "detail": f"RuntimeError: {error}"}

    router = APIRouter()

    @router.get("/ping")
    async def ping():
        return {"hot": True}

    before = len(main.app.routes)
    main.app.include_router(router, prefix="/api/hot")
    added = len(main.app.routes) - before
    cached = asyncio.run(state.current())["status"]
    fresh = asyncio.run(route_findings())
    hot = [item["reason"] for item in fresh if "/api/hot" in item["reason"]]

    # Taking the route out again: there is no public API; the list can be edited, but the endpoint stays alive while anything
    # (a request in flight, a closure, another module) still refers to it.
    endpoint = weakref.ref(ping)
    main.app.router.routes[:] = [r for r in main.app.router.routes if not getattr(r, "path", "").startswith("/api/hot")]
    del router
    holder = ping   # stands in for a request in flight or another module that imported the function
    del ping
    gc.collect()
    alive = endpoint() is not None
    del holder
    return {
        "add_middleware after the first request (a new Kit's own middleware cannot be added)": middleware,
        "include_router after start is accepted (the route is served)": {"observed": added == 1, "detail": f"routes added: {added}"},
        "the self-check result stays 'passed' (a passed result is never re-checked)": {
            "observed": at_start == "passed" and cached == "passed" and bool(hot),
            "detail": f"at start: {at_start}; cached after the hot route: {cached}; a fresh check finds: {hot}"},
        "the permission directory loaded at start does not know the hot route": {
            "observed": not directory.matching("GET", "/api/hot/ping"),
            "detail": f"Directory.matching('GET', '/api/hot/ping') = {directory.matching('GET', '/api/hot/ping')}"},
        "removing a route leaves its endpoint alive while anything refers to it": {"observed": alive, "detail": f"endpoint alive after removal: {alive}"},
    }


def module_state(scratch):
    """Module-level state a Kit keeps (a background thread, as logs-ops-kit's heartbeat) and names other modules imported.

    version() returns a literal so the code itself differs between the versions: a function that only reads a module global
    would see the reloaded value, because reload re-runs the module in the same namespace (observed in the first run)."""
    folder = Path(scratch) / "state"
    folder.mkdir()
    sys.path.insert(0, str(folder))
    worker = 'import threading, time\nVERSION = {v}\nSTOP = threading.Event()\n\ndef version():\n    return {v}\n\n' \
             'def _beat():\n    while not STOP.wait(0.01):\n        pass\n\n' \
             'threading.Thread(target=_beat, name="poc-beat-{v}", daemon=True).start()\n'
    try:
        write(folder, "poc_kit.py", worker.format(v=1))
        write(folder, "poc_user.py", "from poc_kit import version\n")
        kit = importlib.import_module("poc_kit")
        user = importlib.import_module("poc_user")
        old_stop = kit.STOP
        write(folder, "poc_kit.py", worker.format(v=2))
        importlib.reload(kit)
        threads = sorted(t.name for t in threading.enumerate() if t.name.startswith("poc-beat-"))
        result = {
            "a background thread of the old version keeps running after reload": {
                "observed": threads == ["poc-beat-1", "poc-beat-2"], "detail": f"threads: {threads}"},
            "a name imported by another module still points to the old code (mixed versions)": {
                "observed": user.version() == 1 and kit.version() == 2, "detail": f"importer sees {user.version()}, module says {kit.version()}"},
        }
        old_stop.set()
        kit.STOP.set()
        return result
    finally:
        sys.path.remove(str(folder))
        for name in ("poc_kit", "poc_user"):
            sys.modules.pop(name, None)


def main():
    parser = argparse.ArgumentParser(description="PoC-3: in-process hot swap failure modes on an assembled backend")
    parser.add_argument("system", help="a directory made by services/package/assemble-system.mjs")
    parser.add_argument("--json", help="also write the result to this file")
    options = parser.parse_args()
    system = Path(options.system).resolve()
    for key, value in ENV.items():
        os.environ.setdefault(key, value)
    os.chdir(system / "backend")
    sys.path.insert(0, str(system / "backend"))
    import fastapi
    import sqlalchemy
    import starlette
    result = {"versions": {"python": sys.version.split()[0], "fastapi": fastapi.__version__, "starlette": starlette.__version__,
                           "sqlalchemy": sqlalchemy.__version__}}
    with tempfile.TemporaryDirectory(prefix="dll-hotswap-") as scratch:
        result["orm"] = orm_reload(scratch)
        result["routes"] = routes_after_start(scratch, system)
        result["state"] = module_state(scratch)
    text = json.dumps(result, ensure_ascii=False, indent=2)
    print(text)
    if options.json:
        Path(options.json).write_text(text + "\n", encoding="utf-8")
    expected = [case["observed"] for group in ("orm", "routes", "state") for name, case in result[group].items() if name != "note"]
    print(f"\nfailure modes observed: {sum(expected)} of {len(expected)}")
    return 0 if all(expected) else 1


if __name__ == "__main__":
    sys.exit(main())
