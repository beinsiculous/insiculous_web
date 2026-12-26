"""Native-fixture parity and conservative game-progress backup/restore tests."""
import json
import hashlib
import unittest

from helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node

BACKUP_MODULE = (REPOSITORY_ROOT / "src" / "lib" / "games-backup.js").as_uri()
ACHIEVEMENTS_MODULE = (REPOSITORY_ROOT / "src" / "lib" / "games-achievements.js").as_uri()
SCORES_MODULE = (REPOSITORY_ROOT / "src" / "lib" / "games-scores.js").as_uri()
BUNDLE_ROUTES_MODULE = (REPOSITORY_ROOT / "scripts" / "lib" / "game-bundle-boot.mjs").as_uri()
FIXTURES = REPOSITORY_ROOT / "tests" / "fixtures" / "game-progress-v1"

STORAGE_STUB = """
const store = new Map();
let setCount = 0;
let failAt = null;
let failRemaining = false;
globalThis.localStorage = {
  getItem: (key) => store.has(key) ? store.get(key) : null,
  setItem: (key, value) => {
    setCount += 1;
    if ((failRemaining && setCount >= failAt) || setCount === failAt) throw new Error("injected write failure");
    store.set(key, String(value));
  },
  removeItem: (key) => { store.delete(key); },
};
Object.defineProperty(globalThis, "navigator", { value: { locks: { request: (_name, _options, callback) => callback({}) } }, configurable: true });
"""


def envelope(saves):
    return json.dumps({"format": "beinsiculous.game-progress", "version": 1, "saves": saves})


class FixtureContractTests(unittest.TestCase):
    def test_shared_fnv1a64_digest(self):
        digest = 14_695_981_039_346_656_037
        for path in sorted(FIXTURES.glob("*.json"), key=lambda path: path.name):
            for byte in path.name.encode() + b"\0" + path.read_bytes() + b"\xff":
                digest ^= byte
                digest = (digest * 1_099_511_628_211) & ((1 << 64) - 1)
        self.assertEqual(f"{digest:016x}", "27b628dc483aabf0")

    def test_javascript_merge_emits_the_native_fixtures_byte_for_byte(self):
        for kind, module, symbol in [
            ("achievements", ACHIEVEMENTS_MODULE, "mergeAchievementDocuments"),
            ("scores", SCORES_MODULE, "mergeScoreDocuments"),
        ]:
            with self.subTest(kind=kind):
                text = (FIXTURES / f"site-{kind}.json").read_text(encoding="utf-8")
                empty = {"unlocks": {}} if kind == "achievements" else {"modes": {}}
                script = (
                    f'import {{ {symbol} }} from {json.dumps(module)};' + STDIN_PRELUDE
                    + f'const empty = {json.dumps(empty)};'
                    + 'const merged = ' + symbol + '(empty, JSON.parse(inputs.text));'
                    + 'process.stdout.write(JSON.stringify({text:JSON.stringify(merged),expected:inputs.text}));'
                )
                result = run_node(script, {"text": text})
                self.assertEqual(result["text"], result["expected"])

    def test_rust_emitted_documents_are_supported(self):
        for kind in ["achievements", "scores"]:
            text = (FIXTURES / f"rust-{kind}.json").read_text(encoding="utf-8")
            key = f"beinsiculous.games.bratdog.{kind}"
            script = (
                f'import {{ parseGameProgressBackup }} from {json.dumps(BACKUP_MODULE)};' + STDIN_PRELUDE
                + 'process.stdout.write(JSON.stringify(parseGameProgressBackup(inputs.text)));'
            )
            result = run_node(script, {"text": envelope({key: json.loads(text)})})
            self.assertEqual(result["skipped"], [])
            self.assertIn(key, result["saves"])

    def test_lossy_numbers_and_lone_surrogates_are_rejected(self):
        script = (
            f'import {{ parseGameProgressBackup }} from {json.dumps(BACKUP_MODULE)};' + STDIN_PRELUDE
            + 'try { parseGameProgressBackup(inputs.text); process.stdout.write("accepted"); }'
            + 'catch (error) { process.stdout.write(JSON.stringify(error.message)); }'
        )
        for name in ["invalid-score-number.json", "invalid-score-underflow.json"]:
            raw = (FIXTURES / name).read_text(encoding="utf-8")
            text = f'{{"format":"beinsiculous.game-progress","version":1,"saves":{{"beinsiculous.games.bratdog.scores":{raw}}}}}'
            self.assertIn("safe integer", run_node(script, {"text": text}))
        raw = (FIXTURES / "invalid-achievement-unicode.json").read_text(encoding="utf-8")
        text = f'{{"format":"beinsiculous.game-progress","version":1,"saves":{{"beinsiculous.games.bratdog.achievements":{raw}}}}}'
        self.assertIn("Invalid save document", run_node(script, {"text": text}))

    def test_current_registry_is_covered_by_the_export_version(self):
        script = (
            f'import {{ currentRegistryCoveredByExportVersion }} from {json.dumps(BACKUP_MODULE)};'
            + 'process.stdout.write(JSON.stringify(currentRegistryCoveredByExportVersion()));'
        )
        self.assertTrue(run_node(script, []))


