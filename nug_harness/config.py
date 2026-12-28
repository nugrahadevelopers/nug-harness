"""Paths and settings. Everything personal lives in NUG_HOME, outside the repo."""
import json
import os
import re
from pathlib import Path

from .errors import NugError

REPO_ROOT = Path(__file__).resolve().parent.parent
NUG_BIN = REPO_ROOT / "bin" / "nug"
COORDINATOR_TERMINAL = "koordinator"
HERDR_SPACE = "nug"

DEFAULT_SETTINGS = {
    "coordinator_name": "Koordinator",
    "user_name": "Anda",
    "default_agent": "agy",
    "coordinator_agent": "agy",
    "max_workers": 4,
    "worker_mode": "edit",
    # Per agent, e.g. {"agy": {"coordinator_model": "...", "worker_model": "..."}}
    "agents": {},
    # name -> {"path", "agent"?, "model"?, "base"?, "worktree"?, "mode"?, "allow_commands"?}
    "projects": {},
}

# hc terminal names are limited to 32 characters and "w-" takes two of them.
ID_PATTERN = re.compile(r"[a-z0-9][a-z0-9_-]{0,29}")


def home() -> Path:
    return Path(os.environ.get("NUG_HOME") or "~/.nug-harness").expanduser()


def coordinator_dir() -> Path:
    return home() / "coordinator"


def check_id(value: str, label: str) -> str:
    if not ID_PATTERN.fullmatch(value):
        raise NugError(
            f"{label} '{value}' tidak valid: pakai huruf kecil, angka, - atau _, maksimal 30 karakter."
        )
    return value


def settings_path() -> Path:
    return home() / "settings.json"


def load_settings() -> dict:
    path = settings_path()
    if not path.exists():
        raise NugError("nug-harness belum disiapkan. Jalankan: nug setup")
    try:
        stored = json.loads(path.read_text())
    except json.JSONDecodeError as error:
        raise NugError(f"{path} bukan JSON yang valid: {error}") from error
    if not isinstance(stored, dict):
        raise NugError(f"{path} harus berisi objek JSON.")
    return {**DEFAULT_SETTINGS, **stored}


def save_settings(settings: dict) -> None:
    write_atomic(settings_path(), json.dumps(settings, indent=2, ensure_ascii=False) + "\n")


def write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary.write_text(text)
    temporary.replace(path)


def get_project(settings: dict, name: str) -> dict:
    project = settings["projects"].get(name)
    if project is None:
        known = ", ".join(sorted(settings["projects"])) or "belum ada"
        raise NugError(f"Proyek '{name}' tidak terdaftar. Yang terdaftar: {known}.")
    return project
