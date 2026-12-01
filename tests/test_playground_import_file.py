"""Pin playground file import picker extensions and replace-prompt wording."""
import json
import re
import unittest

from helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node

TOOLBAR_PATH = REPOSITORY_ROOT / "src" / "components" / "PlaygroundToolbar.astro"
IMPORT_MODULE_URI = json.dumps(
    (REPOSITORY_ROOT / "src" / "scripts" / "playground-import-file.ts").as_uri()
)


class PlaygroundImportFileTests(unittest.TestCase):
    def test_file_picker_accepts_midi_alongside_mid_wav_and_sf2(self):
        markup = TOOLBAR_PATH.read_text(encoding="utf-8")
        match = re.search(
            r'<input\b[^>]*id="import-file-input"[^>]*accept="([^"]+)"', markup, re.DOTALL
        )
        self.assertIsNotNone(match, "import-file-input accept attribute missing")
        extensions = set(match.group(1).split(","))
        self.assertTrue({".mid", ".midi", ".wav", ".sf2"}.issubset(extensions), extensions)

    def test_replace_prompt_states_sidecar_map_is_kept(self):
        script = (
            f"import {{ replacePrompt }} from {IMPORT_MODULE_URI};"
            + STDIN_PRELUDE
            + "process.stdout.write(JSON.stringify(replacePrompt(inputs)));"
        )
        prompt = run_node(
            script,
            {
                "written": False,
                "kind": "Song",
                "destination": "assets/music/theme.mid",
                "referenced_by": [],
                "sidecar_lost": True,
            },
        )
        self.assertIn("assets/music/theme.mid.ron is kept", prompt)
        self.assertNotIn("removed", prompt)
        self.assertNotIn("lost", prompt)