from pathlib import Path
import runpy
import unittest

evaluate = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/score-quality.py'))['evaluate']


class Quality(unittest.TestCase):
    def test_instrument_and_boundary_errors_are_independent(self):
        truth = dict(events=dict(kick=[1, 2], snare=[]), beats=[1], downbeats=[1])
        estimate = dict(events=dict(kick=[1.05], snare=[2]), beats=[1.07], downbeats=[1.071])
        result = evaluate(truth, estimate, 'annotated')
        self.assertEqual(result['microF1'], .5)
        self.assertEqual(result['instruments']['kick']['missed'], [2])
        self.assertEqual(result['instruments']['kick']['meanAbsMs'], 50)
        self.assertEqual(result['instruments']['snare']['extra'], [2])
        self.assertEqual(result['beats']['matches'], 1)
        self.assertEqual(result['downbeats']['matches'], 0)

    def test_pickup_and_transition(self):
        def sample(meters):
            return dict(events=dict(kick=[]), timeline=dict(bars=[
                dict(number=i, timeSignature=m, start=i, beats=[i])
                for i, m in enumerate(meters)
            ]))

        result = evaluate(sample(['2/4', '4/4', '2/4']), sample(['2/4', '4/4', '4/4']))
        self.assertEqual(result['basis'], 'repeat')
        self.assertIsNone(result['microF1'])
        self.assertEqual(result['downbeats']['matches'], 2)
        self.assertEqual(list(result['meterChanges']), ['4/4->2/4'])
        self.assertEqual(result['meterChanges']['4/4->2/4']['missed'], [2])

    def test_bad_times_and_missing_parts(self):
        for events in [dict(kick=[-1]), dict(kick=[True]), dict(snare=[1])]:
            with self.assertRaises(ValueError):
                evaluate(dict(events=dict(kick=[1])), dict(events=events))


if __name__ == '__main__':
    unittest.main()
