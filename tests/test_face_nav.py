"""The face nav, pinned at the source for what no gate can see.

The fold boundary, and the menu itself: the slabs-to-keep page, the eight stones behind one Stones
dropdown, and Achievements.

The face uses paired container ranges to follow the root font size set by Aa. The studio uses
paired media ranges. Both pairs must match exactly once at every width, including fractional widths.
"""
import json
import re
import unittest

from helpers import REPOSITORY_ROOT, run_node

FACES_CSS = REPOSITORY_ROOT / "src" / "styles" / "faces.css"
BASE_LAYOUT = REPOSITORY_ROOT / "src" / "layouts" / "BaseLayout.astro"
FACE_NAV = REPOSITORY_ROOT / "src" / "components" / "FaceNav.astro"
FACE_LAYOUT = REPOSITORY_ROOT / "src" / "layouts" / "FaceLayout.astro"
PAGES = REPOSITORY_ROOT / "src" / "pages" / "fortknight"

FACES_MODULE = (REPOSITORY_ROOT / "src" / "lib" / "faces.js").as_uri()
CONTRACT_MODULE = (REPOSITORY_ROOT / "src" / "lib" / "slab" / "contract.js").as_uri()

FACE_NAV_AND_STONES = (
    f"import {{ faceNav }} from {json.dumps(FACES_MODULE)};"
    f"import {{ STONES }} from {json.dumps(CONTRACT_MODULE)};"
    "process.stdout.write(JSON.stringify({ nav: faceNav(), stones: STONES }));"
)


def without_comments(source):
    """The source with every `/* … */` block removed, so a comment that quotes the old syntax is not a fold."""
    return re.sub(r"/\*.*?\*/", "", source, flags=re.S)


class FoldBoundaryTests(unittest.TestCase):
    """Each nav fold is one range-syntax pair, and the min/max pair that double-matched is gone."""

    def assert_folds_with_range_syntax(self, path, rem):
        code = without_comments(path.read_text(encoding="utf-8"))
        self.assertIn(f"(width >= {rem}rem)", code, path.name)
        self.assertIn(f"(width < {rem}rem)", code, path.name)
        self.assertNotIn(f"(min-width: {rem}rem)", code, path.name)
        self.assertNotIn(f"(max-width: {rem}rem)", code, path.name)

    def test_the_face_folds_at_120rem_with_container_ranges(self):
        code = without_comments(FACES_CSS.read_text(encoding="utf-8"))
        self.assertIn("container: face-layout / inline-size", code)
        self.assertIn("@container face-layout (width >= 120rem)", code)
        self.assertIn("@container face-layout (width < 120rem)", code)

    def test_the_studio_folds_at_66rem_with_range_syntax(self):
        self.assert_folds_with_range_syntax(BASE_LAYOUT, 66)


class FaceNavMenuTests(unittest.TestCase):
    """The menu's entries: which pages, in which order, and that the stones are the contract's eight."""

    @classmethod
    def setUpClass(cls):
        loaded = run_node(FACE_NAV_AND_STONES, None)
        cls.nav, cls.stones = loaded["nav"], loaded["stones"]

    def test_the_paths_in_order(self):
        self.assertEqual([item["path"] for item in self.nav], [
            "keep/",
            "fortknight/", "fixknit/", "forkknife/", "freshkeep/", "folkknowledge/", "foekiss/", "funknee/", "fretknot/",
            "achievements/",
        ])

    def test_the_labels_are_what_m_ruled(self):
        self.assertEqual(self.nav[0]["label"], "Slabs to keep")
        self.assertEqual(self.nav[-1]["label"], "Achievements")
        self.assertIn("Fix Knit", [item["label"] for item in self.nav])
        self.assertNotIn("Fix Knitt", [item["label"] for item in self.nav])

    def test_the_stone_entries_are_the_contract_s_eight_under_their_own_names(self):
        stone_entries = [item for item in self.nav if "stone" in item]
        self.assertEqual([(item["stone"], item["label"]) for item in stone_entries],
                         [(stone["key"], stone["name"]) for stone in self.stones])
        self.assertEqual(len(stone_entries), 8)

    def test_the_overview_has_no_entry_and_no_entry_s_path_begins_another_s(self):
        """The brand is the Overview's link. The active entry is found by prefix, which is only sound
        while no entry's path is the beginning of another's."""
        paths = [item["path"] for item in self.nav]
        self.assertNotIn("", paths)
        for path in paths:
            self.assertEqual([other for other in paths if other != path and other.startswith(path)], [], path)

    def test_every_entry_has_a_page(self):
        """Postbuild check 7 holds this on the built site; this holds it before a build. The eight stones
        share one route file."""
        self.assertTrue((PAGES / "[stone].astro").is_file())
        for item in self.nav:
            if "stone" not in item:
                self.assertTrue((PAGES / f"{item['path'].rstrip('/')}.astro").is_file(), item["path"])

    def test_the_respelled_stone_s_old_address_still_answers(self):
        self.assertIn('http-equiv="refresh"', (PAGES / "fixknitt.astro").read_text(encoding="utf-8"))


class FaceNavComponentTests(unittest.TestCase):
    """Source-level pins for FaceNav: its markup, what it must not read, and its place in the layout."""

    @classmethod
    def setUpClass(cls):
        cls.face_nav_source = FACE_NAV.read_text(encoding="utf-8")
        cls.face_layout_source = FACE_LAYOUT.read_text(encoding="utf-8")

    def test_the_stones_dropdown_starts_closed(self):
        self.assertIn('<details class="nav-stones">', self.face_nav_source)
        self.assertNotIn('<details class="nav-stones" open', self.face_nav_source)

    def test_the_summary_says_stones_and_marks_the_current_section(self):
        self.assertIn(">Stones<", self.face_nav_source)
        self.assertIn(", current section", self.face_nav_source)

    def test_the_menu_is_the_same_whatever_keep_is_saved(self):
        """The earlier bar rearranged itself from the stored keep. This one reads nothing."""
        for name in ("keep-store", "readStoredKeep", "readActiveKeep", "localStorage"):
            self.assertNotIn(name, self.face_nav_source)

    def test_the_dropdown_closes_on_escape_focus_out_and_an_outside_click(self):
        for handler in ('addEventListener("focusout"', 'event.key !== "Escape"', 'addEventListener("click"'):
            self.assertIn(handler, self.face_nav_source)

    def test_face_layout_renders_facenav_once(self):
        self.assertEqual(self.face_layout_source.count("<FaceNav"), 1)
        self.assertNotIn("faceNav().map", self.face_layout_source)


if __name__ == "__main__":
    unittest.main()
