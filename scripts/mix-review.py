"""Read-only mix transcription, shared-recording anchors and drum-band evidence."""

import argparse
from contextlib import redirect_stdout
import json
from pathlib import Path
import runpy
import sys

import numpy as np
import soundfile as sf
from scipy import signal

ALIGN_RATE = 2000
MAX_TIMES = 24000
MAX_SECONDS = 600


def audio_info(path):
    info = sf.info(str(path))
    if (info.format not in ('WAV', 'WAVEX') or info.channels not in (1, 2)
            or not 12000 <= info.samplerate <= 96000
            or not 1 <= info.duration <= MAX_SECONDS):
        raise ValueError('Expected a mono or stereo WAV, 12–96 kHz, 1–600 seconds.')
    return info


def transcribe(path):
    import torch
    from adtof_pytorch import (PeakPicker, FRAME_RNN_THRESHOLDS, calculate_n_bins,
                               create_frame_rnn_model, get_default_weights_path,
                               load_audio_for_model, load_pytorch_weights)

    torch.set_num_threads(3)
    torch.set_num_interop_threads(1)
    torch.manual_seed(1)
    rules = runpy.run_path(str(Path(__file__).with_name('first-onset.py')))
    model = load_pytorch_weights(create_frame_rnn_model(calculate_n_bins()),
                                 get_default_weights_path(), strict=False).eval()
    with torch.no_grad():
        frames = model(load_audio_for_model(str(path), fps=100)).cpu().numpy()[0]
    channels = rules['CHANNELS']
    thresholds = FRAME_RNN_THRESHOLDS
    peaks = PeakPicker(thresholds=thresholds, fps=100).pick(
        frames, labels=list(range(len(channels))), label_offset=0)[0]
    events = {key: [round(max(0., float(t)), 5) for t in peaks[i]]
              for i, key in enumerate(channels)}
    for key in rules['candidates'](frames, dict(zip(channels, thresholds))):
        if not events[key] or events[key][0] > .05:
            events[key].insert(0, 0.)
    return events


def downsample(path):
    block = audio_info(path).samplerate
    # Resample in whole seconds so the block joins do not accumulate drift.
    return np.concatenate([signal.resample_poly(chunk.mean(axis=1), ALIGN_RATE, block)
                           for chunk in sf.blocks(str(path), blocksize=block * 20,
                                                  dtype='float32', always_2d=True)])


def anchors(target, reference):
    """Find local offsets independently so edits do not shift the entire song."""
    if not np.isfinite(target).all() or not np.isfinite(reference).all():
        raise ValueError('Nonfinite audio.')
    width = min(6 * ALIGN_RATE, len(target), len(reference))
    energy = np.r_[0., np.cumsum(target.astype(float)**2)]
    norm = np.sqrt(np.maximum(energy[width:] - energy[:-width], 1e-12))
    last = len(reference) - width
    starts = list(range(0, last + 1, 8 * ALIGN_RATE))
    if starts[-1] != last:
        starts.append(last)
    rows = []
    for start in starts:
        window = reference[start:start + width]
        window = window - window.mean()
        strength = np.linalg.norm(window)
        if strength < 1e-5:
            continue
        scores = signal.correlate(target, window, mode='valid', method='fft') / (strength * norm)
        scores[norm < 1e-4] = 0
        peak = int(np.argmax(scores))
        best = float(scores[peak])
        # Reject periodic lookalikes outside the onset's immediate neighborhood.
        scores[max(0, peak - 100):peak + 101] = 0
        if best < .15 or best - scores.max() < .04:
            continue
        rows.append(dict(referenceTime=(start + width / 2) / ALIGN_RATE,
                         offsetSeconds=(peak - start) / ALIGN_RATE,
                         confidence=round(min(1., best), 4)))
    return rows


def features(path, times):
    """One-sided Hann power, averaged across channels to preserve phase opposition."""
    rows = []
    with sf.SoundFile(str(path)) as stream:
        rate = stream.samplerate
        width = round(.07 * rate)
        weights = np.hanning(width)
        scale = 2 / (width * np.dot(weights, weights))
        freq = np.fft.rfftfreq(width, 1 / rate)
        bands = [(freq >= 30) & (freq < 140), (freq >= 140) & (freq < 1000), freq >= 4000]
        for time in times:
            split = min(round(time * rate), len(stream))
            start = max(0, split - width)
            stream.seek(start)
            samples = stream.read(split + width - start, always_2d=True, fill_value=0.)
            if not np.isfinite(samples).all():
                raise ValueError('Nonfinite audio.')
            if split < width:
                samples = np.pad(samples, ((width - split, 0), (0, 0)))
            windows = samples.reshape(2, width, stream.channels) * weights[None, :, None]
            power = (abs(np.fft.rfft(windows, axis=1)) ** 2).mean(axis=2) * scale
            power[:, -1] *= .5 if width % 2 == 0 else 1
            db = 10 * np.log10(np.maximum([power[:, band].sum(axis=1) for band in bands], 1e-12))
            rows.append(dict(time=time, bandDb=db[:, 1].round(2).tolist(),
                             riseDb=(db[:, 1] - db[:, 0]).round(2).tolist(),
                             edge=split < width or split + width > len(stream)))
    return rows


def read(path):
    if path.stat().st_size > 4 * 1024 * 1024:
        raise ValueError('Review input too large.')
    return json.loads(path.read_bytes())


def review(folder, reference, queries):
    mix, drums = folder / 'input.wav', folder / 'drums.wav'
    duration = audio_info(mix).duration
    if abs(audio_info(drums).duration - duration) > .1:
        raise ValueError('Mismatched track duration.')
    times = read(queries) if queries else []
    if not isinstance(times, list):
        raise ValueError('Expected an array of times.')
    existing = read(folder / 'events.json')['events']
    for lane in existing.values():
        times.extend(lane)
    if len(times) > MAX_TIMES or any(type(t) not in (float, int) or not 0 <= t < duration for t in times):
        raise ValueError('Invalid time or too many queries.')
    alignment = anchors(downsample(mix), downsample(reference)) if reference else []
    events = transcribe(mix)
    for lane in events.values():
        times.extend(lane)
    times = sorted(set(times))
    if len(times) > MAX_TIMES:
        raise ValueError('Too many events for one review.')
    return dict(events=events, alignment=alignment, features=features(drums, times))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', type=Path, required=True)
    parser.add_argument('--reference', type=Path)
    parser.add_argument('--queries', type=Path)
    with redirect_stdout(sys.stderr):
        result = review(**vars(parser.parse_args()))
    print(json.dumps(result, allow_nan=False, separators=(',', ':')))
