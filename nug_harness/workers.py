"""Starting, messaging, stopping and resuming workers and the coordinator."""
import os
from datetime import datetime
from pathlib import Path
from string import Template

from . import config, git, inbox, models, store, terminal
from .adapters import Adapter, LaunchContext, names_for
from .errors import NugError

# A start that never recorded its terminal is considered dead after this long.
START_GRACE_SECONDS = 180
READ_ONLY_GIT = ["git status", "git diff", "git log", "git show", "git blame", "git ls-files", "git rev-parse",
                 "git branch --show-current", "git branch --list", "git remote -v"]


# ---------- shared ----------

def worker_name(item_id: str) -> str:
    return config.worker_terminal(item_id)


def _run(name: str, title: str, cwd: Path, argv: list) -> str:
    """Start a terminal in this space, which its own nug commands then keep to."""
    settings = config.load_settings()
    environment = {"NUG_SPACE": config.space()}
    if os.environ.get("NUG_HOME"):
        environment["NUG_HOME"] = os.environ["NUG_HOME"]
    return terminal.run(name, str(cwd), argv, config.herdr_space(settings), (title, config.space_name(settings)),
                        environment)


def _template(name: str, **values) -> str:
    return Template((config.REPO_ROOT / "templates" / name).read_text()).substitute(values)


def _context(owner: str, allow_commands: list) -> LaunchContext:
    home = config.home()
    return LaunchContext(
        owner=owner,
        runtime_dir=home / "runtime" / owner,
        allow_commands=allow_commands,
        protected_paths=[home / "runtime", home / "data", home / "settings.json", home / "coordinator",
                         config.REPO_ROOT / "nug_harness", config.REPO_ROOT / "adapters", config.REPO_ROOT / "bin"],
    )


def _worker_context(item_id: str, project: dict) -> LaunchContext:
    nug = config.NUG_BIN
    return _context(worker_name(item_id), [
        *READ_ONLY_GIT, f"{nug} progress {item_id}", f"{nug} show {item_id}", *project.get("allow_commands", []),
    ])


def current_worker(db):
    """The live worker whose terminal runs this command, or None for the user and coordinator."""
    address = terminal.current()
    if not address:
        return None
    return db.execute(
        "SELECT * FROM workers WHERE terminal = ? AND ended_at IS NULL", (address,)
    ).fetchone()


def refuse_worker(action: str) -> None:
    with store.connect() as db:
        if current_worker(db):
            raise NugError(f"Worker tidak boleh menjalankan '{action}'. Lapor lewat: nug progress")


def reconcile() -> dict:
    """Close worker records whose terminal is gone. Returns the live terminals."""
    # Records are read before the terminals: the other way around, a worker that
    # starts in between would look dead.
    with store.connect() as db:
        known = store.live_workers(db)
    live = terminal.live()
    dead = [worker for worker in known if _is_dead(worker, live)]
    if dead:
        with store.connect() as db:
            for worker in dead:
                # The terminal may have been recorded since the first read.
                closed = db.execute(
                    "UPDATE workers SET ended_at = ? WHERE id = ? AND ended_at IS NULL AND terminal IS ?",
                    (store.now(), worker["id"], worker["terminal"])).rowcount
                if closed:
                    store.add_event(db, worker["item_id"], "ended", "Terminal worker sudah tidak ada")
    return live


def _is_dead(worker, live: dict) -> bool:
    if worker["terminal"]:
        entry = live.get(worker["terminal"])
        return entry is None or entry.get("name") != worker["name"]
    age = datetime.now().astimezone() - datetime.fromisoformat(worker["started_at"])
    return age.total_seconds() > START_GRACE_SECONDS


# ---------- starting ----------

