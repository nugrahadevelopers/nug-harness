"""Git history for the panel: lanes, what is not pushed, and which work a commit belongs to."""
import json
import random
import unittest

from tests.support import NugCase

from nug_harness.history import arrange


class ArrangeTest(unittest.TestCase):
    def rows(self, *entries):
        return [{"hash": name, "parents": list(parents)} for name, parents in entries]

    def check(self, rows):
        """Every line that leaves a row arrives in the next one, in the same lane and color."""
        for row, following in zip(rows, rows[1:]):
            below = {(end, color, dashed) for _, end, part, color, dashed in row["lines"] if part != "top"}
            above = {(start, color, dashed) for start, _, part, color, dashed in following["lines"] if part != "bottom"}
            self.assertEqual(below, above, (row["hash"], following["hash"]))
            self.assertTrue(all(end == following["lane"] for _, end, part, *_ in following["lines"] if part == "top"))

    def test_one_branch_is_one_straight_lane(self):
        rows = self.rows(("c", "b"), ("b", "a"), ("a", ""))
        self.assertEqual((arrange(rows, "c"), [row["lane"] for row in rows]), (1, [0, 0, 0]))
        self.assertEqual([len(row["lines"]) for row in rows], [1, 2, 1])

    def test_main_stays_left_of_newer_branches(self):
        rows = self.rows(("f", "b"), ("m", "ba"), ("b", "a"), ("a", ""))
        self.assertEqual(arrange(rows, "m"), 3)
        self.assertEqual([row["lane"] for row in rows], [1, 0, 0, 0])
        self.assertEqual(rows[0]["lines"], [[1, 1, "bottom", 1, False]])  # nothing above the tip of main
        self.check(rows)

    def test_uncommitted_work_hangs_on_with_a_dashed_line(self):
        rows = self.rows(("folder:x", "b"), ("b", "a"), ("a", ""))
        rows[0]["folder"] = "x"
        arrange(rows, "folder:x")
        self.assertEqual([row["lane"] for row in rows], [0, 0, 0])
        self.assertEqual([[line[4] for line in row["lines"]] for row in rows], [[True], [True, False], [False]])

    def test_lines_never_break(self):
        for seed in range(300):
            chance = random.Random(seed)
            names = [str(number) for number in range(chance.randint(1, 25))]
            rows = [{"hash": name, "parents": chance.sample(names[index + 1:], min(chance.choice([1, 1, 1, 2, 3]),
                                                                                    len(names) - index - 1))}
                    for index, name in enumerate(names)]
            main = chance.choice(names)
            width = arrange(rows, main)
            self.check(rows)
            self.assertEqual(next(row["lane"] for row in rows if row["hash"] == main), 0)
            self.assertLessEqual(max(max(line[:2]) for row in rows for line in row["lines"] or [[0, 0]]), width - 1)


