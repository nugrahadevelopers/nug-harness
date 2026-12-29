"""The nug command line, used by the user, the coordinator and the workers."""
import argparse
import json
import os
import sys
import textwrap
from datetime import datetime, timedelta
from pathlib import Path

from . import config, files, git, history, inbox, models, panel, spaces, store, terminal, usage, workers
from .errors import NugError

# How much finished work the panel shows; "nug list --all" has the rest.
CLOSED_DAYS, CLOSED_LIMIT = 7, 30

STATUS_LABELS = {"queued": "antre", "working": "dikerjakan", "needs_decision": "PERLU PUTUSAN",
                 "done": "selesai", "dropped": "dibatalkan"}
SESSION_LABELS = {"working": "bekerja", "blocked": "MENUNGGU IZIN", "done": "selesai bicara", "idle": "diam",
                  "starting": "baru dijalankan", None: "tidak melapor"}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="nug", description="Satu koordinator, banyak worker.")
    parser.add_argument("--space", help="nama atau ID space; bawaan: space pertama")
    commands = parser.add_subparsers(dest="command", required=True, metavar="perintah")

    def add(name, handler, summary):
        sub = commands.add_parser(name, help=summary, description=summary)
        sub.set_defaults(handler=handler)
        return sub

    add("setup", run_setup, "siapkan folder data dan pengaturan")
    actions = add("space", None, "pisahkan koordinator dan proyek ke beberapa space").add_subparsers(
        dest="action", required=True, metavar="aksi")

    def add_space(name, handler, summary):
        sub = actions.add_parser(name, help=summary, description=summary)
        sub.set_defaults(handler=handler)
        return sub

    add_space("list", run_space_list, "daftar space").add_argument("--json", action="store_true")
    sub = add_space("add", run_space_add, "buat space baru")
    sub.add_argument("name")
    sub.add_argument("--folder", action="append", default=[], help="folder proyek; boleh diulang")
    sub.add_argument("--herdr", help="ID space Herdr yang sudah ada")
    sub = add_space("rename", run_space_rename, "ganti nama space")
    sub.add_argument("target", help="nama atau ID space")
    sub.add_argument("name")
    sub = add_space("remove", run_space_remove, "hentikan semua sesi di space dan sisihkan catatannya")
    sub.add_argument("target", help="nama atau ID space")
    sub.add_argument("--check", action="store_true", help="tampilkan akibatnya saja, sebagai JSON")

    sub = add("coordinator", run_coordinator, "jalankan atau hentikan koordinator")
    sub.add_argument("action", choices=["start", "stop"])
    sub.add_argument("--new", action="store_true", help="mulai percakapan baru, bukan melanjutkan yang terakhir")

    sub = add("setup-agent", run_setup_agent, "siapkan agent yang butuh pengaturan sekali per komputer")
    sub.add_argument("agent")
    add("projects", run_projects, "daftar proyek").add_argument("--json", action="store_true")
    sub = add("project-add", run_project_add, "daftarkan proyek")
    sub.add_argument("name", help="nama proyek; boleh dilewati, lalu diambil dari nama foldernya")
    sub.add_argument("path", nargs="?")
    sub.add_argument("--agent")
    sub.add_argument("--base", help="branch dasar worker; bawaan: branch utama origin")
    sub.add_argument("--worktree", action="store_true", help="selalu pakai worktree terpisah untuk proyek ini")

    add("project-remove", run_project_remove, "keluarkan proyek dari space; foldernya tidak disentuh").add_argument("name")

    sub = add("commits", run_commits, "riwayat git satu proyek sebagai JSON (dipakai panel)")
    sub.add_argument("project", nargs="?", help="bawaan: proyek pertama")
    sub = add("commit", run_commit, "rincian satu commit, atau yang belum di-commit di satu folder, sebagai JSON")
    sub.add_argument("project")
    which = sub.add_mutually_exclusive_group(required=True)
    which.add_argument("--hash")
    which.add_argument("--folder")
    add("fetch", run_fetch, "ambil keadaan terbaru dari remote; branch dan file Anda tidak berubah").add_argument("project")

    entries = add("file", None, "file satu proyek (dipakai panel)").add_subparsers(dest="action", required=True, metavar="aksi")

    def add_file(name, handler, summary, *arguments):
        sub = entries.add_parser(name, help=summary, description=summary)
        sub.set_defaults(handler=handler)
        sub.add_argument("target", help="nama proyek, atau @item untuk folder worker-nya")
        for argument in arguments:
            sub.add_argument(argument)
        return sub

    add_file("list", run_file_list, "isi folder dan tanda git, sebagai JSON").add_argument("--folder", action="append", default=[])
    add_file("find", run_file_find, "cari nama file, sebagai JSON", "query")
    add_file("search", run_file_search, "cari isi file, sebagai JSON", "query")
    add_file("original", run_file_original, "isi file di commit terakhir, sebagai JSON", "path")
    add_file("create", run_file_create, "buat file atau folder", "path").add_argument("--dir", action="store_true")
    add_file("rename", run_file_rename, "ganti nama atau pindahkan", "path", "new")
    add_file("trash", run_file_trash, "pindahkan ke Trash", "path")
    add_file("open", run_file_open, "buka di editor lain", "path").add_argument("--line", type=int)

    sub = add("models", run_models, "daftar model dan model bawaan")
    sub.add_argument("--agent")
    sub = add("set-model", run_set_model, "ganti model bawaan koordinator atau worker")
    sub.add_argument("role", choices=models.ROLES)
    sub.add_argument("model", help="ID model atau beberapa kata, misalnya 'hydrogen medium'")
    sub.add_argument("--agent")

    sub = add("list", run_list, "daftar pekerjaan")
    sub.add_argument("--all", action="store_true", help="termasuk yang selesai dan dibatalkan")
    sub.add_argument("--json", action="store_true")
    sub = add("show", run_show, "rincian dan riwayat satu item")
    sub.add_argument("item")
    sub.add_argument("--json", action="store_true")

    sub = add("start", run_start, "jalankan worker baru")
    sub.add_argument("project")
    sub.add_argument("--item", help="nama pekerjaan; bawaan: nama proyek")
    sub.add_argument("--title")
    sub.add_argument("--task", help="tanpa ini, worker siaga")
    sub.add_argument("--agent")
    sub.add_argument("--model", help="ID model atau beberapa kata, misalnya 'neon high'")
    sub.add_argument("--worktree", action=argparse.BooleanOptionalAction, default=None,
                     help="kerjakan di worktree terpisah; bawaan: langsung di folder proyek")
    sub.add_argument("--kind", default="code", choices=["code", "review", "content", "task", "other"])
    sub = add("send", run_send, "kirim pesan ke worker")
    sub.add_argument("item")
    sub.add_argument("text")
    sub = add("read", run_read, "lihat layar worker")
    sub.add_argument("item")
    sub.add_argument("--lines", type=int, default=40)
    add("stop", run_stop, "hentikan sesi worker, item tetap ada").add_argument("item")
    sub = add("resume", run_resume, "lanjutkan sesi worker yang mati")
    sub.add_argument("item")
    sub.add_argument("--model", help="ganti model; bawaan: model sesi sebelumnya")
    for name, status, summary in (("close", "done", "tutup item sebagai selesai"),
                                  ("drop", "dropped", "tutup item sebagai batal")):
        sub = add(name, run_finish, summary)
        sub.add_argument("item")
        sub.add_argument("--note")
        sub.set_defaults(status=status)

    add("clean", run_clean, "hapus worktree sisa dari item yang sudah ditutup, jika aman")

    sub = add("progress", run_progress, "catat kemajuan (dipakai worker)")
    sub.add_argument("item")
    sub.add_argument("text")
    sub.add_argument("--phase", choices=store.PHASES)
    sub.add_argument("--next", dest="next_step")
    sub.add_argument("--decision")
    sub.add_argument("--option", action="append", default=[], help="satu pilihan jawaban; boleh diulang")
    sub.add_argument("--report")
    sub.add_argument("--status", choices=["working"])

    entries = add("inbox", None, "hal yang menunggu Anda").add_subparsers(dest="action", required=True, metavar="aksi")

    def add_inbox(name, handler, summary):
        sub = entries.add_parser(name, help=summary, description=summary)
        sub.set_defaults(handler=handler)
        return sub

    add_inbox("list", run_inbox_list, "daftar Inbox").add_argument("--json", action="store_true")
    sub = add_inbox("show", run_inbox_show, "rincian satu item Inbox")
    sub.add_argument("id")
    sub.add_argument("--json", action="store_true")
    sub = add_inbox("add", run_inbox_add, "catat sesuatu; akhiran seperti 'besok 9' menundanya")
    sub.add_argument("text")
    sub.add_argument("--urgent", action="store_true")
    sub.add_argument("--note", action="store_true", help="simpan saja, tidak mengabari koordinator")
    sub = add_inbox("answer", run_inbox_answer, "jawab; hanya untuk pengguna")
    sub.add_argument("id")
    choice = sub.add_mutually_exclusive_group(required=True)
    choice.add_argument("--option", type=int, help="nomor pilihan, mulai dari 1")
    choice.add_argument("--text")
    sub = add_inbox("complete", run_inbox_complete, "lengkapi item (dipakai koordinator)")
    sub.add_argument("id")
    for name in ("--title", "--ask", "--context", "--item"):
        sub.add_argument(name)
    sub.add_argument("--option", action="append", default=[])
    sub.add_argument("--link", action="append", default=[])
    sub.add_argument("--urgency", choices=inbox.URGENCIES)
    sub = add_inbox("close", run_inbox_close, "tutup item Inbox")
    sub.add_argument("id")
    sub.add_argument("--note")

    add("panel", run_panel, "pasang atau perbarui panel di Herdr").add_argument("action", choices=["install"])
    add("board", run_board, "seluruh keadaan satu space sebagai JSON")
    add("boards", run_boards, "keadaan semua space sebagai JSON (dipakai panel)")

    sub = add("statusline", run_statusline, "terima data pemakaian (dipakai adapter)")
    sub.add_argument("--owner", required=True)
    sub.add_argument("--agent", required=True)
    return parser


