"""Fixed privileged filesystem operations; input is private stdin, never argv."""
import json
import os
from pathlib import Path
import shutil
import sys


def execute(body):
    path = Path(body['path'])
    if not path.is_absolute() or path == Path(path.anchor):
        raise ValueError('Unsafe filesystem target')
    for parent in (path, *path.parents):
        if parent.is_symlink():
            raise ValueError('Symbolic link in filesystem target')
    action = body['action']
    if action == 'mkdir':
        path.mkdir(mode=body.get('mode', 0o755), parents=True, exist_ok=False)
        os.chmod(path, body.get('mode', 0o755))
    elif action == 'write':
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, body.get('mode', 0o644))
        with os.fdopen(fd, 'wb') as stream:
            stream.write(body['text'].encode('utf-8'))
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(path, body.get('mode', 0o644))
    elif action == 'copy':
        source = Path(body['source'])
        if source.is_symlink() or any(p.is_symlink() for p in source.rglob('*')):
            raise ValueError('Symbolic link in copy source')
        shutil.copytree(source, path)
        os.chmod(path, 0o755)
    elif action == 'clone':
        # A directory of files copied with each file's owner and mode (the secret files of an installation, D213).
        source = Path(body['source'])
        if source.is_symlink() or not source.is_dir() or any(p.is_symlink() or not p.is_file() for p in source.iterdir()):
            raise ValueError('Clone source must be a directory of regular files')
        info = source.stat()
        path.mkdir(mode=info.st_mode & 0o777, exist_ok=False)
        os.chmod(path, info.st_mode & 0o777)
        os.chown(path, info.st_uid, info.st_gid)
        for item in sorted(source.iterdir()):
            entry = item.stat()
            fd = os.open(path / item.name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, 'wb') as stream:
                stream.write(item.read_bytes())
                stream.flush()
                os.fsync(stream.fileno())
            os.chown(path / item.name, entry.st_uid, entry.st_gid)
            os.chmod(path / item.name, entry.st_mode & 0o777)
    elif action == 'env':
        # The environment file of an installation with some names set to new values; every other line is kept as it
        # is and nothing is printed. A name that is not there, or a value that could break out of its quotes, is refused.
        source = Path(body['source'])
        if source.is_symlink() or not source.is_file():
            raise ValueError('Environment source must be a regular file')
        wanted = dict(body['set'])
        if any(not isinstance(v, str) or not v or any(c in v for c in "\n\r\x00'") for v in wanted.values()):
            raise ValueError('Unsafe environment value')
        lines = []
        for line in source.read_text(encoding='utf-8').splitlines():
            name = line.split('=', 1)[0]
            lines.append(name + "='" + wanted.pop(name) + "'" if name in wanted else line)
        if wanted:
            raise ValueError('Environment name not present')
        info = source.stat()
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(('\n'.join(lines) + '\n').encode('utf-8'))
            stream.flush()
            os.fsync(stream.fileno())
        os.chown(path, info.st_uid, info.st_gid)
        os.chmod(path, info.st_mode & 0o777)
    elif action == 'rmdir':
        path.rmdir()
    elif action == 'remove':
        if path.is_dir():
            shutil.rmtree(path)
        else:
            path.unlink(missing_ok=True)
    else:
        raise ValueError('Unknown filesystem operation')
    if action not in ('remove', 'rmdir') and 'owner' in body:
        os.chown(path, body['owner'][0], body['owner'][1])


if __name__ == '__main__':
    try:
        execute(json.load(sys.stdin))
    except Exception:
        print('Privileged filesystem operation failed', file=sys.stderr)
        sys.exit(1)
