"""Spaces: every coordinator sees only its own projects, work and notes."""
import json
import unittest

from tests.support import NugCase


class SpacesTest(NugCase):
    def setUp(self):
        super().setUp()
        self.other = self.make_repo("Laporan Gaji")
        self.nug("space", "add", "Kantor", "--folder", str(self.other), "--folder", str(self.repo))

    def spaces(self):
        return {space["id"]: space for space in json.loads(self.nug("boards"))["spaces"]}

    def label(self, run, key):
        return next(part.split("=", 1)[1] for part in run if part.startswith(f"herdr.{key}="))

    def test_each_space_has_its_own_coordinator_and_work(self):
        self.nug("coordinator", "start")
        self.nug("--space", "Kantor", "coordinator", "start")
        self.nug("--space", "s2", "start", "laporan-gaji", "--item", "a", "--task", "x", "--title", "Gaji")
        self.assertEqual([terminal["name"] for terminal in self.hc["terminals"].values()],
                         ["koordinator", "koordinator-s2", "s2-a"])
        self.assertEqual([self.label(run, "space") for run in self.hc["runs"]], ["nug", "nug-s2", "nug-s2"])
        first, office = self.spaces()["nug"], self.spaces()["s2"]
        self.assertEqual((first["name"], first["board"]["items"]), ("Utama", []))
        self.assertEqual((office["name"], [item["title"] for item in office["board"]["items"]]), ("Kantor", ["Gaji"]))
        self.assertEqual((first["board"]["coordinator"]["terminal"], office["board"]["coordinator"]["terminal"]), ("t1", "t2"))
        self.assertIn("space `Kantor`", (self.home / "spaces/s2/coordinator/AGENTS.md").read_text())

    def test_reports_and_answers_stay_in_their_space(self):
        self.nug("coordinator", "start")
        self.nug("--space", "s2", "coordinator", "start")
        for space in ("nug", "s2"):
            self.nug("--space", space, "start", "app", "--item", "a", "--task", "x")
        self.assertEqual([space["board"]["items"][0]["worker"]["branch"] for space in self.spaces().values()],
                         ["feature/a", "feature/a-s2"])
        self.nug("progress", "a", "mentok", "--decision", "Mana?", "--option", "Kiri", NUG_SPACE="s2", HC_TERMINAL_ID="t4")
        self.assertEqual(self.hc["sent"][-1][0], "koordinator-s2")
        self.assertEqual([len(space["board"]["inbox"]) for space in self.spaces().values()], [0, 1])
        self.nug("--space", "s2", "inbox", "answer", "i1", "--option", "1")
        self.assertEqual(self.hc["sent"][-1][0], "koordinator-s2")

    def test_an_agent_cannot_leave_its_space(self):
        self.assertIn("laporan-gaji", self.nug("projects", NUG_SPACE="s2"))
        self.assertNotIn("laporan-gaji", self.nug("projects", NUG_SPACE="nug"))
        self.assertIn("space-nya sendiri", self.nug("--space", "Kantor", "list", fails=True, NUG_SPACE="nug"))
        self.assertIn("space-nya sendiri", self.nug("--space", "nug", "list", fails=True, NUG_SPACE="s2"))
        for command in (("boards",), ("space", "list"), ("space", "add", "x"), ("file", "list", "app")):
            self.assertIn("hanya untuk pengguna", self.nug(*command, fails=True, NUG_SPACE="s2"))
        self.assertIn("tidak valid", self.nug("list", fails=True, NUG_SPACE="../.."))
        self.assertIn("NUG_SPACE=s2", self.run_of("--space", "s2", "coordinator", "start"))
        self.assertIn("NUG_SPACE=nug", self.run_of("coordinator", "start"))

    def run_of(self, *command):
        self.nug(*command)
        return self.hc["runs"][-1]

    def test_a_project_may_be_in_two_spaces(self):
        self.assertIn("juga ada di space Kantor", self.nug("project-add", str(self.other)))
        self.assertIn("sudah terdaftar", self.nug("project-add", str(self.other), fails=True))
        self.assertNotIn("juga ada", self.nug("project-add", str(self.make_repo("baru"))))
        listed = {space["id"]: space["projects"] for space in json.loads(self.nug("space", "list", "--json"))}
        # Known elsewhere, so it comes with the name and options it already has.
        self.assertEqual(listed["s2"]["app"], listed["nug"]["app"])
        self.nug("start", "laporan-gaji", "--item", "a", "--task", "x")
        said = self.nug("--space", "s2", "start", "laporan-gaji", "--item", "b", "--task", "x")
        self.assertIn("juga sedang dipakai worker 'a' di space Utama", said)

    def test_removing_a_project_leaves_its_folder_and_the_other_space(self):
        self.nug("--space", "s2", "start", "app", "--item", "a", "--task", "x")
        self.assertIn("pekerjaan terbuka: a", self.nug("--space", "s2", "project-remove", "app", fails=True))
        self.nug("--space", "s2", "close", "a")
        self.nug("--space", "s2", "project-remove", "app")
        self.assertTrue((self.repo / ".git").exists())
        self.assertEqual([[project["name"] for project in space["projects"]] for space in self.spaces().values()],
                         [["app"], ["laporan-gaji"]])
        self.assertEqual(self.spaces()["s2"]["board"]["closed"][0]["project"], "app")  # its history stays
        self.assertIn("tidak terdaftar", self.nug("--space", "s2", "project-remove", "app", fails=True))

    def test_names(self):
        self.assertIn("sudah ada", self.nug("space", "add", "kantor", fails=True))
        self.assertIn("harus diisi", self.nug("space", "add", " ", fails=True))
        self.nug("space", "rename", "Kantor", "Kerja")
        self.nug("space", "rename", "utama", "Pribadi")
        self.assertEqual([space["name"] for space in self.spaces().values()], ["Pribadi", "Kerja"])
        self.assertIn("tidak ada", self.nug("--space", "Kantor", "list", fails=True))
        self.assertIn("terlalu panjang", self.nug("--space", "s2", "start", "app", "--item", "a" * 30, fails=True))
        self.nug("space", "add", "Gabung", "--herdr", "sp123")
        self.nug("--space", "s3", "coordinator", "start")
        self.assertEqual(self.label(self.hc["runs"][-1], "space"), "sp123")

    def test_quota_is_shared(self):
        payload = {"conversation_id": "x", "quota": {"gemini-5h": {"remaining_fraction": 0.5}}}
        self.nug("statusline", "--owner", "koordinator-s2", "--agent", "agy", stdin=json.dumps(payload), NUG_SPACE="s2")
        self.assertEqual([space["board"]["quota"][0]["limits"][0]["remaining"] for space in self.spaces().values()], [0.5, 0.5])

    def test_one_broken_space_does_not_hide_the_others(self):
        (self.home / "spaces/s2/settings.json").write_text("rusak")
        found = json.loads(self.nug("boards", fails=False))["spaces"]
        self.assertEqual([space["error"] is None for space in found], [True, False])
        self.assertIsNotNone(found[0]["board"])

    def test_remove_ends_the_sessions_and_keeps_the_records(self):
        self.nug("coordinator", "start")
        self.nug("--space", "s2", "coordinator", "start")
        self.nug("--space", "s2", "start", "app", "--item", "a", "--task", "x")
        tree = self.home / "spaces/s2/worktrees/app/a"
        (tree / "penting.txt").write_text("x")
        check = json.loads(self.nug("space", "remove", "Kantor", "--check"))
        self.assertEqual((check["workers"], check["coordinator"]), (["a"], True))
        self.assertIn("a (ada file yang belum di-commit)", check["unsaved"])
        self.assertIn("belum tersimpan", self.nug("space", "remove", "Kantor", fails=True))
        self.assertEqual(len(self.hc["terminals"]), 3)  # refused before anything was ended
        (tree / "penting.txt").unlink()
        self.nug("space", "remove", "Kantor")
        self.assertEqual([terminal["name"] for terminal in self.hc["terminals"].values()], ["koordinator"])
        self.assertEqual(list(self.spaces()), ["nug"])
        aside = next((self.home / "removed").iterdir())
        self.assertTrue((aside / "data/nug.db").exists())
        self.assertTrue(self.other.exists() and self.repo.exists() and not tree.exists())
        self.assertIn("tidak bisa dihapus", self.nug("space", "remove", "Utama", fails=True))
        self.nug("space", "add", "Kantor")
        self.assertEqual(list(self.spaces()), ["nug", "s3"])  # an id is never used twice


if __name__ == "__main__":
    unittest.main()