# Only for the user: an agent works in its own space, and with its own tools on files.
USER_COMMANDS = {"space", "boards", "file"}
WORKER_COMMANDS = {"progress", "show", "list", "projects", "models", "statusline"}


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        with config.in_space(_choose_space(args)):
            if args.command not in WORKER_COMMANDS and config.settings_path().exists():
                workers.refuse_worker(args.command)
            args.handler(args)
    except NugError as error:
        print(f"nug: {error}", file=sys.stderr)
        return 1
    return 0


def _choose_space(args) -> str:
    own = os.environ.get("NUG_SPACE")  # set in every terminal that nug starts
    if own and args.command in USER_COMMANDS:
        raise NugError(f"Perintah '{args.command}' hanya untuk pengguna.")
    chosen = spaces.find(args.space) if args.space else None
    if own and chosen and chosen != own:
        raise NugError("Sesi ini hanya boleh memakai space-nya sendiri.")
    return chosen or own or config.FIRST_SPACE


# ---------- spaces ----------

def run_space_list(args) -> None:
    found = []
    for name in config.space_ids():
        with config.in_space(name):
            settings = config.load_settings()
            found.append({"id": name, "name": config.space_name(settings), "projects": settings["projects"]})
    if args.json:
        print(json.dumps(found, indent=2, ensure_ascii=False))
        return
    for space in found:
        print(f"{space['name']} ({space['id']}): {', '.join(space['projects']) or 'belum ada proyek'}")


