"""Turn an install input into the environment file and the secret files with the installation engine's own code,
without root.

The engine's `apply` needs sudo and changes the machine, so the vertical-slice check does not run it. Two parts of it
need no privilege and are run here unchanged: `private_input` (the validation of the input, the allow-list of names)
and the `env-secrets` step of `Installer.run_step` (which names reach `.env`, how values are written, which secret
files exist). What does need root is handing the secret files to the backend's user; the engine's runner is replaced
by one that leaves ownership out and lists those files, so that the caller can hand them over from a container.

Usage: python3 make_env.py <engine-dir> <package-dir> <trust-dir> <input-file>
Writes <package-dir>/.env and <package-dir>/secrets/ (both must not exist) and prints, one per line, the files the
engine would have given to the backend's user. Prints no value.
"""
import json
import sys
import tempfile
from pathlib import Path


def main(engine, package, trust, input_file):
    sys.path.insert(0, engine)
    import common
    import install

    class Unprivileged(common.Runner):
        def __init__(self):
            super().__init__()
            self.owned = []

        def run(self, args, *, privileged=False, data=None, check=True):
            if args[0] != "python3":
                raise common.Failure(10, "only the engine's filesystem operations are run here")
            return super().run(args, privileged=False, data=data, check=check)

        def fs(self, action, path, **kwargs):
            if kwargs.pop("owner", None) is not None:
                self.owned.append(str(path))
            return super().fs(action, path, **kwargs)

    package, trust = Path(package).resolve(), Path(trust).resolve()
    manifest = json.loads((package / "system-manifest.json").read_text(encoding="utf-8"))
    compose = (package / "deployment/docker-compose.yml").read_text(encoding="utf-8")
    # The part of an install plan these two pieces of the engine read; the rest of a plan is about the steps not run.
    plan = {"planSha256": "vertical-slice-no-plan", "package": {"systemId": manifest["systemId"]},
            "target": {"installDir": str(package), "trustDir": str(trust)},
            "secretRef": ["MOD_WEBHOOK_SECRET"] if "MOD_WEBHOOK_SECRET_FILE" in compose else []}
    body = json.loads(Path(input_file).read_text(encoding="utf-8"))
    env, admin = install.private_input(body, plan)
    runner = Unprivileged()
    with tempfile.TemporaryDirectory() as journal:
        installer = install.Installer(runner, common.Journal(journal), plan)
        installer.state["steps"]["env-secrets"] = {"undo": []}
        installer.run_step("env-secrets", package, env, admin)
    print("\n".join(runner.owned))


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except Exception as error:  # a Failure of the engine carries a message without secret values
        print("make_env failed: " + (str(error) if type(error).__name__ == "Failure" else type(error).__name__), file=sys.stderr)
        sys.exit(1)
