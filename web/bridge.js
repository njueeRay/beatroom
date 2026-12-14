'use strict';

// Match what the player can see on the quarter-beat grid. Keep the audio and the score untouched.
function recommendDrill(songBars, {start, end}) {
  const beats = [];
  for (const bar of songBars) {
    if (bar.end <= start) continue;
    if (bar.start >= end) break;
    bar.slotStarts.forEach((time, index) => {
      const until = bar.slotStarts[index + 1] ?? bar.end;
      if (time >= end || until <= start) return;
      const slots = bar.slots[index].map((drums, i) => {
        const at = time + i * (until - time) / 4;
        return at >= start && at < end ? drums : new Set();
      });
      beats.push({bar, index, seconds: until - time, slots});
    });
  }
  if (!beats.length) return null;

  function match(id, beat, reason, same = false) {
    const exercise = DRILL_LIBRARY.find(item => item.id === id);
    const number = beat.index + 1 - Number(!!beat.bar.leading);
    const place = number ? `第 ${beat.bar.number} 小节 · 第 ${number} 拍` : '开头片段';
    return {exercise, place, reason, same, seconds: beat.seconds};
  }

  // A one-beat fill may end exactly at the selection boundary. Look ahead only to an
  // adjacent first beat, never modulo the track length, and explain any substitution.
  for (const beat of beats) {
    const {slots, bar, index} = beat;
    const pattern = slots.map(set => set.has('snare') ? 'S' : set.has('tom') ? 'T' : '-').join('');
    const fill = {'S-S-': 'fill-one', 'S-T-': 'fill-toms', SSTT: 'fill-sixteenth'}[pattern];
    if (!fill) continue;
    const next = songBars[songBars.indexOf(bar) + 1];
    const other = slots.some(set => set.size > 1);
    const last = index === bar.slots.length - 1;
    if (!last) return match(fill, beat, '这组击打没在小节末。先把它移到第 4 拍，接下一拍的底鼓。');
    if (!next) return match(fill, beat, '已到曲尾。练习多接一拍底鼓，回到歌里就停住。');
    const down = next.slots[0];
    if (next.leading || !down[0].has('kick')) return match(fill, beat, '原曲下一节开头没有正拍底鼓。练习加上底鼓，帮助找回第一拍。');
    if (bar.timeSignature !== '4/4' || index !== 3 || bar.leading) {
      return match(fill, beat, '原句的拍数或起拍位置不同。先按四拍练过门，再回原曲按谱数拍。');
    }
    if (other || slots.some(set => set.has('hihat') || set.has('kick') || set.has('cymbal'))) {
      return match(fill, beat, '原曲还有其他鼓件。先单练过门，下一小节用底鼓和踩镲一起落地。');
    }
    if (down[0].has('cymbal')) return match(fill, beat, '过门接底鼓的落点相同。首拍先打踩镲，回原曲换成谱上标出的镲。');
    const same = down[0].size === 2 && down[0].has('hihat') && !down[1].size &&
      down[2].size === 1 && down[2].has('hihat') && !down[3].size;
    return match(fill, beat, same ? '过门和下一节第一拍的鼓件、落点一致。' : '先练过门接底鼓，下一拍统一用两下踩镲。', same);
  }

  const first = beats[0];
  const slots = beats.flatMap(beat => beat.slots);
  const has = part => slots.some(set => set.has(part));
  if (!slots.some(set => set.size)) return match('rests', first, '选段没有鼓点。用带停顿的例子练默数，回到原曲时保持休止。');
  if (has('tom')) {
    const beat = beats.find(b => b.slots.some(s => s.has('tom')));
    const tail = beat.bar === songBars.at(-1) && beat.index === beat.bar.slots.length - 1;
    return match('fill-toms', beat, tail
      ? '曲尾有通鼓。练习用军鼓带入通鼓，再接底鼓。回原曲按谱收尾，不多接一拍。'
      : '原句有通鼓。先把通鼓移到第 4 拍后半拍，前面用军鼓带入。');
  }
  if (!has('kick') && !has('hihat') && !has('cymbal')) {
    return match('alternating', first, '原句有军鼓。先把间隔练匀，每拍两下，回到原句再还原疏密。');
  }
  if (has('kick') && !has('hihat') && !has('snare') && !has('cymbal')) {
    return match('four-floor', first, '先把底鼓固定在每拍开头。练习还配了军鼓和反拍踩镲。');
  }
  if (slots.some((set, i) => i % 2 && set.size)) {
    return match('funk', first, '有击打落在一拍的第 2 或第 4 格。先跟着连续的十六分踩镲练细分，脚点会不同。');
  }
  if (slots.some((set, i) => i % 4 === 2 && set.has('kick'))) {
    return match('pop-sync', first, '底鼓落在后半拍。练习把这些脚点固定在第 2、4 拍的「和」。');
  }
  const same = beats.length === 4 && first.bar.slots.length === 4 && !first.bar.leading &&
    start <= first.bar.start && end >= first.bar.end && beats.every(beat => beat.bar === first.bar) && first.bar.timeSignature === '4/4' &&
    slots.every((set, i) => set.size === (i % 2 ? 0 : i % 4 ? 1 : 2) &&
      (i % 2 || set.has('hihat')) && (i % 4 || set.has(i % 8 ? 'snare' : 'kick')));
  return match('pop-eighth', first, same ? '这一小节的鼓件和落点与基本功一致。' :
    '用四拍作对照。先把踩镲固定成一拍两下，底鼓在 1、3，军鼓在 2、4。', same);
}

