"""Context, cost and quota: pushed by an agent's status line or read from its session record."""
import json
import time

from . import config, store
from .adapters import Adapter, names_for
from .errors import NugError

# Agents redraw the status line many times per second.
MIN_INTERVAL_SECONDS = 10
# Session records are another program's files; when their format changes the panel shows "tidak tersedia".
UNREADABLE = (NugError, OSError, ValueError, KeyError, TypeError, AttributeError)


def record_statusline(owner: str, agent: str, payload: dict) -> None:
    usage = Adapter(agent).parse_statusline(payload)
    session_id = usage["session_id"]
    if not session_id:
        return
    stamp = config.home() / "runtime" / owner / "statusline.stamp"
    if stamp.exists() and stamp.read_text() == session_id \
            and time.time() - stamp.stat().st_mtime < MIN_INTERVAL_SECONDS:
        return
    config.write_atomic(stamp, session_id)
    with store.connect() as db:
        _save_if_changed(db, owner, agent, usage)
        db.execute("UPDATE workers SET session_id = ? WHERE name = ? AND ended_at IS NULL AND session_id IS NOT ?",
                   (session_id, owner, session_id))


def refresh_from_sessions() -> None:
    """For agents that write usage to their own files instead of reporting it."""
    with store.connect() as db:
        workers = [worker for worker in store.live_workers(db) if worker["session_id"]]
    found = []
    for worker in workers:
        try:
            usage = Adapter(worker["agent"]).read_usage(worker["session_id"])
        except UNREADABLE:
            continue
        if usage:
            found.append((worker, usage))
    if found:
        with store.connect() as db:
            for worker, usage in found:
                _save_if_changed(db, worker["name"], worker["agent"], usage)


def account_quotas() -> list:
    """Limits that agents keep on this computer, whether or not nug started them."""
    found = []
    for name in names_for("worker"):
        try:
            quota = Adapter(name).read_quota()
        except UNREADABLE:
            continue
        if quota:
            found.append({"agent": name, **quota})
    return found


def _save_if_changed(db, owner: str, agent: str, usage: dict) -> None:
    """Every write makes the panels read again, so an unchanged value must not write."""
    previous = store.last_usage(db, owner)
    quota = json.dumps(usage["quota"]) if usage["quota"] else None
    current = (usage["session_id"], usage["cost_usd"], usage["context_percent"], quota)
    if previous is None or current != tuple(
            previous[name] for name in ("session_id", "cost_usd", "context_percent", "quota")):
        store.add_usage(db, owner, agent, *current)
