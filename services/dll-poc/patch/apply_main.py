"""PoC-1 (D245), M2 entry point: apply one signed Recipe patch to the running system, from inside its backend container.

    docker compose ... exec backend python /dll/patch/apply_main.py /dll/work/<patch>.json

Not part of any system package; the measurement mounts services/dll-poc read-only at /dll (services/dll-poc/vm/dll.sh).
<patch>.json.sig is read next to the patch. What is trusted comes from the system itself, never from the command line:
the root key (LICENSE_ROOT_KEY_FILE), the system id (systemId of SYSTEM_MANIFEST_FILE, the one the module list names too),
the tenant (DEFAULT_TENANT_ID) and the database (DATABASE_URL, from its secret file as the backend reads it).

Prints one JSON line and exits 0 applied (or nothing to change), 2 rejected (nothing written; the reason says why),
3 busy (a form was locked past the timeout; nothing written), 1 anything else. The JSON never holds a secret value: only
form codes, the reason written for the person at the site, and timings in milliseconds.
"""
import asyncio
import json
import os
import sys
import time
from pathlib import Path
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parent))   # apply_patch.py next to this file
sys.path.insert(0, os.environ.get("BACKEND_DIR", "/system/backend"))


def emit(code, **fields):
    print(json.dumps(dict(fields, exit=code), ensure_ascii=False, sort_keys=True), flush=True)
    return code


async def main(argv):
    if len(argv) != 2 or not argv[1].endswith(".json"):
        return emit(1, status="usage", reason="用法：python apply_main.py <差異包>.json（<差異包>.json.sig 放在旁邊）")
    started = time.perf_counter()
    from app.secret_files import load_secret_files
    load_secret_files()
    from app.core import database
    from app.form_data.definition import Rejected
    from app.form_data.publish import Busy
    from apply_patch import apply_patch, verify

    patch_path = Path(argv[1])
    try:
        patch_bytes = patch_path.read_bytes()
        signature = Path(str(patch_path) + ".sig").read_text(encoding="ascii")
        root = Path(os.environ.get("LICENSE_ROOT_KEY_FILE", "/system/trust/root.pem")).read_text(encoding="utf-8")
        manifest = json.loads(Path(os.environ.get("SYSTEM_MANIFEST_FILE", "/system/manifest/system-manifest.json")).read_text(encoding="utf-8"))
        tenant = UUID(os.environ["DEFAULT_TENANT_ID"])
    except (OSError, ValueError, KeyError) as error:
        return emit(1, status="unreadable", reason=f"差異包、簽章、根金鑰、系統清單或租戶設定無法讀取（{type(error).__name__}）")
    try:
        patch = verify(patch_bytes, signature, root, manifest.get("systemId"))
    except Rejected as error:
        return emit(2, status="rejected", reason=str(error), ms={"total": round((time.perf_counter() - started) * 1000)})
    verified = time.perf_counter()
    await database.init_db()
    try:
        applied = time.perf_counter()
        result = await apply_patch(database.async_session_factory, tenant, patch)
        done = time.perf_counter()
    except Rejected as error:
        return emit(2, status="rejected", reason=str(error), ms={"total": round((time.perf_counter() - started) * 1000)})
    except Busy as error:
        return emit(3, status="busy", reason=str(error), ms={"total": round((time.perf_counter() - started) * 1000)})
    finally:
        await database.close_db()
    return emit(0, status="applied", published=result["published"], unchanged=result["unchanged"],
                ms={"verify": round((verified - started) * 1000), "apply": round((done - applied) * 1000),
                    "total": round((time.perf_counter() - started) * 1000)})


if __name__ == "__main__":
    try:
        sys.exit(asyncio.run(main(sys.argv)))
    except Exception as error:   # fail loud, but print no exception text: a database error can carry a connection string
        sys.exit(emit(1, status="error", reason=f"套用時發生未預期的錯誤（{type(error).__name__}），沒有確認寫入任何表單"))
