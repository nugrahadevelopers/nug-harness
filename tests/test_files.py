"""Files of a project: what the panel shows, finds, creates and throws away."""
import json
import os
import unittest

from tests.support import NugCase


class FilesTest(NugCase):
    def setUp(self):
        super().setUp()
        for name, text in (("src/ongkir/hitung.py", "def hitung():\n    return Pembulatan(1)\n"), ("src/login.py", "pembulatan = 2\n"),
                           ("README.md", "# toko\n"), (".gitignore", "hasil/\n"), ("hasil/a.txt", "pembulatan\n")):
            path = self.repo / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        self.git(self.repo, "add", ".")
        self.commit(self.repo, "isi")

    def file(self, action, *args, target="app", **options):
        return self.nug("file", action, target, *args, **options)

    def list(self, *folders, target="app"):
        return json.loads(self.file("list", *(f"--folder={name}" for name in folders), target=target))

    def test_list_shows_opened_folders_and_what_changed(self):
        (self.repo / "src/login.py").write_text("x")
        (self.repo / "src/baru.py").write_text("x")
        (self.repo / "catatan").mkdir()
        (self.repo / "catatan/a b.txt").write_text("x")
        found = self.list("src", "hilang", "../..")
        self.assertEqual([entry["name"] for entry in found["folders"][""]], ["catatan", "hasil", "src", ".gitignore", "README.md"])
        self.assertEqual([(entry["name"], entry["dir"]) for entry in found["folders"]["src"]],
                         [("ongkir", True), ("baru.py", False), ("login.py", False)])
        self.assertEqual(set(found["folders"]), {"", "src"})
        self.assertEqual(found["marks"], {"src/login.py": "changed", "src/baru.py": "new", "catatan": "new", "hasil": "ignored"})
        self.assertEqual((found["root"], found["branch"]), (str(self.repo), "main"))

    def test_find_by_name(self):
        self.assertEqual(json.loads(self.file("find", "hitung")), ["src/ongkir/hitung.py"])
        self.assertEqual(json.loads(self.file("find", "ongkir")), ["src/ongkir/hitung.py"])
        self.assertEqual(json.loads(self.file("find", "slog")), ["src/login.py"])
        self.assertEqual(json.loads(self.file("find", "a.txt")), [])  # ignored by git

    def test_search_in_files(self):
        found = json.loads(self.file("search", "pembulatan"))
        self.assertEqual(found, {"files": [{"path": "src/login.py", "hits": [{"line": 1, "text": "pembulatan = 2"}]},
                                           {"path": "src/ongkir/hitung.py", "hits": [{"line": 2, "text": "return Pembulatan(1)"}]}],
                                 "total": 2, "truncated": False})
        self.assertEqual(json.loads(self.file("search", "Pembulatan"))["total"], 1)
        self.assertEqual(json.loads(self.file("search", "--", "--output=x"))["total"], 0)
        self.assertEqual(json.loads(self.file("search", "[("))["files"], [])

    def test_original_is_what_the_last_commit_has(self):
        def original(name, target="app"):
            return json.loads(self.file("original", name, target=target))["text"]
        (self.repo / "src/login.py").write_text("lain")
        (self.repo / "baru.txt").write_text("x")
        self.assertEqual(original("src/login.py"), "pembulatan = 2\n")
        (self.repo / "src/login.py").unlink()
        self.assertEqual(original("src/login.py"), "pembulatan = 2\n")
        self.assertIsNone(original("baru.txt"))
        self.file("original", "../luar", fails=True)

    def test_plain_folder(self):
        folder = self.root / "biasa"
        (folder / "node_modules/x").mkdir(parents=True)
        (folder / "node_modules/x/a.js").write_text("cari ini")
        (folder / "b.js").write_text("cari ini")
        self.nug("project-add", "biasa", str(folder))
        self.assertEqual(json.loads(self.file("find", "js", target="biasa")), ["b.js"])
        self.assertEqual([file["path"] for file in json.loads(self.file("search", "cari", target="biasa"))["files"]], ["b.js"])
        self.assertEqual(self.list(target="biasa")["marks"], {})

    def test_create_and_rename(self):
        self.assertEqual(self.file("create", "docs/baru/isi.md").strip(), "docs/baru/isi.md")
        self.file("create", "kosong", "--dir")
        self.assertTrue((self.repo / "kosong").is_dir())
        self.assertIn("sudah ada", self.file("create", "README.md", fails=True))
        self.assertIn("sudah ada", self.file("rename", "docs/baru/isi.md", "README.md", fails=True))
        self.assertEqual((self.repo / "README.md").read_text(), "# toko\n")
        self.file("rename", "README.md", "docs/README.md")
        self.assertTrue((self.repo / "docs/README.md").exists())
        self.file("rename", "docs/README.md", "docs/Readme.md")
        self.assertIn("Readme.md", os.listdir(self.repo / "docs"))
        self.assertIn("dirinya sendiri", self.file("rename", "docs", "docs/baru/docs", fails=True))

    def test_nothing_outside_the_project_is_touched(self):
        outside = self.root / "luar"
        outside.mkdir()
        (outside / "a.txt").write_text("x")
        (self.repo / "tautan").symlink_to(outside)
        for args in (("create", "../x"), ("create", "/tmp/x"), ("create", "tautan/x"), ("create", ".git/hooks/x"), ("create", ""),
                     ("trash", "tautan/a.txt"), ("trash", "."), ("rename", "README.md", "../README.md"), ("rename", "../luar/a.txt", "a.txt")):
            self.file(*args, fails=True)
        self.assertEqual(sorted(os.listdir(outside)), ["a.txt"])
        self.assertTrue((self.repo / "README.md").exists())

    def program(self, name, script):
        path = self.root / "bin" / name
        path.write_text("#!/bin/sh\n" + script)
        path.chmod(0o755)

    def test_trash_never_deletes_by_itself(self):
        self.program("trash", "exit 1\n")
        self.assertIn("gagal dipindahkan", self.file("trash", "README.md", fails=True))
        self.assertTrue((self.repo / "README.md").exists())
        self.program("trash", f'mv "$1" "{self.root}/sampah"\n')
        (self.repo / "tautan").symlink_to(self.repo / "src")
        self.file("trash", "tautan")
        self.assertTrue((self.repo / "src/login.py").exists())  # only the link went
        self.file("trash", "README.md")
        self.assertFalse((self.repo / "README.md").exists())

    def test_opens_another_editor_at_the_line(self):
        self.program("zed", f'echo "$@" > "{self.root}/dibuka"\n')
        self.assertEqual(self.list()["editor"], "Zed")
        self.file("open", "src/login.py", "--line", "7")
        for _ in range(100):
            if (self.root / "dibuka").exists() and (self.root / "dibuka").read_text():
                break
            __import__("time").sleep(0.02)
        self.assertEqual((self.root / "dibuka").read_text().strip(), f"{self.repo}/src/login.py:7")

    def test_a_workers_own_folder(self):
        self.nug("start", "app", "--item", "a", "--task", "x")
        self.assertTrue(self.list(target="@a")["root"].endswith("worktrees/app/a"))
        self.assertIn("tidak punya folder", self.file("list", target="@b", fails=True))


if __name__ == "__main__":
    unittest.main()
