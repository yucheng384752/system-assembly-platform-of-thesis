"""Damages the database backup of a running upgrade once the backup step is over, to see a restore that fails.

Run with sudo before the upgrade starts. Keeps an intact copy first (mode 0600), then cuts the backup to half its
length, as a damaged disk or a full one would leave it.
"""
import glob
import json
import os
import shutil
import sys
import time

keep = sys.argv[1]
deadline = time.time() + 900
while time.time() < deadline:
    try:
        steps = json.load(open("/var/lib/upg/install/state.json")).get("upgrade", {}).get("steps", {})
    except (OSError, ValueError):
        steps = {}
    dumps = glob.glob("/var/lib/upg/upgrade-backup/1.1.0-to-1.2.0-*/database.dump")
    if dumps and steps.get("u-backup", {}).get("status") == "ok" and "u-permissions" in steps:
        dump = sorted(dumps)[-1]
        shutil.copy2(dump, keep)
        os.chmod(keep, 0o600)
        size = os.path.getsize(dump)
        os.truncate(dump, size // 2)
        print("kept a copy of %d bytes; the backup is now %d bytes" % (size, size // 2), flush=True)
        sys.exit(0)
    time.sleep(0.2)
sys.exit("the backup never appeared")
