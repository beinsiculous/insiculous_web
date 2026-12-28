"""A patched slab, opened by a reader that forgives nothing.

The site's own reader (src/lib/slab/read-slab.js) is written to forgive what real exports get wrong, so
it cannot say whether a file the site wrote would open in a spreadsheet program. This reads the file the
strict way instead: the archive with zipfile and its integrity check, the parts as XML with namespaces.

The slab is the invented household's (tests/slab_fixture.mjs), written the way Google Sheets writes one:
sizes after the data, a local header whose extra field differs from the directory's, parts named in
another letter case, a validation, a hyperlink and a drawing on every sheet, an extension list in the
workbook part, and a formula on a tab the fort keeps to the slab and nowhere else.
"""
import base64
import io
import json
import unittest
import zipfile
from xml.etree import ElementTree

from tests.helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
EVENTS_SHEET = "xl/Worksheets/Sheet8.xml"
TASKS_SHEET = "xl/Worksheets/Sheet10.xml"
WORKBOOK = "xl/workbook.xml"
# CT_Workbook's children, in the order the format gives them.
WORKBOOK_ORDER = [
    "fileVersion", "fileSharing", "workbookPr", "workbookProtection", "bookViews", "sheets", "functionGroups",
    "externalReferences", "definedNames", "calcPr", "oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr",
    "smartTagTypes", "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst",
]

PATCH_THE_INVENTED_SLAB = STDIN_PRELUDE + f"""
import {{ buildSlabFile, inventedTabs, rowsOf }} from {json.dumps((REPOSITORY_ROOT / "tests" / "slab_fixture.mjs").as_uri())};
import {{ patchSlab }} from {json.dumps((REPOSITORY_ROOT / "src" / "lib" / "slab" / "patch-slab.js").as_uri())};
const tabs = inventedTabs();
tabs.push({{ tab: "000 Sums", rows: [["Total"], [{{ formula: "SUM(1,2)", text: "3" }}]] }});
const original = buildSlabFile(tabs, {{ streamed: true, localExtraBytes: 7, mixedCaseParts: true, sheetsExtras: true, formattedBlankRows: 2, tagPrefix: inputs.tagPrefix }});
const patched = await patchSlab(original, inputs.edits);
if (!patched.ok) throw new Error(patched.reason);
process.stdout.write(JSON.stringify({{ original: Buffer.from(original).toString("base64"), patched: Buffer.from(patched.bytes).toString("base64") }}));
"""

EDITS = [
    {"kind": "set", "tab": "Tasks", "rowNumber": 2, "header": "Description", "value": "Shake <the> mats & rugs"},
    {"kind": "remove", "tab": "Tasks", "rowNumber": 4},
    {"kind": "set", "tab": "Events", "rowNumber": 3, "header": "Travel/Prep Complete", "value": "13:30"},
    {"kind": "append", "tab": "Events", "cells": {"Day Key": 4, "Description": "Dentist", "Estimated Start": "09:15", "Category": "Operations"}},
    {"kind": "append", "tab": "Events", "cells": {"Day Key": 5, "Description": "Vet", "Category": "Operations", "Link": "https://example.org/vet"}},
    {"kind": "append", "tab": "Tasks", "cells": {"Day Key": 6, "Category": "Meals", "Subject": "Lunch", "Description": "Soup"}},
]


def column_number(reference):
    number = 0
    for letter in reference.rstrip("0123456789"):
        number = number * 26 + ord(letter) - 64
    return number