def start(settings: dict, project_name: str, item_id: str | None, title: str | None, task: str | None,
          agent: str | None, model: str | None, kind: str, worktree: bool | None = None) -> dict:
    project = config.get_project(settings, project_name)
    item_id = config.check_id(item_id or project_name, "Nama item")
    task = task.strip() if task else None
    project_agent = project.get("agent") or settings["default_agent"]
    agent = agent or project_agent
    # Not a command option: the coordinator must not raise a worker's permissions.
    mode = project.get("mode") or settings["worker_mode"]
    adapter = Adapter(agent)
    adapter.require_role("worker")
    # Model names belong to one agent, so the project's choice only fits the project's agent.
    model = model or (project.get("model") if agent == project_agent else None)
    model = models.resolve(adapter, model) if model else models.default_for(settings, adapter, "worker")
    repo = git.project_folder(Path(project["path"]).expanduser())
    isolated = project.get("worktree", False) if worktree is None else worktree
    if isolated and not git.is_repo(repo):
        raise NugError(f"Proyek '{project_name}' {git.NO_REPO}, jadi tidak bisa memakai worktree. Jalankan tanpa --worktree.")
    cwd = config.home() / "worktrees" / project_name / item_id if isolated else repo
    # Git allows a branch in one worktree only, and another space may use the same item name.
    shared = config.space() != config.FIRST_SPACE and config.other_spaces_with(project["path"])
    branch = f"feature/{item_id}{f'-{config.space()}' if shared else ''}" if isolated else git.current_branch(repo)

    reconcile()
    with store.connect() as db:
        _check_can_start(db, settings, project_name, item_id, cwd)
        if store.find_item(db, item_id) is None:
            store.add_item(db, item_id, project_name, title or task or f"Worker siaga {project_name}", kind, task or "")
        worker_id = _reserve(db, item_id, agent, mode, model, repo, branch, cwd)

    try:
        base, start_ref, notices = project.get("base"), None, []
        if isolated:
            base, start_ref, notices = git.choose_start(repo, base)
            git.add_worktree(repo, cwd, branch, start_ref)
        if not adapter.is_set_up():
            notices.append(f"{agent} akan meminta izin setiap kali mencatat. Cukup sekali jalankan: "
                           f"nug setup-agent {agent}")
        notices += [f"folder ini juga sedang dipakai worker '{other}' di space {name}"
                    for name, other in _others_in(cwd)]
        brief = _brief(settings, project_name, item_id, cwd, branch, task, isolated, adapter)
        argv = adapter.argv("start", _worker_context(item_id, project), mode, model, task=brief)
        address = _launch(worker_id, item_id, cwd, argv)
    except Exception as error:
        _record_failure(worker_id, item_id, error)
        raise
    with store.connect() as db:
        db.execute("UPDATE workers SET base_branch = ? WHERE id = ?", (base, worker_id))
        # A quick worker may already have reported; do not overwrite what it said.
        if store.get_item(db, item_id)["status"] == "queued":
            if task:
                store.update_item(db, item_id, brief=brief, status="working", next_step="Baru dijalankan")
            else:
                store.update_item(db, item_id, brief=brief, next_step="Siaga, menunggu tugas")
        else:
            store.update_item(db, item_id, brief=brief)
    return {"item": item_id, "worker": worker_name(item_id), "agent": agent, "model": model, "terminal": address,
            "cwd": str(cwd), "branch": branch, "worktree": isolated, "notices": notices}


def _check_can_start(db, settings: dict, project_name: str, item_id: str, cwd: Path) -> None:
    item = store.find_item(db, item_id)
    if store.live_worker(db, item_id):
        raise NugError(f"Worker untuk '{item_id}' sudah berjalan. Kirim tugas dengan: nug send {item_id} \"...\"")
    if item and item["project"] != project_name:
        raise NugError(f"Item '{item_id}' milik proyek '{item['project']}'. Pakai --item dengan nama lain.")
    if item and item["status"] not in store.OPEN_STATUSES:
        raise NugError(f"Item '{item_id}' sudah {item['status']}. Pakai --item dengan nama lain.")
    if item and store.last_worker(db, item_id) and item["status"] != "queued":
        raise NugError(f"Item '{item_id}' sudah pernah berjalan. Lanjutkan dengan: nug resume {item_id}")
    _check_capacity(db, settings, cwd)


