"""Single-process regression checks for disjoint recording evaluation."""
from pathlib import Path
import runpy
import unittest


metrics = runpy.run_path(str(Path(__file__).resolve().parents[1] /
                              'scripts/onset-metrics.py'))
evaluate = metrics['evaluate']
compare = metrics['compare_revisions']


def clip(name, reference, detected):
    return dict(id=name, reference={'kick': reference}, detected={'kick': detected})


class OnsetMetrics(unittest.TestCase):
    def test_duplicate_times_and_unsorted_hits(self):
        report = evaluate([clip('x', [1, 1, 2], [2.05, .99])])['overall']
        self.assertEqual(report['matches'], 2)
        self.assertEqual(report['missed'], 1)
        self.assertEqual(report['medianAbsMs'], 30)
        self.assertEqual(report['p95AbsMs'], 50)
        self.assertAlmostEqual(report['f1'], .8)

    def test_pool_errors_and_counts_not_song_percentiles(self):
        report = evaluate([clip('a', [0]*19, [0]*19), clip('b', [0, 1], [.05])])
        self.assertEqual(report['overall']['p95AbsMs'], 0)
        self.assertAlmostEqual(report['overall']['recall'], 20/21)
        self.assertEqual(report['clips'][1]['instruments']['kick']['p95AbsMs'], 50)

    def test_never_pair_across_recordings_or_instruments(self):
        data = [clip('a', [0], []), clip('b', [], [0])]
        for item in data:
            item['reference']['snare'] = item['detected']['kick']
            item['detected']['snare'] = item['reference']['kick']
        report = evaluate(data)
        self.assertEqual(report['overall']['matches'], 0)
        self.assertIsNone(report['overall']['medianAbsMs'])
        self.assertIsNone(evaluate([clip('x', [], [])])['overall']['f1'])

    def test_equal_f1_can_hide_regressions(self):
        item = clip('a', [1, 2, 2], [1, 2, 3])
        item['revised'] = {'kick': [2, 2, 4]}
        result = compare([item])
        self.assertEqual(result['before']['overall']['f1'], result['after']['overall']['f1'])
        self.assertEqual(result['changes'], dict(gainedMatches=1, lostMatches=1,
                         removedExtras=1, newExtras=1, removedEvents=2, addedEvents=2))

    def test_compare_does_not_count_a_shift_as_a_lost_match(self):
        item = clip('a', [1], [0.99])
        item['revised'] = {'kick': [1.02]}
        self.assertEqual(compare([item])['changes']['lostMatches'], 0)
        item['revised'] = {'snare': [1]}
        with self.assertRaises(ValueError):
            compare([item])

    def test_reject_invalid_times_and_repeated_ids(self):
        good = clip('a', [], [])
        for bad in ([good, good], [], [clip('a', [True], [])],
                    [clip('x', [-1], [])], [clip('x', [], [float('nan')])]):
            with self.assertRaises(ValueError):
                evaluate(bad)


if __name__ == '__main__':
    unittest.main()