def run_space_add(args) -> None:
    name = spaces.add(args.name, args.folder, args.herdr)
    print(f"Space '{args.name}' dibuat ({name}).\nJalankan koordinatornya: nug --space {name} coordinator start")


def run_space_rename(args) -> None:
    print(f"Nama space sekarang '{spaces.rename(spaces.find(args.target), args.name)}'.")


def run_space_remove(args) -> None:
    name = spaces.find(args.target)
    if args.check:
        print(json.dumps(spaces.overview(name), ensure_ascii=False))
        return
    aside = spaces.remove(name)
    print(f"Space '{args.target}' dihapus.\nCatatannya disisihkan di {aside}. Folder proyek tidak berubah.")


# ---------- setup ----------

def run_setup(args) -> None:
    if config.settings_path().exists():
        config.load_settings()
        print(f"Sudah siap. Pengaturan: {config.settings_path()}")
        return
    config.home().mkdir(parents=True, exist_ok=True)
    config.home().chmod(0o700)
    config.save_settings(config.DEFAULT_SETTINGS)
    with store.connect():
        pass
    print(f"Siap. Pengaturan: {config.settings_path()}")
    print("Berikutnya: nug project-add <nama> <folder>, lalu nug coordinator start")


def run_setup_agent(args) -> None:
    adapter = workers.Adapter(args.agent)
    needed = adapter.setup_file()
    if needed is None:
        print(f"{args.agent} tidak butuh pengaturan tambahan.")
        return
    path, text = needed
    if adapter.is_set_up():
        print(f"Sudah siap: {path}")
        return
    config.write_atomic(path, text)
    print(f"Ditulis ke {path}:\n\n{text}\nHapus file itu untuk membatalkannya.")


