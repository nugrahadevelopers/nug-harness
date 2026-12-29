"""Reads a project's git history for the panel and arranges it in lanes. Never changes a repo."""
import re
from datetime import datetime
from pathlib import Path

from . import store
from .errors import NugError
from .git import is_repo, output, run

LIMIT = 300
MAX_FILES = 200
HASH = re.compile(r"[0-9a-f]{7,64}")
GITHUB = re.compile(r"github\.com[:/](?P<name>[\w.-]+/[\w.-]+?)(?:\.git)?/?$")
FIELDS = "%H%x1f%P%x1f%an%x1f%cI%x1f%s"
KINDS = {"heads": "branch", "remotes": "remote", "tags": "tag"}
# What a repo's own settings may not do while its history is shown.
SAFE_DIFF = ("--no-ext-diff", "--no-textconv")


def commits(repo: Path) -> dict:
    """The newest commits of every branch, with folders that hold uncommitted work on top."""
    if not is_repo(repo):
        return {"rows": [], "lanes": 1, "has_remote": False, "unpushed": 0, "truncated": False, "fetched_at": None,
                "is_repo": False}
    has_remote = bool(output(repo, "remote"))
    head = output(repo, "rev-parse", "--verify", "--quiet", "HEAD^{commit}")
    log = run(repo, "log", "-z", "--topo-order", f"--max-count={LIMIT + 1}", f"--format={FIELDS}",
              "--branches", "--remotes", "--tags", *(["HEAD"] if head else []))
    if log.returncode != 0:
        raise NugError(f"Riwayat git tidak terbaca: {log.stderr.strip()}")
    found = [_parse(entry) for entry in log.stdout.split("\0") if entry]
    local = set()
    if has_remote:
        listed = output(repo, "rev-list", "--branches", *(["HEAD"] if head else []), "--not", "--remotes")
        local = set((listed or "").split())
    refs, live = _refs(repo), _live_workers(repo)
    for entry in found:
        entry["pushed"] = entry["hash"] not in local
        entry["refs"] = [{**ref, "item": live["branches"].get(ref["name"]) if ref["kind"] == "branch" else None}
                         for ref in refs.get(entry["hash"], [])]
    folders = _folders_with_changes(repo, live["folders"])
    rows = folders + found[:LIMIT]
    upstream = output(repo, "rev-parse", "--verify", "--quiet", "@{upstream}^{commit}")
    behind = bool(head and upstream and head != upstream
                  and run(repo, "merge-base", "--is-ancestor", head, upstream).returncode == 0)
    main = folders[0]["hash"] if folders and folders[0]["parents"] == [head] and not behind else upstream if behind else head
    fetched = _common_dir(repo) / "FETCH_HEAD"
    return {
        "rows": rows, "lanes": arrange(rows, main), "has_remote": has_remote, "unpushed": len(local),
        "is_repo": True, "truncated": len(found) > LIMIT,
        "fetched_at": datetime.fromtimestamp(fetched.stat().st_mtime).astimezone().isoformat(timespec="seconds")
        # git empties the file before it tries, so an empty one says nothing about the last success.
        if fetched.exists() and fetched.stat().st_size else None,
    }


def arrange(rows: list, main: str | None) -> int:
    """Give every row its lane and the lines through it. Returns how many lanes are needed.

    rows: newest first, children before parents, each with "hash" and "parents".
    main: the hash that owns lane 0, so the checked-out branch always runs straight down.
    A line is [from lane, to lane, part, color, dashed]; part is "top", "bottom" or "full".
    """
    # One entry per lane: the hash it leads to, its color, and whether anything was drawn in it yet.
    lanes = [{"next": main, "color": 0, "drawn": False, "dashed": False}] if main else []
    colors, width = 0, 1
    for row in rows:
        reached = [index for index, lane in enumerate(lanes) if lane and lane["next"] == row["hash"]]
        if reached:
            column = reached[0]
        else:
            column = _free_lane(lanes)
            lanes[column] = {"next": row["hash"], "color": None, "drawn": False, "dashed": False}
        lines = [[index, column if index in reached or index == column else index,
                  "top" if lane["next"] == row["hash"] else "full", lane["color"], lane["dashed"]]
                 for index, lane in enumerate(lanes) if lane and lane["drawn"]]
        color, draft = lanes[column]["color"], bool(row.get("folder"))
        if color is None:
            colors += 1
            color = colors
        row["lane"], row["color"] = column, color
        for index in reached:
            lanes[index] = None
        lanes[column] = None
        for number, parent in enumerate(row["parents"]):
            # The first parent keeps the lane; another one joins the lane that already leads there.
            target = column if number == 0 else next(
                (index for index, lane in enumerate(lanes) if lane and lane["next"] == parent and lane["drawn"]), None)
            if target is None:
                target = _free_lane(lanes)
            if lanes[target] is None:
                if number:
                    colors += 1
                lanes[target] = {"next": parent, "color": colors if number else color, "drawn": True, "dashed": draft}
            lines.append([column, target, "bottom", lanes[target]["color"], draft])
        row["lines"] = lines
        while lanes and lanes[-1] is None:
            lanes.pop()
        width = max(width, len(lanes), column + 1, *(max(line[:2]) + 1 for line in lines), 1)
    return width


