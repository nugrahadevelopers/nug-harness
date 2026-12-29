"""Git worktrees for workers. Never commits or pushes, and only deletes what is saved elsewhere."""
import os
import subprocess
from pathlib import Path

from .errors import NugError

NO_REPO = "bukan repo git"

FETCH_TIMEOUT = 60
# Ignored files that tools recreate. Anything else that git ignores (.env, output/) exists only here.
REBUILDABLE = {".venv", "venv", "node_modules", "vendor", "__pycache__", ".pytest_cache", ".mypy_cache",
               ".ruff_cache", ".next", ".turbo", ".DS_Store"}


def run(repo: Path, *args: str, timeout: int = 30) -> subprocess.CompletedProcess:
    environment = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    try:
        return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True,
                              errors="replace", timeout=timeout, env=environment)
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(args, 124, "", f"tidak selesai dalam {timeout} detik")


def output(repo: Path, *args: str) -> str | None:
    result = run(repo, *args)
    return result.stdout.strip() if result.returncode == 0 else None


def is_repo(path: Path) -> bool:
    return path.is_dir() and output(path, "rev-parse", "--show-toplevel") is not None


def project_folder(path: Path) -> Path:
    """The folder a project works in: the root of its repo, or the folder itself without git."""
    if not path.is_dir():
        raise NugError(f"Folder {path} tidak ditemukan.")
    folder = Path(output(path, "rev-parse", "--show-toplevel") or path)
    home = Path.home().resolve()
    if folder == home or folder in home.parents:
        # A worker may change every file in its folder without asking.
        raise NugError(f"Folder {folder} terlalu luas untuk satu proyek. Pilih folder di dalamnya.")
    return folder


def current_branch(repo: Path) -> str | None:
    return output(repo, "symbolic-ref", "--short", "HEAD")


def _exists(repo: Path, ref: str) -> bool:
    return output(repo, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}") is not None


def _is_ancestor(repo: Path, older: str, newer: str) -> bool:
    return run(repo, "merge-base", "--is-ancestor", older, newer).returncode == 0


def choose_start(repo: Path, base: str | None) -> tuple[str, str, list]:
    """Pick (base branch, ref to branch from, notices), preferring the newest code."""
    notices = []
    has_origin = "origin" in (output(repo, "remote") or "").split()
    if has_origin:
        fetched = run(repo, "fetch", "--quiet", "origin", timeout=FETCH_TIMEOUT)
        if fetched.returncode != 0:
            notices.append("origin tidak bisa diambil, memakai kode yang sudah ada di Mac ini")
        remote_head = output(repo, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")
        base = base or (remote_head.removeprefix("origin/") if remote_head else None)
    base = base or current_branch(repo)
    if not base:
        raise NugError(f"Branch dasar {repo} tidak diketahui. Isi 'base' pada proyek ini di settings.json.")
    local, remote = f"refs/heads/{base}", f"refs/remotes/origin/{base}"
    if not _exists(repo, remote):
        if not _exists(repo, local):
            raise NugError(f"Branch '{base}' tidak ada atau belum punya commit di {repo}.")
        return base, local, notices
    if _exists(repo, local) and not _is_ancestor(repo, local, remote):
        if _is_ancestor(repo, remote, local):
            notices.append(f"{base} di Mac ini punya commit yang belum di-push; worker mulai dari sana")
            return base, local, notices
        notices.append(f"{base} di Mac ini berbeda arah dengan origin; worker mulai dari origin")
    return base, remote, notices


def fetch(repo: Path) -> None:
    """Learn what is on origin. Changes no branch and no file of the user."""
    result = run(repo, "fetch", "--quiet", "origin", timeout=FETCH_TIMEOUT)
    if result.returncode != 0:
        reason = next((line for line in result.stderr.splitlines() if line.strip()), "tanpa keterangan")
        raise NugError(f"Remote tidak bisa dihubungi: {reason.strip()}")


def add_worktree(repo: Path, path: Path, branch: str, start: str) -> None:
    if path.exists():
        same_repo = output(path, "rev-parse", "--path-format=absolute", "--git-common-dir")
        if same_repo and same_repo == output(repo, "rev-parse", "--path-format=absolute", "--git-common-dir") \
                and current_branch(path) == branch:
            return  # left over from an earlier start of the same item
        raise NugError(f"{path} sudah ada dan bukan worktree untuk {branch}.")
    path.parent.mkdir(parents=True, exist_ok=True)
    if _exists(repo, f"refs/heads/{branch}"):
        result = run(repo, "worktree", "add", str(path), branch, timeout=120)
    else:
        result = run(repo, "worktree", "add", "--no-track", "-b", branch, str(path), start, timeout=120)
    if result.returncode != 0:
        raise NugError(f"Worktree gagal dibuat: {result.stderr.strip()}")


def why_unsaved(repo: Path, path: Path, base: str | None) -> str | None:
    """What would be lost with this worktree, or None when everything is saved elsewhere."""
    git_dir = output(path, "rev-parse", "--path-format=absolute", "--git-dir")
    common = output(path, "rev-parse", "--path-format=absolute", "--git-common-dir")
    if not git_dir or git_dir == common or common != output(
            repo, "rev-parse", "--path-format=absolute", "--git-common-dir"):
        return "bukan worktree dari proyek ini"
    status = run(path, "status", "--porcelain", "-z", "--ignored")
    if status.returncode != 0:
        return "kondisi git tidak bisa dibaca"
    # A rename adds a second entry without a prefix; it never starts with "!! ", so it counts as a change.
    entries = [entry for entry in status.stdout.split("\0") if entry]
    if any(not entry.startswith("!! ") for entry in entries):
        return "ada file yang belum di-commit"
    kept = [name for name in (entry[3:].rstrip("/") for entry in entries) if Path(name).name not in REBUILDABLE]
    if kept:
        return f"ada file yang tidak dicatat git: {', '.join(kept[:3])}"
    saved = ["--remotes"] + ([f"refs/heads/{base}"] if base and _exists(repo, f"refs/heads/{base}") else [])
    unsaved = output(path, "rev-list", "--count", "HEAD", "--not", *saved)
    if unsaved != "0":
        return f"{unsaved or 'beberapa'} commit belum ada di {base or 'branch utama'} dan belum di-push"
    return None


def remove_if_saved(repo: Path, path: Path, base: str | None) -> str | None:
    """Delete a worktree when nothing would be lost. Returns why it was kept, or None when removed."""
    reason = why_unsaved(repo, path, base)
    if reason:
        return reason
    # Without --force git itself refuses when something changed since the checks above.
    result = run(repo, "worktree", "remove", str(path), timeout=180)
    return None if result.returncode == 0 else f"git menolak: {result.stderr.strip()}"


def summary(path: Path) -> str:
    """One line about work that exists only here."""
    status = output(path, "status", "--porcelain")
    if status is None:
        return "folder sudah dihapus" if not path.exists() else "kondisi git tidak bisa dibaca" if is_repo(path) else NO_REPO
    changed = len(status.splitlines())
    parts = [f"{changed} file belum di-commit" if changed else "semua sudah di-commit"]
    unpushed = output(path, "rev-list", "--count", "HEAD", "--not", "--remotes")
    if unpushed and unpushed != "0" and output(path, "remote"):
        parts.append(f"{unpushed} commit belum di-push")
    return ", ".join(parts)
