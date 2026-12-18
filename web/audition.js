'use strict';

// Bounds refer to the recording. The exclusive end never borrows the next hit.
function auditionWindow(bars, time) {
  if (!bars.length || !Number.isFinite(time) || time < 0 || time >= bars.at(-1).end) return null;
  const current = bars.findIndex(item => time < item.end);
  if (current < 0) return null;
  const bar = bars[current];
  const nearby = bars.slice(Math.max(0, current - 1), current + 2);
  const starts = nearby.flatMap(bar => bar.beats[0] === bar.start ? bar.beats : [bar.start, ...bar.beats]);
  const index = starts.findLastIndex(at => at <= time);
  if (index < 0) return null;
  return {
    number: bar.number, beat: bar.beats.filter(at => at <= time).length,
    start: starts[Math.max(0, index - 1)], end: starts[index + 2] ?? nearby.at(-1).end,
  };
}

// Only adjacent, complete 2/4 measures qualify. This is a choice, not an error detector.
function auditionPairs(bars) {
  return bars.flatMap((left, index) => {
    const right = bars[index + 1];
    if (left.timeSignature !== '2/4' || right?.timeSignature !== '2/4' ||
        !DrumRegroup.options(bars, index).merge) return [];
    return [{index, left, right, start: left.start, end: right.end}];
  });
}

// Keep early downbeats with their notated bar, as in the sixteenth-note grid.
// Move just the two listening cuts. Never move a beat, event, click or annotation.
function auditionCuts(bars, {left, right, index, start, end}) {
  const before = bars[index - 1];
  const after = bars[index + 2];
  const times = [before?.beats.at(-1) ?? before?.start, ...left.beats, ...right.beats, end,
    after?.beats[1] ?? after?.end].filter(Number.isFinite);
  const offset = Math.min(.06, ...times.slice(1).map((time, i) => (time - times[i]) / 8));
  return {start:before ? start - offset : start, end:after ? end - offset : end};
}

function auditionAnchors({start, end}, lines, bookmarks) {
  const overlaps = item => item.start < end && (item.start >= start || item.end > start);
  return [
    ...lines.filter(overlaps).map(item => ({kind:item.kind === 'note' ? '提示' : '歌词', text:item.text,
      start:item.start, end:item.end})),
    ...bookmarks.filter(overlaps).map(item => ({kind:'书签', text:item.name, start:item.start, end:item.end})),
  ].sort((a, b) => a.start - b.start);
}

if (typeof module !== 'undefined') module.exports = {auditionWindow, auditionPairs, auditionCuts, auditionAnchors};

