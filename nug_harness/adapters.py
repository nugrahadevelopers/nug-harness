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
            "model": [part.replace("{model}", model) for part in self.spec["model"]] if model else [],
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

    def parse_statusline(self, payload: dict) -> dict:
        return self._module.parse_statusline(payload)


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(f"nug_adapter_{name}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
