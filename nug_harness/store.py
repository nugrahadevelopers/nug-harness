"""SQLite storage for items, worker sessions, history and usage."""
import sqlite3
from contextlib import contextmanager
from datetime import datetime

from . import config
from .errors import NugError

STATUSES = ("queued", "working", "needs_decision", "done", "dropped")
OPEN_STATUSES = ("queued", "working", "needs_decision")
PHASES = ("build", "ship")

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'code',
  status TEXT NOT NULL DEFAULT 'queued',
  phase TEXT NOT NULL DEFAULT 'build',
  next_step TEXT,
  decision TEXT,
  last_report TEXT,
  origin TEXT,
  brief TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workers (
  id INTEGER PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id),
  name TEXT NOT NULL,
  agent TEXT NOT NULL,
  mode TEXT NOT NULL,
  model TEXT,
  session_id TEXT,
  terminal TEXT,
  repo TEXT NOT NULL,
  branch TEXT,
  base_branch TEXT,
  cwd TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_live_worker ON workers(item_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id),
  type TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_by_item ON events(item_id, id);
CREATE TABLE IF NOT EXISTS usage_snapshots (
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  agent TEXT NOT NULL,
  session_id TEXT,
  cost_usd REAL,
  context_percent REAL,
  quota TEXT,
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_by_owner ON usage_snapshots(owner, id);
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  urgency TEXT NOT NULL,
  state TEXT NOT NULL,
  title TEXT NOT NULL,
  ask TEXT,
  context TEXT,
  sender TEXT NOT NULL,
  item_id TEXT REFERENCES items(id),
  links TEXT NOT NULL DEFAULT '[]',
  options TEXT NOT NULL DEFAULT '[]',
  answer TEXT,
  snooze_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE TABLE IF NOT EXISTS inbox_events (
  id INTEGER PRIMARY KEY,
  inbox_id INTEGER NOT NULL REFERENCES inbox(id),
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);
"""

ITEM_FIELDS = {"title", "status", "phase", "next_step", "decision", "last_report", "brief"}
WORKER_FIELDS = {"session_id", "terminal", "ended_at"}


def now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


@contextmanager
def connect():
    """One transaction: commits on success, rolls back on error, always closes."""
    path = config.home() / "data" / "nug.db"
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript(SCHEMA)
        db.execute("BEGIN IMMEDIATE")
        try:
            yield db
        except BaseException:
            db.execute("ROLLBACK")
            raise
        db.execute("COMMIT")
        changed = db.total_changes > 0
    finally:
        db.close()
    if changed:
        _signal_change()


def _signal_change() -> None:
    """Panels watch this folder. Watching the database itself would react to every read."""
    config.write_atomic(config.home() / "signal" / "changed", now())


def add_event(db, item_id: str, kind: str, detail: str) -> None:
    db.execute(
        "INSERT INTO events (item_id, type, detail, created_at) VALUES (?, ?, ?, ?)",
        (item_id, kind, detail, now()),
    )


def find_item(db, item_id: str):
    return db.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()


def get_item(db, item_id: str):
    item = find_item(db, item_id)
    if item is None:
        raise NugError(f"Item '{item_id}' tidak ada. Lihat: nug list --all")
    return item


def add_item(db, item_id: str, project: str, title: str, kind: str, origin: str) -> None:
    stamp = now()
    db.execute(
        "INSERT INTO items (id, project, title, kind, origin, created_at, updated_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        (item_id, project, title, kind, origin, stamp, stamp),
    )
    add_event(db, item_id, "added", title)


def update_item(db, item_id: str, **fields) -> None:
    _update(db, "items", ITEM_FIELDS, "id", item_id, {**fields})
    db.execute("UPDATE items SET updated_at = ? WHERE id = ?", (now(), item_id))


def update_worker(db, worker_id: int, **fields) -> None:
    _update(db, "workers", WORKER_FIELDS, "id", worker_id, fields)


def _update(db, table: str, allowed: set, key: str, value, fields: dict) -> None:
    unknown = set(fields) - allowed
    if unknown:
        raise ValueError(f"unknown {table} fields: {sorted(unknown)}")
    if fields:
        assignments = ", ".join(f"{name} = ?" for name in fields)
        db.execute(f"UPDATE {table} SET {assignments} WHERE {key} = ?", (*fields.values(), value))


def unread_report_time(db, item_id: str) -> str | None:
    """When the worker reported, if nothing has happened since: the user's turn to read it."""
    last = db.execute(
        "SELECT type, created_at FROM events WHERE item_id = ?"
        " AND type IN ('worker', 'progress', 'report', 'decision', 'message') ORDER BY id DESC LIMIT 1",
        (item_id,)).fetchone()
    return last["created_at"] if last and last["type"] == "report" else None


def live_worker(db, item_id: str):
    return db.execute(
        "SELECT * FROM workers WHERE item_id = ? AND ended_at IS NULL", (item_id,)
    ).fetchone()


def last_worker(db, item_id: str):
    return db.execute(
        "SELECT * FROM workers WHERE item_id = ? ORDER BY id DESC LIMIT 1", (item_id,)
    ).fetchone()


def live_workers(db) -> list:
    return db.execute("SELECT * FROM workers WHERE ended_at IS NULL ORDER BY id").fetchall()


def add_usage(db, owner: str, agent: str, session_id, cost, context, quota) -> None:
    db.execute(
        "INSERT INTO usage_snapshots (owner, agent, session_id, cost_usd, context_percent, quota, captured_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        (owner, agent, session_id, cost, context, quota, now()),
    )


def last_usage(db, owner: str):
    return db.execute(
        "SELECT * FROM usage_snapshots WHERE owner = ? ORDER BY id DESC LIMIT 1", (owner,)
    ).fetchone()
