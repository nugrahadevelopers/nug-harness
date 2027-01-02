"""Runs the real command line against temporary repos and a fake hc."""
import json
import subprocess
import sys
import unittest

from tests.support import ROOT, NugCase

from nug_harness import config
from nug_harness.guard import reason_to_ask
from nug_harness.terminal import one_line


class NugTest(NugCase):
    # ---- starting ----

    def test_start_creates_worktree_and_keeps_project_clean(self):
        self.nug("start", "app", "--item", "fix-login", "--task", "Perbaiki {session_id} login")
        worktree = self.home / "worktrees/app/fix-login"
        self.assertEqual(self.git(worktree, "branch", "--show-current"), "feature/fix-login")
        self.assertEqual(self.git(self.repo, "branch", "--show-current"), "main")
        self.assertEqual(self.git(self.repo, "status", "--porcelain"), "")
        self.assertEqual(self.git(worktree, "status", "--porcelain"), "")
        run = self.hc["runs"][0]
        self.assertIn("Perbaiki {session_id} login", run[-1])
        self.assertIn("--no-parent", run)
        item = self.item("fix-login")
        self.assertEqual((item["status"], item["worker"]["terminal"]), ("working", "t1"))

    def test_show_gives_the_panel_everything_about_one_worker(self):
        self.nug("start", "app", "--item", "a", "--task", "Perbaiki login")
        self.nug("progress", "a", "mulai", "--report", "beres")
        (self.home / "worktrees/app/a/baru.txt").write_text("x")
        item = self.item("a")
        self.assertEqual((item["origin"], item["last_report"], item["git"]),
                         ("Perbaiki login", "beres", "1 file belum di-commit"))
        self.assertIn("TEMPAT KERJA", item["brief"])
        self.assertEqual(item["worker"]["base_branch"], "main")
        self.assertIn("report", [event["type"] for event in item["events"]])

    def test_standby_worker_waits_in_queue(self):
        self.nug("start", "app")
        self.assertEqual(self.item("app")["status"], "queued")
        self.nug("send", "app", "kerjakan")
        self.assertEqual(self.item("app")["status"], "working")

    def test_failed_start_is_recorded_and_can_be_retried(self):
        self.nug("start", "app", "--item", "a", "--task", "x", fails=True, FAKE_HC_FAIL="1")
        item = self.item("a")
        self.assertEqual((item["status"], item["worker"]), ("queued", None))
        self.assertIn("failed", [event["type"] for event in item["events"]])
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.assertEqual(self.item("a")["status"], "working")

    def test_limits_and_duplicates(self):
        for name in "abcd":
            self.nug("start", "app", "--item", name, "--task", "x")
        self.assertIn("Batas 4", self.nug("start", "app", "--item", "e", "--task", "x", fails=True))
        self.assertIn("sudah berjalan", self.nug("start", "app", "--item", "a", "--task", "x", fails=True))
        self.assertIn("tidak valid", self.nug("start", "app", "--item", "../x", "--task", "x", fails=True))
        self.assertIn("tidak terdaftar", self.nug("start", "lain", fails=True))
        self.assertIn("belum didukung", self.nug("start", "app", "--item", "f", "--agent", "../agy", fails=True))

    def test_worker_runs_in_the_project_folder_unless_asked(self):
        self.nug("project-add", "langsung", str(self.repo))
        self.assertIn("folder proyek", self.nug("start", "langsung", "--item", "a", "--task", "x"))
        item = self.item("a")
        self.assertEqual((item["worker"]["cwd"], item["worker"]["branch"]), (str(self.repo), "main"))
        self.assertIn("folder proyek asli", item["brief"])
        self.assertIn("--worktree", self.nug("start", "langsung", "--item", "b", "--task", "x", fails=True))
        self.assertIn("worktree terpisah", self.nug("start", "langsung", "--item", "c", "--task", "x", "--worktree"))
        self.assertEqual(self.item("c")["worker"]["cwd"], str(self.home / "worktrees/langsung/c"))
        self.assertIn("worktree terpisah", self.item("c")["brief"])

    def test_one_start_can_skip_the_projects_worktree(self):
        self.nug("start", "app", "--item", "a", "--task", "x", "--no-worktree")
        self.assertEqual(self.item("a")["worker"]["cwd"], str(self.repo))
        self.nug("stop", "a")
        self.nug("resume", "a")
        self.assertEqual(self.item("a")["worker"]["cwd"], str(self.repo))

    def test_worktree_starts_from_newest_code(self):
        remote, other = self.root / "remote.git", self.root / "other"
        self.git(self.root, "clone", "-q", "--bare", str(self.repo), str(remote))
        self.git(self.root, "clone", "-q", str(remote), str(other))
        clone = self.root / "clone"
        self.git(self.root, "clone", "-q", str(remote), str(clone))
        newest = self.commit(other, "baru di origin")
        self.git(other, "push", "-q", "origin", "main")
        self.nug("project-add", "klon", str(clone), "--worktree")
        self.nug("start", "klon", "--item", "a", "--task", "x")
        self.assertEqual(self.git(self.home / "worktrees/klon/a", "rev-parse", "HEAD"), newest)
        self.git(clone, "merge", "-q", "--ff-only", "origin/main")
        unpushed = self.commit(clone, "belum di-push")
        self.assertIn("belum di-push", self.nug("start", "klon", "--item", "b", "--task", "x"))
        self.assertEqual(self.git(self.home / "worktrees/klon/b", "rev-parse", "HEAD"), unpushed)

    def test_agent_never_falls_back_to_its_own_permission_level(self):
        self.nug("coordinator", "start")
        self.nug("start", "app", "--item", "a", "--task", "x")
        for owner, mode in (("koordinator", ""), ("w-a", "accept-edits")):
            settings = json.loads((self.home / "runtime" / owner / "agy-settings.json").read_text())
            self.assertEqual((settings["agentMode"], settings["toolPermission"]), (mode, "request-review"))
            self.assertNotIn("command(git)", settings["permissions"]["allow"])

    def model_of(self, name):
        run = next(run for run in reversed(self.hc["runs"]) if name in run)
        return run[run.index("--model") + 1]

    def test_models_follow_command_then_project_then_defaults(self):
        self.nug("coordinator", "start")
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.assertEqual({self.model_of("koordinator"), self.model_of("w-a")}, {"gemini-helium-medium"})
        self.nug("set-model", "worker", "hydrogen medium")
        self.nug("start", "app", "--item", "b", "--task", "x")
        self.nug("start", "app", "--item", "c", "--task", "x", "--model", "Neon High")
        self.assertEqual((self.model_of("w-b"), self.model_of("w-c")), ("m-hydrogen-medium", "m-neon-high"))
        self.nug("stop", "c")
        self.nug("resume", "c")
        self.assertEqual(self.model_of("w-c"), "m-neon-high")
        self.nug("stop", "c")
        self.nug("resume", "c", "--model", "m-neon-xhigh")
        self.assertEqual(self.item("c")["worker"]["model"], "m-neon-xhigh")
        self.assertIn("beberapa pilihan", self.nug("start", "app", "--item", "d", "--model", "neon", fails=True))
        self.assertIn("tidak ada", self.nug("start", "app", "--item", "d", "--model", "xyz", fails=True))
        self.assertIn("'d' tidak ada", self.nug("show", "d", fails=True))

    # ---- messages ----

    def test_decision_reaches_coordinator_and_answer_returns(self):
        self.nug("coordinator", "start")
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.nug("progress", "a", "mentok", "--decision", "Pakai A\natau B?", HC_TERMINAL_ID="t2")
        self.assertEqual(self.hc["sent"], [["koordinator", "[Item a] Butuh putusan: Pakai A atau B?"]])
        self.assertEqual(self.item("a")["status"], "needs_decision")
        self.nug("send", "a", "Pakai A")
        item = self.item("a")
        self.assertEqual((item["status"], item["decision"]), ("working", None))
        self.assertEqual(self.hc["sent"][-1], ["w-a", "[Item a] Pakai A"])

    def test_report_is_kept_when_coordinator_is_away(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.assertIn("belum sampai", self.nug("progress", "a", "beres", "--report", "semua tes lolos"))
        self.assertEqual(self.item("a")["last_report"], "semua tes lolos")

    def test_report_waits_for_the_user_until_something_follows(self):
        def reported():
            return json.loads(self.nug("board"))["items"][0]["reported_at"]
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.assertIsNone(reported())
        self.nug("progress", "a", "beres", "--report", "semua tes lolos")
        self.assertIsNotNone(reported())
        self.nug("send", "a", "lanjutkan ke halaman berikutnya")
        self.assertIsNone(reported())
        self.nug("progress", "a", "ragu", "--report", "separuh", "--decision", "Lanjut?")
        self.assertIsNone(reported())  # the question comes first
        self.nug("close", "a")
        closed = json.loads(self.nug("board"))["closed"][0]
        self.assertEqual((closed["id"], closed["agent"]), ("a", "agy"))

    def test_report_keeps_its_markdown_but_travels_as_one_line(self):
        self.nug("coordinator", "start")
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.nug("progress", "a", "beres", "--report", "Selesai.\r\n\n### Pengujian\n- `tes`\tlulus\x1b[2J", HC_TERMINAL_ID="t2")
        self.assertEqual(self.item("a")["last_report"], "Selesai.\n\n### Pengujian\n- `tes`    lulus [2J")
        self.assertEqual(self.hc["sent"][-1][1], "[Item a] Laporan: Selesai. ### Pengujian - `tes` lulus [2J")
        self.assertIn("    ### Pengujian\n", self.nug("show", "a"))
        self.nug("progress", "a", "beres", "--report", "Selesai.\\n\\n- satu", HC_TERMINAL_ID="t2")
        self.assertEqual(self.item("a")["last_report"], "Selesai.\n\n- satu")

    def test_blocked_worker_keeps_its_question(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.nug("progress", "a", "mentok", "--decision", "A atau B?")
        self.change_hc(lambda state: state["terminals"]["t1"].update(status="blocked"))
        self.nug("send", "a", "A", fails=True)
        item = self.item("a")
        self.assertEqual((item["status"], item["decision"]), ("needs_decision", "A atau B?"))
        self.assertIn("MENUNGGU IZIN (izin)", self.nug("list"))

    def test_message_is_never_typed_into_a_shell(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.change_hc(lambda state: state["terminals"]["t1"].update(argv=["/bin/zsh"]))
        self.assertIn("tidak sedang berjalan", self.nug("send", "a", "rm -rf x", fails=True))
        self.assertEqual(self.hc["sent"], [])

    def test_worker_cannot_act_as_coordinator(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.nug("start", "app", "--item", "b", "--task", "x")
        self.assertIn("hanya boleh", self.nug("progress", "b", "x", fails=True, HC_TERMINAL_ID="t1"))
        for command in (["close", "a"], ["send", "b", "x"], ["start", "app", "--item", "c"], ["stop", "b"]):
            self.assertIn("tidak boleh", self.nug(*command, fails=True, HC_TERMINAL_ID="t1"))

    # ---- ending ----

    def test_worker_started_during_a_listing_is_not_declared_dead(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        start = [sys.executable, "-I", str(ROOT / "bin" / "nug"), "start", "app", "--item", "b", "--task", "x"]
        self.assertIn("baru dijalankan", self.nug("list", FAKE_HC_DURING_LS=json.dumps(start)))
        self.assertEqual(self.item("b")["worker"]["terminal"], "t2")

    def test_lost_worker_is_noticed_and_resumed_with_memory(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        payload = {"conversation_id": "abc-123", "context_window": {"used_percentage": 3.5}}
        self.nug("statusline", "--owner", "w-a", "--agent", "agy", stdin=json.dumps(payload))
        self.change_hc(lambda state: state["terminals"].clear())
        self.assertIn("sesi tidak berjalan", self.nug("list"))
        self.nug("resume", "a")
        run = self.hc["runs"][-1]
        self.assertEqual(run[run.index("--conversation") + 1], "abc-123")
        self.assertEqual(self.item("a")["worker"]["terminal"], "t2")

    def test_shells_left_by_a_herdr_restart_are_not_sessions(self):
        self.nug("coordinator", "start")
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.assertTrue(json.loads(self.nug("board"))["coordinator"])
        self.lose_terminals()
        self.assertIsNone(json.loads(self.nug("board"))["coordinator"])
        self.assertIn("sesi tidak berjalan", self.nug("list"))
        self.nug("coordinator", "start")
        self.nug("resume", "a")
        self.assertEqual({entry["name"]: entry["agent"] for entry in self.hc["terminals"].values()},
                         {"koordinator": "agy", "w-a": "agy"})

    def test_starting_over_a_left_shell_keeps_the_place_of_the_space(self):
        self.nug("coordinator", "start")
        self.lose_terminals()
        log = self.root / "herdr.log"
        app = self.root / "bin" / "herdr-app"
        # Herdr drops the space with its only tab, and adds it again at the end.
        app.write_text(f"""#!/bin/sh
if [ "$1" = ls ]; then
  if [ -e {log} ]; then echo '{{"spaces": [{{"id": "other"}}, {{"id": "nug"}}]}}'
  else echo '{{"spaces": [{{"id": "nug", "active": true}}, {{"id": "other"}}]}}'; fi
else echo "$@" >> {log}; fi
""")
        app.chmod(0o755)
        self.nug("coordinator", "start")
        self.assertEqual(log.read_text().splitlines()[-2:],
                         ["do space.move --id nug --index 1", "do space.select --id nug"])

    def test_a_left_shell_in_use_is_kept(self):
        self.nug("coordinator", "start")
        self.lose_terminals(front=2)
        self.assertIn("perintah lain", self.nug("coordinator", "start", fails=True))
        self.assertEqual(list(self.hc["terminals"]), ["t1"])

    def test_closing_an_item_closes_its_left_shell(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.lose_terminals()
        self.nug("close", "a")
        self.assertEqual(self.hc["terminals"], {})

    def test_resume_without_session_uses_history(self):
        self.nug("start", "app", "--item", "a", "--task", "tugas asli")
        self.nug("progress", "a", "langkah satu beres")
        self.nug("stop", "a")
        self.nug("resume", "a")
        self.assertIn("langkah satu beres", self.hc["runs"][-1][-1])
        self.assertIn("tugas asli", self.hc["runs"][-1][-1])

    def closed(self, prepare=lambda worktree: None, project="app"):
        """Start and close a worker; returns (worktree, output of close)."""
        self.nug("start", project, "--item", "a", "--task", "x")
        worktree = self.home / "worktrees" / project / "a"
        prepare(worktree)
        return worktree, self.nug("close", "a")

    def test_close_removes_a_saved_worktree_but_not_its_branch(self):
        def dependencies(worktree):
            (self.repo / ".git/info/exclude").write_text(".venv\n__pycache__\n")
            (worktree / ".venv/lib").mkdir(parents=True)
            (worktree / ".venv/lib/x").write_text("x")
            (worktree / "__pycache__").mkdir()
            (worktree / "__pycache__/x.pyc").write_text("x")
        worktree, output = self.closed(dependencies)
        self.assertIn("dihapus karena", output)
        self.assertFalse(worktree.exists())
        self.assertIn("feature/a", self.git(self.repo, "branch", "--list", "feature/a"))
        self.assertIn("sudah dihapus", self.nug("show", "a"))

    def test_close_keeps_ignored_files_that_tools_cannot_recreate(self):
        def secret(worktree):
            (self.repo / ".git/info/exclude").write_text(".env\n")
            (worktree / ".env").write_text("RAHASIA=1")
        worktree, output = self.closed(secret)
        self.assertIn(".env", output)
        self.assertTrue((worktree / ".env").exists())
        (worktree / ".env").unlink()
        self.assertIn("dihapus karena", self.nug("clean"))
        self.assertFalse(worktree.exists())
        self.assertIn("Tidak ada worktree sisa", self.nug("clean"))

    def test_close_keeps_commits_until_they_are_merged(self):
        worktree, output = self.closed(lambda worktree: self.commit(worktree, "kerja"))
        self.assertIn("1 commit belum ada di main", output)
        self.assertTrue(worktree.exists())
        self.git(self.repo, "merge", "-q", "--ff-only", "feature/a")
        self.assertIn("dihapus karena", self.nug("clean"))

    def test_close_never_touches_the_project_folder(self):
        self.nug("project-add", "langsung", str(self.repo))
        self.nug("start", "langsung", "--item", "a", "--task", "x")
        (self.repo / "baru.txt").write_text("x")
        output = self.nug("close", "a")
        self.assertNotIn("dihapus", output)
        self.assertIn("1 file belum di-commit", output)
        self.assertTrue((self.repo / "baru.txt").exists())
        self.assertIn("Tidak ada worktree sisa", self.nug("clean"))
        self.assertTrue((self.repo / ".git").exists())

    def test_clean_leaves_open_items_alone(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.nug("stop", "a")
        self.assertIn("Tidak ada worktree sisa", self.nug("clean"))
        self.assertTrue((self.home / "worktrees/app/a").exists())

    def test_close_keeps_files_and_ends_session(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        worktree = self.home / "worktrees/app/a"
        (worktree / "baru.txt").write_text("isi")
        self.assertIn("ada file yang belum di-commit", self.nug("close", "a"))
        self.assertTrue((worktree / "baru.txt").exists())
        self.assertEqual(self.hc["terminals"], {})
        self.nug("send", "a", "x", fails=True)
        self.assertIn("Tidak ada pekerjaan", self.nug("list"))

    def test_coordinator_resumes_last_conversation(self):
        self.nug("coordinator", "start")
        self.assertIn("sudah berjalan", self.nug("coordinator", "start", fails=True))
        self.nug("statusline", "--owner", "koordinator", "--agent", "agy", stdin='{"conversation_id": "k-1"}')
        self.nug("coordinator", "stop")
        self.nug("coordinator", "start")
        self.assertIn("k-1", self.hc["runs"][-1])
        self.nug("coordinator", "stop")
        self.nug("coordinator", "start", "--new")
        self.assertNotIn("k-1", self.hc["runs"][-1])

    def test_broken_statusline_is_ignored(self):
        self.assertEqual(self.nug("statusline", "--owner", "w-a", "--agent", "agy", stdin="rusak"), "w-a\n")


class GuardTest(unittest.TestCase):
    def test_asks(self):
        for command in ("git push", "git -C . push origin main", "git status && git push", "git -c x=y push",
                        "sh -c 'git push'", "git commit -m x", "git reset --hard", "gh pr create", "gh api -X POST x",
                        "npm publish", "npm run deploy", "npm run deploy:prod", "vercel --prod", "npx prisma migrate dev",
                        "ssh server ls", "hc send t1 x", "herdr-app do tab.close", "docker push x",
                        f"{config.NUG_BIN} progress a x; git push", f"{config.NUG_BIN} progress a \"$(git push)\"",
                        f"{config.NUG_BIN} progress a x\ngit push",
                        f"{config.NUG_BIN} progress a --report 'x'\ngit push", f"{config.NUG_BIN} progress a 'x' && git push",
                        f"{config.NUG_BIN} progress a x # '\ngit push #'", f"{config.NUG_BIN} progress a \\'; git push '",
                        f"{config.NUG_BIN} progress a \"`git push`\"", f"{config.NUG_BIN} progress a 'x; git push",
                        f"git push '{config.NUG_BIN}'"):
            self.assertIsNotNone(reason_to_ask(command), command)

    def test_allows(self):
        for command in ("git status", "git diff main", "git log --oneline", "npm test", "ls -la", "cat docs/deploy.md",
                        "gh pr view 3", "gh issue list",
                        f"{config.NUG_BIN} progress a 'siap git push (3 file)' --decision 'Boleh git push?'",
                        f"{config.NUG_BIN} progress a beres --report 'Siap `git push`.\n\n### Pengujian\n- $HOME; aman (3 tes)'"):
            self.assertIsNone(reason_to_ask(command), command)

    def hook(self, stdin):
        result = subprocess.run([sys.executable, "-I", str(ROOT / "adapters/agy/guard_hook.py")], input=stdin,
                                capture_output=True, text=True, check=True)
        return json.loads(result.stdout)

    def test_hook_asks_when_it_cannot_decide(self):
        self.assertEqual(self.hook('{"toolCall": {"args": {"CommandLine": "ls"}}}'), {})
        self.assertEqual(self.hook('{"toolCall": {"args": {"CommandLine": "git push"}}}')["decision"], "force_ask")
        self.assertEqual(self.hook("rusak")["decision"], "force_ask")
        self.assertEqual(self.hook('{"toolCall": {"args": {}}}')["decision"], "force_ask")

    def test_one_line_removes_control_characters(self):
        self.assertEqual(one_line("a\n\x1b[201~b\r c\u2028d"), "a [201~b c d")


if __name__ == "__main__":
    unittest.main()