def _free_lane(lanes: list) -> int:
    for index, lane in enumerate(lanes):
        if lane is None:
            return index
    lanes.append(None)
    return len(lanes) - 1


def commit(repo: Path, name: str) -> dict:
    """One commit: its message, files, and the work that was running when it was made."""
    if not HASH.fullmatch(name):
        raise NugError(f"Hash '{name}' tidak valid.")
    shown = run(repo, "show", "--no-patch", f"--format={FIELDS}%x1f%b", f"{name}^{{commit}}")
    if shown.returncode != 0:
        raise NugError(f"Commit {name} tidak ditemukan. Mungkin riwayatnya baru saja berubah.")
    header, _, body = shown.stdout.rpartition("\x1f")
    entry = _parse(header)
    # A merge is compared with the branch it was merged into.
    show = ("show", "-z", "--format=", "-M", "-m", "--first-parent", *SAFE_DIFF)
    files = _files(run(repo, *show, "--numstat", entry["hash"]).stdout,
                   run(repo, *show, "--name-status", entry["hash"]).stdout)
    branches = (output(repo, "for-each-ref", "--contains", entry["hash"], "--format=%(refname)",
                       "refs/heads", "refs/remotes") or "").split()
    github = GITHUB.search(output(repo, "remote", "get-url", "origin") or "")
    pushed = any(branch.startswith("refs/remotes/") for branch in branches)
    return {
        **entry, "body": body.strip(), "files": files[:MAX_FILES], "file_count": len(files), "pushed": pushed,
        "refs": _refs(repo).get(entry["hash"], []),
        "url": f"https://github.com/{github['name']}/commit/{entry['hash']}" if github and pushed else None,
        "item": _item_at(repo, entry["time"], {branch.removeprefix("refs/heads/") for branch in branches}),
    }


def uncommitted(repo: Path, folder: str) -> dict:
    """What is not committed in the project folder or one of its worktrees."""
    if folder not in _worktrees(repo):
        raise NugError(f"{folder} bukan folder dari proyek ini.")
    path = Path(folder)
    status = run(path, "status", "--porcelain", "-z", "--untracked-files=all")
    if status.returncode != 0:
        raise NugError(f"Kondisi git di {folder} tidak bisa dibaca.")
    counts = _counts(run(path, "diff", "HEAD", "-z", "-M", "--numstat", *SAFE_DIFF).stdout)
    files, entries = [], iter([entry for entry in status.stdout.split("\0") if entry])
    for entry in entries:
        code, name = entry[:2], entry[3:]
        if "R" in code or "C" in code:
            next(entries, None)  # the name it had before
        kind = "added" if "?" in code or "A" in code else "deleted" if "D" in code else "renamed" if "R" in code else "changed"
        added, removed = counts.get(name, (None, None))
        files.append({"path": name, "kind": kind, "added": added, "removed": removed})
    return {"folder": folder, "branch": output(path, "symbolic-ref", "--short", "HEAD"),
            "files": files[:MAX_FILES], "file_count": len(files), "item": _live_workers(repo)["folders"].get(folder)}


def _parse(entry: str) -> dict:
    name, parents, author, time, subject = entry.lstrip("\n").split("\x1f", 4)
    return {"hash": name, "parents": parents.split(), "author": author, "time": time, "subject": subject}


