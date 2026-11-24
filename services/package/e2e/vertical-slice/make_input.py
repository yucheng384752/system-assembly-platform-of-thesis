"""Write the private install input of the vertical-slice stack: {"env": ..., "admin": ...}, the shape the
installation engine takes through --input-file. Secret values are made here, on the machine that runs the stack, and
go nowhere but this file (mode 0600); nothing is printed.

Usage: python3 make_input.py <attempt-settings.json> <out-file> <http-port>
<attempt-settings.json> is docs/thesis-case/form-analysis-install-settings.example.json: the ten sign-in settings of
the reproduction case, which hold no secret.
"""
import json
import os
import secrets
import sys
import uuid


def main(settings_file, out_file, port):
    with open(settings_file, encoding="utf-8") as stream:
        attempts = json.load(stream)
    body = {
        "env": {
            "POSTGRES_USER": "sysuser", "POSTGRES_DB": "sysdb", "POSTGRES_PASSWORD": secrets.token_urlsafe(24),
            "SECRET_KEY": secrets.token_urlsafe(48), "ENTRY_PERMISSION_JWT_SECRET": secrets.token_urlsafe(48),
            "DEFAULT_TENANT_ID": str(uuid.uuid4()),
            # Reachable from the network the machine is on, so that a second client address exists to test with.
            "PROXY_BIND": "0.0.0.0", "HTTP_PORT": str(int(port)),
            **attempts,
            # Another stack on the same machine needs an edge network of its own (pages/deploy.sh); unset, the
            # installation's default is used, as before.
            **({"EDGE_NETWORK_PREFIX": os.environ["SLICE4_EDGE_PREFIX"]} if os.environ.get("SLICE4_EDGE_PREFIX") else {}),
        },
        "admin": {"username": "admin", "password": secrets.token_urlsafe(18), "display_name": "Administrator"},
    }
    descriptor = os.open(out_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
        json.dump(body, stream)


if __name__ == "__main__":
    main(*sys.argv[1:])