class ServedBundleContractTests(unittest.TestCase):
    def test_served_wasm_digests_match_the_progress_compatibility_contract(self):
        expected = {
            "tong/v18": "35cfbb9d053d2d5acd84580698a2482e8c24a41d4f22acd8bc8aa1880d66eafb",
            "food-pyramid/v16": "ffe5d764f233590e7acf664521bb5277ad3c9a14853fc874079408e37999e04a",
            "toast-busters/v17": "651a103a89fdc5bf9562120e5a5dcdfb1c29cc56267d4c1db1cd2e601028cdf2",
            "bratdog/v17": "461698c0cb988a7ba2be44a042a0bbe73ff5c2358b6c2075b5be3f2cca8acb4b",
            "meatieroids/v16": "0b11f284e8c7d5abd36a63b0897c0b6cf35b6815cf741091cbce2dc3bd6536bc",
            "chicken-coop/v17": "778ce9339d773e368bfc74543f1527aa58e22b368666b172cb9d71b17d20dea3",
        }
        script = (
            f'import {{ gameBundleRoutes }} from {json.dumps(BUNDLE_ROUTES_MODULE)};'
            + 'const served = gameBundleRoutes().filter(({ directory }) => directory.startsWith("games/"));'
            + 'process.stdout.write(JSON.stringify(served.map(({ directory }) => directory.slice("games/".length))));'
        )
        self.assertEqual(set(run_node(script, None)), set(expected))
        for bundle, digest in expected.items():
            with self.subTest(bundle=bundle):
                contents = (REPOSITORY_ROOT / "public" / "games" / bundle / "game_bg.wasm").read_bytes()
                self.assertEqual(hashlib.sha256(contents).hexdigest(), digest)


class ExportTests(unittest.TestCase):
    def test_nicknames_and_outfits_never_enter_a_progress_download(self):
        script = (
            f'import {{ exportGameProgress }} from {json.dumps(BACKUP_MODULE)};'
            + STORAGE_STUB
            + 'store.set("beinsiculous.games.tong.players", JSON.stringify({profiles:[{name:"Bramble"}]}));'
            + 'store.set("beinsiculous.games.tong.scores", JSON.stringify({modes:{duel:[{score:7,at:9}]}}));'
            + 'process.stdout.write(JSON.stringify(exportGameProgress()));'
        )
        result = run_node(script, None)
        self.assertNotIn("Bramble", result["text"])
        self.assertEqual(list(json.loads(result["text"])["saves"]), ["beinsiculous.games.tong.scores"])
        self.assertEqual(result["skipped"], [])

    def test_export_preserves_supported_records_and_names_skipped_documents(self):
        key = "beinsiculous.games.bratdog.scores"
        script = (
            f'import {{ exportGameProgress }} from {json.dumps(BACKUP_MODULE)};'
            + STORAGE_STUB + STDIN_PRELUDE
            + 'store.set(inputs.key, JSON.stringify({modes:{solo:[{score:2,at:3}]}}));'
            + 'store.set("beinsiculous.games.snake.scores", "{broken");'
            + 'const result=exportGameProgress(); process.stdout.write(JSON.stringify(result));'
        )
        result = run_node(script, {"key": key})
        exported = json.loads(result["text"])
        self.assertEqual(exported["saves"][key]["modes"]["solo"][0]["score"], 2)
        self.assertIn("beinsiculous.games.snake.scores", result["skipped"])

    def test_every_exported_record_passes_import_validation(self):
        key = "beinsiculous.games.bratdog.achievements"
        script = (
            f'import {{ exportGameProgress, parseGameProgressBackup }} from {json.dumps(BACKUP_MODULE)};'
            + STORAGE_STUB + STDIN_PRELUDE
            + 'store.set(inputs.key, JSON.stringify({unlocks:{bad:{unlocked_at:null},good:{unlocked_at:2}}}));'
            + 'const exported=exportGameProgress(); const parsed=parseGameProgressBackup(exported.text);'
            + 'process.stdout.write(JSON.stringify({exported,parsed}));'
        )
        result = run_node(script, {"key": key})
        self.assertEqual(list(result["parsed"]["saves"][key]["unlocks"]), ["good"])
        self.assertTrue(any("bad" in skipped for skipped in result["exported"]["skipped"]))

    def test_export_never_downloads_an_envelope_import_would_reject_for_size(self):
        key = "beinsiculous.games.bratdog.achievements"
        script = (
            f'import {{ exportGameProgress }} from {json.dumps(BACKUP_MODULE)};'
            + STORAGE_STUB + STDIN_PRELUDE
            + 'const unlocks={}; unlocks["x".repeat(1048570)]={unlocked_at:1};'
            + 'store.set(inputs.key, JSON.stringify({unlocks}));'
            + 'process.stdout.write(JSON.stringify(exportGameProgress()));'
        )
        result = run_node(script, {"key": key})
        self.assertIsNone(result["text"])
        self.assertEqual(result["reason"], "too-large")