def _refs(repo: Path) -> dict:
    """hash -> the names that point at it, the checked-out branch and its remote first."""
    current = output(repo, "symbolic-ref", "--short", "HEAD")
    listed = output(repo, "for-each-ref", "--format=%(refname) %(objectname) %(*objectname)",
                    "refs/heads", "refs/remotes", "refs/tags") or ""
    found = {}
    for line in listed.splitlines():
        # An annotated tag is an object of its own; the last hash is the commit it names.
        name, *hashes = line.split()
        _, kind, short = name.split("/", 2)
        if not (kind == "remotes" and short.endswith("/HEAD")):
            found.setdefault(hashes[-1], []).append({"name": short, "kind": KINDS[kind]})
    order = {current: 0, f"origin/{current}": 1}
    return {name: sorted(refs, key=lambda ref: order.get(ref["name"], 2)) for name, refs in found.items()}


def _common_dir(repo: Path) -> Path:
    return Path(output(repo, "rev-parse", "--path-format=absolute", "--git-common-dir") or repo)


def _worktrees(repo: Path) -> dict:
    """folder -> the commit it is on, the project folder first."""
    found, folder = {}, None
    for line in run(repo, "worktree", "list", "--porcelain", "-z").stdout.split("\0"):
        key, _, value = line.partition(" ")
        if key == "worktree":
            folder = value
        elif key == "HEAD" and Path(folder).is_dir():
            found[folder] = value
    return found


def _folders_with_changes(repo: Path, items: dict) -> list:
    """Uncommitted work, shaped like a commit on top of the one its folder is on."""
    rows = []
    for folder, head in _worktrees(repo).items():
        status = run(Path(folder), "status", "--porcelain", "-z", "--untracked-files=all").stdout
        count = sum(1 for entry in status.split("\0") if re.match(r"[ MADRCUT?!]{2} ", entry))
        if count:
            known = head.strip("0")  # all zeros before the first commit
            rows.append({"hash": f"folder:{folder}", "parents": [head] if known else [], "folder": folder,
                         "files": count, "item": items.get(folder), "refs": [], "pushed": False})
    return rows


def _live_workers(repo: Path) -> dict:
    with store.connect() as db:
        live = [worker for worker in store.live_workers(db) if worker["repo"] == str(repo)]
    return {"branches": {worker["branch"]: worker["item_id"] for worker in live if worker["branch"]},
            "folders": {worker["cwd"]: worker["item_id"] for worker in live}}


def _item_at(repo: Path, time: str, branches: set) -> dict | None:
    """The work whose worker was running on one of these branches at that moment."""
    moment = datetime.fromisoformat(time)
    with store.connect() as db:
        rows = db.execute("SELECT workers.branch, started_at, ended_at, items.id, items.title, items.status"
                          " FROM workers JOIN items ON items.id = item_id WHERE repo = ? ORDER BY workers.id DESC",
                          (str(repo),)).fetchall()
    for row in rows:
        ended = row["ended_at"]
        if row["branch"] in branches and datetime.fromisoformat(row["started_at"]) <= moment \
                and (ended is None or moment <= datetime.fromisoformat(ended)):
            return {"id": row["id"], "title": row["title"], "status": row["status"]}
    return None


def _counts(numstat: str) -> dict:
    """path -> (added, removed); (None, None) for binary files."""
    found, parts = {}, iter(numstat.lstrip("\n").split("\0"))
    for part in parts:
        fields = part.split("\t", 2)
        if len(fields) != 3:
            continue
        added, removed, name = fields
        if not name:  # a rename: the old and the new name follow
            next(parts, None)
            name = next(parts, "")
        found[name] = (int(added), int(removed)) if added != "-" else (None, None)
    return found


def _files(numstat: str, names: str) -> list:
    counts, files = _counts(numstat), []
    parts = iter(names.lstrip("\n").split("\0"))
    for code in parts:
        if not code:
            continue
        name = next(parts, "")
        if code[0] in "RC":
            name = next(parts, "")
        kind = {"A": "added", "C": "added", "D": "deleted", "R": "renamed"}.get(code[0], "changed")
        added, removed = counts.get(name, (None, None))
        files.append({"path": name, "kind": kind, "added": added, "removed": removed})
    return files
