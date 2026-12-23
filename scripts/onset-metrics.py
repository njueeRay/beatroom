"""Micro-average independently annotated drum onsets across disjoint recordings."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
import runpy
from statistics import median


match = runpy.run_path(str(Path(__file__).with_name('build-timeline.py')))['match_onsets']


def paired_errors(reference, detected, window):
    if any(type(t) not in (float, int) or not math.isfinite(t) or t < 0
           for times in (reference, detected) for t in times):
        raise ValueError('Onset times must be finite, nonnegative seconds.')
    stats = match(reference, detected, window)
    # The matcher preserves order. Keep multiplicity when removing unmatched hits.
    left = sorted((Counter(reference) - Counter(stats['missed'])).elements())
    right = sorted((Counter(detected) - Counter(stats['extra'])).elements())
    return [1000 * abs(a - b) for a, b in zip(left, right)]


def summarize(rows):
    ref = sum(row[0] for row in rows)
    pred = sum(row[1] for row in rows)
    errors = sorted(x for row in rows for x in row[2])
    n = len(errors)
    return dict(reference=ref, detected=pred, matches=n, missed=ref-n, extra=pred-n,
                precision=n/pred if pred else None, recall=n/ref if ref else None,
                f1=2*n/(ref+pred) if ref+pred else None,
                meanAbsMs=round(sum(errors)/n, 3) if n else None,
                medianAbsMs=round(median(errors), 3) if n else None,
                p95AbsMs=round(errors[math.ceil(.95*n)-1], 3) if n else None)


def evaluate(clips, tolerance_ms=50):
    if not isinstance(clips, list) or not clips or not 0 <= tolerance_ms <= 100:
        raise ValueError('Expected nonempty clips and a tolerance of 0 to 100 ms.')
    seen, pooled, details = set(), {}, []
    for clip in clips:
        key = clip['id']
        if not isinstance(key, str) or not key.strip() or key in seen:
            raise ValueError('Expected unique recording IDs.')
        seen.add(key)
        ref, pred = clip['reference'], clip['detected']
        if (not isinstance(ref, dict) or not isinstance(pred, dict) or not ref
                or ref.keys() != pred.keys() or (pooled and pooled.keys() != ref.keys())):
            raise ValueError('Instrument keys must agree across all recordings.')
        rows = {}
        for drum in ref:
            a, b = ref[drum], pred[drum]
            if not isinstance(a, list) or not isinstance(b, list):
                raise ValueError('Each instrument requires a list of times.')
            row = (len(a), len(b), paired_errors(a, b, tolerance_ms/1000))
            pooled.setdefault(drum, []).append(row)
            rows[drum] = summarize([row])
        details.append(dict(id=key, instruments=rows))
    return dict(toleranceMs=tolerance_ms, recordings=len(seen),
                instruments={k: summarize(v) for k, v in pooled.items()},
                overall=summarize([row for rows in pooled.values() for row in rows]),
                clips=details)


def compare_revisions(clips, tolerance_ms=50):
    """Compare against unchanged references. Paired counts describe agreement only."""
    before = evaluate(clips, tolerance_ms)
    after = evaluate([dict(c, detected=c['revised']) for c in clips], tolerance_ms)
    totals = Counter()
    details = []
    for clip in clips:
        rows = {}
        for drum, times in clip['reference'].items():
            old, new = clip['detected'][drum], clip['revised'][drum]
            a, b = [match(times, seq, tolerance_ms / 1000) for seq in (old, new)]
            # Compare the same reference events, including simultaneous duplicates.
            missed_a, missed_b = Counter(a['missed']), Counter(b['missed'])
            extra_a, extra_b = Counter(a['extra']), Counter(b['extra'])
            rows[drum] = dict(
                gainedMatches=sum((missed_a - missed_b).values()),
                lostMatches=sum((missed_b - missed_a).values()),
                removedExtras=sum((extra_a - extra_b).values()),
                newExtras=sum((extra_b - extra_a).values()),
                removedEvents=sum((Counter(old) - Counter(new)).values()),
                addedEvents=sum((Counter(new) - Counter(old)).values()))
            totals.update(rows[drum])
        details.append(dict(id=clip['id'], instruments=rows))
    return dict(before=before, after=after, changes=dict(totals), clips=details)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path)
    parser.add_argument('--tolerance-ms', type=int, default=50)
    parser.add_argument('--compare', action='store_true',
                        help='Compare detected and revised hits against the same reference.')
    args = parser.parse_args()
    report = compare_revisions if args.compare else evaluate
    result = report(json.loads(args.manifest.read_bytes()), args.tolerance_ms)
    print(json.dumps(result, allow_nan=False, indent=2))
