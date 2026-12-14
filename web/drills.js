'use strict';

(() => {
  const storageKey = 'local-drum-practice/drills-v1';
  const drumNames = {hihat: '踩镲', snare: '军鼓', kick: '底鼓', tom: '通鼓', cymbal: '叮叮镲', rim: '军鼓边击', pedal: '脚踩镲'};
  const introExercises = [
    {
      id: 'quarter', name: '一拍一下', subdivisions: 1, bars: 1, drums: {snare: [0, 1, 2, 3]},
      read: '数「一、二、三、四」，每个数字敲一次军鼓。',
      goal: '循环三轮，每一下都和节拍器对齐。',
    },
    {
      id: 'eighth', name: '一拍两下', subdivisions: 2, bars: 1, drums: {snare: [0, 1, 2, 3, 4, 5, 6, 7]},
      read: '数「一和、二和、三和、四和」，数字和「和」各敲一下。',
      goal: '两下之间的距离听起来一样，循环处也保持均匀。',
    },
    {
      id: 'rests', name: '有停顿也继续数', subdivisions: 1, bars: 2, drums: {snare: [0, 1, 3, 4, 6]},
      read: '照常数「一、二、三、四」。碰到空格只数拍，看到 ● 再打。',
      goal: '休止后在正确的一拍回来，连续三轮。',
    },
    {
      id: 'alternating', name: '左右手交替', subdivisions: 2, bars: 1,
      drums: {snare: [0, 1, 2, 3, 4, 5, 6, 7]}, hands: true,
      read: 'R 是右手，L 是左手。用两只手交替打同一个鼓。',
      goal: '声音和间隔均匀后，换另一只手起手，再练三轮。',
    },
    {
      id: 'groove', name: '四拍基本节奏', subdivisions: 2, bars: 2,
      drums: {hihat: [0, 2, 4, 6, 8, 9, 10, 11, 12, 13, 14, 15], snare: [2, 6, 10, 14], kick: [0, 4, 8, 12]},
      read: '底鼓在一、三，军鼓在二、四。踩镲第一小节一拍一下，第二小节一拍两下。',
      goal: '加快踩镲时，军鼓和底鼓还能照原来的位置落下。',
    },
  ];
  const exercises = [...introExercises.map(item => ({...item, group: 'intro'})), ...DRILL_LIBRARY];
  const get = id => document.getElementById(`drill-${id}`);
  const list = get('list');
  const filter = get('filter');
  const search = get('search');
  const play = get('play');
  const bpmInput = get('bpm');
  const loop = get('loop');
  const metronome = get('metronome');
  const demo = get('demo');
  const status = get('status');
  const seek = get('position');
  const hand = get('hand');
  const picker = get('picker');
  const workspace = document.querySelector('.drill-workspace');
  const narrow = window.matchMedia('(max-width: 800px)');
  const prev = get('prev');
  const next = get('next');
  const lights = get('lights');
  const groupNames = new Map(DRILL_GROUPS);
  const playLabel = play.querySelector('span');
  const muted = new Set();
  const instrumentLevels = new Map();

  let exercise = exercises[0];
  let bpm = 60;
  let position = 0;
  let resumePhase = 'ready';
  let cells = [];
  let active = [];
  let context;
  let getSound;
  let channels;
  let voices = new Set();
  let session;
  let startRequest = 0;
  let starting = false;
  let timer;
  let lastSave = -Infinity;
  let currentFrame = '';
  let round = 1;
  let browsable = [];
  let searchMatches = [];

  const beats = () => exercise.beats ?? 4;
  const measureSteps = () => beats() * exercise.subdivisions;
  const totalSteps = () => measureSteps() * exercise.bars;
  const stepSeconds = () => 60 / bpm / exercise.subdivisions;

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        id: exercise.id, bpm, position, loop: loop.checked, metronome: metronome.checked,
        demo: demo.checked, hand: hand.value, group: filter.value,
      }));
    } catch { /* Local playback still works when browser storage is unavailable. */ }
  }

  function restore() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { return; }
    if (!saved) return;
    exercise = exercises.find(item => item.id === saved.id) ?? exercise;
    if (Number.isInteger(saved.bpm) && saved.bpm >= 40 && saved.bpm <= 200) bpm = saved.bpm;
    if (Number.isInteger(saved.position) && saved.position >= 0 && saved.position < totalSteps()) position = saved.position;
    for (const [field, element] of Object.entries({loop, metronome, demo})) {
      if (typeof saved[field] === 'boolean') element.checked = saved[field];
    }
    if (saved.hand === 'L') hand.value = 'L';
    if (Array.from(filter.options).some(option => option.value === saved.group)) filter.value = saved.group;
    else filter.value = exercise.group;
    if (position) resumePhase = 'paused';
  }

  function showMessage(text = '') {
    const message = get('message');
    message.hidden = !text;
    message.textContent = text;
  }

  // Muting uses a bus per drum so it also silences already scheduled hits without restarting the loop.
  function syncMute() {
    const score = get('score');
    score.querySelectorAll('.drill-mute').forEach(button => {
      const row = button.closest('tr');
      const id = row.dataset.instrument;
      const off = muted.has(id);
      row.classList.toggle('is-muted', off);
      button.setAttribute('aria-pressed', String(off));
      button.title = off ? `${drumNames[id]}已静音，点击恢复` : `点击静音${drumNames[id]}`;
    });
    for (const [id, bus] of instrumentLevels) {
      bus.gain.setTargetAtTime(muted.has(id) ? 0 : 1, context.currentTime, .005);
    }
    const reset = get('unmute');
    reset.hidden = !muted.size;
    reset.textContent = `${muted.size} 件已静音 · 全部恢复`;
    get('mute-hint').hidden = muted.size > 0 || Object.keys(exercise.drums).length === 1;
  }

  function muteButton(id) {
    const button = get('mute-template').content.firstElementChild.cloneNode(true);
    button.append(drumNames[id]);
    button.setAttribute('aria-label', `静音${drumNames[id]}`);
    button.addEventListener('click', () => {
      if (muted.has(id)) muted.delete(id);
      else muted.add(id);
      syncMute();
    });
    return button;
  }

  function renderGrid() {
    const score = get('score');
    const fragment = document.createDocumentFragment();
    cells = Array.from({length: totalSteps()}, () => []);
    active = [];
    currentFrame = '';
    const instruments = Object.keys(exercise.drums);
    const hasDoubleGrace = Object.values(exercise.technique ?? {}).some(hit => hit.grace.length > 1);
    const slotWidth = exercise.technique ? (hasDoubleGrace ? 36 : 29) : 21;
    const minWidth = measureSteps() * slotWidth + 64;
    // Only lay two bars side by side when their columns stay readable.
    score.style.setProperty('--bar-width', `${Math.max(338, minWidth + 38)}px`);
    score.classList.toggle('drill-pair', exercise.bars === 2);
    for (let bar = 0; bar < exercise.bars; bar++) {
      const table = document.createElement('table');
      table.className = 'drill-bar';
      const caption = table.createCaption();
      caption.textContent = `第 ${bar + 1} 小节`;
      if (!bar) {
        const hint = document.createElement('span');
        hint.textContent = exercise.hands ? '点击拍位定位' : '● 击打　空格休止';
        caption.append(hint);
      }
      const head = table.createTHead().insertRow();
      const drum = document.createElement('th');
      drum.scope = 'col';
      drum.textContent = '鼓件';
      head.append(drum);
      for (let index = 0; index < measureSteps(); index++) {
        const step = bar * measureSteps() + index;
        const th = document.createElement('th');
        th.scope = 'col';
        const button = document.createElement('button');
        const part = index % exercise.subdivisions;
        const onBeat = part === 0;
        const beat = Math.floor(index / exercise.subdivisions) + 1;
        button.type = 'button';
        button.dataset.step = step;
        button.textContent = exercise.meter === '6/8' ? index + 1 :
          onBeat ? beat : exercise.subdivisions === 2 ? '和' : '·';
        button.setAttribute('aria-label', `跳到第 ${bar + 1} 小节第 ${beat} 拍第 ${part + 1} 格`);
        th.classList.toggle('drill-beat-edge', onBeat);
        button.addEventListener('click', () => seekTo(step));
        th.append(button);
        head.append(th);
        cells[step].push(button);
      }
      const body = table.createTBody();
      for (const [id, events] of Object.entries(exercise.drums)) {
        const row = body.insertRow();
        row.dataset.instrument = id;
        const label = document.createElement('th');
        label.scope = 'row';
        if (instruments.length > 1) label.append(muteButton(id));
        else label.textContent = drumNames[id];
        row.append(label);
        for (let index = 0; index < measureSteps(); index++) {
          const step = bar * measureSteps() + index;
          const cell = row.insertCell();
          cell.classList.toggle('drill-beat-edge', index % exercise.subdivisions === 0);
          cell.addEventListener('click', () => seekTo(step));
          if (events.includes(step)) {
            cell.classList.add('is-hit');
            const technique = exercise.technique?.[step];
            if (technique) {
              const labelHand = hand.value === 'L' ? swapHand(technique.hand) : technique.hand;
              const grace = hand.value === 'L' ? [...technique.grace].map(swapHand).join('') : technique.grace;
              cell.textContent = `${grace.toLowerCase()}${labelHand}${technique.accent ? '>' : technique.buzz ? '≋' : ''}`;
              cell.setAttribute('aria-label', `${grace ? `前置轻击 ${grace}，` : ''}${labelHand}${technique.accent ? ' 重音' : technique.buzz ? ' 多次反弹' : ''}`);
            } else if (exercise.hands) cell.textContent = step % 2 === 0 ? hand.value : swapHand(hand.value);
            else {
              cell.textContent = '●';
              cell.setAttribute('aria-label', '击打');
            }
          } else cell.setAttribute('aria-label', '休止');
          cells[step].push(cell);
        }
      }
      const scroll = document.createElement('div');
      scroll.className = 'drill-bar-scroll';
      table.style.minWidth = `${minWidth}px`;
      scroll.append(table);
      fragment.append(scroll);
    }
    score.classList.toggle('drill-short', exercise.bars === 1 && instruments.length === 1);
    score.classList.toggle('drill-dense', exercise.bars > 1);
    score.replaceChildren(fragment);
    syncMute();
  }

  function swapHand(value) { return value === 'R' ? 'L' : 'R'; }

  function show(phase, count = 0) {
    const frame = [phase, position, count, round].join('/');
    if (frame === currentFrame) return;
    currentFrame = frame;
    const playing = phase === 'playing' || phase === 'count-in';
    const beat = Math.floor(position % measureSteps() / exercise.subdivisions) + 1;
    const beatLabel = exercise.meter === '6/8' ? '大拍' : '拍';
    const stepText = `第 ${Math.floor(position / measureSteps()) + 1} 小节 · 第 ${beat} ${beatLabel}`;
    const text = {
      ready: `预备 ${beats()} ${beatLabel}后开始`, paused: `暂停 · ${Math.floor(position / measureSteps()) + 1} 小节 ${beat} ${beatLabel}`, ended: '本轮结束',
      'count-in': `预备 ${count} / ${beats()}`, playing: stepText,
    }[phase];
    status.dataset.phase = phase;
    if (count) status.dataset.count = count;
    else delete status.dataset.count;
    if (status.textContent !== text) status.textContent = text;
    playLabel.textContent = playing ? '暂停' : '播放';
    play.classList.toggle('is-playing', playing);
    get('rewind').disabled = phase === 'count-in';
    get('round').hidden = !loop.checked || phase === 'ready';
    get('round').textContent = `第 ${round} 轮`;
    for (const [index, lamp] of [...lights.children].entries()) {
      lamp.classList.toggle('is-lit', playing && (count || beat) === index + 1);
    }
    seek.value = position;
    seek.style.setProperty('--progress', `${100 * position / Math.max(1, totalSteps() - 1)}%`);
    seek.setAttribute('aria-valuetext', stepText);
    seek.disabled = phase === 'count-in';
    const next = phase === 'count-in' ? [] : cells[position];
    if (active !== next) {
      active.forEach(cell => cell.classList.remove('is-current'));
      active = next;
      active.forEach(cell => cell.classList.add('is-current'));
      if (phase !== 'count-in') {
        const cursor = active[0];
        const viewport = cursor.closest('.drill-bar-scroll');
        if (viewport.scrollWidth > viewport.clientWidth) {
          const bounds = viewport.getBoundingClientRect();
          const beatBounds = cursor.getBoundingClientRect();
          const left = bounds.left + viewport.querySelector('th').offsetWidth;
          if (beatBounds.left < left || beatBounds.right > bounds.right) {
            viewport.scrollLeft += beatBounds.left - left - 2;
          }
        }
      }
    }
  }

  function renderGoal() {
    // A left-hand lead mirrors directional cues as well as the notes.
    get('goal').textContent = exercise.hands && hand.value === 'L'
      ? exercise.goal.replace(/左右|左|右/g, side => ({左: '右', 右: '左', 左右: '左右'})[side])
      : exercise.goal;
  }

  function renderExercise() {
    const group = exercises.filter(item => item.group === exercise.group);
    get('category').textContent = groupNames.get(exercise.group);
    get('index').textContent = `${group.indexOf(exercise) + 1} / ${group.length}`;
    get('name').textContent = exercise.number ? `PAS ${exercise.number} · ${exercise.name}` : exercise.name;
    document.title = `${exercise.name} · Beatroom`;
    lights.replaceChildren(...Array.from({length: beats()}, () => document.createElement('i')));
    get('count').textContent = `${exercise.meter ?? '4/4'} 拍 · ${exercise.bars} 小节${exercise.english ? ` · ${exercise.english}` : ''}`;
    get('read').textContent = exercise.read;
    renderGoal();
    get('hand-label').hidden = !exercise.hands;
    get('technique').hidden = !exercise.technique;
    seek.max = totalSteps() - 1;
    for (const option of list.children) {
      option.setAttribute('aria-pressed', String(option.dataset.drill === exercise.id));
    }
    updateBrowse();
    renderGrid();
    show(resumePhase);
    const selected = list.querySelector('[aria-pressed=true]');
    if (selected) {
      const top = selected.offsetTop;
      if (top < list.scrollTop || top + selected.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - (list.clientHeight - selected.offsetHeight) / 2;
      }
    }
  }

  function clickSound(frequency, time, output) {
    const voice = context.createOscillator();
    voice.frequency.value = frequency;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.26, time);
    envelope.gain.exponentialRampToValueAtTime(.002, time + .045);
    voice.connect(envelope);
    envelope.connect(output);
    schedule(voice, time, envelope);
    voice.stop(time + .05);
  }

  function schedule(voice, time, envelope) {
    voices.add(voice);
    voice.onended = () => {
      voices.delete(voice);
      voice.disconnect();
      envelope?.disconnect();
    };
    voice.start(time);
  }

  function setLevels() {
    if (!channels) return;
    channels.click.gain.setTargetAtTime(metronome.checked ? .5 : 0, context.currentTime, .008);
    channels.demo.gain.setTargetAtTime(demo.checked ? .42 : 0, context.currentTime, .008);
  }

  function drumSound(id, time, gain = 1) {
    const voice = context.createBufferSource();
    voice.buffer = getSound(id);
    const output = context.createGain();
    output.gain.value = gain;
    voice.connect(output);
    if (!instrumentLevels.has(id)) {
      const bus = context.createGain();
      bus.gain.value = muted.has(id) ? 0 : 1;
      bus.connect(channels.demo);
      instrumentLevels.set(id, bus);
    }
    output.connect(instrumentLevels.get(id));
    schedule(voice, time, output);
  }

  function stepSound(step, time, stepDuration) {
    if (step % exercise.subdivisions === 0) {
      clickSound(step % measureSteps() === 0 ? 1080 : 760, time, step < 0 ? channels.prep : channels.click);
    }
    if (step < 0) return;
    for (const [id, steps] of Object.entries(exercise.drums)) {
      if (!steps.includes(step)) continue;
      const technique = exercise.technique?.[step];
      const gap = Math.min(.027, stepDuration * .22);
      for (let i = technique?.grace.length ?? 0; i > 0; i--) {
        drumSound(id, Math.max(context.currentTime, time - i * gap), .25);
      }
      drumSound(id, time, technique?.accent ? 1.15 : technique ? .69 : 1);
      if (technique?.buzz) {
        drumSound(id, time + gap, .48);
        drumSound(id, time + gap * 1.75, .26);
        drumSound(id, time + gap * 2.35, .17);
      }
    }
  }

  function currentStep() {
    return session.from + Math.max(0, (context.currentTime - session.anchor) / session.stepDuration);
  }

  function mapStep(step) {
    if (step < session.lead) return step - session.lead;
    return (step - session.lead + session.offset) % totalSteps();
  }

  function stop() {
    clearInterval(timer);
    timer = undefined;
    for (const voice of voices) {
      voice.stop();
      voice.disconnect();
    }
    voices = new Set();
    session = null;
  }

  function tick() {
    if (!session) return;
    const time = context.currentTime;
    const step = currentStep();
    if (step >= session.end) {
      position = totalSteps() - 1;
      resumePhase = 'ended';
      stop();
      show('ended');
      persist();
      return;
    }
    const current = mapStep(Math.floor(step + 1e-8));
    round = 1 + Math.floor((Math.max(0, step - session.lead) + session.offset) / totalSteps());
    if (current < 0) show('count-in', Math.floor((current + measureSteps()) / exercise.subdivisions) + 1);
    else {
      position = current;
      show('playing');
      if (time - lastSave > 1) { persist(); lastSave = time; }
    }

    // Audio clock scheduling keeps playback and the grid on the same beat even if a UI frame is late.
    session.cursor = Math.max(session.cursor, Math.ceil(step - .025 / session.stepDuration));
    while (session.cursor < session.end) {
      const when = session.anchor + (session.cursor - session.from) * session.stepDuration;
      if (when > time + .11) break;
      stepSound(mapStep(session.cursor), Math.max(time, when), session.stepDuration);
      session.cursor++;
    }
  }

  function start(offset, lead, {from = 0, end, delay = .035} = {}) {
    const stepDuration = stepSeconds();
    const anchor = context.currentTime + delay;
    session = {
      offset, lead, anchor, from, stepDuration,
      cursor: Math.ceil(from - 1e-8), end: end ?? (loop.checked ? Infinity : lead + totalSteps() - offset),
    };
    tick();
    if (session) timer = setInterval(tick, 18);
  }

  function continueWith(updatedEnd) {
    if (!session) return;
    const from = currentStep();
    const {offset, lead, end} = session;
    stop();
    start(offset, lead, {from, end: updatedEnd ?? end, delay: 0});
  }

  function seekTo(value) {
    if (session && currentStep() < session.lead) return;
    position = value;
    round = 1;
    if (session) {
      stop();
      start(position, 0);
    } else {
      resumePhase = 'paused';
      show(resumePhase);
    }
    persist();
  }

  async function togglePlayback() {
    if (session) {
      const step = mapStep(Math.floor(currentStep()));
      if (step >= 0) position = step;
      resumePhase = 'paused';
      stop();
      show(resumePhase);
      persist();
      return;
    }
    if (starting) { ++startRequest; starting = false; return; }
    const request = ++startRequest;
    starting = true;
    showMessage();
    try {
      if (!context) {
        context = new (window.AudioContext || window.webkitAudioContext)({latencyHint: 'interactive'});
        getSound = createDrumSounds(context);
        channels = Object.fromEntries(['prep', 'click', 'demo'].map(name => {
          const channel = context.createGain();
          channel.gain.value = .5;
          channel.connect(context.destination);
          return [name, channel];
        }));
      }
      await context.resume();
      if (request !== startRequest) return;
      if (context.state !== 'running') throw new Error('浏览器音频未开启。');
      for (const id of Object.keys(exercise.drums)) getSound(id);
      setLevels();
      if (resumePhase === 'ended') position = 0;
      start(position, measureSteps());
    } catch {
      if (request === startRequest) showMessage('无法开启示范音频。请检查浏览器音频设置后重试。');
    } finally {
      if (request === startRequest) starting = false;
    }
  }

  function updateBrowse() {
    // Following the course moves from the first five exercises to grooves and fills.
    // A text search narrows these arrows to the matching examples.
    browsable = search.value.trim() && searchMatches.includes(exercise) ? searchMatches : exercises;
    const index = browsable.indexOf(exercise);
    prev.disabled = index === 0;
    next.disabled = index === browsable.length - 1;
    prev.title = prev.disabled ? '已是第一条' : `上一条 · ${browsable[index - 1].name}`;
    next.title = next.disabled ? '已是最后一条' : `下一条 · ${browsable[index + 1].name}`;
  }

  function focusExercise() {
    get('name').focus({preventScroll: true});
    workspace.scrollIntoView({block: 'start'});
  }

  function choose(item, fromList = false) {
    if (!item) return;
    if (!fromList && !searchMatches.includes(item)) {
      search.value = '';
      if (filter.value !== 'all') filter.value = item.group;
      renderList();
    } else if (filter.value !== 'all' && search.value.trim()) filter.value = item.group;
    if (item !== exercise) {
      ++startRequest;
      starting = false;
      stop();
      exercise = item;
      muted.clear();
      position = 0;
      round = 1;
      resumePhase = 'ready';
      showMessage();
      renderExercise();
    }
    persist();
    if (narrow.matches && fromList) focusExercise();
  }

  function renderList() {
    const query = search.value.trim().toLowerCase();
    const term = query.replace(/^pas\s*#?\s*/i, '');
    searchMatches = exercises.filter(item => {
      if (query === 'pas') return item.number != null;
      if (term) {
        if (/^#?\d+$/.test(term)) return item.number === Number(term.replace('#', ''));
        return `${item.name} ${item.english ?? ''} ${groupNames.get(item.group)} ${item.meter ?? '4/4'} ${Object.keys(item.drums).map(id => drumNames[id]).join(' ')}`.toLowerCase().includes(term);
      }
      return filter.value === 'all' || item.group === filter.value;
    });
    get('results').textContent = searchMatches.length ? `${query ? '全库匹配 ' : ''}${searchMatches.length} 条` : '没有匹配项';
    get('empty').hidden = !!searchMatches.length;
    list.replaceChildren(...searchMatches.map((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.drill = item.id;
      button.setAttribute('aria-pressed', String(item === exercise));
      const number = document.createElement('span');
      number.className = 'drill-number';
      number.textContent = String(item.number ?? index + 1).padStart(2, '0');
      const name = document.createElement('span');
      name.textContent = item.name;
      const sub = document.createElement('small');
      sub.textContent = item.number ? `PAS · ${item.english}` : item.english || `${item.bars} 小节 · 每拍 ${item.subdivisions} 格`;
      name.append(sub);
      if (item.number) button.setAttribute('aria-label', `PAS ${item.number} ${item.name} ${item.english}`);
      button.append(number, name);
      button.addEventListener('click', () => choose(item, true));
      return button;
    }));
    list.scrollTop = 0;
    updateBrowse();
  }

  get('unmute').addEventListener('click', () => {
    muted.clear();
    syncMute();
  });
  get('total').textContent = `${exercises.length} 条`;
  filter.append(...DRILL_GROUPS.map(([id, name]) => new Option(name, id)), new Option('全部练习', 'all'));
  filter.addEventListener('change', () => { search.value = ''; renderList(); persist(); });
  search.addEventListener('input', renderList);
  get('reset').addEventListener('click', () => {
    search.value = '';
    renderList();
    search.focus();
  });
  prev.addEventListener('click', () => choose(browsable[browsable.indexOf(exercise) - 1]));
  next.addEventListener('click', () => choose(browsable[browsable.indexOf(exercise) + 1]));
  get('choose').addEventListener('click', () => {
    picker.scrollIntoView({block: 'start'});
    filter.focus({preventScroll: true});
  });
  get('close').addEventListener('click', focusExercise);

  function setBpm(value) {
    if (Number.isFinite(value)) bpm = Math.min(200, Math.max(40, Math.round(value)));
    bpmInput.value = bpm;
    get('slower').disabled = bpm <= 40;
    get('faster').disabled = bpm >= 200;
    continueWith();
    persist();
  }

  play.addEventListener('click', togglePlayback);
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || event.key !== ' ' || event.target.closest('button, input, select, a, [contenteditable]')) return;
    event.preventDefault();
    togglePlayback();
  });
  get('rewind').addEventListener('click', () => seekTo(0));
  seek.addEventListener('input', () => seekTo(seek.valueAsNumber));
  get('slower').addEventListener('click', () => setBpm(bpm - 5));
  get('faster').addEventListener('click', () => setBpm(bpm + 5));
  bpmInput.addEventListener('change', () => setBpm(bpmInput.valueAsNumber));
  loop.addEventListener('change', () => {
    currentFrame = '';
    if (!session) show(resumePhase);
    if (session) {
      const step = Math.max(0, currentStep() - session.lead + session.offset);
      const remaining = totalSteps() * (Math.floor(step / totalSteps()) + 1);
      continueWith(loop.checked ? Infinity : session.lead + remaining - session.offset);
    }
    persist();
  });
  for (const audioToggle of [metronome, demo]) {
    audioToggle.addEventListener('change', () => { setLevels(); persist(); });
  }
  hand.addEventListener('change', () => {
    renderGoal();
    renderGrid();
    if (session) tick();
    else show(resumePhase);
    persist();
  });
  window.addEventListener('pagehide', () => {
    if (session) {
      const step = mapStep(Math.floor(currentStep()));
      if (step >= 0) position = step;
      stop();
      resumePhase = 'paused';
      show(resumePhase);
    }
    ++startRequest;
    starting = false;
    persist();
  });

  restore();
  setBpm(bpm);
  renderList();
  renderExercise();
})();
