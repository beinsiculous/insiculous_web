"""Tests for the keyboard walkthrough pure rules and redirect stub detection."""
import json
import tempfile
import unittest
from pathlib import Path

from helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node

KEYBOARD_WALK_MODULE = (REPOSITORY_ROOT / "scripts" / "lib" / "keyboard-walk.mjs").as_uri()
SERVE_DIST_MODULE = (REPOSITORY_ROOT / "scripts" / "lib" / "serve-dist.mjs").as_uri()


def keyboard_script(body):
    return (
        f"import {{ keyboardWalkFindings, escapeDisclosureFindings, escapeDialogFindings }} from {json.dumps(KEYBOARD_WALK_MODULE)};"
        + STDIN_PRELUDE
        + body
    )


def make_expected(labels):
    return [
        {"index": index, "tag": "a", "id": f"link-{index}", "label": label}
        for index, label in enumerate(labels)
    ]


def make_visited(indices, focus_visible=True):
    return [
        {
            "index": index,
            "tag": "a",
            "id": f"link-{index}" if index >= 0 else "surprise",
            "label": f"Item {index}",
            "focusVisible": focus_visible,
        }
        for index in indices
    ]


class KeyboardWalkFindingsTests(unittest.TestCase):
    """DOM-order, :focus-visible, reachability, and modal-wrap invariants."""

    def check(self, expected, visited, is_modal=False):
        script = keyboard_script(
            "process.stdout.write(JSON.stringify(keyboardWalkFindings(inputs)));"
        )
        return run_node(
            script,
            {"expected": expected, "visited": visited, "isModal": is_modal},
        )

    def test_clean_linear_walk_returns_no_findings(self):
        expected = make_expected(["Skip", "Home", "Games"])
        visited = make_visited([0, 1, 2])
        self.assertEqual(self.check(expected, visited), [])

    def test_missing_focus_visible_reports_step_and_element(self):
        expected = make_expected(["Skip", "Home", "Games"])
        visited = make_visited([0, 1, 2])
        visited[1]["focusVisible"] = False
        findings = self.check(expected, visited)
        self.assertEqual(len(findings), 1)
        self.assertIn("step 2", findings[0])
        self.assertIn("<a#link-1", findings[0])
        self.assertIn(":focus-visible", findings[0])

    def test_out_of_order_tab_sequence_reports_diverging_step(self):
        expected = make_expected(["Skip", "Home", "Games"])
        visited = make_visited([0, 2, 1])
        findings = self.check(expected, visited)
        self.assertEqual(len(findings), 1)
        self.assertIn("step 2", findings[0])
        self.assertIn("Tab order diverged from DOM order", findings[0])
        self.assertIn("Home", findings[0])
        self.assertIn("Item 2", findings[0])

    def test_unreachable_element_reports_dom_position(self):
        expected = make_expected(["Skip", "Home", "Games"])
        visited = make_visited([0, 2])
        findings = self.check(expected, visited)
        self.assertEqual(len(findings), 1)
        self.assertIn("unreachable by Tab", findings[0])
        self.assertIn("Home", findings[0])
        self.assertIn("DOM position 2", findings[0])

    def test_unexpected_focusable_reports_step(self):
        expected = make_expected(["Skip", "Home"])
        visited = make_visited([0, -1, 1])
        findings = self.check(expected, visited)
        self.assertEqual(len(findings), 1)
        self.assertIn("step 2", findings[0])
        self.assertIn("unexpected focusable element", findings[0])

    def test_empty_expected_list_reports_failure(self):
        findings = self.check([], [])
        self.assertEqual(findings, ["no focusable elements found"])

    def test_modal_walk_wrapping_from_autofocus_returns_no_findings(self):
        expected = make_expected(["Name input", "Cancel", "Create"])
        visited = make_visited([1, 2, 0])
        self.assertEqual(self.check(expected, visited, is_modal=True), [])

    def test_modal_walk_out_of_order_wrap_reports_diverging_step(self):
        expected = make_expected(["Name input", "Cancel", "Create"])
        visited = make_visited([2, 1, 0])
        findings = self.check(expected, visited, is_modal=True)
        self.assertEqual(len(findings), 1)
        self.assertIn("modal Tab order diverged from DOM order", findings[0])


class EscapeFindingsTests(unittest.TestCase):
    """Escape invariants for disclosures and modal dialogs."""

    def check_disclosure(self, label, still_open, focus_on_summary, active_element=None):
        script = keyboard_script(
            "process.stdout.write(JSON.stringify(escapeDisclosureFindings(inputs)));"
        )
        return run_node(
            script,
            {
                "label": label,
                "stillOpen": still_open,
                "focusOnSummary": focus_on_summary,
                "activeElement": active_element,
            },
        )

    def check_dialog(self, label, still_open):
        script = keyboard_script(
            "process.stdout.write(JSON.stringify(escapeDialogFindings(inputs)));"
        )
        return run_node(script, {"label": label, "stillOpen": still_open})

    def test_disclosure_closed_and_focused_on_summary_returns_no_findings(self):
        self.assertEqual(
            self.check_disclosure("details.nav-peripheral", False, True),
            [],
        )

    def test_disclosure_still_open_reports_failure(self):
        findings = self.check_disclosure("details.nav-peripheral", True, True)
        self.assertEqual(findings, ["Escape on details.nav-peripheral: disclosure remained open"])

    def test_disclosure_focus_lost_reports_landing_element(self):
        findings = self.check_disclosure(
            "details.a11y-controls",
            False,
            False,
            {"tag": "a", "id": "skip-link", "label": "Skip to content"},
        )
        self.assertEqual(len(findings), 1)
        self.assertIn("focus did not return to summary", findings[0])
        self.assertIn("<a#skip-link", findings[0])

    def test_dialog_closed_returns_no_findings(self):
        self.assertEqual(self.check_dialog("help dialog", False), [])

    def test_dialog_still_open_reports_failure(self):
        findings = self.check_dialog("help dialog", True)
        self.assertEqual(findings, ["Escape on help dialog: dialog remained open"])


class RedirectStubTests(unittest.TestCase):
    """Shared redirect-stub helper detects meta-refresh pages and skips live ones."""

    def check_stub(self, dist_dir, route):
        script = (
            f"import {{ isRedirectStub }} from {json.dumps(SERVE_DIST_MODULE)};"
            + STDIN_PRELUDE
            + "process.stdout.write(JSON.stringify(isRedirectStub(inputs.distDir, inputs.route)));"
        )
        return run_node(script, {"distDir": str(dist_dir), "route": route})

    def test_detects_meta_refresh_redirect_and_passes_normal_page(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp)
            (dist / "achievements").mkdir()
            (dist / "achievements" / "index.html").write_text(
                '<!doctype html><meta http-equiv="refresh" content="0;url=/profile/">',
                encoding="utf-8",
            )
            (dist / "profile").mkdir()
            (dist / "profile" / "index.html").write_text(
                "<!doctype html><html><body>Profile</body></html>",
                encoding="utf-8",
            )
            self.assertTrue(self.check_stub(dist, "/achievements/"))
            self.assertFalse(self.check_stub(dist, "/profile/"))
            self.assertFalse(self.check_stub(dist, "/missing/"))


if __name__ == "__main__":
    unittest.main()
