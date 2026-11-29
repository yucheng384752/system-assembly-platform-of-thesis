"""Each change breaks one thing the D232 tests are there for; every one must make the installer tests fail.
usage (in the repository root, Linux): python3 -B services/installer/tests/init_reason_mutations.py"""
import subprocess
import sys
from pathlib import Path

FILES = {'common': Path('services/installer/engine/common.py'), 'install': Path('services/installer/engine/install.py'),
         'upgrade': Path('services/installer/engine/upgrade.py'), 'wizard': Path('services/installer/engine/wizard_static/app.js'), 'init': Path('services/package/templates/system_init.py')}
MUTATIONS = [
    ('any kind is shown', 'common', "or value['version'] != 1 or value['kind'] != 'forms'", "or value['version'] != 1"),
    ('extra keys are accepted', 'common', "set(value) != {'version', 'kind', 'reason'}", "not {'version', 'kind', 'reason'} <= set(value)"),
    ('several lines are shown', 'common', "any(ord(char) < 32 or ord(char) == 127 for char in reason)", "False"),
    ('the mark may be anywhere in the line', 'common', "if line.startswith(INIT_REASON_MARK)]", "if INIT_REASON_MARK in line]"),
    ('no limit on the length', 'common', "for char in reason)[:INIT_REASON_LIMIT]", "for char in reason)"),
    ('the first reason wins', 'common', "json.loads(lines[-1][len(INIT_REASON_MARK):])", "json.loads(lines[0][len(INIT_REASON_MARK):])"),
    ('the whole output is the reason', 'common', "        reason = init_reason(result)\n", "        reason = result.stdout.decode('utf-8', 'replace').strip()\n"),
    ('a reason is shown after a success', 'common', "    if result.returncode:\n        reason = init_reason(result)", "    if result.returncode or init_reason(result):\n        reason = init_reason(result)"),
    ('the installation does not read the reason', 'install', "run_init(self.compose, [", "self.compose(["),
    ('the upgrade does not read the reason', 'upgrade', "run_init(lambda args, **kwargs: self.compose(self.new, args, **kwargs), INIT + ['upgrade'])", "self.compose(self.new, INIT + ['upgrade'])"),
    ('a version of another type passes', 'common', "or type(value['version']) is not int or value['version'] != 1", "or value['version'] != 1"),
    ('characters that break a line are kept', 'common', "char.isprintable() or unicodedata.category(char) == 'Zs'", "True"),
    ('an ideographic space is replaced', 'common', "char.isprintable() or unicodedata.category(char) == 'Zs'", "char.isprintable()"),
    ('the wizard hides the message', 'wizard', ", el('td', event.message || ''));", ");"),
    ('the initialization writes another mark', 'init', 'REASON_MARK = "SYSTEM_INIT_REASON "', 'REASON_MARK = "INIT_REASON "'),
    ('the initialization writes several lines', 'init', 'json.dumps({"version": 1, "kind": kind, "reason": str(reason)}, sort_keys=True)', 'json.dumps({"version": 1, "kind": kind, "reason": str(reason)}, sort_keys=True, indent=1)'),
]
survived = []
for name, key, old, new in MUTATIONS:
    path = FILES[key]
    original = path.read_text(encoding='utf-8')
    if original.count(old) != 1:
        raise SystemExit('%s: the text to change is there %d times' % (name, original.count(old)))
    path.write_text(original.replace(old, new), encoding='utf-8')
    try:
        result = subprocess.run([sys.executable, '-B', '-m', 'unittest', 'discover', '-s', 'services/installer/tests', '-p', 'test_*.py'],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    finally:
        path.write_text(original, encoding='utf-8')
    print('%s: %s' % (name, 'caught' if result.returncode else 'NOT CAUGHT'), flush=True)
    if not result.returncode:
        survived.append(name)
raise SystemExit(1 if survived else 0)
