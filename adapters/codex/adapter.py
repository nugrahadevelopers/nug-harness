"""Codex CLI. Its own sandbox is the guard: .git is read-only and the network is off,
so commit, push and deploy need approval. approvals_reviewer="user" matters as much as the
sandbox: Codex may resolve to auto_review, where another model answers instead of the user."""
import json
import os
import subprocess
from pathlib import Path

from nug_harness import config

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


def setup_file() -> tuple[Path, str]:
    """A rule so that recording progress does not need an approval every time.

    The sandbox blocks the tracker and hc. "allow" runs exactly these two
    commands outside it; a sandboxed command cannot use them to run anything else.
    """
    home = Path(os.environ.get("CODEX_HOME") or "~/.codex").expanduser()
    pattern = json.dumps([str(config.NUG_BIN), ["progress", "show"]])
    return home / "rules" / "nug-harness.rules", (
        "# Dibuat oleh: nug setup-agent codex\n"
        "# Worker boleh mencatat kemajuan tanpa meminta izin setiap kali.\n"
        f'prefix_rule(pattern={pattern}, decision="allow")\n')