class HistoryTest(NugCase):
    def commits(self, *args):
        return json.loads(self.nug("commits", *args))

    def detail(self, *args):
        return json.loads(self.nug("commit", "app", *args))

    def add_origin(self):
        origin = self.root / "origin.git"
        self.git(self.root, "init", "-q", "--bare", "-b", "main", str(origin))
        self.git(self.repo, "remote", "add", "origin", str(origin))
        self.git(self.repo, "push", "-q", "-u", "origin", "main")
        return origin

    def test_shows_what_is_not_committed_and_not_pushed(self):
        self.add_origin()
        (self.repo / "a b.txt").write_text("satu\ndua\n")
        self.git(self.repo, "add", ".")
        self.commit(self.repo, "kedua\n\nPenjelasan panjang.")
        (self.repo / "a b.txt").write_text("satu\n")
        (self.repo / "baru.txt").write_text("x")
        result = self.commits()
        folder, newest, first = result["rows"]
        self.assertEqual((result["project"], result["unpushed"], result["has_remote"]), ("app", 1, True))
        self.assertEqual((folder["files"], folder["folder"]), (2, str(self.repo)))
        self.assertEqual((newest["subject"], newest["pushed"], first["pushed"]), ("kedua", False, True))
        self.assertEqual([ref["name"] for ref in first["refs"]], ["origin/main"])
        detail = self.detail("--hash", newest["hash"])
        self.assertEqual((detail["body"], detail["url"]), ("Penjelasan panjang.", None))
        self.assertEqual(detail["files"], [{"path": "a b.txt", "kind": "added", "added": 2, "removed": 0}])
        self.assertEqual({(file["path"], file["kind"], file["removed"]) for file in self.detail("--folder", str(self.repo))["files"]},
                         {("a b.txt", "changed", 1), ("baru.txt", "added", None)})

    def test_renames_merges_and_links(self):
        self.git(self.repo, "remote", "add", "origin", "git@github.com:contoh/app.git")
        (self.repo / "lama.txt").write_text("isi\n" * 9)
        self.git(self.repo, "add", ".")
        self.commit(self.repo, "tambah")
        self.git(self.repo, "checkout", "-q", "-b", "fitur")
        self.git(self.repo, "mv", "lama.txt", "baru.txt")
        self.commit(self.repo, "ganti nama")
        self.git(self.repo, "checkout", "-q", "main")
        self.commit(self.repo, "di main")
        self.git(self.repo, "merge", "-q", "--no-ff", "-m", "gabung", "fitur")
        merged = self.git(self.repo, "rev-parse", "HEAD")
        self.git(self.repo, "update-ref", "refs/remotes/origin/main", merged)
        self.git(self.repo, "tag", "-a", "v1", "-m", "rilis")
        self.git(self.repo, "branch", "arsip")
        result = self.commits("app")
        self.assertEqual((result["lanes"], len(result["rows"])), (2, 5))
        self.assertEqual([ref["name"] for ref in result["rows"][0]["refs"]], ["main", "origin/main", "arsip", "v1"])
        detail = self.detail("--hash", merged)
        self.assertEqual(detail["url"], f"https://github.com/contoh/app/commit/{merged}")
        self.assertEqual([(file["path"], file["kind"]) for file in detail["files"]], [("baru.txt", "renamed")])

    def test_commit_leads_to_the_work_that_made_it(self):
        self.nug("start", "app", "--item", "a", "--title", "Login", "--task", "x")
        tree = self.home / "worktrees/app/a"
        made = self.commit(tree, "dari worker")
        before = self.git(self.repo, "rev-parse", "HEAD")
        rows = self.commits()["rows"]
        self.assertEqual(next(ref["item"] for row in rows for ref in row["refs"] if ref["name"] == "feature/a"), "a")
        self.assertEqual(self.detail("--hash", made)["item"], {"id": "a", "title": "Login", "status": "working"})
        self.git(self.repo, "commit", "-q", "--amend", "--allow-empty", "-m", "awal", "--date", "2020-01-01T00:00:00")
        self.assertIsNone(self.detail("--hash", self.git(self.repo, "rev-parse", "HEAD"))["item"])  # another branch
        (tree / "x.txt").write_text("x")
        self.assertEqual(self.commits()["rows"][0]["item"], "a")
        self.assertNotEqual(before, made)

    def test_fetch_learns_new_commits_without_touching_the_branch(self):
        origin = self.add_origin()
        other = self.root / "lain"
        self.git(self.root, "clone", "-q", str(origin), str(other))
        newer = self.commit(other, "dari komputer lain")
        self.git(other, "push", "-q")
        self.nug("fetch", "app")
        rows = self.commits()["rows"]
        self.assertEqual((rows[0]["hash"], [row["lane"] for row in rows]), (newer, [0, 0]))
        self.assertNotEqual(self.git(self.repo, "rev-parse", "HEAD"), newer)
        self.git(self.repo, "remote", "set-url", "origin", str(self.root / "hilang"))
        self.assertIsNotNone(self.commits()["fetched_at"])
        self.assertIn("Remote tidak bisa dihubungi", self.nug("fetch", "app", fails=True))
        self.assertIsNone(self.commits()["fetched_at"])

    def test_explains_what_it_cannot_read(self):
        empty = self.root / "kosong"
        self.git(self.root, "init", "-q", str(empty))
        self.nug("project-add", "kosong", str(empty))
        self.assertEqual(self.commits("kosong")["rows"], [])
        self.assertIn("tidak valid", self.nug("commit", "app", "--hash=--output=x", fails=True))
        self.assertIn("bukan folder", self.nug("commit", "app", "--folder", "/", fails=True))
        empty.rename(self.root / "pindah")
        self.assertIn("tidak ditemukan", self.nug("commits", "kosong", fails=True))


if __name__ == "__main__":
    unittest.main()
