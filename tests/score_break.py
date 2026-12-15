"""Second baseline with independent timing, voicings and no count-in."""
from array import array
import argparse
import json
from pathlib import Path
import random
import sys
import wave

from score_etude import DRUMS, RATE, sample


def arrange():
    rng = random.Random(352)
    beat = 60 / 105
    ref = dict(events={key: [] for key in DRUMS}, bars=[])
    length = 24 * beat + 2
    mix = array('f', [0]) * round(length * RATE)

    def hit(name, t, gain, pitch=0):
        if name in DRUMS:
            ref['events'][name].append(round(t, 6))
        start = round(t * RATE)
        for i, value in enumerate(sample(name, pitch, rng)):
            mix[start+i] += gain * value

    for bar in range(6):
        start = 4 * beat * bar
        ref['bars'].append(dict(number=bar+1, start=start, end=start+4*beat, timeSignature='4/4',
                                beats=[start+i*beat for i in range(4)]))
        for i in range(4):
            t = start + i * beat
            hit('bass', t, .16, 49 if i < 2 else 73)
            if bar in (2, 5) and i >= 2:
                for j in range(3):
                    hit('tom', t + j*beat/3, .51 + .17*rng.random(), (105, 135, 170, 155, 130, 104)[(i-2)*3+j])
                continue
            if i % 2 == 0:
                hit('kick', t, .8)
            else:
                hit('snare', t, .74)
            hit('cymbal' if i == 0 and bar in (1, 3, 5) else 'hihat', t, .36)
            hit('hihat', t + beat * .56, .19)
    gain = 30000 / max(map(abs, mix))
    pcm = array('h', (round(x * gain) for x in mix))
    if sys.byteorder != 'little':
        pcm.byteswap()
    return ref, pcm


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    output = parser.parse_args().output
    output.mkdir(parents=True, exist_ok=False)
    reference, signal = arrange()
    with (output / 'break.wav').open('xb') as raw, wave.open(raw, 'wb') as file:
        file.setparams((1, 2, RATE, 0, 'NONE', ''))
        file.writeframes(signal.tobytes())
    (output / 'reference.json').write_text(json.dumps(reference, indent=2), encoding='utf8')
