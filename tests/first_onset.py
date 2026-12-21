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


class ListeningTest(unittest.TestCase):
    def test_check_bleed_but_preserve_repeated_hats(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest('analysis runtime required')
        frames = np.zeros((300, 5))
        frames[[20, 40, 61, 120, 180, 240], 3] = .32
        frames[[40, 120, 240], 1] = .9
        frames[240, 3] = .8
        frames[280, 1] = .14
        self.assertEqual(rules['hat_checks'](frames, thresholds),
                         [dict(time=1.2, instrument='hihat')])
        weak = dict(time=2.8, instrument='snare')
        self.assertNotIn(weak, rules['weak_hits'](frames, thresholds))
        self.assertIn(weak, rules['weak_hits'](frames, thresholds, extended=True))
        frames[120, 1] = np.nan
        self.assertEqual(rules['hat_checks'](frames, thresholds), [])

    def test_review_peaks(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest('analysis runtime required')
        frames = np.zeros((1000, 5))
        frames[50, 1] = .22
        frames[75, 2] = .34
        frames[150, 1] = .8
        frames[145, 1] = .22
        frames[100, 0] = .21
        hints = rules['weak_hits'](frames, thresholds)
        self.assertCountEqual(hints, [dict(time=.5, instrument='snare'),
                                      dict(time=.75, instrument='tom')])
        frames[::15, 1] = .22
        self.assertEqual(len(rules['weak_hits'](frames, thresholds)), 32)
        frames[0, :] = np.nan
        self.assertEqual(rules['weak_hits'](frames, thresholds), [])


if __name__ == '__main__':
    unittest.main()
