"""The keep schema, held to what make-keep.js really writes.

A keep is checked in two layers, because check_schema has no way for one schema to refer to another:
data/schema/fort-knight-keep.schema.json certifies the envelope, and every stone inside is checked
against data/schema/stone.schema.json. The keeps come from the invented slab the JavaScript tests build.
"""
import copy
import json
import unittest

from tests.helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node
from tests.test_stones import SUPPORTED_KEYWORDS, schema_keywords

from fk_core.validate import ValidationReport, check_schema


def source_uri(*parts):
    return json.dumps((REPOSITORY_ROOT.joinpath(*parts)).as_uri())


MAKE_EVERY_KEEP = STDIN_PRELUDE + f"""
import {{ buildSlabFile, inventedTabsMoved, inventedTabsWithStars, rowsOf, withAGuestsKeep }} from {source_uri("tests", "slab_fixture.mjs")};
import {{ readSlab }} from {source_uri("src", "lib", "slab", "read-slab.js")};
import {{ chisel }} from {source_uri("src", "lib", "slab", "chisel.js")};
import {{ keepHolders, makeKeep }} from {source_uri("src", "lib", "keeps", "make-keep.js")};
const tabs = inputs.moved ? inventedTabsMoved() : inventedTabsWithStars();
if (inputs.handsOutAGuestsKeep) withAGuestsKeep(tabs);
for (const emptied of inputs.emptyTabs) rowsOf(tabs, emptied).length = 1;
for (const [tab, column] of inputs.markedForEveryKeep ?? []) rowsOf(tabs, tab)[0][column] += "@";
const slab = await readSlab(buildSlabFile(tabs));
if (!slab.ok) throw new Error(slab.reason);
const stones = chisel(slab);
process.stdout.write(JSON.stringify(keepHolders(stones).filter((holder) => holder.made).map((holder) => makeKeep(stones, holder))));
"""

TABS_WITH_REQUIRED_HEADERS = ("Events", "Tasks")
TYPES_WHOSE_ROWS_BELONG_TO_PEOPLE = ("people", "events", "tasks")


class FortKnightKeepSchemaTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        schema_directory = REPOSITORY_ROOT / "data" / "schema"
        cls.keep_schema = json.loads((schema_directory / "fort-knight-keep.schema.json").read_text(encoding="utf-8"))
        cls.stone_schema = json.loads((schema_directory / "stone.schema.json").read_text(encoding="utf-8"))

    def stone_schema_for(self, keep):
        """The stone schema as a keep of this type meets it. In a Knight's keep and in the Guest's
        another person's task or event carries only the columns the fort marked for every keep, so the
        headers a whole row must have are not required of it."""
        if not isinstance(keep, dict) or keep.get("meta", {}).get("type") not in ("Knight", "Guest"):
            return self.stone_schema
        schema = copy.deepcopy(self.stone_schema)
        for tab in TABS_WITH_REQUIRED_HEADERS:
            schema["properties"]["tabs"]["properties"][tab]["items"]["required"] = []
        return schema

    def problems(self, keep):
        report = ValidationReport()
        check_schema(keep, self.keep_schema, "keep", report)
        stone_schema = self.stone_schema_for(keep)
        for index, stone in enumerate(keep.get("stones", []) if isinstance(keep, dict) else []):
            check_schema(stone, stone_schema, f"keep.stones[{index}]", report)
        return report.errors

    def test_the_schema_uses_only_keywords_the_checker_implements(self):
        self.assertEqual(schema_keywords(self.keep_schema) - SUPPORTED_KEYWORDS, set())

    def test_every_keep_made_from_the_invented_slab_conforms(self):
        keeps = run_node(MAKE_EVERY_KEEP, {"emptyTabs": []})
        self.assertEqual([keep["meta"]["type"] for keep in keeps], ["Champion", "Knight", "Knight"])
        for keep in keeps:
            self.assertEqual(self.problems(keep), [], keep["meta"]["person"])

    def test_the_guests_keep_conforms_and_hands_out_its_one_row(self):
        keeps = run_node(MAKE_EVERY_KEEP, {"emptyTabs": [], "handsOutAGuestsKeep": True, "markedForEveryKeep": [["Tasks", 3]]})
        self.assertEqual([keep["meta"]["type"] for keep in keeps], ["Champion", "Knight", "Knight", "Guest"])
        guests = keeps[-1]
        self.assertEqual(self.problems(guests), [])
        handed_out = [rows for stone in guests["stones"] for rows in stone.get("handedOut", {}).values() if rows]
        self.assertEqual([len(rows) for rows in handed_out], [1])

    def test_keeps_made_from_a_slab_that_marks_columns_for_every_keep_conform(self):
        keeps = run_node(MAKE_EVERY_KEEP, {"emptyTabs": [], "markedForEveryKeep": [["Tasks", 3], ["Friends&Family", 16], ["Meals", 1]]})
        champion, knight = keeps[0], keeps[1]
        self.assertEqual(self.problems(champion), [])
        self.assertEqual(self.problems(knight), [])
        champions_stone = next(stone for stone in champion["stones"] if stone["meta"]["stone"] == "fort-knight")
        self.assertEqual(champions_stone["shared"], {"Tasks": ["Description"]})
        knights_tasks = next(stone for stone in knight["stones"] if stone["meta"]["stone"] == "fort-knight")["tabs"]["Tasks"]
        self.assertEqual(len(knights_tasks), len(champions_stone["tabs"]["Tasks"]))
        self.assertTrue(any(list(row) == ["Description"] for row in knights_tasks))

    def test_keeps_made_from_a_slab_laid_out_another_way_conform(self):
        keeps = run_node(MAKE_EVERY_KEEP, {"emptyTabs": [], "moved": True})
        self.assertEqual([keep["meta"]["type"] for keep in keeps], ["Champion", "Knight", "Knight"])
        for keep in keeps:
            self.assertEqual(self.problems(keep), [], keep["meta"]["person"])

    def test_rows_are_handed_out_only_on_a_tab_whose_rows_belong_to_people(self):
        # The schema lets any tab hand rows out, since a fort keeps its people on whichever tab suits it.
        for moved in (False, True):
            for keep in run_node(MAKE_EVERY_KEEP, {"emptyTabs": [], "moved": moved})[1:]:
                handed_out = [(stone["types"][tab], tab) for stone in keep["stones"] for tab in stone.get("handedOut", {})]
                self.assertEqual(sorted(tab_type for tab_type, tab in handed_out), ["events", "people", "tasks"], handed_out)
                self.assertTrue(all(tab_type in TYPES_WHOSE_ROWS_BELONG_TO_PEOPLE for tab_type, tab in handed_out))

    def test_the_schema_refuses_what_is_not_a_keep(self):
        keep = run_node(MAKE_EVERY_KEEP, {"emptyTabs": []})[0]
        self.assertTrue(self.problems({**keep, "meta": {**keep["meta"], "format": "keep"}}))
        self.assertTrue(self.problems({**keep, "meta": {**keep["meta"], "type": "Royal"}}))
        self.assertTrue(self.problems({**keep, "meta": {**keep["meta"], "version": True}}))
        self.assertTrue(self.problems({**keep, "stones": []}))
        self.assertTrue(self.problems({**keep, "meta": {**keep["meta"], "fort": " "}}), "a fort has a name")
        self.assertTrue(self.problems({**keep, "meta": {**keep["meta"], "person": None}}), "a keep is somebody's")
        self.assertTrue(self.problems({**keep, "days": {}}))
        self.assertTrue(self.problems({**keep, "stones": [{**keep["stones"][0], "calendar": {}}]}), "each stone is held to the stone schema")


if __name__ == "__main__":
    unittest.main()
