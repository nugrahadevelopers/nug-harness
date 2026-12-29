"""Projects in folders that do not use git."""
import json
import unittest

from tests.support import NugCase


class PlainFolderTest(NugCase):
    def setUp(self):
        super().setUp()
        self.folder = self.root / "Catatan Rapat"
        self.folder.mkdir()
        (self.folder / "isi.txt").write_text("x")

    def test_a_worker_runs_in_a_folder_without_git(self):
        said = self.nug("project-add", str(self.folder))
        self.assertIn("bukan repo git", said)
        self.assertIn("tanpa branch", self.nug("start", "catatan-rapat", "--item", "a", "--task", "Rapikan"))
        item = self.item("a")
        self.assertEqual((item["worker"]["cwd"], item["worker"]["branch"], item["git"]), (str(self.folder), None, "bukan repo git"))
        self.assertIn("tidak bisa dibatalkan", item["brief"])
        self.assertNotIn("git status di awal", item["brief"])
        self.assertIn("sedang dipakai worker 'a'", self.nug("start", "catatan-rapat", "--item", "b", "--task", "x", fails=True))
        self.nug("progress", "a", "beres", "--report", "ok")
        self.nug("stop", "a")
        self.nug("resume", "a")
        self.nug("close", "a")
        self.assertEqual((self.folder / "isi.txt").read_text(), "x")

    def test_what_needs_git_says_so(self):
        self.nug("project-add", "catatan", str(self.folder))
        self.assertIn("tidak bisa memakai worktree", self.nug("start", "catatan", "--item", "a", "--task", "x", "--worktree", fails=True))
        self.assertIn("tidak ada", self.nug("show", "a", fails=True))  # nothing was left behind
        history = json.loads(self.nug("commits", "catatan"))
        self.assertEqual((history["is_repo"], history["rows"]), (False, []))
        self.assertTrue(json.loads(self.nug("commits", "app"))["is_repo"])
        self.nug("space", "add", "Lain", "--folder", str(self.folder))
        self.assertEqual(json.loads(self.nug("space", "remove", "Lain", "--check"))["changes"], [])

    def test_folders_that_are_too_wide_are_refused(self):
        for folder in (self.root, "/"):  # the test's home folder and everything above it
            self.assertIn("terlalu luas", self.nug("project-add", str(folder), fails=True))
        self.assertIn("tidak ditemukan", self.nug("project-add", str(self.root / "hilang"), fails=True))

    def test_git_may_come_later(self):
        self.nug("project-add", "catatan", str(self.folder))
        self.git(self.folder, "init", "-q", "-b", "main")
        self.commit(self.folder, "awal")
        self.nug("start", "catatan", "--item", "a", "--task", "x", "--worktree")
        self.assertEqual(self.item("a")["worker"]["branch"], "feature/a")


if __name__ == "__main__":
    unittest.main()
