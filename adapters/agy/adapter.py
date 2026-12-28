"""Antigravity CLI: session-only settings, a guard hook, and status line usage."""
import json
import shlex
import subprocess
from pathlib import Path

from nug_harness import config

# agy starts in auto mode unless told otherwise, so every level is spelled out.
AGENT_MODES = {"ask": "", "edit": "accept-edits", "auto": "auto"}
QUOTA_LABELS = {"gemini-5h": "Gemini, 5 jam", "gemini-weekly": "Gemini, mingguan",
                "3p-5h": "Claude dan GPT, 5 jam", "3p-weekly": "Claude dan GPT, mingguan"}
GUARD_HOOK = Path(__file__).resolve().parent / "guard_hook.py"


def prepare(context, mode: str) -> dict:
    """Write this session's files outside the project, so its repo stays clean."""
    guard_dir = context.runtime_dir / "guard"
    hook = {"type": "command", "command": shlex.join(["python3", "-I", str(GUARD_HOOK)]), "timeout": 10}
    config.write_atomic(
        guard_dir / ".agents" / "hooks.json",
        json.dumps({"nug-guard": {"PreToolUse": [{"matcher": "run_command", "hooks": [hook]}]}}, indent=2),
    )
    statusline = [str(config.NUG_BIN), "statusline", "--owner", context.owner, "--agent", "agy"]
    settings = context.runtime_dir / "agy-settings.json"
    config.write_atomic(settings, json.dumps({
        "agentMode": AGENT_MODES[mode],
        "toolPermission": "request-review",
        "permissions": {
            # Unlisted commands ask by default. A broad command(git) would let
            # "git -C . push" slip past an ask rule for "git push".
            "allow": [f"command({command})" for command in context.allow_commands],
            "deny": [f"write_file({path})" for path in context.protected_paths],
        },
        "statusLine": {"type": "command", "command": shlex.join(statusline)},
    }, indent=2))
    return {"settings": settings, "guard_dir": guard_dir}


def model_args(model: str) -> list:
    return ["--model", model]


def list_models() -> dict:
    """Lines look like: gemini-4-hydrogen-medium<TAB>Gemini Hydrogen (Medium)."""
    try:
        result = subprocess.run(["agy", "models"], capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return {}
    rows = (line.split("\t", 1) for line in result.stdout.splitlines() if "\t" in line)
    return {name.strip(): label.strip() for name, label in rows} if result.returncode == 0 else {}


def parse_statusline(payload: dict) -> dict:
    return {
        "session_id": payload.get("conversation_id"),
        "cost_usd": (payload.get("cost") or {}).get("total_usd"),
        "context_percent": (payload.get("context_window") or {}).get("used_percentage"),
        "quota": [
            {"label": label, "remaining": entry.get("remaining_fraction"), "resets_at": entry.get("reset_time")}
            for key, label in QUOTA_LABELS.items() if (entry := (payload.get("quota") or {}).get(key))
        ],
    }
