"""A configuration delivery package for the test machine's base combination, whose flow document carries the forms the
de-identified UT files go into (D229, completion condition 2). No form is created in the system by any script: the
forms arrive with the package and are published by the installation.

usage: python make_delivery.py <repository> <output folder>

- Flow document: the walkthrough package's (docs/verification/composer-walkthrough-source-system/output/*.zip), all
  15 forms. Three of them, form-1 (P1), form-3 (P2) and form-7 (P3), are the ones the files go into, and carry the
  definitions of section 9 "照提醒修改" of docs/verification/ut-deidentified-system-run/README.md: what the Composer
  infers since D228 (results/rerun-after-d228/inferred-definitions.json), with the two changes a person makes when
  following the reminders, as load_forms.py "noted" does (every whole number becomes a decimal; the winder number
  becomes a second key of P2). The column title written with a leading space comes from the inference (D228).
- Recipe: the base combination of services/package/e2e/pages/configs.json under the name pt-base, with the flow
  document's SHA-256 in workflowRef as the Composer writes it.
- package-manifest.json: the format merge-delivery.mjs reads (SHA-256 and bytes of every file).

The package is written by this script in the Composer's format; it was not produced by the Composer's screens.
Synthetic and de-identified material only: field names and types, no data rows. Python 3 standard library only.
"""
import hashlib
import json
import sys
import zipfile
from pathlib import Path

NOTED = {"form-1", "form-3", "form-7"}
FIELD_KEYS = ("id", "name", "type", "required", "isKey", "sourceName", "validation")


def noted(form):
    """The inferred form after doing what the reminders say, and nothing else (load_forms.py NOTED)."""
    fields = []
    for field in form["fields"]:
        field = {key: field[key] for key in FIELD_KEYS if key in field}
        if field["type"] == "integer":
            field["type"] = "decimal"
        if form["reminders"]["keysRepeat"] and field["name"] == "Winder number":
            field["isKey"] = True
        fields.append(field)
    return {"id": form["id"], "name": form["name"], "fields": fields}


def main(repository, out):
    repository, out = Path(repository), Path(out)
    walkthrough = next((repository / "docs/verification/composer-walkthrough-source-system/output").glob("*.zip"))
    workflow = json.loads(zipfile.ZipFile(walkthrough).read("aov/workflow.aov.json"))
    inferred = json.loads((repository / "docs/verification/ut-deidentified-system-run/results/rerun-after-d228/inferred-definitions.json")
                          .read_text(encoding="utf-8"))
    replacing = {form["id"]: noted(form) for form in inferred["forms"] if form["id"] in NOTED}
    assert set(replacing) == NOTED, replacing.keys()
    workflow["forms"] = [replacing.get(form["id"], form) for form in workflow["forms"]]
    workflow_text = json.dumps(workflow, ensure_ascii=False, indent=2) + "\n"

    base = json.loads((repository / "services/package/e2e/pages/configs.json").read_text(encoding="utf-8"))["configs"]["base"]
    recipe = json.loads((repository / "services/package/e2e/vertical-slice/recipe.json").read_text(encoding="utf-8"))
    recipe.update(name="pt-base", enabledKits=base["enabledKits"],
                  workflowRef={"path": "workflow.aov.json", "sha256": hashlib.sha256(workflow_text.encode()).hexdigest()})
    files = {
        "README.md": ("readme", "# 設定交付包：D229 驗證\n\n依 Composer 交付包格式以腳本組成，供測試機 base 組合使用。\n"),
        "config/system.recipe.json": ("recipe", json.dumps(recipe, ensure_ascii=False, indent=2) + "\n"),
        "aov/workflow.aov.json": ("workflow", workflow_text),
        "validation/report.json": ("validation-report", json.dumps({"ok": True, "note": "written by make_delivery.py"}) + "\n"),
    }
    out.mkdir(parents=True, exist_ok=False)
    artifacts = []
    for path, (role, text) in files.items():
        data = text.encode("utf-8")
        (out / path).parent.mkdir(parents=True, exist_ok=True)
        (out / path).write_bytes(data)
        artifacts.append({"path": path, "role": role, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)})
    manifest = {"format": "composer-delivery-package", "version": 1, "installable": False, "clientName": "d229-check",
                "recipe": {"name": recipe["name"], "recipeVersion": recipe["recipeVersion"]}, "artifacts": artifacts}
    (out / "package-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for form in workflow["forms"]:
        if form["id"] in NOTED:
            print("%s %s: %d fields, keys %s, column titles of their own %s" % (
                form["id"], form["name"], len(form["fields"]), [f["name"] for f in form["fields"] if f.get("isKey")],
                [f["sourceName"] for f in form["fields"] if "sourceName" in f]))
    print("%d forms in the flow document; package in %s" % (len(workflow["forms"]), out))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(*sys.argv[1:])
