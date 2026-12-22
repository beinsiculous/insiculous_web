import unittest
from unittest import mock

import helpers
from helpers import REPOSITORY_ROOT, STDIN_PRELUDE, module_import, run_node  # noqa: F401  (sets sys.path)
from fk_core import timeconv


class TimeConversionTests(unittest.TestCase):
    def test_fraction_to_time_string(self):
        self.assertEqual(timeconv.fraction_to_time_string(0.3333333333333333), "08:00")
        self.assertEqual(timeconv.fraction_to_time_string(0.4583333333333333), "11:00")
        self.assertEqual(timeconv.fraction_to_time_string(0.6145833333333334), "14:45")
        self.assertEqual(timeconv.fraction_to_time_string(0.4236111111111111), "10:10")

    def test_round_trip_minutes(self):
        self.assertEqual(timeconv.time_string_to_minutes("24:00"), 1440)
        self.assertEqual(timeconv.minutes_to_time_string(1440), "24:00")
        self.assertEqual(timeconv.duration_minutes("08:00", "11:00"), 180)

    def test_rejects_bad_time(self):
        with self.assertRaises(ValueError):
            timeconv.time_string_to_minutes("8:00")


class ClockParityTests(unittest.TestCase):
    """Pin fk_core.timeconv against its JavaScript twin in src/lib/shared/clock.js."""

    def test_constants_match(self):
        script = (
            module_import("clock.js", "MINUTES_PER_DAY", "MINUTE_GRID_MINUTES")
            + STDIN_PRELUDE
            + "process.stdout.write(JSON.stringify({ MINUTES_PER_DAY, MINUTE_GRID_MINUTES }));"
        )
        constants = run_node(script, {})
        self.assertEqual(constants["MINUTES_PER_DAY"], timeconv.MINUTES_PER_DAY)
        self.assertEqual(constants["MINUTE_GRID_MINUTES"], timeconv.MINUTE_GRID_MINUTES)

    def test_round_up_to_grid_matches(self):
        default_samples = [0, 1, 4, 5, 6, 12, 12.1, 15, 59, 60, 1439, 1440]
        custom_samples = [(7, 10), (15, 15), (16, 15), (0, 15)]
        script = (
            module_import("clock.js", "roundUpToGrid")
            + STDIN_PRELUDE
            + "process.stdout.write(JSON.stringify({"
            + "defaults: inputs.defaults.map((minutes) => roundUpToGrid(minutes)), "
            + "custom: inputs.custom.map(([minutes, grid]) => roundUpToGrid(minutes, grid))"
            + "}));"
        )
        actual = run_node(script, {"defaults": default_samples, "custom": custom_samples})
        self.assertEqual(
            actual["defaults"],
            [timeconv.round_up_to_grid(minutes) for minutes in default_samples],
        )
        self.assertEqual(
            actual["custom"],
            [timeconv.round_up_to_grid(minutes, grid) for minutes, grid in custom_samples],
        )

    def test_time_string_conversions_match(self):
        time_strings = ["00:00", "00:05", "08:00", "11:30", "14:45", "23:59", "24:00"]
        minute_values = [0, 5, 65, 480, 690, 885, 1439, 1440]
        script = (
            module_import("clock.js", "timeStringToMinutes", "minutesToTimeString")
            + STDIN_PRELUDE
            + "process.stdout.write(JSON.stringify({"
            + "toMinutes: inputs.times.map((timeString) => timeStringToMinutes(timeString)), "
            + "toStrings: inputs.minutes.map((minutes) => minutesToTimeString(minutes))"
            + "}));"
        )
        actual = run_node(script, {"times": time_strings, "minutes": minute_values})
        self.assertEqual(
            actual["toMinutes"],
            [timeconv.time_string_to_minutes(time_string) for time_string in time_strings],
        )
        self.assertEqual(
            actual["toStrings"],
            [timeconv.minutes_to_time_string(minutes) for minutes in minute_values],
        )

    def test_missing_node_fails_loudly_instead_of_skipping(self):
        with mock.patch("helpers.shutil.which", return_value=None):
            with self.assertRaises(RuntimeError):
                helpers.require_node()


if __name__ == "__main__":
    unittest.main()