function createAudition({apply}) {
  const field = name => get('audition-' + name);
  const stamp = t => {
    const ms = Math.round(t * 1000);
    return clockText(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0');
  };
  const interval = ({start,end}) => stamp(start) + ' – ' + stamp(end);
  let playing, context, sound, pair, guide, pairs = [];

  function stop() {
    const run = playing;
    if (!run) return;
    const through = run.position?.();
    playing = null;
    clearInterval(run.timer);
    if (run.media) {
      run.media.pause();
      run.media.removeAttribute('src');
      run.media.load();
    }
    for (const voice of run.voices) {
      voice.stop();
      voice.disconnect();
    }
    run.level?.disconnect();
    run.button?.setAttribute('aria-pressed', 'false');
    field('stop').hidden = true;
    field('status').textContent = '';
    run.onStop?.({through});
  }

  function fail(run) {
    if (run !== playing) return;
    stop();
    field('status').textContent = '无法试听，请检查音轨和浏览器的声音权限。';
  }

  // Schedule the entire short score excerpt on one Web Audio clock. View filters,
  // memory mode, the main loop and its metronome must not affect this comparison.
  async function scoreClip(run, events, bars, click) {
    context ??= new (window.AudioContext || window.webkitAudioContext)({latencyHint:'interactive'});
    await context.resume();
    if (playing !== run) return;
    if (context.state !== 'running') throw new Error('Audio suspended');
    sound ??= createDrumSounds(context);
    const hits = [];
    const inside = time => time >= run.start && time < run.end;
    for (const id of Object.keys(DRUM_VOICES)) {
      for (const event of events[id] ?? []) {
        const time = startOf(event);
        if (inside(time)) hits.push({time, buffer:sound(id)});
      }
    }
    const level = run.level = context.createGain();
    const origin = context.currentTime + .04;
    const when = time => origin + (time - run.start) / run.rate;
    const until = when(run.end);
    level.gain.setValueAtTime(.42, origin);
    level.gain.setValueAtTime(.42, Math.max(origin, until - .012));
    level.gain.linearRampToValueAtTime(0, until);
    level.connect(context.destination);
    for (const hit of hits) {
      const voice = context.createBufferSource();
      voice.buffer = hit.buffer;
      voice.connect(level);
      voice.start(when(hit.time));
      run.voices.push(voice);
    }
    if (click) for (const bar of bars) {
      bar.beats.forEach((time, index) => {
        if (inside(time)) run.voices.push(schedulePracticeClick(context, level, when(time), !index));
      });
    }
    // Scheduling is not playback. Report recording seconds only when the
    // complete excerpt was queued in time and its audio clock is advancing.
    if (context.currentTime <= origin) {
      run.position = () => {
        const now = context.currentTime;
        if (context.state !== 'running' || now < origin) return;
        return now >= until ? run.end : run.start + (now - origin) * run.rate;
      };
    }
    run.timer = setInterval(() => {
      if (playing === run && (context.state !== 'running' || context.currentTime >= until)) stop();
    }, 24);
  }

  async function listen({start, end, events = draft.events, bars = draft.bars, source = 'score',
    click = false, byBeat = false, label, onStop, button}) {
    stop();
    const run = playing = {start, end, rate:Number(speed.value), playhead:timeNow(), onStop, button, voices:[]};
    const names = {drums:'原鼓', original:'原曲', score:'完整谱'};
    if (!validRange(run) || !Object.hasOwn(names, source) || source !== 'score' && !project.tracks[source]) {
      fail(run);
      return false;
    }
    coach.stopAudio();
    field('status').textContent = (label || names[source]) + ' · ' + interval(run) + ' · ' + Math.round(run.rate * 100) + '%';
    field('stop').hidden = false;
    button?.setAttribute('aria-pressed', 'true');
    try {
      if (source === 'score') {
        // Only beat windows over the current draft share its displayed hit references.
        // Arbitrary A/B cuts and the padded meter comparison keep original seconds.
        const sourceEvents = byBeat && events === draft.events ? coach.beatEvents(events, run) : events;
        await scoreClip(run, sourceEvents, bars, click);
      } else {
        const clip = run.media = new Audio(project.tracks[source]);
        clip.currentTime = start;
        clip.playbackRate = run.rate;
        clip.addEventListener('ended', () => { if (playing === run) stop(); });
        clip.addEventListener('error', () => fail(run));
        run.timer = setInterval(() => {
          if (playing === run && clip.currentTime >= end) stop();
        }, 12);
        await clip.play();
      }
      return playing === run;
    } catch {
      fail(run);
      return false;
    }
  }

  function target() {
    return draft.reviewMarkers.find(marker => marker.id === field('marker').value)?.time ?? timeNow();
  }

  function showWindow() {
    const range = auditionWindow(draft.bars, target());
    field('range').textContent = range ? barLabel(range.number) +
      (range.beat ? ' · 第 ' + range.beat + ' 拍' : ' · 拍前') + '　' + interval(range) : '当前没有可试听的拍点';
    field('drums').disabled = !range || !project.tracks.drums;
    field('score').disabled = !range;
    return range;
  }

  function showPair() {
    pair = pairs.find(item => item.left.number === Number(field('pair').value));
    field('meter').hidden = !pair;
    if (!pair) return;
    const {left, right} = pair;
    field('apply').disabled = saving || calibrationPending;
    field('pair-drums').disabled = !project.tracks.drums;
    field('pulses').replaceChildren(...[...left.beats, ...right.beats].map(time => {
      const mark = document.createElement('span');
      mark.textContent = stamp(time);
      return mark;
    }));
    const anchors = auditionAnchors(pair, lyricSpans, bookmarks);
    field('anchors').replaceChildren(...anchors.map(item => {
      const row = document.createElement('li');
      const label = item.end == null ? stamp(item.start) : interval(item);
      row.textContent = item.kind + ' · ' + label + '　' + item.text;
      return row;
    }));
    field('anchors').hidden = !anchors.length;
  }

  function refresh() {
    guide?.refresh();
    const marker = field('marker'), selector = field('pair');
    const previous = marker.value;
    marker.replaceChildren(new Option('当前播放位置', ''),
      ...draft.reviewMarkers.map(item => new Option(stamp(item.time) + ' · ' + (item.text || '待核点'), item.id)));
    if (draft.reviewMarkers.some(item => item.id === previous)) marker.value = previous;
    showWindow();
    pairs = auditionPairs(draft.bars);
    const time = target();
    const nearby = pairs.find(item => item.start <= time && time < item.end) ??
      pairs.find(item => item.start === pair?.start);
    selector.replaceChildren(...pairs.map(({left, right}) => new Option(
      '第 ' + left.number + '、' + right.number + ' 小节 · ' + stamp(left.start), left.number)));
    if (nearby) selector.value = nearby.left.number;
    showPair();
  }

  function playPair(button, merged) {
    if (!pair || draft.bars[pair.index] !== pair.left || draft.bars[pair.index + 1] !== pair.right) return refresh();
    const {left, right} = pair;
    const {start, end} = auditionCuts(draft.bars, pair);
    if (button === field('pair-drums')) return listen({start,end,source:'drums',button});
    const bars = merged ? DrumRegroup.apply([left, right], 0) : [left, right];
    return listen({start, end, bars, click:true, button, label:merged ? '4/4' : '2/4 + 2/4'});
  }

  function init() {
    field('panel').innerHTML = `
      <div class="audition-line">
        <h3>听前后一拍</h3>
        <select id="audition-marker" aria-label="试听位置"></select>
        <button type="button" id="audition-drums" aria-pressed="false">听原鼓</button>
        <button type="button" id="audition-score" aria-pressed="false">听完整谱</button>
        <span id="audition-range"></span>
      </div>
      <div class="audition-line">
        <span id="audition-status" role="status"></span>
        <button type="button" id="audition-stop" hidden>停止试听</button>
      </div>
      <div id="audition-meter" hidden>
        <div class="audition-line">
          <h3>两小节还是一小节？</h3>
          <select id="audition-pair" aria-label="相邻的两个 2/4 小节"></select>
          <button type="button" id="audition-pair-drums" aria-pressed="false">对照原鼓</button>
        </div>
        <div class="audition-comparison">
          <div class="audition-grid">
            <div id="audition-pulses"></div>
            <button type="button" id="audition-split" aria-pressed="false">
              <b>听 2/4 + 2/4</b><strong>1 强</strong><span>2</span><strong>1 强</strong><span>2</span>
            </button>
            <button type="button" id="audition-merged" aria-pressed="false">
              <b>听 4/4</b><strong>1 强</strong><span>2</span><span>3</span><span>4</span>
            </button>
          </div>
          <div>
            <p>两种数法都用完整谱。听第三下有没有重新数「一」，节拍器只强调每小节的第一拍。</p>
            <p>为听清略早的击打，试听切点最多提前 60 毫秒，拍点不动。</p>
            <ul id="audition-anchors"></ul>
          </div>
        </div>
        <div class="audition-line">
          <button type="button" id="audition-apply">合并为 4/4 草稿</button>
          <p>保留两小节无需操作。合并会改变后续小节号，鼓点、歌词和书签时间不变。</p>
        </div>
      </div>
      <p id="audition-no-drums" hidden>缺少原鼓音轨，仍可听谱面合成的鼓声。</p>`;
    guide = createListeningGuide({listen,stop});
    field('no-drums').hidden = !!project.tracks.drums;
    field('stop').addEventListener('click', stop);
    field('marker').addEventListener('change', () => {stop(); refresh();});
    field('pair').addEventListener('change', () => {stop(); showPair();});
    for (const source of ['drums', 'score']) field(source).addEventListener('click', event => {
      const range = showWindow();
      if (range) listen({...range, byBeat:true, source, button:event.currentTarget});
    });
    for (const name of ['split', 'merged', 'pair-drums']) {
      field(name).addEventListener('click', event => playPair(event.currentTarget, name === 'merged'));
    }
    field('apply').addEventListener('click', () => {
      if (saving || calibrationPending || !pair) return;
      if (draft.bars[pair.index] !== pair.left || draft.bars[pair.index + 1] !== pair.right) return refresh();
      stop();
      apply(DrumRegroup.apply(draft.bars, pair.index), pair.start);
    });
    audio.addEventListener('play', stop);
    audio.addEventListener('seeking', () => {
      if (reviewPanel.hidden) return;
      if (playing && audio.currentTime === playing.playhead) return;
      stop();
      field('marker').value = '';
      refresh();
    });
    audio.addEventListener('timeupdate', () => {if (!reviewPanel.hidden && !field('marker').value) showWindow();});
    speed.addEventListener('change', stop);
    window.addEventListener('pagehide', stop);
  }

  return {init, refresh, listen, stop};
}
