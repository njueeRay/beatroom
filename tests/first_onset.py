"""Run with Python's standard library. No inference runtime needed."""
from pathlib import Path
import runpy
import unittest

rules = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/first-onset.py'))
thresholds = dict(zip(rules['CHANNELS'], [.22, .24, .32, .22, .30]))


def predict(first, second=None):
    silent = [0.0] * 5
    return rules['candidates']([first, second or silent, *([silent] * 4)], thresholds)


class BoundaryTest(unittest.TestCase):
    def test_loud_and_simultaneous(self):
        self.assertEqual(predict([.62, .01, 0, .30, 0], [.30, 0, 0, .12, 0]), ['kick', 'hihat'])
        self.assertEqual(predict([.01, .8, 0, .58, 0]), ['snare'])
        self.assertEqual(predict([.258, 0, 0, .54, 0]), ['hihat'])

    def test_silence_delayed_attacks_and_plateaus(self):
        self.assertEqual(predict([0]*5), [])
        self.assertEqual(predict([.52]*5, [.61]*5), [])
        self.assertEqual(predict([.5]*5, [.5]*5), [])
        self.assertEqual(predict([float('nan')]*5), [])
        self.assertEqual(rules['candidates']([[.8]*5], thresholds), [])
        self.assertEqual(rules['candidates']([[.8]*4]*6, thresholds), [])


if __name__ == '__main__':
    unittest.main()
