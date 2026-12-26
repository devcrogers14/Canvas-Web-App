"""Private, local-first notebook. SQLite is part of the Python standard library."""
from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse
from starlette.routing import Route

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "testclient"}
MAX_REQUEST = 256_000


def _connect(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=5)
    db.row_factory = sqlite3.Row
    db.execute("""CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
        tags TEXT NOT NULL, course TEXT NOT NULL, assignment TEXT NOT NULL,
        pinned INTEGER NOT NULL, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, revision INTEGER NOT NULL, parent_id TEXT
    )""")
    # Version 2: existing notes are root pages; migrate without replacing data.
    # Serialize schema changes if multiple clients open the notebook at once.
    db.execute("BEGIN IMMEDIATE")
    try:
        columns = {row[1] for row in db.execute("PRAGMA table_info(notes)")}
        if "parent_id" not in columns:
            db.execute("ALTER TABLE notes ADD COLUMN parent_id TEXT")
        db.execute("CREATE INDEX IF NOT EXISTS notes_parent_idx ON notes(parent_id)")
        db.commit()
    except Exception:
        db.rollback()
        db.close()
        raise
    return db


def _decode(row):
    note = dict(row)
    for key in ("tags", "course", "assignment"):
        note[key] = json.loads(note[key])
    note["pinned"] = bool(note["pinned"])
    return note


def _string(value, limit, field, required=False):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f"Invalid {field}; maximum {limit} characters.")
    return value.strip() if field != "body" else value


def _link(value, field):
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError(f"Invalid {field} link.")
    return {"id": _string(value.get("id"), 250, field, True),
            "title": _string(value.get("title"), 500, field, True)}


def _validate(data):
    if not isinstance(data, dict):
        raise ValueError("Expected a note object.")
    tags = data.get("tags", [])
    if not isinstance(tags, list) or len(tags) > 20:
        raise ValueError("Use at most 20 tags.")
    tags = list(dict.fromkeys(_string(tag, 80, "tag", True) for tag in tags))
    course = _link(data.get("course"), "course")
    assignment = _link(data.get("assignment"), "assignment")
    if assignment and not course:
        raise ValueError("Link a course before linking an assignment.")
    pinned = data.get("pinned", False)
    if not isinstance(pinned, bool):
        raise ValueError("Invalid pinned flag.")
    return (_string(data.get("title"), 200, "title", True),
            _string(data.get("body", ""), 100_000, "body"),
            json.dumps(tags), json.dumps(course), json.dumps(assignment), int(pinned))


def _parent(db, data, note_id):
    parent = data.get("parent_id")
    if parent is None:
        return None
    parent = _string(parent, 64, "parent page", True)
    seen = {note_id}
    current = parent
    while current is not None:
        if current in seen:
            raise ValueError("A page cannot be nested inside itself or a descendant.")
        seen.add(current)
        row = db.execute("SELECT parent_id FROM notes WHERE id=?", (current,)).fetchone()
        if row is None:
            raise ValueError("Parent page does not exist.")
        current = row["parent_id"]
    return parent


def _list(path):
    with closing(_connect(path)) as db:
        return [_decode(row) for row in db.execute(
            "SELECT * FROM notes ORDER BY pinned DESC, updated_at DESC, id")]


def _write(path, method, note_id, data):
    now = datetime.now(timezone.utc).isoformat()
    with closing(_connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if method == "POST":
            fields = _validate(data)
            note_id = str(uuid.uuid4())
            parent = _parent(db, data, note_id)
            db.execute("""INSERT INTO notes (id,title,body,tags,course,assignment,pinned,
                created_at,updated_at,revision,parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                       (note_id, *fields, now, now, 1, parent))
        else:
            revision = data.get("revision") if isinstance(data, dict) else None
            if type(revision) is not int or revision < 1:
                raise ValueError("A valid note revision is required.")
            if method == "PUT":
                fields = _validate(data)
                parent = _parent(db, data, note_id) if "parent_id" in data else None
                if "parent_id" not in data:
                    existing = db.execute("SELECT parent_id FROM notes WHERE id=?", (note_id,)).fetchone()
                    parent = existing["parent_id"] if existing else None
                result = db.execute("""UPDATE notes SET title=?, body=?, tags=?,
                    course=?, assignment=?, pinned=?, parent_id=?, updated_at=?, revision=revision+1
                    WHERE id=? AND revision=?""", (*fields, parent, now, note_id, revision))
            else:
                if db.execute("SELECT 1 FROM notes WHERE parent_id=? LIMIT 1", (note_id,)).fetchone():
                    return 409, {"error": "Move or delete the subpages before deleting this page."}
                result = db.execute("DELETE FROM notes WHERE id=? AND revision=?", (note_id, revision))
            if result.rowcount != 1:
                current = db.execute("SELECT revision FROM notes WHERE id=?", (note_id,)).fetchone()
                return (409 if current else 404), {"error": "Note changed or was removed. Reload before editing."}
            if method == "DELETE":
                return 200, {"ok": True}
        row = db.execute("SELECT * FROM notes WHERE id=?", (note_id,)).fetchone()
        return (201 if method == "POST" else 200), {"note": _decode(row)}


def knowledge_routes(data_dir):
    async def endpoint(request):
        # These are local personal records, not a public HTTP API.
        client = request.client.host if request.client else ""
        origin = request.headers.get("origin")
        if (client not in LOCAL_HOSTS or request.url.hostname not in LOCAL_HOSTS
                or request.headers.get("sec-fetch-site") == "cross-site"
                or (origin and origin != f"{request.url.scheme}://{request.url.netloc}")):
            return JSONResponse({"error": "Local workspace only."}, status_code=403)
        path = data_dir / "knowledge.sqlite3"
        try:
            if request.method == "GET":
                return JSONResponse({"notes": await run_in_threadpool(_list, path)},
                                    headers={"Cache-Control": "no-store"})
            raw = bytearray()
            async for chunk in request.stream():
                raw.extend(chunk)
                if len(raw) > MAX_REQUEST:
                    return JSONResponse({"error": "Note request is too large."}, status_code=413)
            try:
                data = json.loads(raw)
            except (ValueError, UnicodeError):
                raise ValueError("Invalid JSON.")
            status, payload = await run_in_threadpool(
                _write, path, request.method, request.path_params.get("note_id"), data)
            return JSONResponse(payload, status_code=status, headers={"Cache-Control": "no-store"})
        except ValueError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)
        except (sqlite3.Error, OSError):
            return JSONResponse({"error": "Could not access notes. Your data was not cleared."}, status_code=503)

    return [
        Route("/api/knowledge", endpoint, methods=["GET", "POST"]),
        Route("/api/knowledge/{note_id}", endpoint, methods=["PUT", "DELETE"]),
    ]
