"""Compare same-recording, whole-take scores, never writing to the library.

python scripts/score-quality.py reference.json candidate.json --basis annotated
Each JSON has events (instrument -> seconds) and either timeline.bars or explicit
beats and downbeats in seconds. Include all labelled instruments even if empty.
Machine-to-machine comparisons default to reproducibility, not accuracy.
Use --listen with candidate bars to locate differences by bar, beat and second.
Compare the whole take before slicing. Otherwise a slightly early downbeat
can disappear at the excerpt boundary and create a false miss.
"""
import argparse
from bisect import bisect_right
import json
import math
from pathlib import Path
import runpy

match = runpy.run_path(str(Path(__file__).with_name('build-timeline.py')))['match_onsets']


def positions(data):
    bars = data.get('timeline', data).get('bars')
    if bars is None:
        return data['beats'], data['downbeats']
    return ([t for b in bars for t in b['beats']],
            [b['start'] for b in bars if b['number'] > 0])


def compare(reference, candidate, window):
    for seq in (reference, candidate):
        if not isinstance(seq, list) or any(type(t) not in (int, float) or
                                           not math.isfinite(t) or t < 0 for t in seq):
            raise ValueError('Expected a list of nonnegative times in seconds')
    return match(reference, candidate, window)


def evaluate(reference, candidate, basis='repeat'):
    if basis not in ('repeat', 'annotated'):
        raise ValueError('Unknown reference basis')
    truth, prediction = reference['events'], candidate['events']
    if not truth or truth.keys() != prediction.keys():
        raise ValueError('Use identical, explicitly labelled instrument sets')
    scores = {k: compare(truth[k], prediction[k], .05) for k in truth}
    count = sum(s['matches'] for s in scores.values())
    total = sum(s['reference'] + s['detected'] for s in scores.values())
    a, b = positions(reference), positions(candidate)
    first = compare(a[1], b[1], .07)
    # Score transitions independently of bar numbers. A missed downbeat
    # should not cause every later meter to appear wrong by index.
    report = dict(basis=basis, instruments=scores,
                  microF1=2 * count / total if total else None,
                  beats=compare(a[0], b[0], .07), downbeats=first)
    left, right = [x.get('timeline', x).get('bars') for x in (reference, candidate)]
    if left is not None and right is not None:
        def changes(bars):
            entries = [bar for bar in bars if bar['number'] > 0]
            groups = {}
            for before, after in zip(entries, entries[1:]):
                source, target = before['timeSignature'], after['timeSignature']
                if source != target:
                    groups.setdefault(f'{source}->{target}', []).append(after['start'])
            return groups

        x, y = changes(left), changes(right)
        report['meterChanges'] = {
            key: compare(x.get(key, []), y.get(key, []), .07)
            for key in sorted(x.keys() | y.keys())
        }
    return report


def listen_queue(report, candidate):
    """Map unmatched onsets to playable candidate bars, never edit or rematch.

    Intervals are half-open. Beat numbers are one-based. The pickup before
    the first measured beat has no beat number. A stack of simultaneous hits
    is distinct from a rapid sequence of different onset times.
    """
    bars = candidate.get('timeline', candidate).get('bars')
    if not bars:
        raise ValueError('--listen requires candidate bars')
    ends = []
    last_number = -1
    for bar in bars:
        start, end, beats = bar['start'], bar['end'], bar['beats']
        number = bar['number']
        if type(number) is not int or number <= last_number:
            raise ValueError('Use increasing, nonnegative candidate bar numbers')
        last_number = number
        points = [start, *beats, end]
        if (not all(math.isfinite(t) and t >= 0 for t in points)
                or start >= end or (ends and start < ends[-1])
                or (beats and beats[0] < start)
                or any(b <= a for a, b in zip(beats, [*beats[1:], end]))):
            raise ValueError('Invalid or overlapping candidate bars')
        ends.append(end)

    groups = {}
    outside = []
    for drum, score in report['instruments'].items():
        for kind in ('missed', 'extra'):
            for time in score[kind]:
                hit = dict(time=time, drum=drum, kind=kind)
                i = bisect_right(ends, time)
                if i == len(bars) or time < bars[i]['start']:
                    outside.append(hit)
                    continue
                bar = bars[i]
                hit['beat'] = bisect_right(bar['beats'], time) or None
                # The excerpt may end just before the next downbeat. Give
                # listeners context without inventing a bar or moving a hit.
                distances = (time - bar['start'], bar['end'] - time)
                nearest = min(distances)
                if nearest <= score['toleranceMs'] / 1000 + 1e-10:
                    hit['boundary'] = 'start' if distances[0] <= distances[1] else 'end'
                    hit['distanceMs'] = round(nearest * 1000, 3)
                groups.setdefault(i, []).append(hit)

    rows = []
    for i, hits in groups.items():
        bar = bars[i]
        hits.sort(key=lambda h: (h['time'], h['drum'], h['kind']))
        rows.append(dict(bar=bar['number'], start=bar['start'], end=bar['end'],
                         changes=hits, distinctTimes=len({h['time'] for h in hits})))
    rows.sort(key=lambda r: (-len(r['changes']), r['start']))
    return dict(bars=rows, outside=sorted(outside, key=lambda h: h['time']))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('reference', type=Path)
    parser.add_argument('candidate', type=Path)
    parser.add_argument('--basis', choices=['repeat', 'annotated'], default='repeat')
    parser.add_argument('--listen', action='store_true',
                        help='Group missed/extra onsets by candidate bar and beat, most differences first')
    args = parser.parse_args()
    candidate = json.loads(args.candidate.read_bytes())
    result = evaluate(json.loads(args.reference.read_bytes()), candidate, args.basis)
    if args.listen:
        result['listen'] = listen_queue(result, candidate)
    print(json.dumps(result, indent=2, allow_nan=False))
