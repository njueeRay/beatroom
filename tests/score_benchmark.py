"""Compare a local recognition run with a known score. No audio or network required."""
import argparse
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def match(reference, detected, window=0.05):
    # One-to-one nearest pairs, with stable ordering even for simultaneous hits.
    candidates = sorted((abs(a-b), i, j) for i, a in enumerate(reference)
                        for j, b in enumerate(detected) if abs(a-b) <= window + 1e-9)
    left, right = set(range(len(reference))), set(range(len(detected)))
    errors = []
    for offset, i, j in candidates:
        if i in left and j in right:
            left.remove(i)
            right.remove(j)
            errors.append(offset)
    return dict(matches=len(errors), missed=[reference[i] for i in sorted(left)],
                extra=[detected[j] for j in sorted(right)],
                meanAbsMs=round(1000 * sum(errors) / len(errors), 2) if errors else None,
                maxAbsMs=round(1000 * max(errors), 2) if errors else None)


def benchmark(ref, events, bars=None):
    if events.keys() != ref['events'].keys():
        raise ValueError('Expected the same instrument names as the reference.')
    result = {k: match(ref['events'][k], events[k]) for k in events}
    # Hint only. Do not count an unmatched event as a correct hit of a different type.
    pairs = sorted((abs(a-b), a, k, i, b, m, j)
                   for k in result for i, a in enumerate(result[k]['missed'])
                   for m in result if k != m for j, b in enumerate(result[m]['extra'])
                   if abs(a-b) <= .030000001)
    used, guesses = set(), []
    for _, a, k, i, b, m, j in pairs:
        if ('missed', k, i) in used or ('extra', m, j) in used:
            continue
        used.update([('missed', k, i), ('extra', m, j)])
        guesses.append([k, a, m, b])
    report = dict(instruments=result, possibleSwaps=guesses)
    if bars is not None:
        for label, extract in [('beats', lambda bb: [t for bar in bb for t in bar['beats']]),
                               ('downbeats', lambda bb: [bar['start'] for bar in bb if bar['number'] > 0])]:
            report[label] = match(extract(ref['bars']), extract(bars))
        report['metersMatch'] = [b['timeSignature'] for b in ref['bars']] == [b['timeSignature'] for b in bars]
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('events', type=Path)
    parser.add_argument('--timeline', type=Path)
    parser.add_argument('--reference', type=Path, help='Default is the built-in Night Ride score.')
    args = parser.parse_args()
    data = json.loads(args.events.read_bytes())
    reference = (json.loads(args.reference.read_bytes()) if args.reference else
                 json.loads(subprocess.check_output(['node', '-p',
                            "JSON.stringify(require('./scripts/demo.cjs').score())"], cwd=ROOT)))
    measures = json.loads(args.timeline.read_bytes())['bars'] if args.timeline else None
    print(json.dumps(benchmark(reference, data['events'], measures), indent=2))
