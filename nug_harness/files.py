"""Files of a project for the panel: list, find, search, create, rename and trash.

The panel reads and saves text itself, through Herdr, which refuses to overwrite a file
that changed meanwhile. Everything here stays inside the project's folder.
"""
import os
import shutil
import subprocess
from pathlib import Path

from . import config, store
from .errors import NugError
from .git import is_repo, output, run

PER_FOLDER = 1000
LISTED = 50000  # names that a search by name goes through
FOUND = 60
HITS = 500
LINE_LENGTH = 200
SEARCH_TIMEOUT = 20
ORIGINAL_LIMIT = 1_000_000  # the editor opens nothing larger
HIDDEN = {".git", ".DS_Store"}
# Without git nothing says what is generated, so these are left out of searches.
GENERATED = ("node_modules", ".venv", "venv", "vendor", "__pycache__", ".next", "dist", "build")
# command -> (name, how it takes a line)
EDITORS = {"zed": ("Zed", "{path}:{line}"), "code": ("VS Code", "-g {path}:{line}"), "cursor": ("Cursor", "-g {path}:{line}"),
           "subl": ("Sublime Text", "{path}:{line}")}


def root_of(settings: dict, target: str) -> Path:
    """A project's folder, or with "@item" the folder its worker is in."""
    if not target.startswith("@"):
        folder = Path(config.get_project(settings, target)["path"])
    else:
        with store.connect() as db:
            worker = store.last_worker(db, target[1:])
        if worker is None:
            raise NugError(f"Item '{target[1:]}' tidak punya folder kerja.")
        folder = Path(worker["cwd"])
    if not folder.is_dir():
        raise NugError(f"Folder {folder} tidak ditemukan.")
    return folder.resolve()


def _inside(root: Path, name: str, exists: bool = True) -> Path:
    """The path of a name in the project. Its folder is resolved, the name itself is not, so a link stays a link."""
    parts = Path(name).parts
    if not parts or Path(name).is_absolute() or ".." in parts or ".git" in parts or "\0" in name:
        raise NugError(f"Path '{name}' tidak valid.")
    path = root / name
    if root != path.parent.resolve() and root not in path.parent.resolve().parents:
        raise NugError(f"'{name}' berada di luar folder proyek.")
    if exists and not os.path.lexists(path):
        raise NugError(f"'{name}' sudah tidak ada.")
    return path


# ---------- looking ----------

def listing(root: Path, folders: list, settings: dict) -> dict:
    found = {}
    for name in ["", *folders]:
        try:
            found[name] = _entries(root if name == "" else _inside(root, name))
        except (NugError, OSError):
            continue  # removed since the panel opened it
    editor = _editor(settings)
    return {"root": str(root), "branch": output(root, "symbolic-ref", "--short", "HEAD"), "folders": found,
            "marks": _marks(root), "editor": EDITORS.get(editor, (editor,))[0] if editor else None}


def _entries(folder: Path) -> list:
    entries = []
    with os.scandir(folder) as scan:
        for entry in scan:
            if entry.name not in HIDDEN:
                entries.append({"name": entry.name, "dir": entry.is_dir(), "link": entry.is_symlink()})
    entries.sort(key=lambda entry: (not entry["dir"], entry["name"].lower()))
    return entries[:PER_FOLDER]


def _marks(root: Path) -> dict:
    """path -> new, changed or ignored. A folder stands for everything in it."""
    status = run(root, "status", "--porcelain", "-z", "--ignored", "--untracked-files=normal")
    if status.returncode != 0:
        return {}
    marks, entries = {}, iter(status.stdout.split("\0"))
    for entry in entries:
        code, name = entry[:2], entry[3:].rstrip("/")
        if not name:
            continue
        if "R" in code or "C" in code:
            next(entries, None)  # the name it had before
        marks[name] = "ignored" if code == "!!" else "new" if code == "??" or "A" in code or "R" in code else "changed"
    return marks


