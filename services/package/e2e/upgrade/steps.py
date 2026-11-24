"""Prints how long each step of the upgrade attempts took, from the engine's own event log (run with sudo)."""
import json
import sys
from datetime import datetime

events = [json.loads(line) for line in open("/var/lib/upg/install/events.jsonl", encoding="utf-8")]
events = [e for e in events if str(e.get("step", "")).startswith("u-")]
start = int(sys.argv[1]) if len(sys.argv) > 1 else 0
previous = None
for event in events[start:]:
    at = datetime.strptime(event["ts"], "%Y-%m-%dT%H:%M:%SZ")
    if event["status"] in ("ok", "failed", "rolled-back"):
        print("%-14s %-11s %4d s" % (event["step"], event["status"], (at - previous).total_seconds() if previous else 0))
    previous = at
print("events of upgrade steps so far:", len(events))
