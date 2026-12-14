'use strict';

const DRUM_VOICES = {
  kick: {duration: 0.21, pitch: 44, sweep: 92, decay: 18, tone: 0.9, noise: 0.12, noiseDecay: 140},
  tom: {duration: 0.25, pitch: 104, sweep: 70, decay: 17, tone: 0.7, noise: 0.12, noiseDecay: 100},
  snare: {duration: 0.17, pitch: 167, sweep: 33, decay: 49, tone: 0.33, noise: 0.75, noiseDecay: 29},
  hihat: {duration: 0.095, pitch: 1473, sweep: 0, decay: 74, tone: 0.09, noise: 0.54, noiseDecay: 56},
  cymbal: {duration: 0.34, pitch: 2217, sweep: 0, decay: 18, tone: 0.16, noise: 0.55, noiseDecay: 13},
  rim: {duration: 0.075, pitch: 795, sweep: 152, decay: 95, tone: 0.46, noise: 0.23, noiseDecay: 130},
  pedal: {duration: 0.065, pitch: 1880, sweep: 0, decay: 115, tone: 0.08, noise: 0.38, noiseDecay: 99},
};

function createDrumSounds(context) {
  const buffers = new Map();
  return function sound(id) {
    if (buffers.has(id)) return buffers.get(id);
    const {duration, pitch, sweep, decay, tone, noise, noiseDecay} = DRUM_VOICES[id];
    const buffer = context.createBuffer(1, Math.ceil(duration * context.sampleRate), context.sampleRate);
    const samples = buffer.getChannelData(0);
    let phase = 0;
    let lowNoise = 0;
    const noiseCut = id === 'cymbal' || id === 'hihat' ? 0.5 : 0.1;
    for (let i = 0; i < samples.length; i++) {
      const time = i / context.sampleRate;
      const white = Math.random() * 2 - 1;
      lowNoise += noiseCut * (white - lowNoise);
      phase += 2 * Math.PI * (pitch + sweep * Math.exp(-time * 55)) / context.sampleRate;
      const transient = tone * Math.sin(phase) * Math.exp(-time * decay);
      const texture = noise * (white - lowNoise) * Math.exp(-time * noiseDecay);
      const edge = Math.min(i / 24, (samples.length - i) / 96, 1);
      samples[i] = (transient + texture) * edge;
    }
    buffers.set(id, buffer);
    return buffer;
  };
}
