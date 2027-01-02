"""Everything that talks to Herdr: hc (terminals) and herdr-app (tab names)."""
import json
import os
import re
import shutil
import subprocess
import time

from .errors import NugError

# hc waits up to 60 s for a person's unfinished draft before it types.
SEND_TIMEOUT = 90
SHELLS = {"zsh", "bash", "sh", "dash", "ksh", "tcsh", "fish", "nu"}
CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]+")


class DeliveryError(NugError):
    """The message was not typed into the terminal."""


def one_line(text: str) -> str:
    """Collapse to a single safe line: no newlines, escapes or other control characters."""
    return re.sub(r" {2,}", " ", CONTROL_CHARACTERS.sub(" ", text)).strip()


def markdown(text: str) -> str:
    """Keep the lines of a report. For storing and showing only: what is sent goes through one_line."""
    lines = text.replace("\r\n", "\n").split("\n")
    if len(lines) == 1:
        lines = text.split("\\n")  # written on one line, with \n where a new one starts
    return "\n".join(CONTROL_CHARACTERS.sub(" ", line.replace("\t", "    ")).rstrip() for line in lines).strip()


def _hc(*args: str, timeout: int = 30) -> dict:
    if shutil.which("hc") is None:
        raise NugError("Perintah 'hc' tidak ditemukan. Pasang Herdr dulu.")
    try:
        result = subprocess.run(
            ["hc", *args, "--json"], capture_output=True, text=True, timeout=timeout
        )
    except subprocess.TimeoutExpired as error:
        raise NugError(f"hc {args[0]} tidak menjawab dalam {timeout} detik.") from error
    try:
        data = json.loads(result.stdout or result.stderr or "{}")
    except json.JSONDecodeError:
        data = {}
    if "error" in data:
        problem = data["error"]
        raise NugError(f"hc {args[0]}: {problem.get('message')} ({problem.get('hint') or problem.get('kind')})")
    if result.returncode != 0:
        raise NugError(f"hc {args[0]} gagal: {(result.stderr or result.stdout).strip()}")
    return data


def current() -> str | None:
    """Address of the terminal this command runs in, if hc started it."""
    return os.environ.get("HC_TERMINAL_ID")


def live() -> dict:
    """Live terminals by address, without the shells Herdr puts in place of lost ones."""
    return {entry["address"]: entry for entry in _hc("ls").get("terminals", []) if not _leftover(entry)}


def _leftover(entry: dict) -> dict | None:
    """Details of a shell that took the place, and the name, of a terminal Herdr lost.

    After a restart of its core, Herdr opens a shell there and never runs the original
    command again. nug itself starts every program through env, never as a shell.
    """
    if not entry.get("name") or entry.get("agent") not in SHELLS:
        return None
    try:
        details = _hc("get", entry["address"])
    except NugError:
        return None
    argv = details.get("argv") or [""]
    return details if os.path.basename(argv[0]).lstrip("-") in SHELLS else None


def clear_leftover(name: str) -> bool:
    """Close the shell left under this name, so that it can be used again. False while it runs something."""
    for entry in _hc("ls").get("terminals", []):
        details = _leftover(entry) if entry.get("name") == name else None
        if details:
            if (details.get("foreground") or {}).get("pid") != details.get("pid"):
                return False
            kill(entry["address"])
    return True


def find_by_name(name: str) -> dict | None:
    return next((entry for entry in live().values() if entry.get("name") == name), None)


