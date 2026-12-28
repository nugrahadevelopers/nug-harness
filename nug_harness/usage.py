"""Usage reported by an agent's status line."""
import json
import time

from . import config, store
from .adapters import Adapter

# Agents redraw the status line many times per second.
MIN_INTERVAL_SECONDS = 10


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
        previous = store.last_usage(db, owner)
        quota = json.dumps(usage["quota"]) if usage["quota"] else None
        if previous is None or (previous["session_id"], previous["cost_usd"], previous["context_percent"],
                                   previous["quota"]) != (session_id, usage["cost_usd"], usage["context_percent"], quota):
            store.add_usage(db, owner, agent, session_id, usage["cost_usd"], usage["context_percent"], quota)
        db.execute("UPDATE workers SET session_id = ? WHERE name = ? AND ended_at IS NULL", (session_id, owner))
