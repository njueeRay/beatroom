'use strict';

function createDrumOverlay(audio, {loopStart = () => 0, loopEnd}) {
  const lookAhead = 0.075;
  const tickInterval = 18;
  const hitTolerance = 0.024;
  const voices = new Set();
  let events = [];
  let cursor = 0;
  let timer;
  let context;
  let sound;
  let level;
  let enabled = false;
  let enableVersion = 0;
  let volume = 0.35;

  function stopScheduling() {
    clearInterval(timer);
    timer = undefined;
    for (const voice of voices) {
      voice.onended = null;
      voice.stop();
      voice.disconnect();
    }
    voices.clear();
  }

  function canFollow() {
    return enabled && context?.state === 'running' && !audio.paused && !audio.seeking &&
      !audio.ended && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && audio.playbackRate > 0;
  }

  function tick() {
    if (!canFollow()) return;
    const audioTime = audio.currentTime;
    const contextTime = context.currentTime;
    const rate = audio.playbackRate;
    // Queue against the current media position so decoder drift cannot accumulate across the song.
    const end = Math.min(audioTime + lookAhead * rate, loopEnd());
    while (cursor < events.length && events[cursor].time < end) {
      const {id, time} = events[cursor++];
      const delay = (time - audioTime) / rate;
      if (delay < -hitTolerance) continue;
      const voice = context.createBufferSource();
      voice.buffer = sound(id);
      voice.connect(level);
      voices.add(voice);
      voice.onended = () => { voices.delete(voice); voice.disconnect(); };
      voice.start(contextTime + Math.max(0, delay));
    }
  }

  function restart(tolerance = 0) {
    stopScheduling();
    if (!canFollow()) return;
    const minimum = Math.max(loopStart(), audio.currentTime - tolerance * audio.playbackRate);
    let first = 0;
    let last = events.length;
    while (first < last) {
      const mid = (first + last) >> 1;
      if (events[mid].time < minimum) first = mid + 1;
      else last = mid;
    }
    cursor = first;
    tick();
    timer = setInterval(tick, tickInterval);
  }

  for (const type of ['pause', 'seeking', 'waiting', 'ended', 'emptied']) {
    audio.addEventListener(type, stopScheduling);
  }
  for (const type of ['playing', 'seeked']) {
    audio.addEventListener(type, () => {
      if (timer === undefined) restart(hitTolerance);
    });
  }
  audio.addEventListener('ratechange', () => restart());
  window.addEventListener('pagehide', stopScheduling);
  window.addEventListener('pageshow', () => restart());

  return {
    setEvents(source) {
      events = Object.keys(DRUM_VOICES).flatMap(id => (source[id] ?? []).flatMap(event => {
        const value = typeof event === 'object' ? event?.time ?? event?.timeSec ?? event?.start : event;
        const time = Number(value);
        return Number.isFinite(time) && time >= 0 ? [{id, time}] : [];
      })).sort((a, b) => a.time - b.time);
      restart();
    },
    setVolume(value) {
      if (!Number.isFinite(value)) return;
      volume = Math.min(1, Math.max(0, value));
      if (!level) return;
      const now = context.currentTime;
      level.gain.cancelScheduledValues(now);
      level.gain.setTargetAtTime(volume * 0.45, now, 0.012);
      level.gain.setValueAtTime(volume * 0.45, now + 0.09);
    },
    async setEnabled(value) {
      const version = ++enableVersion;
      enabled = false;
      stopScheduling();
      if (!value) return;
      if (!context) {
        context = new (window.AudioContext || window.webkitAudioContext)({latencyHint: 'interactive'});
        sound = createDrumSounds(context);
        level = context.createGain();
        level.gain.value = volume * 0.45;
        level.connect(context.destination);
        context.addEventListener('statechange', () => restart());
        for (const id of Object.keys(DRUM_VOICES)) sound(id);
      }
      await context.resume();
      if (version !== enableVersion) return;
      if (context.state !== 'running') throw new Error('谱面鼓声无法启动。');
      enabled = true;
      restart();
    },
    resync() { restart(); },
  };
}