// A separate, short-lived practice voice. Cancelling even while resume() is pending
// must not let a browser permission response restart a drill over the song.
function createDrillPreview(paint, failure) {
  let context, sound, output, timer;
  let token = 0;
  const voices = new Set();

  function stop() {
    token++;
    clearInterval(timer);
    timer = undefined;
    for (const voice of voices) {
      voice.stop();
      voice.disconnect();
    }
    voices.clear();
  }

  function close() {
    stop();
    if (context && context.state !== 'closed') context.close().catch(() => {});
    context = sound = output = null;
  }

  function hit(id, when) {
    const voice = context.createBufferSource();
    voice.buffer = sound(id);
    voice.connect(output);
    voices.add(voice);
    voice.onended = () => { voice.disconnect(); voices.delete(voice); };
    voice.start(when);
  }

  async function start({part, steps, subdivision, bpm}) {
    stop();
    const request = token;
    try {
      if (!context) {
        context = new (window.AudioContext || window.webkitAudioContext)({latencyHint:'interactive'});
        sound = createDrumSounds(context);
        output = context.createGain();
        output.gain.value = .47;
        output.connect(context.destination);
      }
      await context.resume();
      if (request !== token) return;
      if (context.state !== 'running') throw new Error();
      if (part) return hit(part, context.currentTime);
      const lead = 2 * subdivision;
      const interval = 60 / bpm / subdivision;
      const anchor = context.currentTime + .045;
      let next = -lead;
      let previous;
      function tick() {
        const now = context.currentTime;
        const value = Math.max(0, (now - anchor) / interval) - lead;
        const current = Math.floor(value);
        if (previous !== current) {
          paint(current, subdivision);
          previous = current;
        }
        next = Math.max(next, Math.ceil(value - .025 / interval));
        for (; next <= value + .1 / interval; next++) {
          const when = Math.max(now, anchor + (next + lead) * interval);
          if (next < 0) {
            if (!(next % subdivision)) hit('rim', when);
          } else {
            for (const {id} of steps[next % steps.length].actions) hit(id, when);
          }
        }
      }
      tick();
      timer = setInterval(tick, 18);
    } catch {
      if (request === token) { close(); failure(); }
    }
  }
  return {stop, close, start};
}

