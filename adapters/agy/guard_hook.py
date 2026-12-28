"""PreToolUse hook for Antigravity CLI. Asks whenever it cannot decide."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

try:
    from nug_harness.guard import reason_to_ask

    command = json.load(sys.stdin)["toolCall"]["args"]["CommandLine"]
    reason = reason_to_ask(command)
except Exception as error:  # agy lets the command through if a hook crashes
    reason = f"penahan nug-harness gagal memeriksa: {type(error).__name__}"

print(json.dumps({"decision": "force_ask", "reason": reason} if reason else {}))