def _check_capacity(db, settings: dict, cwd: Path) -> None:
    running = store.live_workers(db)
    if len(running) >= settings["max_workers"]:
        raise NugError(f"Batas {settings['max_workers']} worker sudah tercapai. Hentikan salah satu: nug stop <item>")
    same_folder = next((worker for worker in running if worker["cwd"] == str(cwd)), None)
    if same_folder:
        raise NugError(f"Folder {cwd} sedang dipakai worker '{same_folder['item_id']}'. Tunggu sampai selesai, "
                       "atau minta persetujuan pengguna untuk memakai --worktree.")


def _others_in(cwd: Path) -> list:
    """(space, item) of workers from other spaces in the same folder. Allowed, but worth knowing."""
    found = []
    for name in config.space_ids():
        if name != config.space():
            with config.in_space(name):
                title = config.space_name(config.load_settings())
                with store.connect() as db:
                    found += [(title, worker["item_id"]) for worker in store.live_workers(db)
                              if worker["cwd"] == str(cwd)]
    return found


def _reserve(db, item_id: str, agent: str, mode: str, model: str | None, repo: Path, branch, cwd: Path) -> int:
    return db.execute(
        "INSERT INTO workers (item_id, name, agent, mode, model, repo, branch, cwd, started_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (item_id, worker_name(item_id), agent, mode, model, str(repo), branch, str(cwd), store.now()),
    ).lastrowid


def _launch(worker_id: int, item_id: str, cwd: Path, argv: list) -> str:
    address = _run(worker_name(item_id), f"w-{item_id}", cwd, argv)
    with store.connect() as db:
        store.update_worker(db, worker_id, terminal=address)
        store.add_event(db, item_id, "worker", f"Berjalan di terminal {address}, folder {cwd}")
    return address


def _record_failure(worker_id: int, item_id: str, error: Exception) -> None:
    with store.connect() as db:
        store.update_worker(db, worker_id, ended_at=store.now())
        store.update_item(db, item_id, next_step="Gagal dijalankan, perlu dicoba lagi")
        store.add_event(db, item_id, "failed", terminal.one_line(str(error)))


SHARED_FOLDER_RULE = (
    "Ini folder proyek asli milik {user}, bukan salinan. Perubahan yang sudah ada sebelum kamu mulai adalah milik "
    "{user}: catat dengan git status di awal, jangan diubah, dibuang, atau ikut di-commit.")
NO_REPO_RULE = (
    "Ini folder asli milik {user} dan bukan repo git, jadi perubahan tidak bisa dibatalkan. Jangan menghapus atau "
    "menimpa file di luar tugas, dan jangan menjalankan git init kecuali diminta. Sebut setiap file yang kamu ubah di laporan.")
WORKTREE_RULE = "Ini worktree terpisah, jadi dependensi mungkin perlu dipasang dulu."


def _brief(settings: dict, project: str, item_id: str, cwd: Path, branch, task: str | None, isolated: bool,
           adapter: Adapter) -> str:
    shared_rule = SHARED_FOLDER_RULE if git.is_repo(cwd) else NO_REPO_RULE
    place = WORKTREE_RULE if isolated else shared_rule.format(user=settings["user_name"])
    if adapter.spec.get("brief_note"):
        place += f"\n- {adapter.spec['brief_note']}"
    return _template(
        "worker-brief.md", item=item_id, project=project, cwd=cwd, branch=branch or "(tanpa branch)",
        coordinator=settings["coordinator_name"], user=settings["user_name"], nug=config.NUG_BIN, place=place,
        task=task or "Belum ada tugas. Baca aturan repo dan lihat kondisinya, lalu catat progress bahwa kamu "
                     "siap. Jangan mengubah apa pun sampai ada tugas.",
    )


# ---------- working with a running worker ----------

def _running(item_id: str):
    reconcile()
    with store.connect() as db:
        item = store.get_item(db, item_id)
        worker = store.live_worker(db, item_id)
    if worker is None or not worker["terminal"]:
        raise NugError(f"Worker untuk '{item_id}' tidak berjalan. Lanjutkan dengan: nug resume {item_id}")
    return item, worker


