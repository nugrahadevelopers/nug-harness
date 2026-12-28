"""Loads agent adapters. The rest of the code never mentions an agent by name."""
import importlib.util
import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from . import config
from .errors import NugError

ADAPTERS_DIR = config.REPO_ROOT / "adapters"
PLACEHOLDER = re.compile(r"\{(\w+)\}")


@dataclass
class LaunchContext:
    """What an adapter needs to know to prepare one session."""
    owner: str
    runtime_dir: Path
    allow_commands: list = field(default_factory=list)
    protected_paths: list = field(default_factory=list)


class Adapter:
    def __init__(self, name: str):
        folder = ADAPTERS_DIR / name
        if not re.fullmatch(r"[a-z0-9_-]+", name) or not (folder / "adapter.json").exists():
            known = ", ".join(sorted(p.parent.name for p in ADAPTERS_DIR.glob("*/adapter.json")))
            raise NugError(f"Agent '{name}' belum didukung. Yang tersedia: {known}.")
        self.name = name
        self.spec = json.loads((folder / "adapter.json").read_text())
        self.program = self.spec["start"][0]
        self._module = _load_module(name, folder / "adapter.py")

    def argv(self, action: str, context: LaunchContext, mode: str, model: str | None, **values) -> list:
        """Build the command line for 'start' or 'resume'."""
        if mode not in self.spec["modes"]:
            raise NugError(f"Tingkat izin '{mode}' tidak dikenal. Pilih: {', '.join(self.spec['modes'])}.")
        values.update(self._module.prepare(context, mode))
        expansions = {
            "mode": self.spec["modes"][mode],
            "model": self._module.model_args(model) if model else [],
            "limits": self.spec.get("limits", []),
        }
        argv = []
        for part in self.spec[action]:
            whole = PLACEHOLDER.fullmatch(part)
            if whole and whole[1] in expansions:
                argv.extend(expansions[whole[1]])
            else:
                # One pass only: braces inside the task text stay as they are.
                argv.append(PLACEHOLDER.sub(lambda match: str(values[match[1]]), part))
        return argv

    def list_models(self) -> dict:
        return self._module.list_models()

    def require_role(self, role: str) -> None:
        if role not in self.spec["roles"]:
            raise NugError(f"Agent '{self.name}' belum bisa dipakai sebagai {role}.")

    def setup_file(self) -> tuple[Path, str] | None:
        """A file the agent needs once per machine, or None. Only the user installs it."""
        return self._module.setup_file() if hasattr(self._module, "setup_file") else None

    def is_set_up(self) -> bool:
        needed = self.setup_file()
        return needed is None or (needed[0].exists() and needed[0].read_text() == needed[1])

    def parse_statusline(self, payload: dict) -> dict:
        if not hasattr(self._module, "parse_statusline"):
            raise NugError(f"Agent '{self.name}' tidak melaporkan pemakaian.")
        return self._module.parse_statusline(payload)

    def read_usage(self, session_id: str) -> dict | None:
        """Usage from the agent's own session record, or None when it keeps none."""
        return self._module.read_usage(session_id) if hasattr(self._module, "read_usage") else None

    def read_quota(self) -> dict | None:
        """The account's limits, for agents whose quota can be read without a running worker."""
        return self._module.read_quota() if hasattr(self._module, "read_quota") else None


def names_for(role: str) -> list:
    """Agents that can take this role."""
    return [name for name in sorted(path.parent.name for path in ADAPTERS_DIR.glob("*/adapter.json"))
            if role in Adapter(name).spec["roles"]]


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(f"nug_adapter_{name}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