def run_coordinator(args) -> None:
    if args.action == "stop":
        workers.stop_coordinator()
        print("Koordinator dihentikan. Worker tetap berjalan.")
        return
    result = workers.start_coordinator(config.load_settings(), args.new)
    memory = "melanjutkan percakapan terakhir" if result["remembers"] else "percakapan baru"
    print(f"Koordinator berjalan di terminal {result['terminal']} dengan model {result['model'] or 'bawaan agent'} ({memory}).")
    print(f"Buka di aplikasi Herdr, atau: hc attach {config.coordinator_terminal()}")


def run_projects(args) -> None:
    projects = config.load_settings()["projects"]
    if args.json:
        print(json.dumps(projects, indent=2, ensure_ascii=False))
    elif not projects:
        print("Belum ada proyek. Tambahkan: nug project-add <nama> <folder>")
    for name, project in ({} if args.json else projects).items():
        place = "worktree terpisah" if project.get("worktree", False) else "langsung di folder proyek"
        print(f"{name}: {project['path']} | {project.get('agent') or 'agent utama'} | {place}")


def run_project_add(args) -> None:
    settings = config.load_settings()
    if args.path is None:
        name, project = spaces.project_for(args.name, settings["projects"])
        if any(known["path"] == project["path"] for known in settings["projects"].values()):
            raise NugError(f"Folder {project['path']} sudah terdaftar di space ini.")
    else:
        name = config.check_id(args.name, "Nama proyek")
        project = {"path": str(git.project_folder(Path(args.path).expanduser().resolve()))}
    if name in settings["projects"]:
        raise NugError(f"Proyek '{name}' sudah ada. Ubah di {config.settings_path()}.")
    if args.agent:
        workers.Adapter(args.agent)
    project = {**project}
    project.update({key: value for key, value in (("agent", args.agent), ("base", args.base)) if value})
    if args.worktree:
        project["worktree"] = True
    settings["projects"] = {**settings["projects"], name: project}
    config.save_settings(settings)
    print(f"Proyek '{name}' ditambahkan: {project['path']}")
    if not git.is_repo(Path(project["path"])):
        print("Folder ini bukan repo git, jadi riwayat commit dan worktree tidak tersedia.")
    others = config.other_spaces_with(project["path"])
    if others:
        print(f"Proyek ini juga ada di space {', '.join(others)}. Kedua koordinator bisa mengubah folder yang sama.")


def run_project_remove(args) -> None:
    settings = config.load_settings()
    path = config.get_project(settings, args.name)["path"]
    with store.connect() as db:
        rows = db.execute("SELECT id FROM items WHERE project = ? AND status IN (?, ?, ?) ORDER BY id",
                          (args.name, *store.OPEN_STATUSES)).fetchall()
    if rows:
        # Its workers could no longer be resumed, and their items would point nowhere.
        raise NugError(f"Proyek '{args.name}' masih punya pekerjaan terbuka: {', '.join(row['id'] for row in rows)}. "
                       "Tutup atau batalkan dulu.")
    settings["projects"] = {name: project for name, project in settings["projects"].items() if name != args.name}
    config.save_settings(settings)
    print(f"Proyek '{args.name}' dikeluarkan dari space {config.space_name(settings)}.\nFolder {path} tidak berubah.")


