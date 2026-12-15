"""Generate an original percussion etude and timing reference with Python's standard library."""

import argparse
from array import array
import json
import math
from pathlib import Path
import random
import sys
import wave


RATE = 44100
DRUMS = ('kick', 'snare', 'tom', 'hihat', 'cymbal')
# Each row is a bar. Each entry is a quarter-note tempo in BPM.
TEMPOS = (
    [96] * 4, [96] * 4, [96] * 2, [96, 102, 108, 114],
    [120] * 4, [120] * 4, [120] * 2, [120] * 4, [120] * 4, [120, 112, 104, 96],
)
BASS_HZ = (55, 65.406, 82.407, 73.416, 55, 49, 65.406, 82.407, 73.416, 55)
DECAYS = dict(kick=.44, snare=.33, tom=.46, hihat=.12, cymbal=1.70, bass=.33, chord=.45)


def reference():
    """Bar zero is a pickup. The last bar includes the silent tail for playback."""
    ref = dict(events={k: [] for k in DRUMS}, bars=[], downbeats=[], beats=[.125])
    ref['bars'].append(dict(number=0, start=0.0, end=.75, timeSignature='4/4', beats=[.125]))
    cursor = .75
    for number, tempos in enumerate(TEMPOS, 1):
        start = round(cursor, 6)
        beats = []
        ref['downbeats'].append(start)
        for bpm in tempos:
            beats.append(round(cursor, 6))
            cursor += 60 / bpm
        ref['beats'].extend(beats)
        ref['bars'].append(dict(number=number, start=start, end=round(cursor, 6),
                                timeSignature=f'{len(tempos)}/4', beats=beats))
    ref['durationSeconds'] = round(cursor + 3.0, 6)
    ref['bars'][-1]['end'] = ref['durationSeconds']
    ref['musicalEnd'] = round(cursor, 6)
    ref['description'] = ('One pickup beat at 125 ms. Short bars 3,7. Accelerando bar 4, '
                          'ritardando bar 10. No beat targets after the musical ending.')
    return ref


def sample(name, freq, rng):
    """Synthesize a one-shot sound. No samples are loaded from disk."""
    seconds = DECAYS[name]
    values = array('f')
    previous = 0
    for n in range(round(seconds * RATE)):
        t = n / RATE
        w = math.tau * t
        noise = rng.random() * 2 - 1
        hi = (noise - previous) * .5
        previous = noise
        if name == 'kick':
            phase = 51*w + 16*(1 - math.exp(-80*t))
            y = math.sin(phase)*math.exp(-10*t) + .36*noise*math.exp(-330*t)
        elif name == 'snare':
            y = .8*noise*math.exp(-19*t) + .6*math.sin(190*w)*math.exp(-31*t)
        elif name == 'tom':
            phase = freq*w + 3*(1 - math.exp(-40*t))
            y = (math.sin(phase) + .27*math.sin(phase*1.59))*math.exp(-11*t) + .33*noise*math.exp(-150*t)
        elif name == 'hihat':
            y = (hi + .18*math.cos(7761*w))*math.exp(-42*t)
        elif name == 'cymbal':
            y = ((hi + .1*noise)*(.66 + .27*math.sin(11*w)) +
                 .03*(math.sin(3570*w) + math.sin(7181*w) + math.sin(5135*w)))*math.exp(-2.85*t)
        elif name == 'bass':
            y = (math.sin(freq*w) + .33*math.sin(2*freq*w) + .19*math.sin(3*freq*w))*min(1, t*150)*math.exp(-8*t)
        else:
            y = (math.sin(freq*w) + .75*math.sin(freq*1.19*w) + .58*math.sin(freq*1.5*w))*min(1, t*90)*math.exp(-8*t)
        values.append(y * min(1, (seconds - t)*200))
    return values


def arrange(ref, hit):
    hit('hihat', .125, .25)
    hit('snare', .4375, .4)
    hit('tom', .59375, .55, 144)
    for bar, bass in zip(ref['bars'][1:], BASS_HZ):
        number = bar['number']
        beats = bar['beats']
        edges = beats + [min(ref['musicalEnd'], bar['end'])]
        for index, (a, b) in enumerate(zip(edges, edges[1:])):
            step = b - a
            hit('bass', a, .24, bass if index < 2 else bass*1.5)
            if index % 2:
                hit('chord', a, .075, bass*4, .2)
            if number in (2, 6, 9) and index >= 2:
                # A descending sixteenth-note tom fill replaces the hi-hat.
                for j in range(4):
                    k = (index - 2)*4 + j
                    hit('tom', a + j*step/4, .58 if j % 2 else .7,
                        (176, 150, 120, 98)[k//2], -.32 + .085*k)
                if index == 2:
                    hit('kick', a, .85)
                continue
            if index == 0 and number in (1, 3, 4, 5, 7, 8, 10):
                hit('cymbal', a, .55, pan=-.24)
            else:
                hit('hihat', a, .31, pan=.35)
            hit('hihat', a + step/2, .22, pan=.35)
            if index % 2 == 0:
                hit('kick', a, .93)
                if index == 0 and number in (2, 5, 8):
                    hit('kick', a + step/2, .72)
            else:
                hit('snare', a, .80, pan=.06)
                if index == 1 and len(beats) == 4:
                    hit('kick', a + step/2, .75)


def render():
    ref = reference()
    size = round(ref['durationSeconds'] * RATE)
    stereo = [array('f', [0.0]) * size for _ in range(2)]
    rng = random.Random(19761)
    sounds = {}

    def hit(name, t, amplitude, freq=0, pan=0):
        if name in DRUMS:
            ref['events'][name].append(round(t, 6))
        key = (name, freq)
        if key not in sounds:
            sounds[key] = sample(name, freq, rng)
        pos = round(t * RATE)
        for channel, side in zip(stereo, (1, -1)):
            gain = amplitude * (1 + pan*side)
            for i, value in enumerate(sounds[key]):
                channel[pos + i] += value * gain

    arrange(ref, hit)
    mix = array('h')
    scale = 30000 / max(max(map(abs, ch)) for ch in stereo)
    for left, right in zip(*stereo):
        mix.extend((round(left*scale), round(right*scale)))
    assert not any(mix[-RATE*2*2:])
    if sys.byteorder != 'little':
        mix.byteswap()
    return ref, mix


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='New directory for edge.wav and reference.json')
    dest = parser.parse_args().output
    try:
        dest.mkdir(parents=True, exist_ok=False)
    except OSError as exc:
        parser.error(f'Choose a new writable output directory. {exc}')
    ref, mix = render()
    with (dest / 'edge.wav').open('xb') as raw, wave.open(raw, 'wb') as output:
        output.setparams((2, 2, RATE, 0, 'NONE', ''))
        output.writeframes(mix.tobytes())
    with (dest / 'reference.json').open('x', encoding='utf-8') as output:
        json.dump(ref, output, indent=2)
    print('seconds', ref['durationSeconds'], 'bars', len(ref['downbeats']), 'beats', len(ref['beats']),
          {k: len(v) for k, v in ref['events'].items()})


if __name__ == '__main__':
    main()
