"""Check only the leading boundary of a fresh 100 Hz ADTOF transcription.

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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('activations', type=Path)
    thresholds = json.load(sys.stdin)
    args = parser.parse_args()
    import numpy as np
    frames = np.load(args.activations, mmap_mode='r', allow_pickle=False)
    picks = candidates(frames, thresholds) if frames.ndim == 2 else []
    print(json.dumps(picks))


if __name__ == '__main__':
    main()
