"""Review weak attacks and the leading boundary of a fresh 100 Hz ADTOF transcription.

ADTOF's moving baseline extends the first frame back into the missing context.
At frame zero even a full-scale attack can never exceed typical thresholds after
baseline subtraction. Use silence for the unavailable pre-roll at that frame,
then require a short, isolated peak. Never retime an existing event.
"""
import argparse
import json
import sys
from pathlib import Path

CHANNELS = ('kick', 'snare', 'tom', 'hihat', 'cymbal')


def candidates(frames, thresholds):
    """Return channels supported by a clear attack at the left edge only."""
    if len(frames) < 6 or any(len(frame) != len(CHANNELS) for frame in frames[:6]):
        return []
    result = []
    for index, name in enumerate(CHANNELS):
        values = [float(row[index]) for row in frames[:6]]
        if not all(0 <= level <= 1 for level in values):
            continue
        peak = values[0]
        # Ten prior frames, this frame and one future frame at 100 fps.
        strength = peak - sum(values[:2]) / 12
        # Guard weak sympathetic responses when a different drum opens the song.
        if (strength >= max(.26, thresholds[name]) and values[1] < .8 * peak
                and max(values[2:]) < .25 * peak):
            result.append(name)
    # The broadband crack of a snare often triggers the hi-hat channel too.
    # Leave any simultaneous hi-hat to review instead of inventing a layer.
    if 'snare' in result and 'hihat' in result:
        result.remove('hihat')
    return result


def contrast(x):
    """Local prominence at 100 Hz with the detector's asymmetric context."""
    import numpy as np
    return x - np.convolve(np.pad(x, (10, 1), mode='edge'), np.ones(12)/12, 'valid')


def hat_checks(frames, thresholds):
    """Flag possible bleed only at weak, non-repeating hat attacks."""
    import numpy as np
    if frames.ndim != 2 or frames.shape[1] != len(CHANNELS) or len(frames) < 6:
        return []
    if not np.isfinite(frames).all() or frames.min() < 0 or frames.max() > 1:
        return []
    z = contrast(frames[:, CHANNELS.index('hihat')])
    y = z[2:-1]
    peaks = (y >= z[:-3]) & (y >= z[1:-2]) & (y > z[3:])
    hats = set((np.flatnonzero(peaks & (y >= thresholds['hihat'])) + 2).tolist())
    ranked = []
    for i in hats:
        if z[i] >= .37 or max(frames[i, j] for j in (0, 1, 4)) < .4:
            continue
        # Protect runs of three evenly spaced hits, even at sixteenth-note rates.
        if any(i-d in hats and i+d+j in hats for d in range(8, 50) for j in range(-3, 4)):
            continue
        ranked.append((z[i], i))
    return [dict(time=i/100, instrument='hihat') for _, i in sorted(ranked)[:32]]


def weak_hits(frames, thresholds, *, extended=False):
    """Bounded listening hints, never insert these peaks into the score."""
    import numpy as np
    if frames.ndim != 2 or frames.shape[1] != len(CHANNELS) or len(frames) < 6:
        return []
    ranked = []
    for name, floor in [('snare', .10 if extended else .16), ('tom', .28)]:
        x = frames[:, CHANNELS.index(name)]
        if not np.isfinite(x).all() or x.min() < 0 or x.max() > 1:
            continue
        # Match the 100 Hz detector's ten-frame history and one-frame lookahead.
        z = contrast(x)
        y = z[2:-1]
        peaks = (y >= z[:-3]) & (y >= z[1:-2]) & (y > z[3:])
        strong = np.flatnonzero(peaks & (y >= thresholds[name])) + 2
        last = -9
        for frame in np.flatnonzero(peaks & (y >= floor) & (y < thresholds[name])) + 2:
            i = np.searchsorted(strong, frame)
            if frame - last <= 8 or (i and frame - strong[i-1] <= 8) or (
                    i < len(strong) and strong[i] - frame <= 8):
                continue
            ranked.append((float(z[frame]/thresholds[name]), int(frame), name))
            last = frame
    return [dict(time=i/100, instrument=name)
            for _, i, name in sorted(ranked, reverse=True)[:32]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('activations', type=Path)
    parser.add_argument('--review', action='store_true')
    thresholds = json.load(sys.stdin)
    args = parser.parse_args()
    import numpy as np
    frames = np.load(args.activations, mmap_mode='r', allow_pickle=False)
    picks = candidates(frames, thresholds) if frames.ndim == 2 else []
    if args.review:
        picks = dict(leading=picks, weakHits=weak_hits(frames, thresholds),
                     extendedSnare=[h for h in weak_hits(frames, thresholds, extended=True)
                                    if h['instrument'] == 'snare'],
                     hatChecks=hat_checks(frames, thresholds))
    print(json.dumps(picks))


if __name__ == '__main__':
    main()