def send(item_id: str, text: str) -> None:
    text = terminal.one_line(text)
    if not text:
        raise NugError("Pesan kosong.")
    item, worker = _running(item_id)
    if item["status"] not in store.OPEN_STATUSES:
        raise NugError(f"Item '{item_id}' sudah {item['status']}.")
    # Recorded before sending: a fast worker may answer before this process continues.
    with store.connect() as db:
        store.update_item(db, item_id, status="working", decision=None, next_step="Mengerjakan pesan terakhir")
        store.add_event(db, item_id, "message", text)
    try:
        terminal.send(worker["terminal"], Adapter(worker["agent"]).program, f"[Item {item_id}] {text}")
        with store.connect() as db:
            # Only the question this message answers: the worker may have asked a new one already.
            if store.get_item(db, item_id)["status"] != "needs_decision":
                inbox.settle_decisions(db, item_id, "Jawaban diteruskan ke worker")
    except NugError as error:
        with store.connect() as db:
            store.update_item(db, item_id, status=item["status"], decision=item["decision"],
                              next_step=item["next_step"])
            store.add_event(db, item_id, "undelivered", terminal.one_line(str(error)))
        raise


def read(item_id: str, lines: int) -> str:
    _, worker = _running(item_id)
    return terminal.read(worker["terminal"], lines)


def stop(item_id: str) -> dict:
    """End the session. The item, its branch and its folder stay."""
    _, worker = _running(item_id)
    terminal.kill(worker["terminal"])
    with store.connect() as db:
        store.update_worker(db, worker["id"], ended_at=store.now())
        store.add_event(db, item_id, "ended", "Sesi dihentikan")
    return {"cwd": worker["cwd"], "git": git.summary(Path(worker["cwd"]))}


def resume(settings: dict, item_id: str, model: str | None) -> dict:
    reconcile()
    with store.connect() as db:
        item = store.get_item(db, item_id)
        previous = store.last_worker(db, item_id)
        if item["status"] not in store.OPEN_STATUSES:
            raise NugError(f"Item '{item_id}' sudah {item['status']}.")
        if store.live_worker(db, item_id):
            raise NugError(f"Worker untuk '{item_id}' masih berjalan.")
        if previous is None:
            raise NugError(f"Item '{item_id}' belum pernah berjalan.")
        cwd = Path(previous["cwd"])
        if not cwd.is_dir():
            raise NugError(f"Folder kerja {cwd} sudah tidak ada.")
        _check_capacity(db, settings, cwd)
    adapter = Adapter(previous["agent"])
    model = models.resolve(adapter, model) if model else previous["model"]
    with store.connect() as db:
        worker_id = _reserve(db, item_id, previous["agent"], previous["mode"], model, Path(previous["repo"]),
                             previous["branch"], cwd)
        db.execute("UPDATE workers SET base_branch = ?, session_id = ? WHERE id = ?",
                   (previous["base_branch"], previous["session_id"], worker_id))
        history = [terminal.one_line(event["detail"]) for event in db.execute(
            "SELECT detail FROM events WHERE item_id = ? AND type IN ('progress', 'report', 'message')"
            " ORDER BY id DESC LIMIT 10", (item_id,))]
    try:
        project = config.get_project(settings, item["project"])
        context = _worker_context(item_id, project)
        if previous["session_id"]:
            argv = adapter.argv("resume", context, previous["mode"], model, session_id=previous["session_id"])
        else:
            brief = _brief(settings, item["project"], item_id, cwd, previous["branch"], item["origin"],
                           _is_own_worktree(previous), adapter)
            notes = "\n".join(f"- {line}" for line in reversed(history)) or "- belum ada"
            argv = adapter.argv("start", context, previous["mode"], model,
                                task=f"{brief}\n\nSesi sebelumnya terputus. Catatan terakhir:\n{notes}\n")
        address = _launch(worker_id, item_id, cwd, argv)
    except Exception as error:
        _record_failure(worker_id, item_id, error)
        raise
    return {"terminal": address, "remembers": bool(previous["session_id"]), "model": model, "cwd": str(cwd)}


