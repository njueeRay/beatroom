"""In-process signal tests. Run with the analysis environment."""
from pathlib import Path
import runpy
import tempfile
import unittest

try:
    import numpy as np
    import soundfile as sf
    from scipy import signal
except ImportError:
    np = None

if np is not None:
    worker = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/mix-review.py'))


@unittest.skipIf(np is None, 'Analysis environment required')
class SignalReview(unittest.TestCase):
    def test_insert_does_not_shift_both_sections(self):
        rate = worker['ALIGN_RATE']
        reference = np.random.default_rng(28).normal(size=14 * rate)
        target = np.insert(reference, 7 * rate, np.zeros(rate))
        anchors = worker['anchors'](target, reference)
        self.assertEqual([a['offsetSeconds'] for a in anchors], [0, 1])
        self.assertEqual([a['referenceTime'] for a in anchors], [3, 11])

    def test_silent_or_tied_windows_have_no_anchor(self):
        ref = np.random.default_rng(48).normal(size=12000)
        self.assertFalse(worker['anchors'](np.tile(ref, 2), ref))
        self.assertFalse(worker['anchors'](ref, ref * 0))
        self.assertFalse(worker['anchors'](ref * 0, ref))

    def test_body_attack_preserves_opposed_channels_and_boundaries(self):
        rate = 16000
        x = np.sin(2 * np.pi * 300 * np.arange(rate) / rate)
        x[:rate // 2] = 0
        with tempfile.TemporaryDirectory() as folder:
            wav = Path(folder) / 'attack.wav'
            sf.write(str(wav), np.stack((x, -x), axis=1), rate)
            start, hit, tail = worker['features'](wav, [0, .5, .995])
            self.assertTrue(start['edge'] and tail['edge'])
            self.assertFalse(hit['edge'])
            self.assertAlmostEqual(hit['bandDb'][1], -3.01, places=1)
            self.assertGreater(hit['riseDb'][1], 100)
            self.assertLess(hit['bandDb'][0], -60)
            self.assertLess(hit['bandDb'][2], -60)

    def test_invalid_query_rejected_before_inference(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ('input.wav', 'drums.wav'):
                sf.write(str(root / name), np.zeros(16000), 16000)
            (root / 'events.json').write_text('{"events":{"kick":[0.2]}}')
            query = root / 'times.json'
            query.write_text('[0.1, 1.5]')
            with self.assertRaisesRegex(ValueError, 'Invalid time'):
                worker['review'](root, None, query)


if __name__ == '__main__':
    unittest.main()