def run_commits(args) -> None:
    projects = config.load_settings()["projects"]
    name = args.project or next(iter(projects), None)
    result = {"project": name, "projects": list(projects)}
    if name:
        result.update(history.commits(_project_folder(name)))
    print(json.dumps(result, ensure_ascii=False))


def run_commit(args) -> None:
    repo = _project_folder(args.project)
    result = history.commit(repo, args.hash) if args.hash else history.uncommitted(repo, args.folder)
    print(json.dumps(result, ensure_ascii=False))


def run_fetch(args) -> None:
    git.fetch(_project_folder(args.project))
    print(f"Keadaan terbaru '{args.project}' sudah diambil.")


def _project_folder(name: str) -> Path:
    folder = Path(config.get_project(config.load_settings(), name)["path"])
    if not folder.is_dir():
        raise NugError(f"Folder {folder} tidak ditemukan. Periksa path proyek '{name}' di {config.settings_path()}.")
    return folder


def _files_root(args) -> Path:
    return files.root_of(config.load_settings(), args.target)


def run_file_list(args) -> None:
    settings = config.load_settings()
    print(json.dumps(files.listing(files.root_of(settings, args.target), args.folder, settings), ensure_ascii=False))


def run_file_find(args) -> None:
    print(json.dumps(files.find(_files_root(args), args.query), ensure_ascii=False))


def run_file_search(args) -> None:
    print(json.dumps(files.search(_files_root(args), args.query), ensure_ascii=False))


def run_file_original(args) -> None:
    print(json.dumps(files.original(_files_root(args), args.path), ensure_ascii=False))


def run_file_create(args) -> None:
    print(files.create(_files_root(args), args.path, args.dir))


def run_file_rename(args) -> None:
    print(files.rename(_files_root(args), args.path, args.new))


def run_file_trash(args) -> None:
    files.trash(_files_root(args), args.path)
    print(f"{args.path} dipindahkan ke Trash.")


def run_file_open(args) -> None:
    settings = config.load_settings()
    print(f"Dibuka dengan {files.open_outside(files.root_of(settings, args.target), args.path, settings, args.line)}.")


def run_panel(args) -> None:
    config.load_settings()
    result = panel.install()
    print(f"Panel terpasang: {result['layout']}")
    if result["backup"]:
        print(f"Layout sebelumnya disimpan: {result['backup']}")
    if result["keys"]:
        print(f"Catatan: {result['keys']}.")
    print("Tampilkan dengan Cmd+Shift+L di Herdr, atau: herdr-app do layout.switch --name nug")


def run_models(args) -> None:
    settings = config.load_settings()
    adapter = workers.Adapter(args.agent or settings["default_agent"])
    for role, label in (("coordinator", "koordinator"), ("worker", "worker")):
        print(f"Bawaan {label}: {models.default_for(settings, adapter, role) or 'pilihan agent'}")
    listed = models.available(adapter)
    print(f"\nModel {adapter.name}:" if listed else f"\nDaftar model {adapter.name} tidak tersedia.")
    for name, label in listed.items():
        print(f"  {name}  ({label})")


def run_set_model(args) -> None:
    settings = config.load_settings()
    role_agent = settings["coordinator_agent" if args.role == "coordinator" else "default_agent"]
    adapter = workers.Adapter(args.agent or role_agent)
    model = models.resolve(adapter, args.model)
    chosen = {**(settings["agents"].get(adapter.name) or {}), f"{args.role}_model": model}
    config.save_settings({**settings, "agents": {**settings["agents"], adapter.name: chosen}})
    print(f"Model bawaan {args.role} untuk {adapter.name}: {model}. Berlaku untuk sesi yang dimulai setelah ini.")


# ---------- viewing ----------

def _live_terminals() -> tuple[dict | None, str | None]:
    """Terminals, or a warning when Herdr cannot be asked."""
    try:
        live = workers.reconcile()
        usage.refresh_from_sessions()
        return live, None
    except NugError as error:
        return None, f"Status sesi tidak diketahui: {error}"


