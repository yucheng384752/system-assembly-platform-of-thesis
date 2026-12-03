"""PoC-2 (D245): load Kit modules at backend start from the signed module list, and refuse what does not fit.

Isolated from the formal assembly: no template under services/package imports this file. The PoC assembly variant
(services/dll-poc/module/assemble-modular.mjs) copies it into a system's backend as app/module_loader.py.

Order (docs/dll-adaptation.md section 3.3). Every check runs before any module code is imported, except the last:
  signature     the list is signed by the trusted root key (RSA-PSS-SHA256, as licenses), as exact bytes; otherwise no module is loaded
  system        the list names this system
  integrity     every file of the module has the hash the list records; no file more, none missing
  contract      module.json is well formed and names the kit and version the list names
  platform-api  same major version; the module needs no newer minor version than the platform has
  dependency    every capability the module consumes is provided by the base system or another accepted module
  schema        the database revision of the module's branch is one the module knows (never a downgrade)
  shadow        no module file has the name of a module the base system (or another module) already has
  route         the routes the module serves are exactly the ones its entry points declare, WebSocket and mounted routes
                included, and none of them is already served by the base system or another module (checked on a scratch
                router before anything is added to the application)

Before any of them, when the caller names a state file: replay. The system remembers the sequence and hash of the list it
last accepted; an older signed list is refused unless it is the one accepted just before (one step back, for rollback),
and a list that has disappeared after one was accepted is a refusal, not a quiet start without modules.

A refused module is never imported, so none of its code runs. Every refusal is reported with the module and the reason in
business language; nothing is skipped silently.
"""
import base64
import hashlib
import importlib
import importlib.util
import json
import re
import sys
from pathlib import Path

PLATFORM_API = (1, 0)   # what this base system offers to modules (section 3.2)
LOCK = "modules.lock.json"
SIGNATURE = "modules.lock.sig"
HTTP_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
ALLOWED_PACKAGES = ("app.api", "app.core", "app.services", "app.models", "app.schemas")

REASONS = {
    "signature": "模組清單的簽章不符，所有模組都沒有載入",
    "system": "模組清單不是發給這套系統的，所有模組都沒有載入",
    "list": "模組清單格式不正確，所有模組都沒有載入",
    "list-missing": "模組清單不見了，所有模組都沒有載入",
    "replay": "模組清單不是本系統可以接受的版本，所有模組都沒有載入",
    "integrity": "模組的檔案與簽章清單不符",
    "contract": "模組的載入契約不正確",
    "platform-api": "模組需要的平台版本與本系統不相容",
    "dependency": "模組依賴的功能沒有任何已載入的部分提供",
    "schema": "模組與資料庫的結構版本不相容",
    "shadow": "模組含有與平台同名的程式，不可覆蓋平台",
    "route": "模組實際提供的路由與它宣告的入口不一致",
    "import": "模組的程式無法載入",
}


def refusal(kit, version, code, detail):
    return {"kit": kit, "version": version, "code": code, "reason": f"{REASONS[code]}：{detail}" if detail else REASONS[code]}


