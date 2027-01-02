"""A temporary home, real git repos and a fake hc for the tests."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

FAKE_HC = r'''#!/usr/bin/env python3
import json, os, sys
path = os.environ["FAKE_HC_STATE"]
state = json.load(open(path)) if os.path.exists(path) else {"terminals": {}, "sent": [], "runs": []}
args = [a for a in sys.argv[1:] if a != "--json"] if sys.argv[1] != "run" else sys.argv[1:]
command, out, code = args[0], {}, 0
def lookup(key):
    return next((t for t in state["terminals"].values() if key in (t["address"], t["name"])), None)
def error(kind, message):
    return {"error": {"kind": kind, "message": message, "hint": ""}}, 1
if command == "run":
    if os.environ.get("FAKE_HC_FAIL"):
        out, code = error("spawn", "cannot start")
    else:
        split = args.index("--")
        address = f"t{len(state['runs']) + 1}"
        name = args[args.index("--name") + 1]
        program = args[split + 1:]
        if program[0] == "env":  # env replaces itself with the program it starts
            program = program[1:]
            while "=" in program[0]:
                program = program[1:]
        state["terminals"][address] = {"address": address, "name": name, "status": "idle", "argv": program,
                                       "agent": os.path.basename(program[0]), "launched": args[split + 1:]}
        state["runs"].append(args)
        out = {"address": address}
elif command == "ls":
    out = {"terminals": list(state["terminals"].values())}
    if os.environ.get("FAKE_HC_DURING_LS"):  # something happens while the terminals are being listed
        import subprocess
        subprocess.run(json.loads(os.environ.pop("FAKE_HC_DURING_LS")), check=True, capture_output=True)
        state = json.load(open(path))
elif command == "get":
    found = lookup(args[1])
    out, code = ({**found, "argv": found["launched"], "pid": 1, "foreground": {"argv": found["argv"], "pid": found.get("front", 1)}, "status": {"state": found["status"], "msg": "izin"}}, 0) if found else error("not_found", "no terminal")
elif command == "send":
    found = lookup(args[1])
    if found["status"] == "blocked":
        out, code = error("blocked", "is blocked")
    else:
        state["sent"].append([found["name"], args[2]])
elif command == "kill":
    state["terminals"].pop(lookup(args[1])["address"])
json.dump(state, open(path, "w"))
print(json.dumps(out))
sys.exit(code)
'''


class NugCase(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        (self.root / "bin").mkdir()
        hc = self.root / "bin" / "hc"
        hc.write_text(FAKE_HC)
        hc.chmod(0o755)
        agy = self.root / "bin" / "agy"
        agy.write_text("#!/bin/sh\nprintf 'Fetching...\\nm-hydrogen-medium\\tHydrogen (Medium)\\n"
                       "m-neon-high\\tNeon (High)\\nm-neon-xhigh\\tNeon (XHigh)\\n'\n")
        agy.chmod(0o755)
        codex = self.root / "bin" / "codex"
        codex.write_text("#!/bin/sh\necho '" + json.dumps({"models": [
            {"slug": slug, "display_name": slug, "visibility": "list",
             "supported_reasoning_levels": [{"effort": "medium"}, {"effort": "high"}]}
            for slug in ("gpt-6-luna", "gpt-5.6-luna")]}) + "'\n")
        codex.chmod(0o755)
        self.home = self.root / "home"
        # Without herdr-app on PATH the tests never touch the real window.
        self.env = {"PATH": f"{self.root}/bin:{Path(sys.executable).parent}:/usr/bin:/bin", "HOME": str(self.root),
                    "NUG_HOME": str(self.home), "FAKE_HC_STATE": str(self.root / "hc.json"),
                    "GIT_CONFIG_GLOBAL": os.devnull, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
                    "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}
        self.repo = self.make_repo("app")
        self.nug("setup")
        self.nug("project-add", "app", str(self.repo), "--worktree")

    def make_repo(self, name):
        repo = self.root / name
        self.git(self.root, "init", "-q", "-b", "main", str(repo))
        self.commit(repo, "awal")
        return repo

    def git(self, folder, *args):
        return subprocess.run(["git", "-C", str(folder), *args], env=self.env, check=True,
                              capture_output=True, text=True).stdout.strip()

    def commit(self, repo, message):
        self.git(repo, "commit", "-q", "--allow-empty", "-m", message)
        return self.git(repo, "rev-parse", "HEAD")

    def nug(self, *args, fails=False, stdin="", **env):
        result = subprocess.run([sys.executable, "-I", str(ROOT / "bin" / "nug"), *args], input=stdin,
                                env={**self.env, **env}, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1 if fails else 0, result.stdout + result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        return result.stderr if fails else result.stdout

    def item(self, name):
        return json.loads(self.nug("show", name, "--json"))

    @property
    def hc(self):
        return json.loads((self.root / "hc.json").read_text())

    def lose_terminals(self, **changes):
        """What Herdr does when its core restarts: same address and name, but only a shell."""
        shell = {"argv": ["/bin/zsh", "-l"], "launched": ["/bin/zsh", "-l"], "agent": "zsh", "status": None, **changes}
        self.change_hc(lambda state: [entry.update(shell) for entry in state["terminals"].values()])

    def change_hc(self, change):
        state = self.hc
        change(state)
        (self.root / "hc.json").write_text(json.dumps(state))
