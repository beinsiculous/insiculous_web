"""The site-wide achievements core: registry, store, prompt gating.

`src/lib/achievements.js` is not one of the fk_core twins — the achievement stores are the site's
own, with no Python counterpart. It is driven through node the same way the twins are (see
test_games_achievements.py's header: tsconfig.json excludes `src/lib` from `astro check`, so these
tests are its only safety net), with localStorage stubbed in-memory because the store and the
settings record are the module's whole input.

The first-achievement dialog (askProfileName) needs a real <dialog> and cannot run under node, so
the prompt's tests target the exported gating predicate shouldPromptForProfile() — the part that
must be provably right — plus maybePromptForProfile()'s promise that it never throws, dialog or no.
"""
import json
import unittest

from helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node

ACHIEVEMENTS_MODULE = (REPOSITORY_ROOT / "src" / "lib" / "achievements.js").as_uri()

SITE_KEY = "beinsiculous.achievements"
PROMPT_KEY = "beinsiculous.achievements.profile-prompt"
SETTINGS_KEY = "fortknight.user-settings"

# An in-memory localStorage: the module under test reads the store, the settings record and the
# prompt flag through it, exactly as the browser would.
STORAGE_STUB = """
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: (key) => { store.delete(key); },
  clear: () => { store.clear(); },
};
"""

# Storage that refuses everything, as a privacy mode's does: every method throws.
REFUSING_STORAGE_STUB = """
globalThis.localStorage = {
  getItem: () => { throw new Error("refused"); },
  setItem: () => { throw new Error("refused"); },
  removeItem: () => { throw new Error("refused"); },
};
"""


def achievements_script(body, *symbols, storage_stub=STORAGE_STUB):
    names = ", ".join(symbols)
    return (f"import {{ {names} }} from {json.dumps(ACHIEVEMENTS_MODULE)};" + storage_stub
            + STDIN_PRELUDE + body)


class RegistryTests(unittest.TestCase):
    def registry(self):
        return run_node(achievements_script("process.stdout.write(JSON.stringify(ACHIEVEMENTS));", "ACHIEVEMENTS"), [])

    def test_ids_are_unique_and_types_are_valid(self):
        registry = self.registry()
        self.assertEqual([entry["id"] for entry in registry], ["player", "moved-in", "bump-in-the-road"])
        for entry in registry:
            self.assertIn(entry["type"], ("insiculous", "fortknight"))
            self.assertTrue(entry["title"])
            self.assertTrue(entry["description"])


class UnlockAchievementTests(unittest.TestCase):
    def test_unlocking_is_idempotent_and_records_unix_seconds(self):
        result = run_node(achievements_script(
            "const first = unlockAchievement('player');"
            "const second = unlockAchievement('player');"
            f"const stored = JSON.parse(store.get({json.dumps(SITE_KEY)}));"
            "process.stdout.write(JSON.stringify({ first, second, stored }));",
            "unlockAchievement"), [])
        self.assertTrue(result["first"])
        self.assertFalse(result["second"])  # already unlocked: not newly unlocked
        self.assertEqual(list(result["stored"]["unlocks"]), ["player"])
        unlocked_at = result["stored"]["unlocks"]["player"]["unlocked_at"]
        self.assertIsInstance(unlocked_at, int)
        self.assertGreater(unlocked_at, 0)

    def test_unknown_ids_are_refused_and_write_nothing(self):
        result = run_node(achievements_script(
            "const refused = unlockAchievement('not-a-real-id');"
            f"process.stdout.write(JSON.stringify({{ refused, stored: store.get({json.dumps(SITE_KEY)}) ?? null }}));",
            "unlockAchievement"), [])
        self.assertFalse(result["refused"])
        self.assertIsNone(result["stored"])

    def test_refusing_storage_means_not_newly_unlocked_never_an_exception(self):
        result = run_node(achievements_script(
            "process.stdout.write(JSON.stringify(unlockAchievement('player')));",
            "unlockAchievement", storage_stub=REFUSING_STORAGE_STUB), [])
        self.assertFalse(result)