def run(name: str, cwd: str, argv: list, space: str, titles: tuple, environment: dict) -> str:
    """Start a program as a named Herdr tab that outlives whoever started it.

    space: the Herdr space it belongs to. titles: what the tab and the space are called.
    """
    # hc starts programs with its own environment, so nug's own settings must travel along.
    argv = ["env", *(f"{key}={value}" for key, value in environment.items()), *argv]
    # hc's own options must come before the program's.
    command = ["hc", "run", "--json", "--bg", "--no-parent", "--name", name, "--cwd", cwd,
               "--label", f"herdr.space={space}", "--label", f"herdr.tab={space}-{name}", "--", *argv]
    if shutil.which("hc") is None:
        raise NugError("Perintah 'hc' tidak ditemukan. Pasang Herdr dulu.")
    before = _spaces()
    if not clear_leftover(name):
        raise NugError(f"Tab '{titles[0]}' sedang menjalankan perintah lain. Selesaikan atau tutup dulu tab itu.")
    result = subprocess.run(command, capture_output=True, text=True, timeout=60)
    try:
        data = json.loads(result.stdout or result.stderr)
    except json.JSONDecodeError:
        data = {}
    if not data.get("address"):
        detail = (data.get("error") or {}).get("message") or (result.stderr or result.stdout).strip()
        raise NugError(f"Terminal '{name}' gagal dijalankan: {detail}")
    _name_tab(space, name, titles)
    _keep_place(space, before)
    return data["address"]


def _name_tab(space: str, name: str, titles: tuple) -> None:
    """Best effort: the app may be closed, and names are only cosmetic."""
    tab_title, space_title = titles
    if _do("tab.rename", "--id", f"{space}-{name}", "--name", tab_title):
        rename_space(space, space_title)


def _spaces() -> list:
    """Herdr's spaces in order, or nothing while the app is closed."""
    if shutil.which("herdr-app") is None:
        return []
    try:
        result = subprocess.run(["herdr-app", "ls"], capture_output=True, text=True, timeout=5)
        return json.loads(result.stdout).get("spaces", [])
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError):
        return []


def _keep_place(space: str, before: list) -> None:
    """Closing a left shell may close its space; the new one would come last, under another number."""
    was = next((index for index, one in enumerate(before) if one["id"] == space), None)
    now = [one["id"] for one in _spaces()]
    if was is None or space not in now or now.index(space) == was:
        return
    _do("space.move", "--id", space, "--index", str(was + 1), tries=1)  # counted from 1
    if before[was].get("active"):
        _do("space.select", "--id", space, tries=1)


def rename_space(space: str, title: str) -> None:
    _do("space.rename", "--id", space, "--name", title, tries=1)


def _do(*command: str, tries: int = 4) -> bool:
    if shutil.which("herdr-app") is None:
        return False
    # The app adopts a new terminal a moment after hc starts it.
    for attempt in range(tries):
        if attempt:
            time.sleep(0.4)
        try:
            if subprocess.run(["herdr-app", "do", *command], capture_output=True, timeout=5).returncode == 0:
                return True
        except (OSError, subprocess.TimeoutExpired):
            return False
    return False


def runs(address: str, program: str) -> bool:
    """Whether the agent itself is in front. Herdr may leave a bare shell in a lost terminal."""
    try:
        argv = (_hc("get", address).get("foreground") or {}).get("argv") or []
    except NugError:
        return False
    return bool(argv) and os.path.basename(argv[0]) == program


def send(address: str, program: str, text: str) -> None:
    """Type one line and press Enter. hc refuses while a permission dialog is open."""
    if not runs(address, program):
        # Typing into a shell would execute the message as a command.
        raise DeliveryError(f"{program} tidak sedang berjalan di terminal {address}.")
    try:
        _hc("send", address, text, timeout=SEND_TIMEOUT)
    except NugError as error:
        raise DeliveryError(str(error)) from error


def read(address: str, lines: int) -> str:
    result = subprocess.run(
        ["hc", "read", address, "--lines", str(lines)], capture_output=True, text=True, timeout=30
    )
    if result.returncode != 0:
        raise NugError(f"Layar {address} tidak bisa dibaca: {result.stderr.strip() or result.stdout.strip()}")
    return result.stdout


def kill(address: str) -> None:
    _hc("kill", address)


def describe(entry: dict | None) -> dict:
    """Session state for display. A worker missing here started after the terminals were listed."""
    if entry is None:
        return {"state": "starting", "message": None}
    if entry.get("status") != "blocked":
        return {"state": entry.get("status"), "message": None}
    try:
        status = _hc("get", entry["address"]).get("status") or {}
    except NugError:
        status = {}
    return {"state": "blocked", "message": status.get("msg")}