def _names(root: Path) -> list:
    if is_repo(root):
        listed = run(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z").stdout
        # A file that is gone but not committed as such is still listed.
        return [name for name in dict.fromkeys(listed.split("\0")) if name and os.path.lexists(root / name)][:LISTED]
    found = []
    for folder, folders, names in os.walk(root):
        folders[:] = sorted(name for name in folders if name not in HIDDEN and name not in GENERATED)
        found += [os.path.relpath(os.path.join(folder, name), root) for name in sorted(names) if name not in HIDDEN]
        if len(found) >= LISTED:
            break
    return found[:LISTED]


def find(root: Path, query: str) -> list:
    """Files by name, best match first."""
    wanted = query.lower().replace(" ", "")
    ranked = [(rank, len(name), name) for name in _names(root) if (rank := _rank(name.lower(), wanted)) is not None]
    return [name for *_, name in sorted(ranked)[:FOUND]]


def _rank(name: str, wanted: str) -> int | None:
    last = name.rsplit("/", 1)[-1]
    for rank, matches in enumerate((last.startswith(wanted), wanted in last, wanted in name)):
        if matches:
            return rank
    letters = iter(name)
    return 3 if all(letter in letters for letter in wanted) else None


def search(root: Path, query: str) -> dict:
    """Lines that contain the text. Capitals only matter when the text has some."""
    repo = is_repo(root)
    where = [] if repo else [f":(exclude,glob)**/{name}/**" for name in GENERATED]
    options = [*(["--untracked"] if repo else ["--no-index"]), *([] if query != query.lower() else ["-i"])]
    result = run(root, "grep", "-nIF", "--column", "-z", "--no-color", "--max-depth=40", *options, "-e", query, "--", ".", *where,
                 timeout=SEARCH_TIMEOUT)
    if result.returncode not in (0, 1):
        raise NugError(f"Pencarian gagal: {result.stderr.strip()}")
    files, total = {}, 0
    for line in result.stdout.split("\n"):
        fields = line.split("\0", 3)
        if len(fields) != 4:
            continue
        total += 1
        if total <= HITS:
            name, number, column, text = fields
            start = max(0, int(column) - 40)
            files.setdefault(name, []).append({"line": int(number), "text": text[start:start + LINE_LENGTH].strip()})
    return {"files": [{"path": name, "hits": hits} for name, hits in files.items()], "total": total, "truncated": total > HITS}


def original(root: Path, name: str) -> dict:
    """The file as the last commit has it; None without git, or when it is not committed yet."""
    _inside(root, name, exists=False)
    shown = run(root, "show", "--no-textconv", f"HEAD:./{name}")
    text = shown.stdout if shown.returncode == 0 else None
    return {"text": None if text is None or "\0" in text or len(text) > ORIGINAL_LIMIT else text}


# ---------- changing ----------

def _new(root: Path, name: str) -> Path:
    path = _inside(root, name.strip().rstrip("/"), exists=False)
    if os.path.lexists(path):
        raise NugError(f"'{name}' sudah ada.")
    return path


def create(root: Path, name: str, folder: bool) -> str:
    path = _new(root, name)
    if folder:
        path.mkdir(parents=True)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch(exist_ok=False)
    return str(path.relative_to(root))


def rename(root: Path, name: str, new: str) -> str:
    path, wanted = _inside(root, name), new.strip()
    # On a Mac "a.txt" and "A.txt" are the same file, which may still be renamed.
    same = wanted.lower() == name.lower() and wanted != name
    target = _inside(root, wanted, exists=False) if same else _new(root, wanted)
    if path.is_dir() and path in target.parents:
        raise NugError("Folder tidak bisa dipindahkan ke dalam dirinya sendiri.")
    target.parent.mkdir(parents=True, exist_ok=True)
    path.rename(target)
    return str(target.relative_to(root))


def trash(root: Path, name: str) -> None:
    """Never deletes: without a trash on this computer it refuses."""
    path = _inside(root, name)
    command = next(([found, *rest] for program, *rest in (("trash",), ("gio", "trash")) if (found := shutil.which(program))), None)
    if command is None:
        raise NugError("Komputer ini tidak punya perintah untuk memindahkan file ke Trash.")
    result = subprocess.run([*command, str(path)], capture_output=True, text=True, timeout=60)
    if result.returncode != 0 or os.path.lexists(path):
        raise NugError(f"'{name}' gagal dipindahkan ke Trash: {result.stderr.strip()}")


# ---------- other programs ----------

def _editor(settings: dict) -> str | None:
    chosen = settings.get("editor")
    return chosen if chosen else next((command for command in EDITORS if shutil.which(command)), None)


def open_outside(root: Path, name: str, settings: dict, line: int | None) -> str:
    path = _inside(root, name)
    editor = _editor(settings)
    if editor is None:
        raise NugError("Editor lain tidak ditemukan. Isi 'editor' di settings.json dengan perintahnya.")
    _, form = EDITORS.get(editor, (editor, "{path}"))
    arguments = [part.format(path=path, line=line or 1) for part in form.split(" ")]
    try:
        subprocess.Popen([editor, *arguments], cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError as error:
        raise NugError(f"{editor} tidak bisa dijalankan: {error}") from error
    return editor
