"""Codex CLI as a second agent: permissions, setup, models and resuming."""
import json
import unittest

from tests.support import NugCase

from nug_harness import config


class CodexTest(NugCase):
    def start(self, *extra):
        return self.nug("start", "app", "--item", "a", "--task", "x", "--agent", "codex", *extra)

    def argv(self):
        run = self.hc["runs"][-1]
        return run[run.index("codex"):]

    def test_the_user_reviews_every_request(self):
        """Without approvals_reviewer=user a model approved a commit by itself."""
        self.start()
        first = self.argv()
        self.nug("stop", "a")
        self.nug("resume", "a")
        for argv in (first, self.argv()):
            self.assertIn('approvals_reviewer="user"', argv)
            self.assertIn("sandbox_workspace_write.network_access=false", argv)
            self.assertEqual(argv[argv.index("--sandbox") + 1], "workspace-write")
            self.assertEqual(argv[argv.index("--ask-for-approval") + 1], "on-request")
            self.assertIn("--no-daemon", argv)

    def test_brief_explains_the_sandbox(self):
        self.start()
        self.assertIn("sandbox", self.item("a")["brief"])

    def test_setup_is_suggested_until_done(self):
        self.assertIn("nug setup-agent codex", self.start())
        self.assertIn("nug-harness.rules", self.nug("setup-agent", "codex"))
        rule = (self.root / ".codex/rules/nug-harness.rules").read_text()
        self.assertIn(json.dumps([str(config.NUG_BIN), ["progress", "show"]]), rule)
        self.assertIn("Sudah siap", self.nug("setup-agent", "codex"))
        self.nug("stop", "a")
        self.nug("drop", "a")
        self.assertNotIn("setup-agent", self.nug("start", "app", "--item", "b", "--task", "x", "--agent", "codex"))
        self.assertIn("tidak butuh", self.nug("setup-agent", "agy"))

    def test_model_name_carries_the_effort(self):
        self.start("--model", "gpt 6 luna high")
        argv = self.argv()
        self.assertEqual(argv[argv.index("--model") + 1], "gpt-6-luna")
        self.assertIn('model_reasoning_effort="high"', argv)
        self.assertEqual(self.item("a")["worker"]["model"], "gpt-6-luna-high")

    def test_session_is_learned_from_the_worker_and_resumed(self):
        self.start()
        self.assertNotIn("--model", self.argv())  # the user's own Codex default applies
        self.nug("progress", "a", "mulai", HC_TERMINAL_ID="t1", CODEX_THREAD_ID="sesi-1")
        self.nug("progress", "a", "dari luar", CODEX_THREAD_ID="sesi-lain")
        self.nug("stop", "a")
        self.nug("resume", "a")
        self.assertEqual((self.argv()[:2], self.argv()[-1]), (["codex", "resume"], "sesi-1"))

    def test_codex_cannot_coordinate_yet(self):
        settings = json.loads((self.home / "settings.json").read_text())
        (self.home / "settings.json").write_text(json.dumps({**settings, "coordinator_agent": "codex"}))
        self.assertIn("belum bisa dipakai", self.nug("coordinator", "start", fails=True))


if __name__ == "__main__":
    unittest.main()