def _item_view(db, item, live: dict | None) -> dict:
    worker = store.live_worker(db, item["id"])
    recent = store.last_usage(db, workers.worker_name(item["id"]))
    view = {key: item[key] for key in item.keys() if key != "brief"}
    view["worker"] = {key: worker[key] for key in worker.keys()} if worker else None
    view["session"] = terminal.describe(live.get(worker["terminal"])) if worker and live is not None else None
    view["reported_at"] = store.unread_report_time(db, item["id"]) if item["status"] in store.OPEN_STATUSES else None
    view["usage"] = {key: recent[key] for key in ("cost_usd", "context_percent", "captured_at")} if recent else None
    return view


def run_list(args) -> None:
    config.load_settings()
    live, warning = _live_terminals()
    with store.connect() as db:
        rows = db.execute("SELECT * FROM items ORDER BY CASE status WHEN 'needs_decision' THEN 0"
                          " WHEN 'working' THEN 1 WHEN 'queued' THEN 2 ELSE 3 END, updated_at DESC").fetchall()
        views = [_item_view(db, row, live) for row in rows if args.all or row["status"] in store.OPEN_STATUSES]
    if args.json:
        print(json.dumps({"items": views, "warning": warning}, indent=2, ensure_ascii=False))
        return
    if warning:
        print(warning)
    if not views:
        print("Tidak ada pekerjaan terbuka.")
    for view in views:
        print("\n".join(_format_item(view)))


def _format_item(view: dict) -> list:
    session = "sesi tidak berjalan"
    if view["worker"]:
        state = view["session"]
        session = f"{view['worker']['agent']}, {view['worker']['model'] or 'model bawaan'}: " + (SESSION_LABELS.get(state["state"], state["state"]) if state else "?")
        if state and state["message"] and state["state"] == "blocked":
            session += f" ({state['message']})"
    lines = [f"{view['id']} [{STATUS_LABELS[view['status']]}, {view['phase']}] {view['title']}", f"  {session}"]
    if view["decision"]:
        lines.append(f"  Pertanyaan: {view['decision']}")
    if view["next_step"]:
        lines.append(f"  Berikutnya: {view['next_step']}")
    return lines


def run_show(args) -> None:
    config.load_settings()
    live, warning = _live_terminals()
    with store.connect() as db:
        item = store.get_item(db, args.item)
        view = _item_view(db, item, live)
        last = store.last_worker(db, args.item)
        view["events"] = [dict(row) for row in db.execute(
            "SELECT id, type, detail, created_at FROM events WHERE item_id = ? ORDER BY id", (args.item,))]
    if args.json:
        saved = git.summary(Path(last["cwd"])) if last else None
        print(json.dumps({**view, "brief": item["brief"], "git": saved,
                          "last_worker": dict(last) if last else None, "warning": warning}, indent=2,
                         ensure_ascii=False))
        return
    print("\n".join(_format_item(view)))
    print(f"  Proyek: {view['project']}")
    if last:
        origin = f" (dari {last['base_branch']})" if last["base_branch"] else ""
        print(f"  Folder: {last['cwd']}\n  Branch: {last['branch'] or 'tanpa branch'}{origin}")
        print(f"  Git: {git.summary(Path(last['cwd']))}")
    recent = view["usage"]
    context = f"{recent['context_percent']:.1f}%" if recent and recent["context_percent"] is not None else "tidak tersedia"
    cost = f"${recent['cost_usd']:.2f}" if recent and recent["cost_usd"] is not None else "tidak tersedia"
    print(f"  Konteks: {context} | Biaya: {cost}")
    if view["last_report"]:
        print("  Laporan terakhir:\n" + textwrap.indent(view["last_report"], "    "))
    print("  Riwayat:")
    for event in view["events"]:
        print(f"    {event['created_at'][5:16].replace('T', ' ')}  {event['type']:<11} {terminal.one_line(event['detail'])}")


def run_board(args) -> None:
    print(json.dumps({**_board(), "quota": _quota()}, ensure_ascii=False))


def run_boards(args) -> None:
    found, quota = [], _quota()
    for name in config.space_ids():
        with config.in_space(name):
            entry = {"id": name, "name": name, "herdr": None, "projects": [], "board": None, "error": None}
            try:
                settings = config.load_settings()
                entry.update(name=config.space_name(settings), herdr=config.herdr_space(settings),
                             projects=[{"name": known, "path": project["path"]} for known, project in settings["projects"].items()])
                entry["board"] = {**_board(), "quota": quota}
            except NugError as error:  # one broken space must not hide the others
                entry["error"] = str(error)
        found.append(entry)
    print(json.dumps({"spaces": found}, ensure_ascii=False))


