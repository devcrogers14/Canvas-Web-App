"""Local JSON persistence. Back up valid previous revisions before atomic replacement."""
import hashlib
import json
import os
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path

_lock = threading.RLock()


def write_json(path: Path, value, *, backup=True):
    encoded = json.dumps(value, ensure_ascii=False, indent=2).encode()
    with _lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        if backup and path.exists():
            previous = path.read_bytes()
            if previous == encoded:
                return
            # Never replace an unreadable user file with an empty default.
            json.loads(previous)
            folder = path.parent / "backups" / path.stem
            folder.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%f")
            (folder / f"{stamp}.json").write_bytes(previous)
            for old in sorted(folder.glob("*.json"))[:-10]:
                old.unlink(missing_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            tmp.write(encoded)
        try:
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def account_key(canvas):
    # Never put credentials or account IDs in filenames or saved dashboard data.
    value = json.dumps([canvas.base_url, canvas.api_key, canvas.timezone_name])
    return hashlib.sha256(value.encode()).hexdigest() if canvas.api_key else None


def cache_dashboard(folder, canvas, key, payload):
    if not key or key != account_key(canvas):
        return
    snapshot = {k: payload[k] for k in ("overview", "assignments", "modules", "calendar", "grades")}
    snapshot["saved_at"] = datetime.now(timezone.utc).isoformat()
    write_json(folder / "cache" / f"{key}.json", snapshot, backup=False)