class LoadSiteAchievementsTests(unittest.TestCase):
    def load(self, raw_values):
        """loadSiteAchievements() for each raw stored value (None = key absent), Dates as ISO or null."""
        return run_node(achievements_script(
            "const results = inputs.map((raw) => {"
            "  store.clear();"
            f"  if (raw !== null) store.set({json.dumps(SITE_KEY)}, raw);"
            "  return loadSiteAchievements().map(({ id, type, title, description, unlockedAt }) =>"
            "    ({ id, type, title, description, unlockedAt: unlockedAt ? unlockedAt.toISOString() : null }));"
            "});"
            "process.stdout.write(JSON.stringify(results));",
            "loadSiteAchievements"), raw_values)

    def test_malformed_storage_reads_as_empty(self):
        self.assertEqual(self.load([None, "not json {", '"text"', "7", '{"unlocks": ["foo"]}', '{"no_unlocks": {}}']),
                         [[], [], [], [], [], []])

    def test_dated_oldest_first_undated_last(self):
        [result] = self.load([json.dumps({"unlocks": {"later": {"unlocked_at": 1_756_339_200},
                                                     "epoch": {"unlocked_at": 0},
                                                     "earlier": {"unlocked_at": 1_756_252_800}}})])
        self.assertEqual([entry["id"] for entry in result], ["earlier", "later", "epoch"])
        self.assertTrue(result[0]["unlockedAt"].startswith("2025-08-27"))
        self.assertIsNone(result[2]["unlockedAt"])

    def test_out_of_range_timestamps_count_as_undated_matching_the_game_reader(self):
        """Milliseconds where seconds belong, fractions, strings: the game reader's rules, reused."""
        [result] = self.load([json.dumps({"unlocks": {"ms_bug": {"unlocked_at": 1_756_252_800_000},
                                                     "fractional": {"unlocked_at": 12.5},
                                                     "stringly": {"unlocked_at": "12"}}})])
        self.assertEqual([entry["unlockedAt"] for entry in result], [None, None, None])

    def test_known_ids_render_from_the_registry(self):
        [result] = self.load([json.dumps({"unlocks": {"moved-in": {"unlocked_at": 1_756_252_800}}})])
        self.assertEqual(result, [{"id": "moved-in", "type": "fortknight", "title": "Moved In",
                                   "description": "Saved a keep.", "unlockedAt": "2025-08-27T00:00:00.000Z"}])

    def test_unknown_ids_still_render_prettified(self):
        [result] = self.load([json.dumps({"unlocks": {"future_feat": {"unlocked_at": 1_756_252_800}}})])
        self.assertEqual(result, [{"id": "future_feat", "type": "insiculous", "title": "Future Feat",
                                   "description": "", "unlockedAt": "2025-08-27T00:00:00.000Z"}])


class TotalAchievementCountTests(unittest.TestCase):
    def count(self, site_raw, game_saves):
        return run_node(achievements_script(
            f"if (inputs.site !== null) store.set({json.dumps(SITE_KEY)}, inputs.site);"
            "for (const [slug, raw] of Object.entries(inputs.games))"
            "  store.set(`beinsiculous.games.${slug}.achievements`, raw);"
            "process.stdout.write(JSON.stringify(totalAchievementCount()));",
            "totalAchievementCount"),
            {"site": site_raw, "games": game_saves})

    def test_counts_the_site_store_plus_every_game_save(self):
        site = json.dumps({"unlocks": {"player": {"unlocked_at": 1_756_252_800}, "moved-in": {"unlocked_at": 1_756_252_800}}})
        tong = json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800}}})
        self.assertEqual(self.count(site, {"tong": tong}), 3)

    def test_malformed_stores_contribute_nothing(self):
        self.assertEqual(self.count("not json {", {"bratdog": '{"unlocks": ["foo"]}'}), 0)


class ClearSiteAchievementsTests(unittest.TestCase):
    def test_clearing_removes_the_store_and_survives_refusal(self):
        result = run_node(achievements_script(
            f"store.set({json.dumps(SITE_KEY)}, inputs);"
            "clearSiteAchievements();"
            "process.stdout.write(JSON.stringify(loadSiteAchievements()));",
            "clearSiteAchievements", "loadSiteAchievements"),
            json.dumps({"unlocks": {"player": {"unlocked_at": 1_756_252_800}}}))
        self.assertEqual(result, [])
        # Refusing storage must not throw either (same rule as clearGameAchievements).
        run_node(achievements_script("clearSiteAchievements(); process.stdout.write('null');",
                                     "clearSiteAchievements", storage_stub=REFUSING_STORAGE_STUB), [])


