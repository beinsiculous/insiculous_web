"""src/lib/shared/clock.js, driven through node."""
import unittest

from helpers import STDIN_PRELUDE, module_import, run_node


class ClockTests(unittest.TestCase):
    def call(self, symbol, arguments):
        script = module_import("clock.js", symbol) + STDIN_PRELUDE + \
            f"process.stdout.write(JSON.stringify({symbol}(...inputs)));"
        return run_node(script, arguments)

    def test_clock_times_are_shown_to_people_in_twelve_hour_form(self):
        self.assertEqual(self.call("formatClockTime", ["22:00"]), "10:00 PM")
        self.assertEqual(self.call("formatClockTime", ["00:30"]), "12:30 AM")
        self.assertEqual(self.call("formatClockTime", ["12:00"]), "12:00 PM")
        self.assertEqual(self.call("formatClockTime", ["not a time"]), "not a time")
        self.assertEqual(self.call("formatClockRange", ["18:00", "08:00"]), "6:00 PM–8:00 AM")
