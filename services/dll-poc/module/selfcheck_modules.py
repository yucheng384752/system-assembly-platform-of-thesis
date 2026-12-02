"""MEASUREMENT ONLY (D245, M1 to M5): a stand-in for extending the on-site self-check (D182) to Kit modules.

This is not the design and not a decision. D182 is unchanged and services/package/templates/selfcheck.py is not modified:
whether and how the self-check covers modules is for the user to decide (docs/dll-adaptation.md section 7). Without some
extension the backend cannot be measured at all, because the unextended check reports every route of a loaded module as
undeclared and the gate answers 503 (services/dll-poc/tests/test_cold_swap.py, test_2). So for the measurement only:

1. the permission directory the entry-permission middleware loads is the shipped entry_points.json plus the entry points
   of every loaded module (kitId = the module's Kit), written to MODULES_STATE_DIR at start; the shipped file is not touched;
2. the self-check reads the Kit contracts of the base system plus one contract per loaded module (from its verified
   module.json), so its existing checks (contract, dependency, entry, route) run unchanged over base and modules together;
3. two findings of its own: a module the loader refused (policy MODULES_REFUSAL, default "fail": the system then answers
   503 like any other failed self-check; "serve-base" serves the base system without it), and a loaded module whose files
   or signed list changed after start (checked again whenever the self-check runs).

Copied into a system's backend as app/selfcheck_modules.py only by `assemble-modular.mjs --measure-selfcheck`.
"""
import json
import os
import shutil
import tempfile
from pathlib import Path

from app import module_loader


def _state_dir():
    path = Path(os.environ.get("MODULES_STATE_DIR", "/system/data/modules-selfcheck"))
    path.mkdir(parents=True, exist_ok=True)
    return path


def _write_json(path, value):
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix="." + path.name)
    with os.fdopen(handle, "w", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
    os.replace(temporary, path)


def directory_file(shipped_path, report):
    """The entry directory to load: the shipped one plus the loaded modules' entry points. Returns its path."""
    document = json.loads(Path(shipped_path).read_text(encoding="utf-8"))
    added = [dict(entry, kitId=item["kit"]) for item in report["loaded"] for entry in item["contract"]["entryPoints"]]
    target = _state_dir() / "entry_points.json"
    _write_json(target, dict(document, entryPoints=document["entryPoints"] + added))
    return target


def with_modules(manifest, report, kits_root=None):
    """(manifest, kits_root) for selfcheck.static_findings: the base Kits' contracts and one per loaded module."""
    kits_root = Path(kits_root or os.environ.get("SYSTEM_KITS_DIR", "/system/kits"))
    target = _state_dir() / "kits"
    if target.exists():
        shutil.rmtree(target)
    for entry in manifest.get("kits", []):
        kit = entry.get("kit") if isinstance(entry, dict) else None
        if kit and (kits_root / kit / "kit.contract.json").is_file():
            (target / kit).mkdir(parents=True)
            shutil.copyfile(kits_root / kit / "kit.contract.json", target / kit / "kit.contract.json")
    for item in report["loaded"]:
        (target / item["kit"]).mkdir(parents=True, exist_ok=True)
        _write_json(target / item["kit"] / "kit.contract.json", item["contract"])
    extended = dict(manifest, kits=list(manifest.get("kits", [])) + [{"kit": item["kit"], "version": item["version"], "module": True}
                                                                       for item in report["loaded"]])
    return extended, str(target)


def findings(report, environ=None):
    """Self-check findings of the modules themselves, in the shape of selfcheck.finding."""
    env = os.environ if environ is None else environ
    out = []
    if env.get("MODULES_REFUSAL", "fail") == "fail":
        for item in report["refused"]:
            out.append({"kit": item["kit"], "check": "module-refused", "reason": item["reason"]})
    if not report["loaded"]:
        return out
    root = Path(env.get("MODULES_DIR", "/system/modules"))
    try:
        lock_bytes = (root / module_loader.LOCK).read_bytes()
        signature = (root / module_loader.SIGNATURE).read_text(encoding="ascii")
        trusted = Path(env.get("LICENSE_ROOT_KEY_FILE", "/system/trust/root.pem")).read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        return out + [{"kit": None, "check": "module-list", "reason": f"模組清單在啟動後無法讀取（{type(error).__name__}）"}]
    if not module_loader.verify_signature(lock_bytes, signature, trusted):
        return out + [{"kit": None, "check": "module-list", "reason": "模組清單或簽章在啟動後被改過"}]
    listed = {(entry.get("kit"), entry.get("version")): entry.get("files") or [] for entry in json.loads(lock_bytes)["modules"]}
    for item in report["loaded"]:
        key = (item["kit"], item["version"])
        if key not in listed:
            out.append({"kit": item["kit"], "check": "module-list", "reason": f"執行中的 {key[1]} 版已不在目前的模組清單，需重新啟動"})
            continue
        problem = module_loader._integrity(root / item["kit"] / item["version"], listed[key])
        if problem:
            out.append({"kit": item["kit"], "check": "module-integrity", "reason": f"模組的檔案在啟動後被改過：{problem}"})
    return out
