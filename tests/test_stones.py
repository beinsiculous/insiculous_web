"""The stone schema, held to what the chisel really writes.

data/schema/stone.schema.json is checked against stones cut from the invented slab the JavaScript tests
build (tests/slab_fixture.mjs), by the same check_schema that validates everything else here. No stone
is committed to validate instead: a stone is a household's plan.
"""
import json
import unittest

from tests.helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node

from fk_core.validate import ValidationReport, check_schema

# What check_schema implements. A keyword outside this set would be ignored without a word, and a schema
# that looks strict would certify anything.
SUPPORTED_KEYWORDS = {
    "$comment", "type", "enum", "const", "pattern", "minimum", "maximum", "minItems", "maxItems", "uniqueItems",
    "items", "properties", "required", "dependentRequired", "additionalProperties",
}

CUT_THE_INVENTED_SLAB = STDIN_PRELUDE + f"""
import {{ buildSlabFile, inventedTabsWithStars, rowsOf }} from {json.dumps((REPOSITORY_ROOT / "tests" / "slab_fixture.mjs").as_uri())};
import {{ readSlab }} from {json.dumps((REPOSITORY_ROOT / "src" / "lib" / "slab" / "read-slab.js").as_uri())};
import {{ chisel }} from {json.dumps((REPOSITORY_ROOT / "src" / "lib" / "slab" / "chisel.js").as_uri())};
const tabs = inventedTabsWithStars();
for (const emptied of inputs.emptyTabs) rowsOf(tabs, emptied).length = 1;
const slab = await readSlab(buildSlabFile(tabs));
if (!slab.ok) throw new Error(slab.reason);
process.stdout.write(JSON.stringify(chisel(slab)));
"""


DUMP_THE_CONTRACT = f"""
import {{ SLAB_TABS, STONES }} from {json.dumps((REPOSITORY_ROOT / "src" / "lib" / "slab" / "contract.js").as_uri())};
process.stdout.write(JSON.stringify({{ tabs: SLAB_TABS, stones: STONES }}));
"""


def schema_keywords(schema):
    """Every keyword a schema uses, at any depth. The names under `properties` are data, not keywords."""
    if not isinstance(schema, dict):
        return set()
    found = set(schema)
    for keyword, value in schema.items():
        if keyword == "properties":
            for property_schema in value.values():
                found |= schema_keywords(property_schema)
        elif isinstance(value, dict):
            found |= schema_keywords(value)
    return found


class StoneSchemaTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.schema = json.loads((REPOSITORY_ROOT / "data" / "schema" / "stone.schema.json").read_text(encoding="utf-8"))

    def problems(self, stone):
        report = ValidationReport()
        check_schema(stone, self.schema, "stone", report)
        return report.errors

    def test_the_schema_uses_only_keywords_the_checker_implements(self):
        self.assertEqual(schema_keywords(self.schema) - SUPPORTED_KEYWORDS, set())

    def test_every_stone_cut_from_the_invented_slab_conforms(self):
        stones = run_node(CUT_THE_INVENTED_SLAB, {"emptyTabs": []})
        self.assertEqual(len(stones), 8)
        for stone in stones:
            self.assertEqual(self.problems(stone), [], stone["meta"]["stone"])

    def test_stones_cut_from_empty_tabs_conform(self):
        for stone in run_node(CUT_THE_INVENTED_SLAB, {"emptyTabs": ["Operations", "Health", "Shopping"]}):
            self.assertEqual(self.problems(stone), [], stone["meta"]["stone"])

    def test_the_schema_names_the_tabs_and_required_headers_the_slab_contract_does(self):
        # The schema is a static file and the contract is a module, so the tabs and the headers each
        # must have are written twice. This is what makes that safe: change one alone and this fails.
        contract = run_node(DUMP_THE_CONTRACT, {})
        tabs = self.schema["properties"]["tabs"]["properties"]
        self.assertEqual(list(tabs), [tab["tab"] for tab in contract["tabs"]])
        for tab in contract["tabs"]:
            rows = tabs[tab["tab"]]["items"]
            self.assertEqual(rows["required"], tab["required"], tab["tab"])
            self.assertEqual(list(rows["properties"]), tab["required"], tab["tab"])
        starred = self.schema["properties"]["starred"]["properties"]
        self.assertEqual(list(starred), [tab["tab"] for tab in contract["tabs"]])
        self.assertEqual(self.schema["properties"]["starredTabs"]["items"]["enum"], [tab["tab"] for tab in contract["tabs"]])
        meta = self.schema["properties"]["meta"]["properties"]
        self.assertEqual(meta["stone"]["enum"], [stone["key"] for stone in contract["stones"]])
        self.assertEqual(meta["name"]["enum"], [stone["name"] for stone in contract["stones"]])
        self.assertEqual(meta["categories"]["items"]["enum"], [tab["category"] for tab in contract["tabs"]])

    def test_the_schema_refuses_what_is_not_a_stone(self):
        stone = run_node(CUT_THE_INVENTED_SLAB, {"emptyTabs": []})[0]
        task = stone["tabs"]["Tasks"][0]
        self.assertTrue(self.problems({**stone, "meta": {**stone["meta"], "format": "keep"}}))
        self.assertTrue(self.problems({**stone, "meta": {**stone["meta"], "stone": "fix-knitt"}}))
        self.assertTrue(self.problems({**stone, "meta": {**stone["meta"], "version": True}}))
        self.assertTrue(self.problems({**stone, "days": []}))
        self.assertEqual(self.problems({**stone, "starred": {"Tasks": ["Subject"]}}), [])
        self.assertTrue(self.problems({**stone, "starred": {"Tasks": ["Subject!"]}}), "a starred header is named without its star")
        self.assertEqual(self.problems({**stone, "starred": {"Tasks": ["A Column Of The Fort's Own"]}}), [])
        self.assertTrue(self.problems({**stone, "starred": {"Tasks": []}}), "a tab with no starred column is left out")
        self.assertTrue(self.problems({**stone, "starred": {"Chores": ["Task"]}}))
        self.assertTrue(self.problems({**stone, "starred": ["Task"]}))
        self.assertEqual(self.problems({**stone, "starredTabs": ["Tasks"]}), [])
        self.assertTrue(self.problems({**stone, "starredTabs": ["Tasks*"]}), "a starred tab is named without its star")
        self.assertTrue(self.problems({**stone, "starredTabs": []}), "a stone with no starred tab has no list")
        self.assertTrue(self.problems({**stone, "starredTabs": "Tasks"}))
        self.assertTrue(self.problems({**stone, "tabs": {"Tasks": [{**task, "Task": {"nested": True}}]}}))
        self.assertEqual(self.problems({**stone, "tabs": {"Tasks": [{**task, "Emoji": "🌱"}]}}), [], "a column of the fort's own")
        self.assertTrue(self.problems({**stone, "tabs": {"Tasks": [{"Task": "a row missing its other required headers"}]}}))
        self.assertTrue(self.problems({**stone, "tabs": {"Friends & Family": []}}), "a tab is named as the slab names it")
        without_row_numbers = {key: value for key, value in stone.items() if key != "rowNumbers"}
        self.assertTrue(self.problems(without_row_numbers), "a stone says where each row is in the slab")
        self.assertEqual(self.problems({**stone, "rowNumbers": {**stone["rowNumbers"], "Tasks": [None] * len(stone["tabs"]["Tasks"])}}), [])
        self.assertTrue(self.problems({**stone, "rowNumbers": {**stone["rowNumbers"], "Tasks": ["2"]}}))
        self.assertTrue(self.problems({**stone, "rowNumbers": {**stone["rowNumbers"], "Tasks": [0]}}), "a row number counts from 1")
        self.assertTrue(self.problems({**stone, "rowNumbers": {**stone["rowNumbers"], "Chores": []}}))
        self.assertTrue(self.problems({**stone, "handedOut": {"Shopping": []}}), "only a tab whose rows belong to people has rows handed out")
        self.assertTrue(self.problems({**stone, "formulas": {**stone["formulas"], "Tasks": ["Task"]}}), "one list of headers for each row")
        self.assertTrue(self.problems({**stone, "fixed": {**stone["fixed"], "Tasks": ["no"]}}))
        self.assertEqual(self.problems({**stone, "handedOut": {"Tasks": [{"rowNumber": 2, "cells": task}]}}), [])
        self.assertTrue(self.problems({**stone, "handedOut": {"Tasks": [{"rowNumber": 0, "cells": task}]}}))
        self.assertTrue(self.problems({**stone, "handedOut": {"Tasks": [{"cells": task}]}}))


if __name__ == "__main__":
    unittest.main()