class PromptGatingTests(unittest.TestCase):
    """shouldPromptForProfile(): the dialog cannot run under node, so the gating predicate is the
    exported, tested surface — the conditions are where a bug would pester or silence people."""
    SAVED_PROFILE_SETTINGS = json.dumps({"schemaVersion": 3,
                                         "weightsProfiles": {"calm-forest-poet": {"id": "calm-forest-poet"}},
                                         "activeWeightsId": "calm-forest-poet"})
    ONE_SITE_UNLOCK = json.dumps({"unlocks": {"player": {"unlocked_at": 1_756_252_800}}})
    ONE_GAME_UNLOCK = json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800}}})

    def gate(self, site=None, game=None, settings=None, flag=None, options=None):
        return run_node(achievements_script(
            f"if (inputs.site) store.set({json.dumps(SITE_KEY)}, inputs.site);"
            f"if (inputs.game) store.set('beinsiculous.games.tong.achievements', inputs.game);"
            f"if (inputs.settings) store.set({json.dumps(SETTINGS_KEY)}, inputs.settings);"
            f"if (inputs.flag) store.set({json.dumps(PROMPT_KEY)}, inputs.flag);"
            "process.stdout.write(JSON.stringify(shouldPromptForProfile(inputs.options)));",
            "shouldPromptForProfile"),
            {"site": site, "game": game, "settings": settings, "flag": flag, "options": options})

    def test_no_achievements_no_prompt(self):
        self.assertFalse(self.gate())

    def test_an_achievement_with_no_profile_and_no_flag_prompts(self):
        self.assertTrue(self.gate(site=self.ONE_SITE_UNLOCK))
        self.assertTrue(self.gate(game=self.ONE_GAME_UNLOCK))  # a game unlock counts too

    def test_a_saved_profile_means_no_prompt(self):
        self.assertFalse(self.gate(site=self.ONE_SITE_UNLOCK, settings=self.SAVED_PROFILE_SETTINGS))

    def test_a_settled_flag_means_no_prompt_created_or_dismissed(self):
        self.assertFalse(self.gate(site=self.ONE_SITE_UNLOCK, flag="created"))
        self.assertFalse(self.gate(site=self.ONE_SITE_UNLOCK, flag="dismissed"))

    def test_defers_while_game_canvas_focused_or_page_hidden(self):
        self.assertFalse(self.gate(game=self.ONE_GAME_UNLOCK, options={"gameCanvasFocused": True}))
        self.assertFalse(self.gate(game=self.ONE_GAME_UNLOCK, options={"pageHidden": True}))
        self.assertTrue(self.gate(game=self.ONE_GAME_UNLOCK, options={"gameCanvasFocused": False}))

    def test_maybe_prompt_returns_false_without_settling_when_game_canvas_focused(self):
        result = run_node(achievements_script(
            f"store.set({json.dumps(SITE_KEY)}, inputs);"
            "const resolved = await maybePromptForProfile({ gameCanvasFocused: true });"
            f"process.stdout.write(JSON.stringify({{ resolved, flag: store.get({json.dumps(PROMPT_KEY)}) ?? null }}));",
            "maybePromptForProfile"), self.ONE_SITE_UNLOCK)
        self.assertEqual(result, {"resolved": False, "flag": None})

    def test_maybe_prompt_never_throws_even_with_no_dialog_available(self):
        """node has no document, so askProfileName cannot open: the promise must still resolve
        (false, flag unset) rather than reject — the popup is a nicety, never a failure."""
        result = run_node(achievements_script(
            f"store.set({json.dumps(SITE_KEY)}, inputs);"
            "const resolved = await maybePromptForProfile();"
            f"process.stdout.write(JSON.stringify({{ resolved, flag: store.get({json.dumps(PROMPT_KEY)}) ?? null }}));",
            "maybePromptForProfile"), self.ONE_SITE_UNLOCK)
        self.assertEqual(result, {"resolved": False, "flag": None})


