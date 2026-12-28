"""Codex CLI as a second agent: permissions, setup, models and resuming."""
import json
import os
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

    def test_usage_comes_from_the_session_record(self):
        session = "01a2bd51-9a12-7fe3-a47a-446e0ecb7bd9"
        self.start()
        self.nug("progress", "a", "mulai", HC_TERMINAL_ID="t1", CODEX_THREAD_ID=session)
        self.assertIsNone(self.item("a")["usage"])  # no record yet
        folder = self.root / ".codex/sessions/2026/12/28"
        folder.mkdir(parents=True)

        def counted(tokens, used):
            return json.dumps({"type": "event_msg", "payload": {
                "type": "token_count",
                "info": {"last_token_usage": {"total_tokens": tokens}, "model_context_window": 200000},
                "rate_limits": {"primary": {"used_percent": used, "window_minutes": 300, "resets_at": 1801062952},
                                "secondary": None}}})
        long_output = json.dumps({"type": "response_item", "payload": {"output": "x" * 200_000}})
        record = folder / f"rollout-2026-12-28T22-42-51-{session}.jsonl"
        record.write_text("\n".join([counted(1000, 5), counted(30000, 25), long_output, '{"type": "terpotong']))
        self.assertEqual(self.item("a")["usage"]["context_percent"], 15.0)
        signal = self.home / "signal/changed"
        os.utime(signal, (1, 1))
        self.nug("board")  # nothing new, so the panels must not be woken again
        self.assertEqual(signal.stat().st_mtime, 1)
        record.write_text("bukan json")
        self.assertEqual(self.item("a")["usage"]["context_percent"], 15.0)

    def test_quota_shows_without_any_codex_worker(self):
        self.assertEqual(json.loads(self.nug("board"))["quota"], [])
        folder = self.root / ".codex/sessions/2026/12/28"
        folder.mkdir(parents=True)

        def record(name, mtime, limits):
            event = {"timestamp": "2026-12-28T15:45:13.299Z", "type": "event_msg",
                     "payload": {"type": "token_count", "info": None, "rate_limits": limits}}
            (folder / f"rollout-{name}.jsonl").write_text(json.dumps(event))
            os.utime(folder / f"rollout-{name}.jsonl", (mtime, mtime))

        def limit(used, minutes, resets):
            return {"used_percent": used, "window_minutes": minutes, "resets_at": resets}
        record("lama", 100, {"primary": limit(90, 300, 4102444800)})
        record("baru", 200, {"primary": limit(25, 300, 4102444800), "secondary": limit(80, 10080, 1000)})
        record("belum-dijawab", 300, None)
        [quota] = json.loads(self.nug("board"))["quota"]
        self.assertEqual(quota["agent"], "codex")
        # The weekly window ended long ago, so it counts as full again.
        self.assertEqual([(limit["label"], limit["remaining"]) for limit in quota["limits"]],
                         [("Codex, 5 jam", 0.75), ("Codex, mingguan", 1)])

    def test_codex_cannot_coordinate_yet(self):
        settings = json.loads((self.home / "settings.json").read_text())
        (self.home / "settings.json").write_text(json.dumps({**settings, "coordinator_agent": "codex"}))
        self.assertIn("belum bisa dipakai", self.nug("coordinator", "start", fails=True))


if __name__ == "__main__":
    unittest.main()