def finish(item_id: str, status: str, note: str | None) -> dict:
    """Close an item as done or dropped, end its session and tidy its worktree."""
    reconcile()
    with store.connect() as db:
        item = store.get_item(db, item_id)
        if item["status"] not in store.OPEN_STATUSES:
            raise NugError(f"Item '{item_id}' sudah {item['status']}.")
        worker = store.live_worker(db, item_id)
        last = store.last_worker(db, item_id)
    if worker and worker["terminal"]:
        terminal.kill(worker["terminal"])
    else:
        terminal.clear_leftover(worker_name(item_id))
    with store.connect() as db:
        if worker:
            store.update_worker(db, worker["id"], ended_at=store.now())
        store.update_item(db, item_id, status=status, decision=None, next_step=None)
        store.add_event(db, item_id, status, terminal.one_line(note or "Ditutup"))
        inbox.settle_decisions(db, item_id, "Item ditutup")
    return _tidy(last) if last else {}


def clean() -> list:
    """Try again for every closed item whose worktree was kept."""
    reconcile()
    with store.connect() as db:
        rows = db.execute(
            "SELECT workers.* FROM workers JOIN items ON items.id = workers.item_id"
            " WHERE items.status IN ('done', 'dropped') AND workers.id IN (SELECT MAX(id) FROM workers GROUP BY item_id)"
            " ORDER BY workers.id").fetchall()
    return [_tidy(row) for row in rows if Path(row["cwd"]).exists() and _is_own_worktree(row)]


def _is_own_worktree(worker) -> bool:
    """Only folders nug created; workers normally run in the user's own folder."""
    return (config.home() / "worktrees").resolve() in Path(worker["cwd"]).resolve().parents


def _tidy(worker) -> dict:
    """Remove the worktree when it is safe. The branch always stays."""
    path = Path(worker["cwd"])
    result = {"item": worker["item_id"], "cwd": worker["cwd"], "removed": False, "kept_because": None, "git": None}
    if not path.exists():
        return result
    if not _is_own_worktree(worker):
        result["git"] = git.summary(path)
        return result
    with store.connect() as db:
        if db.execute("SELECT 1 FROM workers WHERE cwd = ? AND ended_at IS NULL", (worker["cwd"],)).fetchone():
            result["kept_because"] = "masih dipakai worker lain"
            return result
    result["kept_because"] = git.remove_if_saved(Path(worker["repo"]), path, worker["base_branch"])
    result["removed"] = result["kept_because"] is None
    if result["removed"]:
        with store.connect() as db:
            store.add_event(db, worker["item_id"], "cleaned", f"Worktree dihapus, branch {worker['branch']} tetap ada")
    return result


# ---------- reports from workers ----------

def progress(settings: dict, item_id: str, text: str, phase: str | None, next_step: str | None,
             decision: str | None, options: list, report: str | None, status: str | None) -> str | None:
    """Record a step. Returns a warning when the coordinator could not be told."""
    text, next_step, decision = (terminal.one_line(value) if value else None for value in (text, next_step, decision))
    report = terminal.markdown(report) if report else None
    if not text:
        raise NugError("Isi progress kosong.")
    options = [terminal.one_line(option) for option in options]
    if options and not decision:
        raise NugError("--option hanya dipakai bersama --decision.")
    if decision and status == "working":
        raise NugError("--decision dan --status working tidak bisa dipakai bersamaan.")
    with store.connect() as db:
        caller = current_worker(db)
        if caller and caller["item_id"] != item_id:
            raise NugError(f"Worker ini hanya boleh mencatat item '{caller['item_id']}'.")
        if caller:
            _learn_session(db, caller)
        item = store.get_item(db, item_id)
        if item["status"] not in store.OPEN_STATUSES:
            raise NugError(f"Item '{item_id}' sudah {item['status']}.")
        changes = {name: value for name, value in
                   (("phase", phase), ("next_step", next_step), ("last_report", report)) if value}
        if decision:
            changes.update(status="needs_decision", decision=decision)
        elif status == "working":
            changes.update(status="working", decision=None)
            inbox.settle_decisions(db, item_id, "Dijawab langsung di tab worker")
        store.update_item(db, item_id, **changes)
        store.add_event(db, item_id, "progress", text)
        if report:
            store.add_event(db, item_id, "report", report)
        if decision:
            store.add_event(db, item_id, "decision", decision)
            inbox.open_decision(db, item, decision, options)
    if not (decision or report):
        return None
    if options:
        decision += " Pilihan: " + "; ".join(f"{number}) {option}" for number, option in enumerate(options, 1))
    return _notify_coordinator(settings, item_id, decision, report)