# A minimal DOM for renderAchievementsBoard: the renderer uses document.createElement, textContent,
# className and append only (its header forbids innerHTML), so four properties per fake node suffice.
DOM_STUB = """
globalThis.document = {
  createElement: (tag) => ({
    tag,
    children: [],
    className: "",
    textContent: "",
    append(...nodes) { this.children.push(...nodes); },
  }),
};
const serialize = (node) => ({
  tag: node.tag,
  href: node.href,
  className: node.className,
  text: node.children.length ? "" : node.textContent,
  children: node.children.map(serialize),
});
"""


class RenderAchievementsBoardTests(unittest.TestCase):
    """The board renderer under a stub DOM: group shape, the registry spine, and backward
    compatibility for the pages that show unlocked-only."""
    def render(self, options, site=None, game=None):
        return run_node(achievements_script(
            f"if (inputs.site) store.set({json.dumps(SITE_KEY)}, inputs.site);"
            "if (inputs.game) store.set('beinsiculous.games.tong.achievements', inputs.game);"
            "const container = document.createElement('div');"
            "const result = renderAchievementsBoard(container, inputs.options);"
            "process.stdout.write(JSON.stringify({ ...result, children: container.children.map(serialize) }));",
            "renderAchievementsBoard", storage_stub=STORAGE_STUB + DOM_STUB),
            {"options": options, "site": site, "game": game})

    @staticmethod
    def items(children):
        """The li (text, className) pairs of the one rendered group's ul."""
        list_element = next(child for child in children if child["tag"] == "ul")
        return [(item["text"], item["className"]) for item in list_element["children"]]

    def test_unlocked_rows_say_what_they_were_earned_for_when_asked(self):
        """The profile's board: nothing locked, and each row explained."""
        result = self.render({"types": ["insiculous", "fortknight"], "includeDescriptions": True},
                             site=json.dumps({"unlocks": {"player": {"unlocked_at": 1_756_425_600}}}))
        texts = [item["text"] for child in result["children"] if child["tag"] == "ul" for item in child["children"]]
        self.assertEqual(len(texts), 1)
        self.assertTrue(texts[0].startswith("Player — Opened the games page. — "), texts[0])
        self.assertEqual(result["totalCount"], 1)

    def test_unlocked_only_is_the_default_and_carries_no_descriptions(self):
        """The other pages' boards must not change: no locked rows, no descriptions, no notes."""
        result = self.render({}, site=json.dumps({"unlocks": {"player": {"unlocked_at": 1_756_425_600}}}),
                             game=json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800}}}))
        self.assertTrue(result["rendered"])
        self.assertEqual(result["unlockedCount"], 2)
        self.assertEqual(result["totalCount"], 2)
        texts = [item["text"] for child in result["children"] if child["tag"] == "ul" for item in child["children"]]
        self.assertEqual(len(texts), 2)
        self.assertTrue(texts[0].startswith("Player — "))
        self.assertNotIn("Opened the games page", texts[0])
        self.assertTrue(all("Locked" not in text for text in texts))
        self.assertNotIn("p", [child["tag"] for child in result["children"]])

    def test_the_spine_renders_locked_entries_below_unlocked_with_descriptions(self):
        result = self.render({"types": ["insiculous"], "includeLocked": True},
                             site=json.dumps({"unlocks": {"secret_thing": {"unlocked_at": 1_756_425_600}}}))
        self.assertTrue(result["rendered"])
        self.assertEqual(result["unlockedCount"], 1)
        self.assertEqual(result["totalCount"], 2)
        [heading, _, *_] = result["children"]
        self.assertEqual(heading["text"], "Be Insiculous — 1 of 2 unlocked")
        [(unlocked_text, unlocked_class), (locked_text, locked_class)] = self.items(result["children"])
        # The unknown unlocked id renders prettified above the locked registry entry.
        self.assertTrue(unlocked_text.startswith("Secret Thing — "))
        self.assertEqual(unlocked_class, "")
        self.assertEqual(locked_text, "Player — Opened the games page. — Locked")
        self.assertEqual(locked_class, "achievement-locked")

    def test_the_spine_counts_only_unlocked_in_the_heading(self):
        result = self.render({"types": ["fortknight"], "includeLocked": True})
        self.assertTrue(result["rendered"])  # the spine always renders, fully locked included
        self.assertEqual(result["unlockedCount"], 0)
        self.assertEqual(result["totalCount"], 2)
        self.assertEqual(result["children"][0]["text"], "FortKnight — 0 of 2 unlocked")
        self.assertEqual([locked_class for _, locked_class in self.items(result["children"])], ["achievement-locked", "achievement-locked"])

    def test_game_groups_gain_a_note_only_in_spine_mode(self):
        """The engine owns the locked list, so the board says where it lives instead of faking it."""
        game = json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800}}})
        with_note = self.render({"types": ["game"], "includeLocked": True}, game=game)
        self.assertTrue(with_note["rendered"])
        self.assertEqual(with_note["unlockedCount"], 1)
        self.assertEqual(with_note["totalCount"], 1)
        self.assertEqual(with_note["children"][0]["text"], "Tong — 1 unlocked")
        self.assertEqual(with_note["children"][-1]["tag"], "p")
        self.assertEqual(with_note["children"][-1]["className"], "achievement-note")
        self.assertIn("full achievement list lives in the game", with_note["children"][-1]["text"])
        without_note = self.render({"types": ["game"]}, game=game)
        self.assertNotIn("p", [child["tag"] for child in without_note["children"]])

    def test_game_with_catalog_unlocked_only_shows_real_names_and_no_descriptions_or_note(self):
        catalog = {
            "slug": "tong",
            "title": "Tong",
            "achievements": [
                {"id": "beat_cpu_easy", "name": "Training Wheels", "description": "Beat the CPU on Easy.", "hidden": False},
                {"id": "marathon_win", "name": "Marathon", "description": "Win a long rally.", "hidden": False},
            ],
        }
        game = json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800}}})
        result = self.render({"types": ["game"], "includeLocked": False, "gameCatalogs": [catalog]}, game=game)
        self.assertTrue(result["rendered"])
        self.assertEqual(result["unlockedCount"], 1)
        self.assertEqual(result["totalCount"], 1)
        self.assertEqual(result["children"][0]["text"], "Tong — 1 unlocked")
        [(item_text, item_class)] = self.items(result["children"])
        self.assertTrue(item_text.startswith("Training Wheels — "))
        self.assertNotIn("Beat the CPU on Easy", item_text)
        self.assertNotIn("Locked", item_text)
        self.assertEqual(item_class, "")
        self.assertNotIn("p", [child["tag"] for child in result["children"]])

        # With no unlocks recorded, nothing renders.
        empty_result = self.render({"types": ["game"], "includeLocked": False, "gameCatalogs": [catalog]})
        self.assertFalse(empty_result["rendered"])
        self.assertEqual(empty_result["unlockedCount"], 0)
        self.assertEqual(empty_result["totalCount"], 0)

    def test_game_with_catalog_spine_mode_renders_unlocked_then_locked_with_no_note(self):
        catalog = {
            "slug": "tong",
            "title": "Tong",
            "achievements": [
                {"id": "beat_cpu_easy", "name": "Training Wheels", "description": "Beat the CPU on Easy.", "hidden": False},
                {"id": "marathon_win", "name": "Marathon", "description": "Win a long rally.", "hidden": False},
            ],
        }
        game = json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800}}})
        result = self.render({"types": ["game"], "includeLocked": True, "gameCatalogs": [catalog]}, game=game)
        self.assertTrue(result["rendered"])
        self.assertEqual(result["unlockedCount"], 1)
        self.assertEqual(result["totalCount"], 2)
        self.assertEqual(result["children"][0]["text"], "Tong — 1 of 2 unlocked")
        [(unlocked_text, unlocked_class), (locked_text, locked_class)] = self.items(result["children"])
        self.assertTrue(unlocked_text.startswith("Training Wheels — Beat the CPU on Easy. — "))
        self.assertEqual(unlocked_class, "")
        self.assertEqual(locked_text, "Marathon — Win a long rally. — Locked")
        self.assertEqual(locked_class, "achievement-locked")
        self.assertNotIn("p", [child["tag"] for child in result["children"]])

        # Group renders even with no unlocks, and with no note.
        zero_unlocks = self.render({"types": ["game"], "includeLocked": True, "gameCatalogs": [catalog]})
        self.assertTrue(zero_unlocks["rendered"])
        self.assertEqual(zero_unlocks["unlockedCount"], 0)
        self.assertEqual(zero_unlocks["totalCount"], 2)
        self.assertEqual(zero_unlocks["children"][0]["text"], "Tong — 0 of 2 unlocked")
        self.assertNotIn("p", [child["tag"] for child in zero_unlocks["children"]])

    def test_game_catalog_hidden_achievement_masking(self):
        catalog = {
            "slug": "tong",
            "title": "Tong",
            "achievements": [
                {"id": "secret", "name": "Secret Easter Egg", "description": "Found it.", "hidden": True},
            ],
        }
        # When locked, hidden achievement is masked.
        locked_result = self.render({"types": ["game"], "includeLocked": True, "gameCatalogs": [catalog]})
        [(locked_text, locked_class)] = self.items(locked_result["children"])
        self.assertEqual(locked_text, "Hidden achievement — Unlock it to see what it is. — Locked")
        self.assertEqual(locked_class, "achievement-locked")

        # When unlocked, hidden achievement reveals real name and description.
        game = json.dumps({"unlocks": {"secret": {"unlocked_at": 1_756_252_800}}})
        unlocked_result = self.render({"types": ["game"], "includeLocked": True, "gameCatalogs": [catalog]}, game=game)
        [(unlocked_text, unlocked_class)] = self.items(unlocked_result["children"])
        self.assertTrue(unlocked_text.startswith("Secret Easter Egg — Found it. — "))
        self.assertEqual(unlocked_class, "")

    def test_game_catalog_unknown_id_fallback(self):
        catalog = {
            "slug": "tong",
            "title": "Tong",
            "achievements": [
                {"id": "known_one", "name": "Known Achievement", "description": "Desc.", "hidden": False},
            ],
        }
        # An unknown unlocked id renders prettified.
        game = json.dumps({"unlocks": {"newer_feature": {"unlocked_at": 1_756_252_800}}})
        result = self.render({"types": ["game"], "includeLocked": True, "gameCatalogs": [catalog]}, game=game)
        self.assertTrue(result["rendered"])
        self.assertEqual(result["unlockedCount"], 1)
        self.assertEqual(result["totalCount"], 2)
        self.assertEqual(result["children"][0]["text"], "Tong — 1 of 2 unlocked")
        [(unlocked_text, unlocked_class), (locked_text, locked_class)] = self.items(result["children"])
        self.assertTrue(unlocked_text.startswith("Newer Feature — "))
        self.assertEqual(unlocked_class, "")
        self.assertEqual(locked_text, "Known Achievement — Desc. — Locked")
        self.assertEqual(locked_class, "achievement-locked")

    def test_game_slugs_narrow_the_game_groups_to_the_listed_games(self):
        """A game's play page boards that one game: another game's slug renders nothing."""
        catalog = {
            "slug": "tong",
            "title": "Tong",
            "achievements": [
                {"id": "beat_cpu_easy", "name": "Training Wheels", "description": "Beat the CPU on Easy.", "hidden": False},
            ],
        }
        options = {"types": ["game"], "includeLocked": True, "gameCatalogs": [catalog]}
        listed = self.render({**options, "gameSlugs": ["tong"]})
        self.assertEqual(listed["children"][0]["text"], "Tong — 0 of 1 unlocked")
        unlisted = self.render({**options, "gameSlugs": ["bratdog"]})
        self.assertFalse(unlisted["rendered"])
        self.assertEqual(unlisted["children"], [])

    def test_game_progress_counts_what_the_spine_heading_counts(self):
        """A tile's progress line and the board's heading must agree, an id the manifest does not
        know included: it counts as unlocked and widens the total."""
        catalog = {
            "slug": "tong",
            "title": "Tong",
            "achievements": [
                {"id": "beat_cpu_easy", "name": "Training Wheels", "description": "Beat the CPU on Easy.", "hidden": False},
                {"id": "marathon_win", "name": "Marathon", "description": "Win a long rally.", "hidden": True},
            ],
        }
        game = json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800},
                                       "retired_id": {"unlocked_at": 1_756_252_900}}})
        progress = run_node(achievements_script(
            "if (inputs.game) store.set('beinsiculous.games.tong.achievements', inputs.game);"
            "process.stdout.write(JSON.stringify(gameAchievementProgress(inputs.catalog)));",
            "gameAchievementProgress"), {"catalog": catalog, "game": game})
        self.assertEqual(progress, {"unlockedCount": 2, "totalCount": 3})
        board = self.render({"types": ["game"], "includeLocked": True, "gameCatalogs": [catalog]}, game=game)
        self.assertEqual(board["children"][0]["text"], "Tong — 2 of 3 unlocked")
        untouched = run_node(achievements_script(
            "process.stdout.write(JSON.stringify(gameAchievementProgress(inputs.catalog)));",
            "gameAchievementProgress"), {"catalog": catalog, "game": None})
        self.assertEqual(untouched, {"unlockedCount": 0, "totalCount": 2})

    def test_linked_headings_send_a_game_to_its_play_page_and_fortknight_to_the_overview(self):
        """The profile's board: the title is the link, the count stays plain text beside it."""
        result = self.render({"linkHeadings": True},
                             site=json.dumps({"unlocks": {"player": {"unlocked_at": 1_756_425_600},
                                                          "moved-in": {"unlocked_at": 1_756_425_600}}}),
                             game=json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800}}}))
        headings = [child for child in result["children"] if child["tag"] == "h3"]
        links = [(heading["children"][0]["text"], heading["children"][0]["href"], heading["children"][1]["text"])
                 for heading in headings if heading["children"]]
        self.assertEqual(links, [("Tong", "/games/tong/", " — 1 unlocked"),
                                 ("FortKnight", "/fortknight/", " — 1 unlocked")])
        # The underline class is what tells the link from the count beside it without colour.
        self.assertEqual({(heading["children"][0]["tag"], heading["children"][0]["className"])
                          for heading in headings if heading["children"]}, {("a", "heading-link")})
        self.assertEqual([heading["text"] for heading in headings if not heading["children"]],
                         ["Be Insiculous — 1 unlocked"])

    def test_a_game_with_a_catalog_links_its_heading_too(self):
        """The call the profile makes: a catalog, descriptions, nothing locked."""
        catalog = {"slug": "tong", "title": "Tong",
                   "achievements": [{"id": "beat_cpu_easy", "name": "Easy Win", "description": "Beat the easy CPU."}]}
        for options in ({"includeDescriptions": True}, {"includeLocked": True}):
            result = self.render({"types": ["game"], "linkHeadings": True, "gameCatalogs": [catalog], **options},
                                 game=json.dumps({"unlocks": {"beat_cpu_easy": {"unlocked_at": 1_756_252_800}}}))
            [link, _] = result["children"][0]["children"]
            self.assertEqual((link["tag"], link["text"], link["href"]), ("a", "Tong", "/games/tong/"))

    def test_headings_are_plain_text_unless_links_are_asked_for(self):
        result = self.render({}, site=json.dumps({"unlocks": {"moved-in": {"unlocked_at": 1_756_425_600}}}))
        [heading, _] = result["children"]
        self.assertEqual((heading["text"], heading["children"]), ("FortKnight — 1 unlocked", []))

    def test_heading_level_is_h2_when_asked_and_h3_by_default(self):
        default_result = self.render({"types": ["insiculous"]}, site=json.dumps({"unlocks": {"player": {"unlocked_at": 1_756_425_600}}}))
        self.assertEqual(default_result["children"][0]["tag"], "h3")
        h2_result = self.render({"types": ["insiculous"], "headingLevel": 2}, site=json.dumps({"unlocks": {"player": {"unlocked_at": 1_756_425_600}}}))
        self.assertEqual(h2_result["children"][0]["tag"], "h2")


if __name__ == "__main__":
    unittest.main()
