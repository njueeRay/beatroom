'use strict';

// Use the same accent and tone for pre-roll and the on-song metronome.
function schedulePracticeClick(context, output, when, accent) {
  const click = context.createOscillator();
  const level = context.createGain();
  click.frequency.value = accent ? 1260 : 840;
  level.gain.setValueAtTime(.001, when);
  level.gain.linearRampToValueAtTime(.46, when + .003);
  level.gain.exponentialRampToValueAtTime(.001, when + .085);
  click.connect(level).connect(output);
  click.start(when);
  click.stop(when + .09);
  return click;
}

function createDrumOverlay(audio, {loopStart = () => 0, loopEnd}) {
  const lookAhead = .075;
  const hitTolerance = .055;
  let context, sound;
  let timer, scheduledRate;
  let scheduledStart, scheduledEnd;
  const drums = {volume: .35, voices: new Map(), events: [], version: 0};
  const clicks = {volume: .45, voices: new Map(), events: [], version: 0};
  const channels = [drums, clicks];

  function stop(channel) {
    for (const voice of channel.voices.keys()) {
      voice.onended = null;
      voice.stop();
      voice.disconnect();
    }
    channel.voices.clear();
  }

  function stopScheduling() {
    clearInterval(timer);
    timer = undefined;
    channels.forEach(stop);
  }

  function canFollow() {
    return channels.some(channel => channel.enabled) && context?.state === 'running' &&
      !audio.paused && !audio.seeking && !audio.ended &&
      audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && audio.playbackRate > 0;
  }

  // A recording switch changes the media element but keeps its playhead.
  // Keep an already-started tail and retry only voices still in the future.
  function switchTrack() {
    if (timer === undefined) return;
    for (const channel of channels) {
      if (!channel.enabled) continue;
      channel.resumeFrom = channel.cursor;
      for (const [voice, {when, index}] of channel.voices) {
        if (when <= context.currentTime) channel.voices.delete(voice);
        else channel.resumeFrom = Math.min(channel.resumeFrom, index);
      }
    }
    stopScheduling();
  }

  function resetPosition() {
    for (const channel of channels) channel.resumeFrom = undefined;
  }

  function schedule(channel, {id, accent}, when) {
    let voice;
    if (channel === clicks) {
      voice = schedulePracticeClick(context, channel.level, when, accent);
    } else {
      voice = context.createBufferSource();
      voice.buffer = sound(id);
      voice.connect(channel.level);
      voice.start(when);
    }
    channel.voices.set(voice, {when, index:channel.cursor - 1});
    voice.onended = () => { channel.voices.delete(voice); voice.disconnect(); };
  }

  function tick() {
    if (!canFollow()) return;
    const audioTime = audio.currentTime;
    const contextTime = context.currentTime;
    const rate = audio.playbackRate;
    // Both cursors use the same media clock and the same half-open interval.
    const end = Math.min(audioTime + lookAhead * rate, loopEnd());
    for (const channel of channels) {
      if (!channel.enabled) continue;
      const events = channel.events;
      while (channel.cursor < events.length && events[channel.cursor].time < end) {
        const hit = events[channel.cursor++];
        const delay = (hit.time - audioTime) / rate;
        if (delay >= -hitTolerance) schedule(channel, hit, contextTime + Math.max(0, delay));
      }
    }
  }

  function align(channel, minimum) {
    let first = 0;
    let last = channel.events.length;
    while (first < last) {
      const mid = (first + last) >> 1;
      if (channel.events[mid].time < minimum) first = mid + 1;
      else last = mid;
    }
    channel.cursor = Math.max(first, channel.resumeFrom ?? 0);
    channel.resumeFrom = undefined;
  }

  function restart(tolerance = 0) {
    stopScheduling();
    if (!canFollow()) return;
    scheduledRate = audio.playbackRate;
    const minimum = Math.max(loopStart(), audio.currentTime - tolerance * scheduledRate);
    channels.forEach(channel => align(channel, minimum));
    tick();
    timer = setInterval(tick, 18);
  }

  function setVolume(channel, value) {
    if (!Number.isFinite(value)) return;
    channel.volume = Math.min(1, Math.max(0, value));
    if (!channel.level) return;
    const gain = channel.level.gain;
    const target = channel.volume * (channel === drums ? .45 : 1);
    const now = context.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(target, now, .012);
    gain.setValueAtTime(target, now + .09);
  }

  async function setEnabled(channel, value) {
    const version = ++channel.version;
    channel.enabled = false;
    stop(channel);
    if (!channels.some(item => item.enabled)) stopScheduling();
    if (!value) return;
    if (!context) {
      context = new (window.AudioContext || window.webkitAudioContext)({latencyHint: 'interactive'});
      context.addEventListener('statechange', () => {
        if (context.state !== 'running') stopScheduling();
        else if (timer === undefined) restart();
      });
    }
    if (!channel.level) {
      channel.level = context.createGain();
      channel.level.gain.value = channel.volume * (channel === drums ? .45 : 1);
      channel.level.connect(context.destination);
      if (channel === drums) {
        sound = createDrumSounds(context);
        for (const id of Object.keys(DRUM_VOICES)) sound(id);
      }
    }
    await context.resume();
    if (version !== channel.version) return;
    if (context.state !== 'running') throw new Error('无法启动声音。');
    channel.enabled = true;
    // Changing just the click must never cut or replay an already scheduled drum.
    if (timer === undefined) restart(hitTolerance);
    else {
      align(channel, Math.max(loopStart(), audio.currentTime));
      tick();
    }
  }

  for (const type of ['pause', 'seeking', 'waiting', 'ended', 'emptied']) {
    audio.addEventListener(type, stopScheduling);
  }
  for (const type of ['playing', 'seeked']) {
    audio.addEventListener(type, () => {
      if (timer === undefined) restart(hitTolerance);
    });
  }
  audio.addEventListener('ratechange', () => {
    if (scheduledRate !== audio.playbackRate && timer !== undefined) restart();
  });
  window.addEventListener('pagehide', stopScheduling);
  window.addEventListener('pageshow', () => restart());

  function sameEvents(current, next) {
    return current.length === next.length && current.every((hit, i) =>
      hit.time === next[i].time && hit.id === next[i].id && hit.accent === next[i].accent);
  }

  return {
    switchTrack, resetPosition,
    setEvents(source, bars = []) {
      const events = Object.keys(DRUM_VOICES).flatMap(id => (source[id] ?? []).flatMap(event => {
        const value = typeof event === 'object' ? event?.time ?? event?.timeSec ?? event?.start : event;
        const time = Number(value);
        return Number.isFinite(time) && time >= 0 ? [{id, time}] : [];
      })).sort((a, b) => a.time - b.time);
      const beats = bars.flatMap(bar => bar.beats.map((time, i) => ({time, accent: !i})));
      // A layout-only redraw must not silence or replay a pending voice.
      const start = loopStart(), end = loopEnd();
      if (start === scheduledStart && end === scheduledEnd &&
          sameEvents(drums.events, events) && sameEvents(clicks.events, beats)) return;
      resetPosition();
      scheduledStart = start;
      scheduledEnd = end;
      drums.events = events;
      clicks.events = beats;
      restart();
    },
    setVolume: value => setVolume(drums, value),
    setEnabled: value => setEnabled(drums, value),
    setClickVolume: value => setVolume(clicks, value),
    setClick: value => setEnabled(clicks, value),
  };
}
