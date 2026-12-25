"""The keep schema, held to what make-keep.js really writes.

A keep is checked in two layers, because check_schema has no way for one schema to refer to another:
data/schema/fort-knight-keep.schema.json certifies the envelope, and every stone inside is checked
against data/schema/stone.schema.json. The keeps come from the invented slab the JavaScript tests build.
"""
import json
import unittest

from tests.helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node
from tests.test_stones import SUPPORTED_KEYWORDS, schema_keywords

from fk_core.validate import ValidationReport, check_schema


def source_uri(*parts):
    return json.dumps((REPOSITORY_ROOT.joinpath(*parts)).as_uri())


MAKE_EVERY_KEEP = STDIN_PRELUDE + f"""
import {{ buildSlabFile, inventedTabsWithStars, rowsOf }} from {source_uri("tests", "slab_fixture.mjs")};
import {{ readSlab }} from {source_uri("src", "lib", "slab", "read-slab.js")};
import {{ chisel }} from {source_uri("src", "lib", "slab", "chisel.js")};
import {{ keepHolders, makeKeep }} from {source_uri("src", "lib", "keeps", "make-keep.js")};
const tabs = inventedTabsWithStars();
for (const emptied of inputs.emptyTabs) rowsOf(tabs, emptied).length = 1;
const slab = await readSlab(buildSlabFile(tabs));
if (!slab.ok) throw new Error(slab.reason);
const stones = chisel(slab.tabs, slab.starred, slab.starredTabs);
process.stdout.write(JSON.stringify(keepHolders(stones).filter((holder) => holder.made).map((holder) => makeKeep(stones, holder))));
"""


class FortKnightKeepSchemaTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        schema_directory = REPOSITORY_ROOT / "data" / "schema"
        cls.keep_schema = json.loads((schema_directory / "fort-knight-keep.schema.json").read_text(encoding="utf-8"))
        cls.stone_schema = json.loads((schema_directory / "stone.schema.json").read_text(encoding="utf-8"))

    def problems(self, keep):
        report = ValidationReport()
        check_schema(keep, self.keep_schema, "keep", report)
        for index, stone in enumerate(keep.get("stones", []) if isinstance(keep, dict) else []):
            check_schema(stone, self.stone_schema, f"keep.stones[{index}]", report)
        return report.errors

    def test_the_schema_uses_only_keywords_the_checker_implements(self):
        self.assertEqual(schema_keywords(self.keep_schema) - SUPPORTED_KEYWORDS, set())

    def test_every_keep_made_from_the_invented_slab_conforms(self):
        keeps = run_node(MAKE_EVERY_KEEP, {"emptyTabs": []})
        self.assertEqual([keep["meta"]["type"] for keep in keeps], ["Champion", "Knight", "Knight"])
        for keep in keeps:
            self.assertEqual(self.problems(keep), [], keep["meta"]["person"])

    def test_the_keep_of_a_fort_that_names_nobody_conforms(self):
        keeps = run_node(MAKE_EVERY_KEEP, {"emptyTabs": ["Friends&Family", "Events", "Tasks"]})
        self.assertEqual([keep["meta"] for keep in keeps], [{"format": "fort-knight-keep", "version": 4, "type": "Champion", "person": None}])
        self.assertEqual(self.problems(keeps[0]), [])

    def test_the_schema_refuses_what_is_not_a_keep(self):
        keep = run_node(MAKE_EVERY_KEEP, {"emptyTabs": []})[0]
        self.assertTrue(self.problems({**keep, "meta": {**keep["meta"], "format": "keep"}}))
        self.assertTrue(self.problems({**keep, "meta": {**keep["meta"], "type": "Royal"}}))
        self.assertTrue(self.problems({**keep, "meta": {**keep["meta"], "version": True}}))
        self.assertTrue(self.problems({**keep, "stones": []}))
        self.assertTrue(self.problems({**keep, "days": {}}))
        self.assertTrue(self.problems({**keep, "stones": [{**keep["stones"][0], "calendar": {}}]}), "each stone is held to the stone schema")


if __name__ == "__main__":
    unittest.main()
