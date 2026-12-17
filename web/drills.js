'use strict';

(() => {
  const storageKey = 'local-drum-practice/drills-v1';
  const drumNames = DRILL_PARTS;
  const exercises = DRILL_LIBRARY;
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
  const focusFor = value => DRILL_FOCUS.find(([id]) => value === id);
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
    const slotWidth = exercise.technique ? (hasDoubleGrace ? 3 : 2.25) : 1.6;
    const minWidth = measureSteps() * slotWidth + 4.75;
    // Only lay two bars side by side when their columns stay readable.
    score.style.setProperty('--bar-width', `${Math.max(19, minWidth)}rem`);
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
        button.textContent = drillCount(exercise, step);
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
      table.style.minWidth = `${minWidth}rem`;
      scroll.append(table);
      fragment.append(scroll);
    }
    score.classList.toggle('drill-short', exercise.bars === 1 && instruments.length === 1);
    score.classList.toggle('drill-single', !exercise.technique && exercise.bars === 1 && instruments.length === 1);
    score.replaceChildren(fragment);
    syncMute();
  }

  function swapHand(value) { return value === 'R' ? 'L' : 'R'; }

  function renderMotion() {
    const actions = drillActions(exercise, position, exercise.hands ? hand.value : 'R');
    const guide = get('limbs');
    guide.replaceChildren();
    const preparing = status.dataset.phase === 'count-in';
    get('say').textContent = preparing ? status.dataset.count : drillCount(exercise, position);
    if (preparing) {
      guide.textContent = '听预备拍';
      return;
    }
    if (!actions.length) guide.textContent = '休止 · 继续数拍';
    for (const {id, limb, side} of actions) {
      const group = document.createElement('span');
      const mark = document.createElement('strong');
      mark.textContent = limb;
      mark.dataset.limb = limb;
      group.append(mark, side + (id === 'pedal' ? '镲' : drumNames[id]));
      guide.append(group);
    }
  }

  function renderSamples() {
    const buttons = Object.keys(exercise.drums).map(id => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '试听' + drumNames[id];
      button.onclick = async () => {
        if (session) togglePlayback();
        const request = ++startRequest;
        starting = false;
        stop();
        showMessage();
        try {
          await enableAudio();
          if (request !== startRequest) return;
          const voice = context.createBufferSource();
          voice.buffer = getSound(id);
          const level = context.createGain();
          level.gain.value = .45;
          voice.connect(level);
          level.connect(context.destination);
          schedule(voice, context.currentTime, level);
        } catch {
          if (request === startRequest) showMessage('无法试听，请检查浏览器音频设置后重试。');
        }
      };
      return button;
    });
    get('listen').replaceChildren(...buttons);
  }

  function revealBar(viewport) {
    const grid = get('score').getBoundingClientRect();
    const controls = document.querySelector('.drill-controls').getBoundingClientRect();
    const bottom = Math.min(innerHeight, controls.top) - 10;
    // Only follow while the score is in view. Let someone browsing the index
    // or reading the notes on a phone scroll away without forcing them back.
    if (grid.bottom <= 0 || grid.top > bottom) return;
    const bar = viewport.getBoundingClientRect();
    if (bar.top >= 0 && bar.bottom <= bottom) return;
    const target = grid.height < bottom ? grid : bar;
    window.scrollBy(0, target.top - Math.max(0, (bottom - target.height) / 2));
  }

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
    renderMotion();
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
      const previous = active[0]?.closest('.drill-bar-scroll');
      active.forEach(cell => cell.classList.remove('is-current'));
      active = next;
      active.forEach(cell => cell.classList.add('is-current'));
      if (phase !== 'count-in') {
        const cursor = active[0];
        const viewport = cursor.closest('.drill-bar-scroll');
        if (phase === 'playing' && viewport !== previous) revealBar(viewport);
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
    get('name').textContent = exercise.name;
    if (exercise.number) get('category').textContent += ' · PAS ' + exercise.number;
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
    renderSamples();
    show(resumePhase);
    const selected = list.querySelector('[aria-pressed=true]');
    if (selected) {
      const top = selected.offsetTop;
      if (top < list.scrollTop || top + selected.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - selected.offsetHeight * Math.floor(list.clientHeight / selected.offsetHeight / 2);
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
    if (!session) {
      ++startRequest;
      starting = false;
      stop();
    }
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

  async function enableAudio() {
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
    if (context.state !== 'running') throw new Error('浏览器音频未开启。');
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
      await enableAudio();
      if (request !== startRequest) return;
      stop();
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
    // A focused practice set follows its own matches. The default course continues
    // from the first five exercises to grooves, fills and the numbered rudiments.
    const focused = search.value.trim() || focusFor(filter.value);
    browsable = focused && searchMatches.includes(exercise) ? searchMatches : exercises;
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
    }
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
    const query = search.value.normalize('NFKC').trim().toLowerCase();
    const term = query.replace(/^pas\s*#?\s*/i, '');
    const focus = focusFor(filter.value);
    searchMatches = exercises.filter(item => {
      if (query === 'pas') return item.number != null;
      if (term) {
        if (/^#?\d+$/.test(term)) return item.number === Number(term.replace('#', ''));
        const words = [item.name, item.english, groupNames.get(item.group), item.meter ?? '4/4',
          item.read, item.goal, ...Object.keys(item.drums).map(id => drumNames[id]),
          ...DRILL_FOCUS.filter(([, , , match]) => match(item)).flatMap(([, title, tags]) => [title, tags])];
        const corpus = words.join(' ').toLowerCase();
        return term.split(/\s+/).every(word => corpus.includes(word));
      }
      return focus ? focus[3](item) : filter.value === 'all' || item.group === filter.value;
    });
    get('results').textContent = searchMatches.length ? `${query ? '匹配 ' : ''}${searchMatches.length} 条` : '无匹配';
    get('empty').hidden = !!searchMatches.length;
    list.replaceChildren(...searchMatches.map(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.drill = item.id;
      button.setAttribute('aria-pressed', String(item === exercise));
      const number = document.createElement('span');
      number.className = 'drill-number';
      number.textContent = String(exercises.indexOf(item) + 1).padStart(2, '0');
      const name = document.createElement('span');
      name.textContent = item.name;
      const sub = document.createElement('small');
      sub.textContent = item.number ? `PAS ${item.number} · ${item.english}` : item.english || `${item.bars} 小节 · 每拍 ${item.subdivisions} 格`;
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
  for (const [label, choices] of [['按练习问题', DRILL_FOCUS], ['按类别', DRILL_GROUPS]]) {
    const group = document.createElement('optgroup');
    group.label = label;
    group.append(...choices.map(([id, title]) => new Option(title, id)));
    filter.append(group);
  }
  filter.prepend(new Option('全部练习', 'all'));
  filter.value = 'intro';
  filter.addEventListener('change', () => { search.value = ''; renderList(); persist(); });
  search.addEventListener('input', () => {
    if (search.value.trim()) filter.value = 'all';
    renderList();
  });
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

  picker.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !search.value) {
      event.preventDefault();
      focusExercise();
    }
  });
  play.addEventListener('click', togglePlayback);
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || event.key !== ' ' || event.target.closest('button, input, select, a, summary, [contenteditable]')) return;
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
      resumePhase = 'paused';
      show(resumePhase);
    }
    stop();
    ++startRequest;
    starting = false;
    persist();
  });

  const songLink = document.getElementById('drill-song-link');
  const song = songLink && new URL(songLink.href).searchParams.get('song');
  if (song && songLink) {
    try {
      if (sessionStorage.getItem(ProgressKeys.monitor(song))) songLink.hash = 'resume-practice';
    } catch { /* No session storage. Keep the direct link to the song. */ }
  }
  restore();
  setBpm(bpm);
  renderList();
  renderExercise();
})();