class PatchedSlabTest(unittest.TestCase):
    def files(self, tag_prefix=""):
        made = run_node(PATCH_THE_INVENTED_SLAB, {"edits": EDITS, "tagPrefix": tag_prefix})
        return (zipfile.ZipFile(io.BytesIO(base64.b64decode(made[name]))) for name in ("original", "patched"))

    def test_the_archive_is_sound_and_only_the_patched_parts_changed(self):
        original, patched = self.files()
        self.assertIsNone(patched.testzip(), "every entry's checksum matches its data")
        self.assertEqual(patched.namelist(), original.namelist(), "the same entries, named as they were, in the same order")
        changed = [name for name in original.namelist() if patched.read(name) != original.read(name)]
        self.assertEqual(sorted(changed), sorted([EVENTS_SHEET, TASKS_SHEET, WORKBOOK]))
        for entry in patched.infolist():
            self.assertFalse(entry.flag_bits & 0x0008, f"{entry.filename} says its sizes follow its data")
            self.assertEqual(entry.file_size, len(patched.read(entry.filename)))

    def test_a_patched_sheet_is_well_formed_and_keeps_what_was_beside_its_rows(self):
        for tag_prefix in ("", "x"):
            original, patched = self.files(tag_prefix)
            for sheet in (EVENTS_SHEET, TASKS_SHEET):
                before = ElementTree.fromstring(original.read(sheet))
                after = ElementTree.fromstring(patched.read(sheet))
                self.assertEqual(after.tag, f"{{{MAIN}}}worksheet")
                self.assertEqual([child.tag for child in after], [child.tag for child in before], "the sheet's parts, in their order")
                for name in ("dataValidations", "hyperlinks", "drawing"):
                    kept, was = after.find(f"{{{MAIN}}}{name}"), before.find(f"{{{MAIN}}}{name}")
                    self.assertEqual(ElementTree.tostring(kept), ElementTree.tostring(was), f"{sheet}: {name} is as it was")
                self.assertEqual(after.find(f"{{{MAIN}}}drawing").get(f"{{{RELATIONSHIPS}}}id"), "rId2")
                self.assertEqual(after.find(f"{{{MAIN}}}hyperlinks")[0].get(f"{{{RELATIONSHIPS}}}id"), "rId1")

                rows = after.find(f"{{{MAIN}}}sheetData").findall(f"{{{MAIN}}}row")
                row_numbers = [int(row.get("r")) for row in rows]
                self.assertEqual(row_numbers, sorted(set(row_numbers)), f"{sheet}: rows ascend and none is there twice")
                for row in rows:
                    cells = row.findall(f"{{{MAIN}}}c")
                    self.assertEqual(len(cells), len(list(row)), "a row holds cells and nothing else")
                    columns = [column_number(cell.get("r")) for cell in cells]
                    self.assertEqual(columns, sorted(set(columns)), f"{sheet} row {row.get('r')}: cells ascend and none is there twice")
                    for cell in cells:
                        self.assertTrue(cell.get("r").endswith(row.get("r")), "a cell is in its own row")
                        if cell.get("t") == "inlineStr":
                            self.assertIsNotNone(cell.find(f"{{{MAIN}}}is/{{{MAIN}}}t"))

    def test_the_patched_cells_say_what_was_typed(self):
        _, patched = self.files()
        tasks = ElementTree.fromstring(patched.read(TASKS_SHEET)).find(f"{{{MAIN}}}sheetData")
        text_of = {cell.get("r"): cell.findtext(f"{{{MAIN}}}is/{{{MAIN}}}t") for row in tasks for cell in row if cell.get("t") == "inlineStr"}
        self.assertEqual(text_of["D2"], "Shake <the> mats & rugs")
        self.assertEqual(text_of["D9"], "Soup")
        self.assertEqual([cell.get("r") for row in tasks if row.get("r") == "4" for cell in row], [], "the removed row is an empty line")
        events = ElementTree.fromstring(patched.read(EVENTS_SHEET)).find(f"{{{MAIN}}}sheetData")
        times = {cell.get("r"): (cell.get("s"), cell.findtext(f"{{{MAIN}}}v")) for row in events for cell in row if cell.get("t") is None}
        self.assertAlmostEqual(float(times["F3"][1]), 13.5 / 24)
        self.assertAlmostEqual(float(times["C5"][1]), 9.25 / 24)
        self.assertEqual(times["C5"][0], times["C2"][0], "an added time is formatted as the column's times are")

    def test_the_workbook_is_told_to_calculate_again_in_the_formats_order(self):
        original, patched = self.files()
        before = ElementTree.fromstring(original.read(WORKBOOK))
        after = ElementTree.fromstring(patched.read(WORKBOOK))
        names = [child.tag.removeprefix(f"{{{MAIN}}}") for child in after]
        self.assertEqual(names, [child.tag.removeprefix(f"{{{MAIN}}}") for child in before][:-1] + ["calcPr", "extLst"])
        self.assertEqual([WORKBOOK_ORDER.index(name) for name in names], sorted(WORKBOOK_ORDER.index(name) for name in names))
        self.assertEqual(after.find(f"{{{MAIN}}}calcPr").get("fullCalcOnLoad"), "1")
        self.assertEqual(
            [sheet.attrib for sheet in after.find(f"{{{MAIN}}}sheets")], [sheet.attrib for sheet in before.find(f"{{{MAIN}}}sheets")],
            "the sheets and their relationship ids are as they were",
        )


if __name__ == "__main__":
    unittest.main()
