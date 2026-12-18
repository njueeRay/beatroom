"""Compare same-recording, whole-take scores, never writing to the library.

python scripts/score-quality.py reference.json candidate.json --basis annotated
Each JSON has events (instrument -> seconds) and either timeline.bars or explicit
beats and downbeats in seconds. Include all labelled instruments even if empty.
Machine-to-machine comparisons default to reproducibility, not accuracy.
"""
import argparse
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


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('reference', type=Path)
    parser.add_argument('candidate', type=Path)
    parser.add_argument('--basis', choices=['repeat', 'annotated'], default='repeat')
    args = parser.parse_args()
    result = evaluate(json.loads(args.reference.read_bytes()),
                      json.loads(args.candidate.read_bytes()), args.basis)
    print(json.dumps(result, indent=2, allow_nan=False))
