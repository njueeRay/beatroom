"""Run with python tests/score_metrics.py, no model or audio needed."""
from itertools import combinations_with_replacement
import runpy
import unittest
from score_benchmark import ROOT, benchmark, evaluate_hints, match


def exhaustive(a, b):
    if not a or not b:
        return 0, 0
    return max([exhaustive(a[1:], b)] + [
        (count + 1, cost - abs(a[0] - t))
        for i, t in enumerate(b) if abs(a[0] - t) <= 50
        for count, cost in [exhaustive(a[1:], b[:i] + b[i+1:])]
    ])


class ScoreMetrics(unittest.TestCase):
    def test_inclusive_microsecond_edges_and_original_seconds(self):
        for distance in (.049, .05, .0500000000000001, .05000049, .05000051, .051):
            for direction in (-1, 1):
                time = 1 + direction * distance
                row = match([1], [time])
                self.assertEqual(row['matches'], int(distance < .0500005), time)
                self.assertEqual(row['extra'], [time] if not row['matches'] else [])
        self.assertEqual(match([1, 1.022], [1.03, .95])['matches'], 2)
        self.assertEqual(match([1, 1.022], [1])['matches'], 1)
        self.assertEqual(match([1.00000049], [1.05000051])['matches'], 0)
        self.assertEqual(match([1.00000051], [1.05000052])['matches'], 1)

    def test_timing_and_counts(self):
        row = match([.06, 0], [.105, .04])
        self.assertEqual((row['matches'], row['meanAbsMs'], row['f1']), (2, 42.5, 1))
        self.assertIsNone(match([], [])['f1'])
        self.assertIsNone(match([], [0])['recall'])
        self.assertIsNone(match([0], [])['precision'])
        self.assertEqual(match([1, 1], [1])['missed'], [1])
        self.assertEqual(match([.25], [.300001])['matches'], 0)
        self.assertEqual(match([.25], [.30])['matches'], 1)
        with self.assertRaises(ValueError):
            match([float('nan')], [0])

    def test_best_assignment_against_exhaustive_search(self):
        samples = [p for n in range(4) for p in combinations_with_replacement([0, 40, 60, 105], n)]
        for a in samples:
            for b in samples:
                count, cost = exhaustive(a, b)
                row = match([t/1000 for t in a], [t/1000 for t in b])
                self.assertEqual(row['matches'], count)
                if count:
                    self.assertEqual(row['meanAbsMs'], round(-cost/count, 2))

    def test_beats_and_hits_have_separate_windows(self):
        bars = lambda t: [dict(beats=[t], number=1, start=t, timeSignature='1/4')]
        ref = dict(events={'tom':[0]}, bars=bars(0))
        result = benchmark(ref, {'tom':[.06]}, bars(.07))
        self.assertEqual(result['instruments']['tom']['matches'], 0)
        self.assertEqual(result['beats']['matches'], 1)
        self.assertEqual(result['downbeats']['matches'], 1)

    def test_analyzer_reference_uses_nearest_among_optimal_assignments(self):
        compare = runpy.run_path(str(ROOT / 'scripts/build-timeline.py'))['compare_onsets']
        self.assertEqual(compare([1], [.94, 1.01]), dict(
            reference=1, detected=2, matched=1, f1=.6667, meanAbsoluteErrorMilliseconds=10))
        self.assertEqual(compare([1], [1.07])['matched'], 1)
        self.assertEqual(compare([], [])['f1'], None)

    def test_listen_maps_fill_to_candidate_beats_without_changing_metrics(self):
        tools = runpy.run_path(str(ROOT / 'scripts/score-quality.py'))
        bars = [dict(number=0, start=0, end=1, beats=[.5], timeSignature='4/4'),
                dict(number=1, start=1, end=3, beats=[1, 2.1], timeSignature='2/4')]
        ref = dict(bars=bars, events=dict(tom=[1, 2.1, 2.2], hihat=[.1, 1]))
        candidate = dict(timeline=dict(bars=bars), events=dict(tom=[3], hihat=[]))
        report = tools['evaluate'](ref, candidate)
        queue = tools['listen_queue'](report, candidate)
        fill, pickup = queue['bars']
        self.assertEqual((fill['bar'], fill['distinctTimes']), (1, 3))
        self.assertEqual([h['beat'] for h in fill['changes']], [1, 1, 2, 2])
        self.assertIsNone(pickup['changes'][0]['beat'])
        self.assertEqual(queue['outside'], [dict(time=3, drum='tom', kind='extra')])
        self.assertEqual(report['instruments']['tom']['missed'], [1, 2.1, 2.2])
        self.assertEqual(tools['listen_queue'](tools['evaluate'](ref, ref), ref)['bars'], [])

    def test_listen_keeps_early_hit_on_previous_beat(self):
        tools = runpy.run_path(str(ROOT / 'scripts/score-quality.py'))
        bars = [dict(number=i, start=i, end=i+1, beats=[i, i+.5], timeSignature='2/4')
                for i in (1, 2)]
        ref = dict(bars=bars, events=dict(tom=[]))
        candidate = dict(bars=bars, events=dict(tom=[1.95, 2, 2.051, 2.99]))
        report = tools['evaluate'](ref, candidate)
        later, earlier = tools['listen_queue'](report, candidate)['bars']
        early, = earlier['changes']
        self.assertEqual((earlier['bar'], early['beat'], early['boundary'],
                          early['distanceMs']), (1, 2, 'end', 50))
        self.assertEqual([c.get('boundary') for c in later['changes']],
                         ['start', None, 'end'])
        self.assertEqual(report['instruments']['tom']['extra'], candidate['events']['tom'])
        for number in (1, -1, True):
            with self.assertRaises(ValueError):
                tools['listen_queue'](report, dict(bars=[bars[0], dict(bars[1], number=number)]))

    def test_unambiguous_pairs_preserve_order_and_fallback(self):
        self.assertEqual(match([8, 2, 1], [1.01, 6, 5])['extra'], [6, 5])
        self.assertEqual(match([1, 2, 2.02], [1, 2.019])['missed'], [2])
        self.assertEqual(match([1, 2], [1, 2.04, 2.01])['extra'], [2.04])

    def test_listen_rejects_ambiguous_timeline(self):
        listen = runpy.run_path(str(ROOT / 'scripts/score-quality.py'))['listen_queue']
        bar = dict(number=1, start=0, end=1, beats=[0, .5])
        for bars in [[], [bar, bar], [dict(bar, beats=[0, 1])], [dict(bar, beats=[.5, .5])]]:
            with self.assertRaises(ValueError):
                listen(dict(instruments={}), dict(bars=bars))

    def test_replacements_are_not_ground_truth(self):
        ref = dict(events={'tom':[0], 'kick':[1]})
        events = {'tom':[], 'kick':[0, 1, 2, 3]}
        report = evaluate_hints(ref, events, [
            dict(drum='kick', suggest='tom' if i < 3 else None, time=i) for i in range(4)])
        self.assertEqual(report['decisions'], ['helpful','harmful','neutral','listen'])
        self.assertEqual(report['simulated']['instruments']['kick']['extra'], [3])
        self.assertEqual(events['kick'], [0, 1, 2, 3])


if __name__ == '__main__':
    unittest.main()