def _quota() -> list:
    """Limits belong to the account, so the newest reading counts, whichever space made it."""
    newest = {}
    for name in config.space_ids():
        with config.in_space(name), store.connect() as db:
            for row in db.execute("SELECT agent, quota, captured_at FROM usage_snapshots WHERE quota IS NOT NULL AND id IN"
                                  " (SELECT MAX(id) FROM usage_snapshots WHERE quota IS NOT NULL GROUP BY agent)"):
                limits = json.loads(row["quota"])
                # Snapshots from before the panel existed hold the agent's raw object, not a list.
                if isinstance(limits, list) and row["captured_at"] > newest.get(row["agent"], {"captured_at": ""})["captured_at"]:
                    newest[row["agent"]] = {"agent": row["agent"], "captured_at": row["captured_at"], "limits": limits}
    return [*newest.values(), *usage.account_quotas()]


def _board() -> dict:
    settings = config.load_settings()
    live, warning = _live_terminals()
    entry = next((entry for entry in (live or {}).values() if entry.get("name") == config.coordinator_terminal()), None)
    with store.connect() as db:
        rows = db.execute("SELECT * FROM items WHERE status IN (?, ?, ?) ORDER BY updated_at DESC",
                          store.OPEN_STATUSES).fetchall()
        since = (datetime.now().astimezone() - timedelta(days=CLOSED_DAYS)).isoformat(timespec="seconds")
        closed = db.execute("SELECT id, project, title, status, phase, last_report, updated_at,"
                            " (SELECT agent FROM workers WHERE item_id = items.id ORDER BY id DESC LIMIT 1) AS agent FROM items"
                            " WHERE status IN ('done', 'dropped') AND updated_at >= ? ORDER BY updated_at DESC LIMIT ?",
                            (since, CLOSED_LIMIT)).fetchall()
        return {
            "coordinator": {"name": settings["coordinator_name"], "terminal": entry["address"],
                            "agent": settings["coordinator_agent"],
                            "session": terminal.describe(entry)} if entry else None,
            "coordinator_name": settings["coordinator_name"],
            "items": [_item_view(db, row, live) for row in rows],
            "closed": [dict(row) for row in closed],
            "workers": {"running": len(store.live_workers(db)), "max": settings["max_workers"]},
            "inbox": inbox.visible(db),
            "snoozed": inbox.snoozed_count(db),
            "warning": warning,
        }


# ---------- inbox ----------

INBOX_STATES = {"enriching": "sedang dilengkapi", "open": "menunggu Anda", "answered": "jawaban terkirim",
                "closed": "ditutup"}


def _format_entry(entry: dict) -> list:
    urgency = {"normal": "", "today": ", hari ini", "urgent": ", MENDESAK"}[entry["urgency"]]
    lines = [f"{entry['key']} [{INBOX_STATES[entry['state']]}{urgency}] {entry['title']}"]
    if entry["ask"]:
        lines.append(f"  {entry['ask']}")
    return lines + [f"  {number}) {option}" for number, option in enumerate(entry["options"], 1)]


def run_inbox_list(args) -> None:
    config.load_settings()
    with store.connect() as db:
        entries, snoozed = inbox.visible(db), inbox.snoozed_count(db)
    if args.json:
        print(json.dumps({"entries": entries, "snoozed": snoozed}, indent=2, ensure_ascii=False))
        return
    print("\n".join(line for entry in entries for line in _format_entry(entry)) or "Inbox kosong.")
    if snoozed:
        print(f"{snoozed} item ditunda.")


def run_inbox_show(args) -> None:
    config.load_settings()
    with store.connect() as db:
        entry = inbox.view(db, inbox.get(db, inbox.parse_id(args.id)))
    if args.json:
        print(json.dumps(entry, indent=2, ensure_ascii=False))
        return
    print("\n".join(_format_entry(entry)))
    for label, value in (("Konteks", entry["context"]), ("Item", entry["item_id"]), ("Dari", entry["sender"])):
        if value:
            print(f"  {label}: {value}")
    for link in entry["links"]:
        print(f"  Link: {link}")
    for event in entry["events"]:
        print(f"    {event['created_at'][5:16].replace('T', ' ')}  {event['detail']}")