class RestoreTests(unittest.TestCase):
    def restore(self, initial, incoming, fail_at=None, fail_remaining=False):
        script = (
            f'import {{ restoreGameProgress }} from {json.dumps(BACKUP_MODULE)};'
            + STORAGE_STUB + STDIN_PRELUDE
            + 'for (const [key,value] of Object.entries(inputs.initial)) store.set(key,value);'
            + 'failAt = inputs.failAt; failRemaining = inputs.failRemaining;'
            + 'const before = new Map(store);'
            + 'const result = await restoreGameProgress(inputs.text);'
            + 'process.stdout.write(JSON.stringify({result,store:Object.fromEntries(store),before:Object.fromEntries(before)}));'
        )
        return run_node(script, {"initial": initial, "text": incoming,
                                 "failAt": fail_at, "failRemaining": fail_remaining})

    def test_import_skips_player_slots_even_in_a_backup_with_valid_scores(self):
        players = "beinsiculous.games.tong.players"
        scores = "beinsiculous.games.tong.scores"
        original = json.dumps({"profiles": [{"name": "Bramble"}]})
        incoming = envelope({
            players: {"profiles": []},
            scores: {"modes": {"duel": [{"score": 7, "at": 9}]}},
        })
        outcome = self.restore({players: original}, incoming)
        self.assertEqual(outcome["store"][players], original)
        self.assertEqual(json.loads(outcome["store"][scores])["modes"]["duel"][0]["score"], 7)
        self.assertIn(players, outcome["result"]["skipped"])

    def test_restore_merges_and_preserves_displayable_dates(self):
        key = "beinsiculous.games.bratdog.achievements"
        initial = {key: json.dumps({"unlocks": {"old": {"unlocked_at": 20}, "zero": {"unlocked_at": 20}}})}
        incoming = envelope({key: {"unlocks": {"old": {"unlocked_at": 30}, "zero": {"unlocked_at": 0},
                                                   "new": {"unlocked_at": 10}}}})
        outcome = self.restore(initial, incoming)
        self.assertEqual(outcome["result"]["status"], "restored")
        unlocks = json.loads(outcome["store"][key])["unlocks"]
        self.assertEqual(unlocks["old"]["unlocked_at"], 20)
        self.assertEqual(unlocks["zero"]["unlocked_at"], 20)
        self.assertEqual(unlocks["new"]["unlocked_at"], 10)

    def test_unsupported_destination_is_untouched_while_other_keys_restore(self):
        bad = "beinsiculous.games.bratdog.scores"
        good = "beinsiculous.games.bratdog.achievements"
        outcome = self.restore({bad: "{broken"}, envelope({bad: {"modes": {}}, good: {"unlocks": {}}}))
        self.assertEqual(outcome["store"][bad], "{broken")
        self.assertIn(bad, outcome["result"]["skipped"])
        self.assertIn(good, outcome["result"]["written"])

    def test_zero_date_current_former_conflict_is_skipped(self):
        current = "beinsiculous.games.bratdog.achievements"
        former = "beinsiculous.games.snake.achievements"
        incoming = envelope({current: {"unlocks": {"same": {"unlocked_at": 20}}},
                             former: {"unlocks": {"same": {"unlocked_at": 0}}}})
        outcome = self.restore({}, incoming)
        self.assertEqual(outcome["result"]["status"], "restored")
        self.assertEqual(outcome["result"]["written"], [])
        self.assertTrue(any("conflict" in skipped for skipped in outcome["result"]["skipped"]))

    def test_write_failure_rolls_back_exact_bytes(self):
        first = "beinsiculous.games.bratdog.achievements"
        second = "beinsiculous.games.bratdog.scores"
        initial = {first: '{"unlocks":{"old":{"unlocked_at":20}}}'}
        incoming = envelope({first: {"unlocks": {"new": {"unlocked_at": 10}}},
                             second: {"modes": {"solo": [{"score": 1, "at": 2}]}}})
        outcome = self.restore(initial, incoming, fail_at=2)
        self.assertEqual(outcome["result"]["status"], "failed")
        self.assertEqual(outcome["store"][first], initial[first])
        self.assertNotIn(second, outcome["store"])

    def test_rollback_failure_is_reported_as_partial(self):
        first = "beinsiculous.games.bratdog.achievements"
        second = "beinsiculous.games.bratdog.scores"
        incoming = envelope({first: {"unlocks": {"new": {"unlocked_at": 10}}},
                             second: {"modes": {"solo": [{"score": 1, "at": 2}]}}})
        outcome = self.restore({first: '{"unlocks":{"old":{"unlocked_at":20}}}'}, incoming, fail_at=2, fail_remaining=True)
        self.assertEqual(outcome["result"]["status"], "partial")


if __name__ == "__main__":
    unittest.main()
