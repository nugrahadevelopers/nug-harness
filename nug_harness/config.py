"""Paths and settings. Everything personal lives in NUG_HOME, outside the repo."""
import json
import os
import re
from contextlib import contextmanager
from pathlib import Path

from .errors import NugError

REPO_ROOT = Path(__file__).resolve().parent.parent
NUG_BIN = REPO_ROOT / "bin" / "nug"
# The first space keeps its files in the root itself; every other one has a folder in "spaces".
FIRST_SPACE = "nug"
FIRST_SPACE_NAME = "Utama"
SPACE_ID = re.compile(r"nug|s[1-9]\d{0,2}")
_chosen_space = None  # set by in_space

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


def root() -> Path:
    return Path(os.environ.get("NUG_HOME") or "~/.nug-harness").expanduser()


def space() -> str:
    """The space this command works in. Agents get theirs through NUG_SPACE."""
    chosen = _chosen_space or os.environ.get("NUG_SPACE") or FIRST_SPACE
    if not SPACE_ID.fullmatch(chosen):
        raise NugError(f"Space '{chosen}' tidak valid.")
    return chosen


@contextmanager
def in_space(name: str):
    global _chosen_space
    previous, _chosen_space = _chosen_space, name
    try:
        yield
    finally:
        _chosen_space = previous


def space_ids() -> list:
    """Every space that has been set up, oldest first."""
    found = [path.parent.name for path in (root() / "spaces").glob("s*/settings.json")
             if SPACE_ID.fullmatch(path.parent.name)]
    return [FIRST_SPACE, *sorted(found, key=lambda name: int(name[1:]))]


def home() -> Path:
    """Where the current space keeps its settings, data, coordinator and worktrees."""
    return root() if space() == FIRST_SPACE else root() / "spaces" / space()


def coordinator_terminal() -> str:
    # hc names are unique on the whole computer, so the other spaces add their id.
    return "koordinator" if space() == FIRST_SPACE else f"koordinator-{space()}"


def worker_terminal(item_id: str) -> str:
    name = f"w-{item_id}" if space() == FIRST_SPACE else f"{space()}-{item_id}"
    if len(name) > 32:
        raise NugError(f"Nama item '{item_id}' terlalu panjang. Pakai maksimal {32 - len(name) + len(item_id)} karakter.")
    return name


def space_name(settings: dict) -> str:
    return settings.get("space", {}).get("name") or (FIRST_SPACE_NAME if space() == FIRST_SPACE else space())


def herdr_space(settings: dict) -> str:
    """The Herdr space that shows this one."""
    return settings.get("space", {}).get("herdr") or (FIRST_SPACE if space() == FIRST_SPACE else f"nug-{space()}")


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


def other_spaces_with(path: str) -> list:
    """Names of the other spaces that hold the project in this folder too."""
    found = []
    for name in space_ids():
        if name != space():
            with in_space(name):
                settings = load_settings()
                if any(project["path"] == path for project in settings["projects"].values()):
                    found.append(space_name(settings))
    return found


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