function createDrillBridge({pause, range}) {
  const panel = document.getElementById('bridge-panel');
  const dialog = document.createElement('dialog');
  const find = id => document.getElementById('bridge-' + id);
  const preview = createDrillPreview(paint, () => {
    reset();
    find('status').textContent = '音频未开启，请检查浏览器权限后再试。';
  });
  let suggestion, steps, lastBar;
  let playing = false;

  function refresh() {
    if (panel.hidden || dialog.open || !bars.length) return;
    lastBar = bars[locate(timeNow())[0]];
    suggestion = recommendDrill(bars, range() ?? lastBar);
    find('open').disabled = !suggestion;
    if (!suggestion) {
      find('tag').textContent = '';
      delete find('open').dataset.drill;
      find('label').textContent = '选段没有可用拍位';
      find('reason').textContent = '请换一段再试。';
      return;
    }
    const {exercise, reason, place, same} = suggestion;
    find('label').textContent = exercise.name;
    find('reason').textContent = reason;
    find('tag').textContent = place + (same ? ' · 同一动作' : ' · 近似练法');
    find('open').dataset.drill = exercise.id;
  }

  function paint(cursor, subdivision) {
    const index = cursor < 0 ? -1 : cursor % steps.length;
    for (const [i, step] of steps.entries()) step.node.classList.toggle('active', i === index);
    const status = find('status');
    if (index < 0) status.textContent = '预备 ' + Math.ceil(-cursor / subdivision);
    else {
      const grid = find('grid');
      const step = steps[index].node;
      if (step.offsetTop < grid.scrollTop || step.offsetTop + step.offsetHeight > grid.scrollTop + grid.clientHeight) {
        grid.scrollTop = step.offsetTop;
      }
      const round = Math.floor(cursor / steps.length) + 1;
      const text = `第 ${round} 轮 · 第 ${steps[index].bar} 小节`;
      if (status.textContent !== text) status.textContent = text;
    }
  }

  function reset() {
    playing = false;
    preview.stop();
    for (const step of steps || []) step.node.classList.remove('active');
    find('play').textContent = '跟练循环';
    find('play').setAttribute('aria-pressed','false');
    find('status').textContent = '预备 2 拍后循环';
  }

  function toggle() {
    if (playing) return reset();
    playing = true;
    find('play').textContent = '停止循环';
    find('play').setAttribute('aria-pressed','true');
    preview.start({steps, subdivision:suggestion.exercise.subdivisions, bpm:find('tempo').valueAsNumber});
  }

  function renderSteps() {
    reset();
    const {exercise} = suggestion;
    const n = exercise.subdivisions;
    const short = exercise.group === 'fill' && !find('full').checked;
    const from = short ? 3 * n : 0;
    const until = short ? 5 * n : exercise.bars * 4 * n;
    const grid = find('grid');
    grid.replaceChildren();
    grid.classList.toggle('compact', until - from > 4);
    const parts = new Set();
    steps = [];
    for (let i = from; i < until; i++) {
      const bar = Math.floor(i / (4 * n)) + 1;
      const beat = Math.floor(i / n) % 4 + 1;
      const sub = i % n;
      const node = document.createElement('div');
      node.className = 'bridge-step';
      if (i === 4 * n) node.classList.add('landing');
      const count = document.createElement('b');
      count.textContent = sub ? (n === 2 ? '和' : ['', 'e', '和', 'a'][sub]) : String(beat);
      node.append(count);
      const actions = drillActions(exercise, i);
      for (const {id, limb, side} of actions) {
        parts.add(id);
        const move = document.createElement('span');
        move.dataset.limb = limb;
        const glyph = document.createElement('strong');
        glyph.textContent = limb;
        glyph.setAttribute('aria-hidden','true');
        move.append(glyph, side + DRILL_PARTS[id]);
        node.append(move);
      }
      if (!actions.length) node.append('休止');
      steps.push({actions, node, bar});
      grid.append(node);
    }
    const listen = find('listen');
    listen.replaceChildren();
    for (const part of parts) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.listen = part;
      button.setAttribute('aria-label','试听' + DRILL_PARTS[part]);
      button.textContent = DRILL_PARTS[part];
      button.onclick = () => {
        reset();
        find('status').textContent = '试听 · ' + DRILL_PARTS[part];
        preview.start({part});
      };
      listen.append(button);
    }
  }

  function open() {
    pause();
    refresh();
    if (!suggestion) return;
    const {exercise, reason, place, seconds} = suggestion;
    dialog.dataset.drill = exercise.id;
    find('title').textContent = exercise.name;
    find('back').textContent = '返回时停在 ' + timeNow().toFixed(2) + ' 秒';
    find('source').textContent = '基本功  /  ' + place;
    find('tip').textContent = reason;
    find('full').checked = false;
    find('expand').hidden = exercise.group !== 'fill';
    find('tempo').value = Math.round(60 / seconds * Number(speed.value));
    syncBpm();
    renderSteps();
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  function syncBpm() {
    find('bpm').textContent = find('tempo').value + ' BPM';
    if (playing) reset();
  }

  function leave() {
    reset();
    preview.close();
    dialog.close();
  }

  function init() {
    panel.innerHTML = `
      <div>
        <small id="bridge-tag"></small>
        <h3 id="bridge-label"></h3>
        <p id="bridge-reason"></p>
      </div>
      <button id="bridge-open" type="button" aria-haspopup="dialog">练这个动作 <span aria-hidden="true">↗</span></button>`;
    dialog.id = 'bridge-dialog';
    dialog.setAttribute('aria-labelledby','bridge-title');
    dialog.innerHTML = `
      <div class="bridge-top">
        <span id="bridge-source"></span>
        <button type="button" id="bridge-close">← 回到原曲</button>
      </div>
      <h2 id="bridge-title"></h2>
      <p id="bridge-tip"></p>
      <div class="bridge-set">
        <span>建议手脚 · 按行读</span>
        <label id="bridge-expand"><input type="checkbox" id="bridge-full">练完整两小节</label>
      </div>
      <div id="bridge-grid"></div>
      <div class="bridge-samples"><span>听单鼓</span><div id="bridge-listen"></div></div>
      <div class="bridge-controls">
        <button type="button" id="bridge-play" autofocus>跟练循环</button>
        <label for="bridge-tempo" id="bridge-bpm"></label>
        <input type="range" id="bridge-tempo" aria-label="练习速度 BPM" min="40" max="200" step="1">
      </div>
      <div class="bridge-bottom">
        <span id="bridge-status" role="status"></span>
        <span id="bridge-back"></span>
      </div>`;
    document.body.append(dialog);
    find('open').onclick = open;
    find('close').onclick = leave;
    find('full').onchange = renderSteps;
    find('play').onclick = toggle;
    find('tempo').oninput = syncBpm;
    dialog.oncancel = e => { e.preventDefault(); leave(); };
    dialog.onkeydown = e => {
      e.stopPropagation();
      if (e.key === ' ' && !e.repeat && !e.target.closest('button,input')) {
        e.preventDefault();
        toggle();
      }
    };
    audio.addEventListener('timeupdate', () => {
      if (!panel.hidden && !dialog.open && !range() && bars[locate(timeNow())[0]] !== lastBar) refresh();
    });
    window.addEventListener('pagehide', () => { if (dialog.open) leave(); });
  }

  return {init, refresh};
}
