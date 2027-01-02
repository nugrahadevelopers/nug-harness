"""Spaces: separate coordinators, each with its own projects, work and notes."""
import re
import shutil
from datetime import datetime
from pathlib import Path

from . import config, git, store, terminal, workers
from .errors import NugError

NAME_LIMIT = 40


def find(text: str) -> str:
    """A space by its id or its name."""
    names = {name: title.lower() for name, title in _names().items()}
    match = text if text in names else next((name for name, title in names.items() if title == text.lower()), None)
    if match is None:
        raise NugError(f"Space '{text}' tidak ada. Lihat: nug space list")
    return match


def _names() -> dict:
    found = {}
    for name in config.space_ids():
        with config.in_space(name):
            found[name] = config.space_name(config.load_settings())
    return found


def _check_name(title: str, own: str | None = None) -> str:
    title = terminal.one_line(title)
    if not title or len(title) > NAME_LIMIT:
        raise NugError(f"Nama space harus diisi, maksimal {NAME_LIMIT} karakter.")
    if any(other.lower() == title.lower() for name, other in _names().items() if name != own):
        raise NugError(f"Space '{title}' sudah ada.")
    return title


def add(title: str, folders: list, herdr: str | None) -> str:
    """Set up a space. Its coordinator starts separately."""
    title = _check_name(title)
    with config.in_space(config.FIRST_SPACE):
        settings = config.load_settings()
    projects = {}
    for folder in folders:
        name, project = project_for(folder, projects)
        projects[name] = project
    # An id is never used twice: old terminals and removed spaces may still carry it.
    used = [int(found[1]) for path in [*(config.root() / "spaces").glob("s*"), *(config.root() / "removed").glob("s*")]
            if (found := re.match(r"s(\d+)", path.name))]
    name = f"s{max(used, default=1) + 1}"
    space = {"name": title, **({"herdr": herdr} if herdr else {})}
    with config.in_space(name):
        config.home().mkdir(parents=True)
        config.home().chmod(0o700)
        config.save_settings({**settings, "projects": projects, "space": space})
        with store.connect():
            pass
    _signal()
    return name


def rename(name: str, title: str) -> str:
    title = _check_name(title, own=name)
    with config.in_space(name):
        settings = config.load_settings()
        config.save_settings({**settings, "space": {**settings.get("space", {}), "name": title}})
        terminal.rename_space(config.herdr_space(settings), title)
    _signal()
    return title


def project_for(folder: str, taken: dict) -> tuple[str, dict]:
    """(name, settings) of the project in this folder, as another space knows it when there is one."""
    path = str(git.project_folder(Path(folder).expanduser().resolve()))
    for name in config.space_ids():
        with config.in_space(name):
            for known, project in config.load_settings()["projects"].items():
                if project["path"] == path and known not in taken:
                    return known, project
    base = re.sub(r"[^a-z0-9_-]+", "-", Path(path).name.lower()).strip("-_")[:26] or "proyek"
    name = next(name for name in [base, *(f"{base}-{number}" for number in range(2, 1000))] if name not in taken)
    return name, {"path": path}


def overview(name: str) -> dict:
    """What removing a space would end or leave behind."""
    with config.in_space(name):
        workers.reconcile()
        with store.connect() as db:
            running = [worker["item_id"] for worker in store.live_workers(db)]
        settings = config.load_settings()
        changes = []
        for project, options in settings["projects"].items():
            state = git.summary(Path(options["path"]))
            if state != git.NO_REPO and not state.startswith("semua sudah di-commit"):
                changes.append(f"{project}: {state}")
        return {"workers": running, "coordinator": terminal.find_by_name(config.coordinator_terminal()) is not None,
                "changes": changes, "unsaved": _unsaved()}


def remove(name: str) -> Path:
    """End everything in a space and set its records aside. Project folders are never touched."""
    if name == config.FIRST_SPACE:
        raise NugError("Space pertama tidak bisa dihapus. Ganti namanya jika perlu.")
    with config.in_space(name):
        live = workers.reconcile()
        unsaved = _unsaved()
        if unsaved:
            raise NugError("Masih ada worktree yang isinya belum tersimpan di tempat lain: " + "; ".join(unsaved))
        coordinator = config.coordinator_terminal()
        with store.connect() as db:
            running = {worker["terminal"] for worker in store.live_workers(db)}
        for address, entry in live.items():
            if address in running or entry.get("name") == coordinator:
                terminal.kill(address)
        terminal.clear_leftover(coordinator)
        for repo, path, base in _worktrees():
            git.remove_if_saved(repo, path, base)
        home = config.home()
        aside = config.root() / "removed" / f"{name}-{datetime.now():%Y%m%d-%H%M%S}"
        aside.parent.mkdir(exist_ok=True)
        shutil.move(home, aside)
    _signal()
    return aside


def _worktrees() -> list:
    with store.connect() as db:
        rows = db.execute("SELECT repo, cwd, MAX(base_branch) AS base FROM workers GROUP BY cwd").fetchall()
    own = config.home() / "worktrees"
    return [(Path(row["repo"]), Path(row["cwd"]), row["base"]) for row in rows
            if own.resolve() in Path(row["cwd"]).resolve().parents and Path(row["cwd"]).exists()]


def _unsaved() -> list:
    known = _worktrees()
    found = [f"{path.name} ({reason})" for repo, path, base in known if (reason := git.why_unsaved(repo, path, base))]
    paths = {path.resolve() for _, path, _ in known}
    return found + [f"{path.name} (tidak dikenal nug)" for path in (config.home() / "worktrees").glob("*/*")
                    if path.is_dir() and path.resolve() not in paths]


def _signal() -> None:
    config.write_atomic(config.root() / "signal" / "changed", store.now())
