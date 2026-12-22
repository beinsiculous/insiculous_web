"""Score-reader contracts for the engine's current and former localStorage documents."""
import json
import unittest

from helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node

SCORES_MODULE = (REPOSITORY_ROOT / "src" / "lib" / "games-scores.js").as_uri()
IMPORT = f'import {{ mergeScoreDocuments }} from {json.dumps(SCORES_MODULE)};'
MERGE = IMPORT + STDIN_PRELUDE + "process.stdout.write(JSON.stringify(mergeScoreDocuments(...inputs)));"


class MergeScoreDocumentsTests(unittest.TestCase):
    def merge(self, *documents):
        return run_node(MERGE, list(documents))

    def test_scores_dedupe_sort_and_cap_like_the_engine(self):
        first = {"modes": {"solo": [{"score": score, "at": 100 + score} for score in range(12)]}}
        second = {"modes": {"solo": [{"score": 11, "at": 111}, {"score": 11, "at": 1}]}}
        result = self.merge(first, second)["modes"]["solo"]
        self.assertEqual(len(result), 10)
        self.assertEqual(result[0], {"score": 11, "at": 1})
        self.assertEqual(len({(entry["score"], entry["at"]) for entry in result}), 10)
        self.assertEqual([entry["score"] for entry in result], sorted([entry["score"] for entry in result], reverse=True))

    def test_special_and_unicode_mode_names_survive(self):
        result = self.merge({"modes": {"__proto__": [{"score": 1, "at": 0}],
                                           "constructor": [{"score": 2, "at": 0}],
                                           "unicode😀": []}})
        self.assertEqual(set(result["modes"]), {"__proto__", "constructor", "unicode😀"})

    def test_malformed_entries_do_not_hide_readable_ones(self):
        result = self.merge(None, {"modes": {"solo": [{"score": -1, "at": 0}, {"score": 5, "at": 2}, "bad"]},
                                   "ignored": "not an array"})
        self.assertEqual(result, {"modes": {"solo": [{"score": 5, "at": 2}]}})


class LoadGameScoresTests(unittest.TestCase):
    def test_current_and_former_keys_union(self):
        script = (
            f'import {{ loadGameScores }} from {json.dumps(SCORES_MODULE)};'
            + 'const store = new Map(); globalThis.localStorage = {'
            + 'getItem: (key) => store.get(key) ?? null, removeItem: (key) => store.delete(key)};'
            + 'store.set("beinsiculous.games.bratdog.scores", JSON.stringify({modes:{solo:[{score:10,at:2}]}}));'
            + 'store.set("beinsiculous.games.snake.scores", JSON.stringify({modes:{solo:[{score:20,at:1}]}}));'
            + 'process.stdout.write(JSON.stringify(loadGameScores("bratdog")));'
        )
        result = run_node(script, [])
        self.assertEqual(result[0]["entries"][0]["score"], 20)
        self.assertEqual(len(result[0]["entries"]), 2)


if __name__ == "__main__":
    unittest.main()
