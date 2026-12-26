"""The face nav, pinned at the source for what no gate can see.

The fold boundary, and the menu itself: the slabs-to-keep page, the seven stones with a page behind one
Stones dropdown, and Achievements.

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
    f"import {{ faceNav, stonePath }} from {json.dumps(FACES_MODULE)};"
    f"import {{ STONES }} from {json.dumps(CONTRACT_MODULE)};"
    "process.stdout.write(JSON.stringify({ nav: faceNav(), stones: STONES, paths: STONES.map((stone) => stonePath(stone.key)) }));"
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
    """The menu's entries: which pages, in which order, and that the stones are the contract's, less the one the Overview draws."""

    @classmethod
    def setUpClass(cls):
        loaded = run_node(FACE_NAV_AND_STONES, None)
        cls.nav, cls.stones, cls.stone_paths = loaded["nav"], loaded["stones"], loaded["paths"]

    def test_the_paths_in_order(self):
        self.assertEqual([item["path"] for item in self.nav], [
            "keep/",
            "",
            "fixknit/", "forkknife/", "freshkeep/", "folkknowledge/", "foekiss/", "funknee/", "fretknot/",
            "achievements/",
        ])

    def test_the_labels_are_what_m_ruled(self):
        self.assertEqual(self.nav[0]["label"], "Slabs to keep")
        self.assertEqual(self.nav[-1]["label"], "Achievements")
        self.assertIn("Fix Knit", [item["label"] for item in self.nav])
        self.assertNotIn("Fix Knitt", [item["label"] for item in self.nav])

    def test_the_stone_entries_are_the_contract_s_under_their_own_names_with_fort_knight_first(self):
        stone_entries = [item for item in self.nav if "stone" in item]
        self.assertEqual([(item["stone"], item["label"]) for item in stone_entries],
                         [(stone["key"], stone["name"]) for stone in self.stones])
        self.assertEqual(len(stone_entries), 8)
        self.assertEqual((stone_entries[0]["label"], stone_entries[0]["path"]), ("Fort Knight", ""))

    def test_the_fort_knight_stone_is_drawn_on_the_overview(self):
        """Every link to a stone goes through stonePath, so this is what reroutes them."""
        self.assertEqual(self.stone_paths[0], "")
        self.assertEqual(self.stones[0]["key"], "fort-knight")
        self.assertNotIn("", self.stone_paths[1:])

    def test_only_the_overview_s_entry_has_a_path_that_begins_another_s(self):
        """The active entry is found by prefix, which is only sound while no entry's path is the
        beginning of another's. The Overview's begins them all, so the nav matches it exactly."""
        paths = [item["path"] for item in self.nav]
        self.assertEqual(paths.count(""), 1)
        self.assertIn('if (item.path === "") return pathname === item.href', (REPOSITORY_ROOT / "src" / "components" / "FaceNav.astro").read_text(encoding="utf-8"))
        for path in [path for path in paths if path != ""]:
            self.assertEqual([other for other in paths if other != path and other.startswith(path)], [], path)

    def test_every_entry_has_a_page(self):
        """Postbuild check 7 holds this on the built site; this holds it before a build. Seven stones
        share one route file, and Fort Knight's entry is the Overview."""
        self.assertTrue((PAGES / "[stone].astro").is_file())
        for item in self.nav:
            if "stone" not in item:
                self.assertTrue((PAGES / f"{item['path'].rstrip('/')}.astro").is_file(), item["path"])
        self.assertTrue((PAGES / "index.astro").is_file())

    def test_a_moved_stone_page_s_old_address_still_answers(self):
        for moved in ("fixknitt", "fortknight"):
            self.assertIn('http-equiv="refresh"', (PAGES / f"{moved}.astro").read_text(encoding="utf-8"), moved)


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