def run_inbox_add(args) -> None:
    result = inbox.add(config.load_settings(), args.text, args.urgent, args.note)
    print(f"Tersimpan sebagai {result['key']}: {result['title']}")
    if result["snooze_until"]:
        print(f"Muncul lagi {result['snooze_until']:%d-%m-%Y %H:%M}.")
    if result["warning"]:
        print(result["warning"])


def run_inbox_answer(args) -> None:
    settings = config.load_settings()
    inbox.refuse_coordinator()
    inbox.answer(settings, inbox.parse_id(args.id), args.option, args.text)
    print("Jawaban terkirim ke koordinator.")


def run_inbox_complete(args) -> None:
    config.load_settings()
    inbox.complete(inbox.parse_id(args.id), args.title, args.ask, args.context, args.option, args.link, args.item,
                   args.urgency)
    print("Item dilengkapi.")


def run_inbox_close(args) -> None:
    config.load_settings()
    inbox.close(inbox.parse_id(args.id), args.note)
    print("Item Inbox ditutup.")


# ---------- workers ----------

def run_start(args) -> None:
    result = workers.start(config.load_settings(), args.project, args.item, args.title, args.task, args.agent, args.model,
                           args.kind, args.worktree)
    print(f"Worker {result['worker']} berjalan dengan {result['agent']} ({result['model'] or 'model bawaan'}) di terminal {result['terminal']}.")
    place = "worktree terpisah" if result["worktree"] else "folder proyek"
    print(f"Folder: {result['cwd']} ({place})\nBranch: {result['branch'] or 'tanpa branch'}")
    for notice in result["notices"]:
        print(f"Catatan: {notice}.")
    print("Jika agent bertanya apakah folder ini dipercaya, jawab di tab worker.")


def run_send(args) -> None:
    workers.send(args.item, args.text)
    print(f"Terkirim ke {workers.worker_name(args.item)}.")


def run_read(args) -> None:
    print(workers.read(args.item, max(1, min(args.lines, 500))))


def run_stop(args) -> None:
    result = workers.stop(args.item)
    print(f"Sesi dihentikan. Folder tetap ada: {result['cwd']} ({result['git']}).")


def run_resume(args) -> None:
    result = workers.resume(config.load_settings(), args.item, args.model)
    memory = "ingatan sesi lama dipakai" if result["remembers"] else "sesi baru dengan ringkasan catatan"
    print(f"Worker berjalan lagi di terminal {result['terminal']} dengan model "
          f"{result['model'] or 'bawaan agent'} ({memory}).")


def run_finish(args) -> None:
    result = workers.finish(args.item, args.status, args.note)
    print(f"Item '{args.item}' ditutup: {STATUS_LABELS[args.status]}.")
    if result:
        _print_tidied(result)


def _print_tidied(result: dict) -> None:
    if result["removed"]:
        print(f"Worktree '{result['item']}' dihapus karena semua isinya sudah tersimpan. Branch-nya tetap ada.")
    elif result["kept_because"]:
        print(f"Worktree dipertahankan: {result['cwd']}\nAlasan: {result['kept_because']}.")
    elif result["git"]:
        print(f"Hasilnya ada di folder proyek: {result['cwd']} ({result['git']}).")


def run_clean(args) -> None:
    config.load_settings()
    results = workers.clean()
    for result in results:
        _print_tidied(result)
    if not results:
        print("Tidak ada worktree sisa dari item yang sudah ditutup.")


def run_progress(args) -> None:
    warning = workers.progress(config.load_settings(), args.item, args.text, args.phase, args.next_step,
                               args.decision, args.option, args.report, args.status)
    print(warning or "Tercatat.")


def run_statusline(args) -> None:
    # Shown at the bottom of the agent's screen; a broken payload must not disturb the session.
    try:
        usage.record_statusline(args.owner, args.agent, json.load(sys.stdin))
    except (NugError, ValueError, OSError, store.sqlite3.Error):
        pass
    print(args.owner)