def _learn_session(db, worker) -> None:
    """Some agents tell their session id only to the commands they run."""
    variable = Adapter(worker["agent"]).spec.get("session_env")
    session_id = os.environ.get(variable) if variable else None
    if session_id and session_id != worker["session_id"]:
        store.update_worker(db, worker["id"], session_id=session_id)


def _notify_coordinator(settings: dict, item_id: str, decision: str | None, report: str | None) -> str | None:
    parts = [f"[Item {item_id}]"]
    if report:
        parts.append(f"Laporan: {terminal.one_line(report)}")
    if decision:
        parts.append(f"Butuh putusan: {decision}")
    try:
        coordinator = terminal.find_by_name(config.coordinator_terminal())
        if coordinator is None:
            raise NugError("koordinator tidak berjalan")
        if coordinator["address"] == terminal.current():
            return None
        terminal.send(coordinator["address"], Adapter(settings["coordinator_agent"]).program, " ".join(parts))
    except NugError as error:
        with store.connect() as db:
            store.add_event(db, item_id, "undelivered", terminal.one_line(f"Ke koordinator: {error}"))
        return f"Tercatat, tetapi belum sampai ke koordinator: {error}"
    return None


# ---------- coordinator ----------

def start_coordinator(settings: dict, fresh: bool) -> dict:
    if terminal.find_by_name(config.coordinator_terminal()):
        raise NugError(f"Koordinator sudah berjalan. Buka dengan: hc attach {config.coordinator_terminal()}")
    folder = config.coordinator_dir()
    notes = folder / "notes.md"
    config.write_atomic(folder / "AGENTS.md", _template(
        "coordinator.md", coordinator=settings["coordinator_name"], user=settings["user_name"],
        nug=config.NUG_BIN, space=config.space_name(settings), notes_path=notes, default_agent=settings["default_agent"],
        agents=", ".join(f"`{name}`" for name in names_for("worker")),
        notes=notes.read_text().strip() if notes.exists() else "(belum ada)"))
    agent, nug = settings["coordinator_agent"], config.NUG_BIN
    adapter = Adapter(agent)
    adapter.require_role("coordinator")
    model = models.default_for(settings, adapter, "coordinator")
    allowed = ("list", "show", "projects", "models", "start", "send", "read", "resume",
               "inbox list", "inbox show", "inbox complete", "inbox close")
    context = _context(config.coordinator_terminal(), [f"{nug} {command}" for command in allowed])
    with store.connect() as db:
        usage = store.last_usage(db, config.coordinator_terminal())
    session = usage["session_id"] if usage and usage["agent"] == agent and not fresh else None
    if session:
        argv = adapter.argv("resume", context, "ask", model, session_id=session)
    else:
        argv = adapter.argv("start", context, "ask", model, task=(
            f"Jalankan {nug} list, lalu sapa {settings['user_name']} dalam maksimal tiga baris: "
            "siapa yang sedang bekerja dan apa yang menunggu putusan."))
    address = _run(config.coordinator_terminal(), "koordinator", folder, argv)
    return {"terminal": address, "model": model, "remembers": bool(session)}


def stop_coordinator() -> None:
    entry = terminal.find_by_name(config.coordinator_terminal())
    if entry is None:
        raise NugError("Koordinator tidak berjalan.")
    terminal.kill(entry["address"])
