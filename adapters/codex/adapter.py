"""Codex CLI. Its own sandbox is the guard: .git is read-only and the network is off,
so commit, push and deploy need approval. approvals_reviewer="user" matters as much as the
sandbox: Codex may resolve to auto_review, where another model answers instead of the user."""
import json
import os
import re
import subprocess
from datetime import datetime
from pathlib import Path

from nug_harness import config

SESSION_ID = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
# Usage is near the end of the record; a long tool output may come after it.
TAIL_BYTES = (64 * 1024, 1024 * 1024, 8 * 1024 * 1024)
RECENT_SESSIONS = 5
WINDOWS = {300: "5 jam", 1440: "harian", 10080: "mingguan", 43200: "bulanan"}
EFFORTS = ("low", "medium", "high", "xhigh", "max", "ultra")


def prepare(context, mode: str) -> dict:
    """Everything is on the command line; Codex needs no files per session."""
    return {}


def model_args(model: str) -> list:
    """'gpt-6-luna-high' is a model plus its reasoning effort."""
    name, _, effort = model.rpartition("-")
    if effort in EFFORTS and name:
        return ["--model", name, "-c", f'model_reasoning_effort="{effort}"']
    return ["--model", model]


def list_models() -> dict:
    try:
        result = subprocess.run(["codex", "debug", "models"], capture_output=True, text=True, timeout=30)
        catalog = json.loads(result.stdout)["models"]
    except (OSError, subprocess.TimeoutExpired, ValueError, KeyError, TypeError):
        return {}
    return {
        f"{model['slug']}-{level['effort']}": f"{model['display_name']} ({level['effort'].capitalize()})"
        for model in catalog if model.get("visibility") == "list"
        for level in model.get("supported_reasoning_levels", [])
    }


def _codex_home() -> Path:
    return Path(os.environ.get("CODEX_HOME") or "~/.codex").expanduser()


def read_usage(session_id: str) -> dict | None:
    """Codex writes token counts to its session record after every reply."""
    if not SESSION_ID.fullmatch(session_id):
        return None
    record = next(_codex_home().glob(f"sessions/*/*/*/rollout-*-{session_id}.jsonl"), None)
    counted = _last_token_count(record) if record else None
    if counted is None:
        return None
    info = counted["payload"].get("info") or {}
    used, window = (info.get("last_token_usage") or {}).get("total_tokens"), info.get("model_context_window")
    return {
        "session_id": session_id,
        "cost_usd": None,
        "context_percent": round(used / window * 100, 2) if used and window else None,
        "quota": None,  # belongs to the account, see read_quota
    }


def read_quota() -> dict | None:
    """The account's limits as of the latest Codex session on this computer, whoever started it."""
    records = sorted(_codex_home().glob("sessions/*/*/*/rollout-*.jsonl"),
                     key=lambda record: record.stat().st_mtime, reverse=True)
    for record in records[:RECENT_SESSIONS]:  # a session without a reply yet has no limits
        counted = _last_token_count(record)
        limits = (counted["payload"].get("rate_limits") or {}) if counted else {}
        found = [_limit(limits[name]) for name in ("primary", "secondary") if limits.get(name)]
        if found:
            return {"captured_at": datetime.fromisoformat(counted["timestamp"]).astimezone().isoformat(),
                    "limits": found}
    return None


def _last_token_count(record: Path) -> dict | None:
    size = record.stat().st_size
    with record.open("rb") as file:
        for tail in TAIL_BYTES:
            file.seek(max(0, size - tail))
            for line in reversed(file.read(tail).splitlines()):
                if b'"token_count"' not in line:
                    continue
                try:
                    event = json.loads(line)
                except ValueError:
                    continue  # cut off by the tail, or still being written
                if (event.get("payload") or {}).get("type") == "token_count":
                    return event
            if tail >= size:
                return None
    return None


def _limit(limit: dict) -> dict:
    minutes = limit.get("window_minutes")
    window = WINDOWS.get(minutes) or (f"{round(minutes / 60)} jam" if minutes else "batas")
    resets = datetime.fromtimestamp(limit["resets_at"]).astimezone() if limit.get("resets_at") else None
    if resets and resets <= datetime.now().astimezone():
        # Codex has not run since the window ended, so nothing of the new one is used.
        return {"label": f"Codex, {window}", "remaining": 1, "resets_at": None}
    return {"label": f"Codex, {window}", "remaining": 1 - (limit.get("used_percent") or 0) / 100,
            "resets_at": resets.isoformat() if resets else None}


def setup_file() -> tuple[Path, str]:
    """A rule so that recording progress does not need an approval every time.

    The sandbox blocks the tracker and hc. "allow" runs exactly these two
    commands outside it; a sandboxed command cannot use them to run anything else.
    """
    pattern = json.dumps([str(config.NUG_BIN), ["progress", "show"]])
    return _codex_home() / "rules" / "nug-harness.rules", (
        "# Dibuat oleh: nug setup-agent codex\n"
        "# Worker boleh mencatat kemajuan tanpa meminta izin setiap kali.\n"
        f'prefix_rule(pattern={pattern}, decision="allow")\n')