def _sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_signature(lock_bytes, signature_text, root_public_key_pem):
    """True only for a valid signature of exactly these bytes by the root key, in the root key's own algorithm: RSA of at
    least 2048 bits, RSA-PSS-SHA256 with a 32-byte salt, as platform-core-kit license.py verifies licenses (D130)."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    try:
        key = serialization.load_pem_public_key(root_public_key_pem.encode("utf-8"))
        if not isinstance(key, rsa.RSAPublicKey) or key.key_size < 2048:
            return False
        key.verify(base64.b64decode(signature_text.strip(), validate=True), lock_bytes,
                   padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=32), hashes.SHA256())
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


def _files_on_disk(root):
    """module-relative path -> Path, every regular file. A link is refused, never followed.

    Byte-code caches are files like any other: Python runs a __pycache__/*.pyc in place of the signed source when its
    header matches, so one that the list does not record is an extra file and the module is refused."""
    found = {}
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root).as_posix()
        if path.is_symlink():
            found[relative] = None
        elif path.is_file():
            found[relative] = path
    return found


def _integrity(root, listed):
    if not root.is_dir():
        return "模組目錄不存在"
    on_disk = _files_on_disk(root)
    expected = {item["path"]: item["sha256"] for item in listed}
    problems = [f"{name} 是連結" for name, path in on_disk.items() if path is None]
    problems += [f"多出 {name}" for name in sorted(set(on_disk) - set(expected))]
    problems += [f"缺少 {name}" for name in sorted(set(expected) - set(on_disk))]
    problems += [f"{name} 內容被改過" for name in sorted(set(expected) & set(on_disk))
                 if on_disk[name] is not None and _sha256(on_disk[name]) != expected[name]]
    return "、".join(problems)


def _contract(document, kit, version):
    if not isinstance(document, dict) or document.get("format") != "composer-kit-module" or document.get("formatVersion") != 1:
        return "不是第 1 版的模組載入契約"
    if document.get("kit") != kit or document.get("version") != version:
        return f"契約寫的是 {document.get('kit')}@{document.get('version')}，清單寫的是 {kit}@{version}"
    if not isinstance(document.get("routers"), list) or not document["routers"]:
        return "至少要有一個路由進入點"
    for router in document["routers"]:
        if not isinstance(router, dict) or not re.fullmatch(r"app\.api\.routes_[a-z0-9_]+", str(router.get("module"))):
            return "路由進入點必須是 app.api.routes_ 開頭的模組"
        if not isinstance(router.get("prefix"), str) or not isinstance(router.get("tenantScoped"), bool):
            return "路由進入點缺少前綴或租戶範圍"
    api = document.get("platformApi")
    if not isinstance(api, dict) or not all(_is_int(api.get(k)) for k in ("major", "minor")):
        return "缺少平台 API 版本"
    # Everything the loader reads later is checked here, so a malformed field refuses this module instead of stopping the start.
    for field in ("provides", "consumes"):
        items = document.get(field, [])
        if not isinstance(items, list) or not all(isinstance(item, dict) and isinstance(item.get("capability"), str)
                                                  and _is_int(item.get("major")) for item in items):
            return f"{field} 的每一項都要有功能名稱與主版本"
    entries = document.get("entryPoints", [])
    if not isinstance(entries, list) or not all(
            isinstance(entry, dict) and isinstance(entry.get("key"), str) and isinstance(entry.get("routes"), list)
            and all(isinstance(route, dict) and isinstance(route.get("method"), str) and isinstance(route.get("path"), str)
                    for route in entry["routes"]) for entry in entries):
        return "入口的每一項都要有代號，以及寫明方法與路徑的路由"
    # The permission directory and the self-check know HTTP routes only, so nothing else can be declared (a WebSocket).
    if any(route["method"] not in HTTP_METHODS for entry in entries for route in entry["routes"]):
        return "入口的路由只能是 HTTP 方法（" + "、".join(HTTP_METHODS) + "）"
    schema = document.get("schema")
    if schema is not None and not (isinstance(schema, dict) and isinstance(schema.get("branch"), str)
                                   and isinstance(schema.get("revisions"), list)
                                   and all(isinstance(revision, str) for revision in schema["revisions"])):
        return "資料庫結構的宣告格式不正確"
    return ""


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _providers_first(items):
    """The same items with every module after the ones whose capabilities it consumes, otherwise in list order: a module
    may import the code of its provider, so the result must not depend on the order of the list. A cycle keeps list order."""
    ordered, left = [], list(items)
    while left:
        later = lambda item: {p["capability"] for other in left if other is not item for p in other[3].get("provides", [])}
        pick = next((item for item in left if not later(item) & {c["capability"] for c in item[3].get("consumes", [])}), left[0])
        left.remove(pick)
        ordered.append(pick)
    return ordered


def _module_names(root):
    """Python module names a module adds, from src/app/<package>/<name>.py."""
    names = []
    for path in sorted((root / "src").rglob("*.py")):
        names.append(".".join(path.relative_to(root / "src").with_suffix("").parts))
    return names


def _exists_in_base(name):
    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ValueError):
        return False


def _route_keys(routes):
    """One key per method and path. A route without methods (a WebSocket, a mounted application) is a key too, so it
    cannot be served without being seen: WEBSOCKET <path>, or the kind of route in capitals."""
    keys = set()
    for route in routes:
        path = re.sub(r"{[^}]+}", "{}", getattr(route, "path", ""))
        methods = getattr(route, "methods", None)
        if not methods:
            kind = type(route).__name__
            keys.add(f"{'WEBSOCKET' if 'WebSocket' in kind else kind.upper()} {path}")
        for method in sorted(methods or ()):
            if method != "HEAD":
                keys.add(f"{method} {path}")
    return keys


def _read_state(path):
    """The record of the list last accepted, or None when there is none yet. ValueError when it is not what this writes."""
    if not path.exists():
        return None
    state = json.loads(path.read_text(encoding="utf-8"))
    def point(value):
        return isinstance(value, dict) and _is_int(value.get("sequence")) and isinstance(value.get("sha256"), str)
    if not point(state) or "previous" not in state or not (state["previous"] is None or point(state["previous"])):
        raise ValueError("state")
    return state


def _write_state(path, state):
    temporary = path.with_name("." + path.name + ".tmp")
    temporary.write_text(json.dumps(state, indent=2), encoding="utf-8")
    temporary.replace(path)


def _replay(state, sequence, digest):
    """(problem, state to keep). Newer than the last accepted list: accepted, and the last one becomes the one step back.
    The same list: accepted. Older: only the one step back, which then has no step back of its own."""
    if state is None:
        return "", {"sequence": sequence, "sha256": digest, "previous": None}
    if sequence > state["sequence"]:
        return "", {"sequence": sequence, "sha256": digest, "previous": {"sequence": state["sequence"], "sha256": state["sha256"]}}
    if sequence == state["sequence"]:
        return ("" if digest == state["sha256"] else f"序號 {sequence} 的清單內容與本系統載入過的同序號清單不同"), state
    if state["previous"] == {"sequence": sequence, "sha256": digest}:
        return "", {"sequence": sequence, "sha256": digest, "previous": None}
    return f"清單是序號 {sequence}，本系統載入過序號 {state['sequence']}；只能回復到上一次載入的那一份", state


def _declared_keys(document):
    return {f"{route['method']} {re.sub(r'{[^}]+}', '{}', route['path'])}"
            for entry in document.get("entryPoints", []) for route in entry.get("routes", [])}


def load_modules(app, modules_root, *, root_public_key_pem, system_id, base_capabilities, schema_heads=None,
                 tenant_dependencies=(), platform_api=PLATFORM_API, state_file=None):
    """Adds the routers of every accepted module to app. Returns {"loaded": [...], "refused": [...], "list": ...}.

    base_capabilities: {capability: major} the base system provides. schema_heads: {branch: revision} read from the
    database (kit_schema_versions); None when the caller could not read it, which refuses every module that has a schema.
    state_file: where the system keeps the sequence and hash of the list it last accepted. It must be somewhere the one
    who delivers module lists cannot write (not the module directory). None: an older signed list is accepted, and the
    report says that the check is off.
    """
    from fastapi import APIRouter

    root = Path(modules_root)
    report = {"loaded": [], "refused": [], "list": None}
    state = None
    if state_file is not None:
        try:
            state = _read_state(Path(state_file))
        except (OSError, ValueError) as error:
            report["refused"].append(refusal(None, None, "replay", f"上一次載入的紀錄無法讀取（{type(error).__name__}）"))
            return report
    lock_path, signature_path = root / LOCK, root / SIGNATURE
    if not lock_path.exists() and not signature_path.exists():
        if state is not None:
            report["refused"].append(refusal(None, None, "list-missing",
                                             f"本系統載入過序號 {state['sequence']} 的清單；要停用全部模組，請安裝一份不含模組的新清單"))
        else:
            report["list"] = "沒有模組清單，只執行基礎系統"
        return report
    try:
        lock_bytes, signature = lock_path.read_bytes(), signature_path.read_text(encoding="ascii")
    except (OSError, UnicodeDecodeError) as error:
        report["refused"].append(refusal(None, None, "signature", f"清單或簽章檔無法讀取（{type(error).__name__}）"))
        return report
    if not verify_signature(lock_bytes, signature, root_public_key_pem):
        report["refused"].append(refusal(None, None, "signature", ""))
        return report
    try:
        lock = json.loads(lock_bytes.decode("utf-8"))
        entries = lock["modules"]
        assert lock["format"] == "composer-kit-module-lock" and lock["formatVersion"] == 1 and isinstance(entries, list)
        assert _is_int(lock.get("sequence")) and lock["sequence"] >= 1
        # Every entry is read below as {kit, version, files: [{path, sha256}]}: a signed list of another shape is refused
        # here instead of stopping the start.
        assert all(isinstance(entry, dict) and isinstance(entry.get("kit"), str) and isinstance(entry.get("version"), str)
                   and isinstance(entry.get("files"), list)
                   and all(isinstance(item, dict) and isinstance(item.get("path"), str) and isinstance(item.get("sha256"), str)
                           for item in entry["files"]) for entry in entries)
    except (ValueError, KeyError, TypeError, AssertionError):
        report["refused"].append(refusal(None, None, "list", ""))
        return report
    if lock.get("systemId") != system_id:
        report["refused"].append(refusal(None, None, "system", f"清單寫的是 {lock.get('systemId')}，本系統是 {system_id}"))
        return report
    report["list"] = f"序號 {lock['sequence']}"
    if state_file is None:
        report["list"] += "（沒有設定載入紀錄，不檢查清單是否比載入過的舊）"
    else:
        problem, kept = _replay(state, lock["sequence"], hashlib.sha256(lock_bytes).hexdigest())
        if not problem and kept != state:
            try:
                _write_state(Path(state_file), kept)
            except OSError as error:
                problem = f"這一次載入無法記錄（{type(error).__name__}）"
        if problem:
            report["refused"].append(refusal(None, None, "replay", problem))
            return report

    # Checks that need no other module: integrity first, so nothing below reads a file that was not signed.
    candidates = []
    for entry in entries:
        kit, version = entry.get("kit"), entry.get("version")
        module_root = root / str(kit) / str(version)
        problem = _integrity(module_root, entry.get("files") or [])
        if problem:
            report["refused"].append(refusal(kit, version, "integrity", problem))
            continue
        try:
            document = json.loads((module_root / "module.json").read_text(encoding="utf-8"))
        except ValueError:
            document = None
        problem = _contract(document, kit, version)
        if problem:
            report["refused"].append(refusal(kit, version, "contract", problem))
            continue
        api = document["platformApi"]
        if api["major"] != platform_api[0] or api["minor"] > platform_api[1]:
            report["refused"].append(refusal(kit, version, "platform-api",
                                             f"模組需要 {api['major']}.{api['minor']}，本系統提供 {platform_api[0]}.{platform_api[1]}"))
            continue
        schema = document.get("schema")
        if schema:
            if schema_heads is None:
                report["refused"].append(refusal(kit, version, "schema", "無法讀取資料庫的結構版本"))
                continue
            head = schema_heads.get(schema["branch"])
            if head not in schema["revisions"]:
                report["refused"].append(refusal(kit, version, "schema",
                                                 f"資料庫是 {head or '尚未建立'}，模組認得 {'、'.join(schema['revisions'])}"))
                continue
        candidates.append((kit, version, module_root, document))

    # Shadowing: against the base system, and between modules.
    seen, accepted = {}, []
    for kit, version, module_root, document in candidates:
        names = _module_names(module_root)
        clashes = [name for name in names if _exists_in_base(name) or name in seen]
        outside = [name for name in names if not name.startswith(tuple(p + "." for p in ALLOWED_PACKAGES))]
        if clashes:
            report["refused"].append(refusal(kit, version, "shadow", "、".join(clashes)))
            continue
        if outside:
            report["refused"].append(refusal(kit, version, "contract", "PoC 只接受放在既有平台套件下的程式：" + "、".join(outside)))
            continue
        seen.update({name: kit for name in names})
        accepted.append((kit, version, module_root, document))

    def with_dependencies(items):
        """items whose consumed capabilities are all provided by the base system or by another of the items; the rest are
        reported. A refused module provides nothing, so repeat until no more are refused."""
        while True:
            provided = dict(base_capabilities)
            for item in items:
                provided.update({p["capability"]: p["major"] for p in item[3].get("provides", [])})
            keep = []
            for item in items:
                missing = [f"{c['capability']}（主版本 {c['major']}）" for c in item[3].get("consumes", [])
                           if provided.get(c["capability"]) != c["major"]]
                if missing:
                    report["refused"].append(refusal(item[0], item[1], "dependency", "、".join(missing)))
                else:
                    keep.append(item)
            if len(keep) == len(items):
                return keep
            items = keep

    accepted = with_dependencies(accepted)

    # The modules write no byte-code caches of their own: a cache written now would be an unsigned file at the next start.
    sys.dont_write_bytecode = True

    # Import and route check, one module at a time, on a scratch router; nothing is added to the application until every
    # module has been through it. A module that fails takes with it the modules that needed what it provided.
    staged, waiting = [], _providers_first(accepted)
    base_routes = _route_keys(app.routes)

    def drop_dependents():
        nonlocal staged, waiting
        kept = with_dependencies(staged + waiting)
        for item in staged:
            if item not in kept:
                _undo(item[6], item[2])
        staged, waiting = [item for item in staged if item in kept], [item for item in waiting if item in kept]

    while waiting:
        kit, version, module_root, document = waiting.pop(0)
        added_paths = []
        try:
            for package in {name.rsplit(".", 1)[0] for name in _module_names(module_root)}:
                directory = str(module_root / "src" / Path(*package.split(".")))
                importlib.import_module(package).__path__.append(directory)
                added_paths.append((package, directory))
            importlib.invalidate_caches()
            scratch, plan = APIRouter(), []
            for router in document["routers"]:
                imported = importlib.import_module(router["module"]).router
                dependencies = list(tenant_dependencies) if router["tenantScoped"] else []
                plan.append((imported, router["prefix"], dependencies))
                scratch.include_router(imported, prefix=router["prefix"], dependencies=dependencies)
        except Exception as error:  # a module that cannot be imported is refused, never half loaded
            _undo(added_paths, module_root)
            report["refused"].append(refusal(kit, version, "import", type(error).__name__))
            drop_dependents()
            continue
        served, declared = _route_keys(scratch.routes), _declared_keys(document)
        # Two parts serving one route would both be reported as loaded while only the first one answers.
        owners = {key: "基礎系統" for key in base_routes}
        for item in staged:
            owners.update({key: item[0] for key in item[5]})
        if served != declared or served & set(owners):
            _undo(added_paths, module_root)
            detail = [f"沒有宣告入口：{key}" for key in sorted(served - declared)]
            detail += [f"宣告了但沒有提供：{key}" for key in sorted(declared - served)]
            detail += [f"{owners[key]} 已經提供：{key}" for key in sorted(served & set(owners))]
            report["refused"].append(refusal(kit, version, "route", "；".join(detail)))
            drop_dependents()
            continue
        staged.append((kit, version, module_root, document, plan, served, added_paths))

    for kit, version, module_root, document, plan, served, added_paths in staged:
        for imported, prefix, dependencies in plan:
            app.include_router(imported, prefix=prefix, dependencies=dependencies)
        report["loaded"].append({"kit": kit, "version": version, "routes": sorted(served),
                                 "entryPoints": [entry["key"] for entry in document.get("entryPoints", [])],
                                 # As a kit.contract.json would say it, from the verified module.json: what the measurement
                                 # self-check variant (selfcheck_modules.py) merges into the permission directory and contracts.
                                 "contract": contract_of(document)})
    return report


def contract_of(document):
    """module.json in the shape of kit.contract.json (kit, provides, consumes, entryPoints)."""
    def by_kind(items, kind):
        return [{"capability": item["capability"]} for item in items if item.get("kind") == kind]
    return {"kit": document["kit"],
            "provides": {kind: by_kind(document.get("provides", []), kind) for kind in ("api", "db")},
            "consumes": {kind: by_kind(document.get("consumes", []), kind) for kind in ("api", "db")},
            "entryPoints": document.get("entryPoints", [])}


def _undo(added_paths, module_root):
    for package, directory in added_paths:
        path = sys.modules[package].__path__
        if directory in path:
            path.remove(directory)
    prefix = str(module_root / "src")
    for name, module in list(sys.modules.items()):
        if (getattr(module, "__file__", None) or "").startswith(prefix):
            del sys.modules[name]


def load_from_environment(app, tenant_dependencies, environ=None):
    """What the PoC main.py calls after the base routers: paths from the environment, results in the log.

    The schema revisions are not read from the database in this PoC (schema_heads=None), so a module with tables of its
    own is refused with that reason; reading kit_schema_versions before the routers are added is listed as open work.
    MODULES_STATE_FILE: the record of the list last accepted (load_modules state_file); unset or empty turns the replay
    check off, which the log says at every start.
    """
    import logging
    import os

    env = os.environ if environ is None else environ
    logger = logging.getLogger("app.module_loader")
    try:
        root_pem = Path(env.get("LICENSE_ROOT_KEY_FILE", "/system/trust/root.pem")).read_text(encoding="utf-8")
        manifest = json.loads(Path(env.get("SYSTEM_MANIFEST_FILE", "/system/manifest/system-manifest.json")).read_text(encoding="utf-8"))
        base = base_capabilities_of(env.get("SYSTEM_KITS_DIR", "/system/kits"))
    except (OSError, ValueError) as error:
        report = {"loaded": [], "list": None,
                  "refused": [refusal(None, None, "signature", f"信任金鑰或系統清單無法讀取（{type(error).__name__}）")]}
    else:
        report = load_modules(app, env.get("MODULES_DIR", "/system/modules"), root_public_key_pem=root_pem,
                              system_id=manifest.get("systemId"), base_capabilities=base, schema_heads=None,
                              tenant_dependencies=tenant_dependencies, state_file=env.get("MODULES_STATE_FILE") or None)
    # A start without modules, or without the replay check, is written down: neither is silent.
    quiet = report["loaded"] and env.get("MODULES_STATE_FILE")
    (logger.info if quiet else logger.warning)("module list: %s", report["list"] or "not accepted")
    for item in report["loaded"]:
        logger.info("module loaded: %s@%s", item["kit"], item["version"])
    for item in report["refused"]:
        logger.error("module refused: %s@%s %s %s", item["kit"], item["version"], item["code"], item["reason"])
    return report


def base_capabilities_of(kits_root):
    """{capability: 1} from the contracts of the Kits assembled into the base system (contracts carry no versions yet)."""
    provided = {}
    for contract in sorted(Path(kits_root).glob("*/kit.contract.json")):
        document = json.loads(contract.read_text(encoding="utf-8"))
        # Contracts write a capability either as {"capability": ...} or as a bare name.
        for item in document.get("provides", {}).get("api", []) + document.get("provides", {}).get("db", []):
            provided[item["capability"] if isinstance(item, dict) else item] = 1
    return provided
