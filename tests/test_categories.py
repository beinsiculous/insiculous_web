"""Pin every schema's category enum copies to data/categories.json's order."""
import unittest

from helpers import REPOSITORY_ROOT
from fk_core import keys
from fk_core.json_io import read_json

CATEGORIES_PATH = REPOSITORY_ROOT / "data" / "categories.json"
SCHEMA_DIRECTORY = REPOSITORY_ROOT / "data" / "schema"


def schema_at(schema_name, *keys):
    node = read_json(SCHEMA_DIRECTORY / schema_name)
    for key in keys:
        node = node[key]
    return node


class CategorySchemaPinTests(unittest.TestCase):
    def test_every_schema_category_enum_matches_categories_json_order(self):
        order = read_json(CATEGORIES_PATH)["order"]
        order_with_flexible = [*order, "flexible"]

        order_schema = schema_at("categories.schema.json", "properties", "order")
        self.assertEqual((order_schema["minItems"], order_schema["maxItems"]), (len(order), len(order)))
        self.assertEqual(order_schema["items"]["enum"], order)
        self.assertEqual(list(schema_at("keep.schema.json", "properties", "meta", "properties", "carriers", "properties").keys()), order)

        exact_paths = [
            ("categories.schema.json", ("properties", "subjects", "additionalProperties", "properties", "category", "enum")),
            ("activities.schema.json", ("properties", "activities", "items", "properties", "categories", "items", "enum")),
            ("keep.schema.json", ("properties", "days", "items", "properties", "appointments", "items", "properties", "category", "enum")),
            ("keep.schema.json", ("properties", "season", "properties", "focus", "items", "properties", "key", "enum")),
            ("seasons.schema.json", ("properties", "seasons", "items", "properties", "focus", "items", "enum")),
            ("user-settings.schema.json", ("properties", "added", "items", "properties", "categories", "items", "enum")),
            ("weights.schema.json", ("properties", "proposal", "properties", "activities", "items", "properties", "categories", "items", "enum")),
        ]
        for schema_name, path_keys in exact_paths:
            with self.subTest(schema=schema_name, path=path_keys):
                self.assertEqual(schema_at(schema_name, *path_keys), order)

        flexible_paths = [
            ("days.schema.json", ("properties", "days", "additionalProperties", "properties", "blockFocus", "properties", "early", "enum"), order_with_flexible),
            ("days.schema.json", ("properties", "days", "additionalProperties", "properties", "blockFocus", "properties", "midday", "enum"), order_with_flexible),
            ("days.schema.json", ("properties", "days", "additionalProperties", "properties", "blockFocus", "properties", "late", "enum"), order_with_flexible),
            ("days.schema.json", ("properties", "days", "additionalProperties", "properties", "mainFocus", "enum"), [*order_with_flexible, None]),
            ("import.schema.json", ("properties", "blockFocusGrid", "additionalProperties", "additionalProperties", "enum"), order_with_flexible),
            ("keep.schema.json", ("properties", "days", "items", "properties", "mainFocus", "enum"), order_with_flexible),
            ("weights.schema.json", ("properties", "blockFocusGrid", "additionalProperties", "additionalProperties", "enum"), order_with_flexible),
            ("weights.schema.json", ("properties", "proposal", "properties", "blockFocusGrid", "additionalProperties", "additionalProperties", "enum"), order_with_flexible),
        ]
        for schema_name, path_keys, expected in flexible_paths:
            with self.subTest(schema=schema_name, path=path_keys):
                self.assertEqual(schema_at(schema_name, *path_keys), expected)

    def test_fk_core_keys_derives_category_order_and_labels_from_categories_json(self):
        categories = read_json(CATEGORIES_PATH)
        self.assertEqual(keys.CATEGORY_KEY_ORDER, categories["order"])
        expected_labels = {
            category_key: categories["categories"][category_key]["label"]
            for category_key in categories["order"]
        }
        self.assertEqual(keys.CATEGORY_LABELS, expected_labels)
        for category_key, label in keys.CATEGORY_LABELS.items():
            self.assertEqual(keys.category_key_from_label(label), [category_key])
