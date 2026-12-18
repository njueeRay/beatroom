'use strict';

const get = (name) => document.getElementById(name);
const audio = get('audio');
const score = get('score');
const play = get('play');
const seek = get('seek');
const speed = get('speed');
const position = get('position');
const loopStart = get('loop-start');
const loopEnd = get('loop-end');
const loopButton = get('loop-toggle');
const viewButton = get('view-toggle');
const tracks = Array.from(document.querySelectorAll('[data-track]'));
const KIT = [
  { id: 'cymbal', name: '镲', y: 40, cross: true },
  { id: 'hihat', name: '踩镲', y: 45, cross: true },
  { id: 'tom', name: '通鼓', y: 54 },
  { id: 'snare', name: '军鼓', y: 63 },
  { id: 'kick', name: '底鼓', y: 81 },
];
const GRID_KIT = KIT.filter(({ id }) => ['hihat', 'snare', 'kick'].includes(id));
const stickingToggle = get('sticking-toggle');
const showSticking = get('show-sticking');
stickingToggle.hidden = true;
showSticking.closest('label').hidden = true;
get('export-sticking').closest('label').hidden = true;
const GUARD = 0.001;
const query = new URLSearchParams(location.search);
const songQuery = query.has('song') ? `?${new URLSearchParams({song: query.get('song')})}` : '';
const printMode = query.get('print') === '1';
const stemPreferenceKey = ProgressKeys.stems;
let stemStyle = query.get('stems') === 'split' ? 'split' : 'up';
let project;
let paper, engraving, deck;
let bars = [];
let graphics = [];
let track = 'original';
let loop = false;
let exactLoop = null;
let bookmarks = [];
let practiceKey;
let lastPracticeWrite = 0;
let gridView = false;
let currentBar = -1;
let currentBeat = -1;
let transition;
let frame;
let duration = 0;
let autoScroll = true;
const editToggle = get('edit-toggle');
const editPanel = get('edit-panel');
const editBar = get('edit-bar');
const firstBeat = get('edit-first-beat');
const meter = get('edit-meter');
const editStatus = get('edit-status');
const editSave = get('edit-save');
const editDiscard = get('edit-discard');
let savedEdits = null;
let draft;
let dirty = false;
let calibrationPending = false;
let stickingEdit = false;
const hitAnchors = new Map();
let saving = false;
let exportBusy = false;
let annotationEditor;
let audition;
let comparison;
let referencePanel;
let revisions;
let lyricSpans = [];
let annotationNodes = new Map();
let activeLyricIds = [];
const exportButtons = ['midi', 'musicxml', 'pdf'].map((type) => [type, get(`export-${type}`)]);
const exportPrint = get('export-print');
const reviewPanel = get('review-panel');
const regroupLeft = get('regroup-left');
const regroupMode = get('regroup-mode');
const drumOverlay = printMode ? null : createDrumOverlay(audio, {
  loopStart: () => loop ? selectedLoop().start : 0,
  loopEnd: () => loop ? selectedLoop().end : Infinity,
});

const coach = printMode ? null : createPracticeCoach();
const studio = printMode ? null : createStudio();
const rounds = printMode ? null : createRounds();
const workshop = printMode ? null : createWorkshop();
function showingFullScore() {
  return document.body.dataset.tools === 'notation';
}
function visibleKit() {
  if (!coach || showingFullScore()) return KIT;
  return KIT.filter(d => coach.parts.has(d.id));
}
function practiceBar(source, index) {
  if (showingFullScore()) return source;
  const bar = workshop?.memory.bar(source, index) ?? source;
  if (!coach || coach.parts.size === KIT.length) return bar;
  const slots = bar.slots.map(beat => beat.map(slot => new Set([...slot].filter(id=>coach.parts.has(id)))));
  return {...bar,slots};
}

function barLabel(number) {
  return Number(number) === 0 ? '开头片段' : `第 ${number} 小节`;
}

function showMessage(text = '') {
  const node = get('message');
  delete node.dataset.short;
  node.hidden = !text;
  node.textContent = text;
}

const {startOf,normaliseBars} = ScoreTime;
function locate(time, tolerance = GUARD) {
  return ScoreTime.locate(bars,time,tolerance);
}

function assignEvents(events) {
  ScoreTime.assignEvents(bars,events,KIT,hitAnchors);
}

function stickingKey({instrument, time, occurrence}) {
  return `${instrument}/${time}/${occurrence}`;
}

function stickingMarks(id, indexes, byHit) {
  if (!byHit.size) return [];
  return indexes.flatMap(index => {
    const marker = byHit.get(stickingKey(hitAnchors.get(id)[index]));
    return marker ? [marker] : [];
  });
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function line(parent, x1, y1, x2, y2, kind) {
  const mark = svg('line', { x1, y1, x2, y2, class: kind });
  parent.append(mark);
  return mark;
}

function signature(parent, x, text) {
  const [top, bottom] = text.split('/');
  [top, bottom].forEach((value, index) => {
    const marker = svg('text', { x, y: 65 + index * 16, class: 'fraction' });
    marker.textContent = value;
    parent.append(marker);
  });
}

function drawRest(parent, x, slots) {
  if (slots === 4) {
    parent.append(svg('path', { d: `M${x - 2} 58 l5 7 -4 4 5 4 -4 3 2 4`, class: 'rest-curve' }));
    return;
  }
  const rest = svg('g', { class: 'rest-curve' });
  rest.append(svg('path', { d: `M${x - 3} 65 q-3 4 2 5 l4 -2 -4 10` }));
  if (slots === 1) rest.append(svg('path', { d: `M${x - 3} 71 q-3 4 2 5 l3 -2 -4 10` }));
  parent.append(rest);
}

function drawChord(parent, center, instruments, slots, stem, beams, slot) {
  const notes = KIT.filter(({ id }) => instruments.has(id));
  drawStem(parent, center, notes, slots, stem, beams, slot);
  for (const { id, y, cross } of notes) {
    // Adjacent cymbals share a stem, on opposite sides of it.
    const x = center + (id === 'cymbal' && instruments.has('hihat') ? 8.5 : 0);
    if (y <= 41) line(parent, x - 7, 42, x + 7, 42, 'ledger');
    if (cross) {
      line(parent, x - 3.8, y - 3.8, x + 3.8, y + 3.8, 'xmark');
      line(parent, x - 3.8, y + 3.8, x + 3.8, y - 3.8, 'xmark');
    } else {
      parent.append(svg('ellipse', { cx: x, cy: y, rx: 4.6, ry: 3.25, transform: `rotate(-18 ${x} ${y})`, class: 'mark' }));
    }
  }
}

function drawStem(parent, x, notes, slots, direction, beams, slot) {
  if (!notes.length) return;
  const down = direction === 'down';
  const group = svg('g', { 'data-stem-direction': direction, 'data-duration': slots });
  const stem = x + (down ? -4 : 4);
  const tip = down ? notes.at(-1).y + 25 : Math.min(33, notes[0].y - 17);
  const root = down ? notes[0].y : notes.at(-1).y;
  line(group, stem, tip, stem, root, 'stem');
  const flags = slots === 1 ? 2 : slots === 2 ? 1 : 0;
  for (let i = 0; i < flags; i++) {
    const flag = svg('path', { class: 'mark', d: 'M0 0 q0 4 5 7 q2 2 2 5 q0 -2 -3 -4 q-3 -1 -4 -4z' });
    const y = tip + i * (down ? -5 : 5);
    flag.setAttribute('transform', `translate(${stem} ${y})${down ? ' scale(1 -1)' : ''}`);
    group.append(flag);
  }
  parent.append(group);
  if (beams && flags) beams[direction].push({slot,tip,flags,group,slots});
}

// Beams span the changing space between stems. Hooks retain their size.
function beamBeat(notes, voices, place) {
  for (const [direction,stems] of Object.entries(voices)) {
    const down = direction==='down';
    const offset = down ? -4 : 4;
    function beam(first, last, y, hook = 0) {
      const bar = line(notes, 0, y, 0, y, 'beam');
      place.push(point => {
        bar.setAttribute('x1', point(first) + offset);
        bar.setAttribute('x2', point(last) + offset + hook);
      });
    }
    for (let start=0; start<stems.length;) {
      let end=start+1;
      while (end<stems.length && stems[end].slot === stems[end-1].slot + stems[end-1].slots) end++;
      if (end>start+1) {
        const run = stems.slice(start,end);
        const tip = (down ? Math.max : Math.min)(...run.map(item=>item.tip));
        beam(run[0].slot,run.at(-1).slot,tip);
        for (const [i,{slot,group,flags}] of run.entries()) {
          group.firstChild.setAttribute('y1',tip);
          while (group.childElementCount>1) group.lastChild.remove();
          if (flags<2) continue;
          const second = tip + (down?-4.5:4.5);
          const next = run[i+1];
          if (next?.flags===2) beam(slot,next.slot,second);
          else if (run[i-1]?.flags!==2) beam(slot,slot,second,next?6:-6);
        }
      }
      start = end;
    }
  }
}

function drawSticking(parent, x, instruments, refs, byHit) {
  if (!byHit.size) return;
  const levels = {above:0, below:0};
  for (const {id, cross} of KIT) {
    if (!instruments.has(id)) continue;
    const markers = stickingMarks(id, refs.get(id) ?? [], byHit);
    if (!markers.length) continue;
    const y = cross ? 14 - 10 * levels.above++ : (stemStyle === 'split' ? 119 : 100) + 10 * levels.below++;
    const label = svg('text', {x, y, class:'sticking-mark'});
    for (const {time, occurrence, hand} of markers) {
      const glyph = svg('tspan', {'data-drum': id, 'data-hit-time': time, 'data-occurrence': occurrence, 'data-hand': hand});
      glyph.textContent = hand;
      label.append(glyph);
    }
    parent.append(label);
  }
}

// A resize changes the spaces between hits, never the shapes themselves.
// Keep the existing SVG, event targets and focus until the voices change.
const staffLayouts = new WeakMap();
function renderStaff(container, bar, index, byHit, printLine) {
  const first = printLine ? index === printLine.start : (index - paperOffset(index)) % paperColumns === 0;
  const marker = first || index === 0 || bars[index - 1].timeSignature !== bar.timeSignature;
  const split = stemStyle === 'split';
  const height = split ? 96 : 77;
  const top = byHit.size ? -5 : 17;
  const bottom = byHit.size ? height + 38 : height + 17;
  const node = svg('svg', {class:'notation', role:'group', 'aria-label':'拍位'});
  const notes = svg('g', { 'pointer-events': 'none', 'aria-hidden':'true' });
  const guides = [];
  const beats = bar.beats.map((_, beat) => {
    const hitbox = svg('rect', { y: top+1, height: bottom-top-2, class: 'beat', 'data-beat': beat + 1 });
    node.append(hitbox);
    if (beat > 0) guides[beat] = line(notes, 0, 46, 0, 86, 'guide');
    return hitbox;
  });
  const staves = [50,59,68,77,86].map(y => line(notes, 4, y, 0, y, 'staff'));
  const end = line(notes, 0, 50, 0, 86, 'staff');
  const clef = svg('g');
  for (const x of [10, 15]) clef.append(svg('rect', { x, y: 61, width: 2.3, height: 13, class: 'mark' }));
  signature(clef, 26, bar.timeSignature);
  const placements = bar.slots.map(() => []);
  let rest;
  if (bar.slots.every(beat => beat.every(slot => !slot.size))) {
    rest = svg('rect', { y: 59.5, width: 10, height: 3.5, class: 'mark' });
    notes.append(rest);
  } else {
    const voices = planVoices(bar.slots, split);
    for (const {stem, beats:plan} of voices) {
      plan.forEach((cells, beat) => {
        const beams = {up:[], down:[]};
        for (const {start:slot, duration, instruments} of cells) {
          const group = svg('g');
          let shift = 0;
          if (instruments.size) {
            drawChord(group, 0, instruments, duration, stem, beams, slot);
            drawSticking(group, 0, instruments, bar.refs[beat][slot], byHit);
          } else {
            shift = voices.length === 1 ? 0 : stem === 'up' ? -35 : 8;
            group.dataset.rest = stem;
            group.dataset.duration = duration;
            drawRest(group, 0, duration);
          }
          notes.append(group);
          placements[beat].push(point => group.setAttribute('transform', `translate(${point(slot)} ${shift})`));
        }
        beamBeat(notes, beams, placements[beat]);
      });
    }
  }
  function arrange(width, first) {
    const start = first ? 37 : 7;
    const beatWidth = (width - start - 8) / bar.slots.length;
    node.setAttribute('viewBox', `4 ${top} ${width - 7} ${bottom - top}`);
    if (first && !clef.parentNode) notes.append(clef);
    else if (!first && clef.parentNode) clef.remove();
    for (const line of staves) line.setAttribute('x2', width - 3);
    end.setAttribute('x1', width - 3);
    end.setAttribute('x2', width - 3);
    if (rest) rest.setAttribute('x', (width + start) / 2 - 5);
    beats.forEach((box, i) => {
      const x = start + (Number(bar.leading) + i) * beatWidth;
      box.setAttribute('x', x);
      box.setAttribute('width', beatWidth);
      if (guides[i]) {
        guides[i].setAttribute('x1', x);
        guides[i].setAttribute('x2', x);
      }
    });
    placements.forEach((items, i) => {
      const point = slot => start + i * beatWidth + 8 + slot * (beatWidth - 5) / 4;
      for (const place of items) place(point);
    });
  }
  arrange(printLine ? printLine.width : engraving.width(), marker);
  if (!printMode) staffLayouts.set(node, arrange);
  node.append(notes);
  container.append(node);
  return beats;
}

function renderGrid(container, bar, byHit) {
  const grid = document.createElement('div');
  grid.className = 'grid';
  grid.style.setProperty('--beat-count', bar.slots.length);
  grid.append(document.createElement('span'));
  if (bar.leading) {
    const lead = document.createElement('span');
    lead.className = 'beat';
    lead.textContent = '拍前';
    grid.append(lead);
  }
  const beats = bar.beats.map((_, index) => {
    const node = document.createElement('span');
    node.className = 'beat';
    node.dataset.beat = index + 1;
    if (coach.lessonActive) {
      node.classList.add('count-beat');
      node.setAttribute('aria-label', '第' + (index + 1) + '拍，和');
      for (const syllable of [index + 1, '·', '和', '·']) {
        const part = document.createElement('span');
        part.textContent = syllable;
        node.append(part);
      }
    } else node.textContent = index + 1;
    grid.append(node);
    return node;
  });
  for (const { id, name } of visibleKit()) {
    const title = document.createElement('span');
    title.className = 'row-name';
    title.dataset.part = id;
    title.textContent = name;
    grid.append(title);
    bar.slots.forEach((slots, beat) => {
      const meter = document.createElement('span');
      meter.className = 'beat-slots';
      if (!bar.leading || beat > 0) meter.dataset.beat = beat + 1 - Number(bar.leading);
      for (const [index, slot] of slots.entries()) {
        const cell = document.createElement('span');
        cell.className = slot.has(id) ? 'slot hit' : 'slot';
        cell.dataset.part = id;
        cell.dataset.sub = index;
        for (const {time, occurrence, hand} of stickingMarks(id, bar.refs[beat][index].get(id) ?? [], byHit)) {
          const label = document.createElement('span');
          label.className = 'sticking-mark';
          label.dataset.drum = id;
          label.dataset.hitTime = time;
          label.dataset.occurrence = occurrence;
          label.dataset.hand = hand;
          label.textContent = hand;
          cell.append(label);
        }
        meter.append(cell);
      }
      grid.append(meter);
    });
  }
  container.append(grid);
  return beats;
}

let paperColumns;
function renderScore() {
  const plan = printMode ? printPlan(bars, query) : null;
  if (printMode) get('print-layout').textContent = plan.summary;
  else engraving.layout();
  autoScroll = false;
  const fragment = document.createDocumentFragment();
  const textByBar = new Map();
  const reviewByBar = new Map();
  const stickingVisible = printMode ? query.get('sticking') !== '0' : showSticking.checked;
  const byHit = new Map(stickingVisible ? draft.sticking.map(item => [stickingKey(item), item]) : []);
  annotationNodes = new Map();
  activeLyricIds = [];
  get('now-lyric').hidden = true;
  get('now-lyric').textContent = '';
  const visibleText = kind => printMode
    ? query.get(kind === 'lyric' ? 'lyrics' : 'notes') !== '0'
    : get(kind === 'lyric' ? 'show-lyrics' : 'show-notes').checked;
  const lyrics = draft.annotations.filter(item => item.kind === 'lyric' || project.demo && item.kind === 'note');
  let nextLyricTime = duration;
  lyricSpans = lyrics.map(item => ({ ...item }));
  for (let i = lyricSpans.length - 1; i >= 0; i--) {
    const item = lyricSpans[i];
    if (lyrics[i + 1]?.start > item.start) nextLyricTime = lyrics[i + 1].start;
    item.end ??= nextLyricTime;
  }
  for (const item of draft.annotations) {
    if (!visibleText(item.kind)) continue;
    // Keep placement exact at a boundary, independent of the player's seek tolerance.
    let index = bars.findIndex(bar => item.start < bar.end);
    if (index < 0) continue;
    if (!textByBar.has(index)) textByBar.set(index, []);
    textByBar.get(index).push(item);
  }
  if (!printMode) for (const item of draft.reviewMarkers) {
    const index = bars.findIndex(bar => item.time < bar.end);
    if (index < 0) continue;
    if (!reviewByBar.has(index)) reviewByBar.set(index, []);
    reviewByBar.get(index).push(item);
  }
  let printRow, printLine, lineIndex = 0;
  graphics = bars.map((bar, index) => {
    if (plan?.rows[lineIndex]?.start === index) {
      printLine = plan.rows[lineIndex++];
      printRow = document.createElement('div');
      printRow.className = 'print-system';
      printRow.style.setProperty('--print-bars', printLine.columns);
      fragment.append(printRow);
    }
    const node = document.createElement('div');
    node.className = 'measure';
    node.dataset.measure = bar.number;
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', `跳至${barLabel(bar.number)}`);
    if (!printMode) node.tabIndex = -1;
    const label = document.createElement(printMode ? 'span' : 'button');
    if (!printMode) {
      label.type = 'button';
      label.setAttribute('aria-label', `跳至${barLabel(bar.number)}，按左右方向键选择拍位`);
    }
    label.className = 'bar-name';
    label.textContent = barLabel(bar.number);
    if (printMode) {
      const info = document.createElement('span');
      info.className = 'print-timing';
      const first = bar.beats[0];
      info.textContent = first === undefined
        ? `· 无检测拍点 · ${bar.timeSignature}`
        : `· 首拍 ${first.toFixed(3)} 秒 · ${bar.timeSignature}`;
      label.append(info);
    }
    let content = node;
    if (!printMode && !gridView) {
      const frame = document.createElement('div');
      frame.className = 'staff-window';
      content = document.createElement('div');
      content.className = 'staff-content';
      frame.append(content);
      node.append(frame);
    }
    node.prepend(label);
    const shown = practiceBar(bar, index);
    const beats = gridView ? renderGrid(node, shown, byHit) : renderStaff(content, shown, index, byHit, printLine);
    const texts = textByBar.get(index);
    if (texts) {
      const annotations = document.createElement('div');
      annotations.className = 'measure-annotations';
      for (const item of texts) {
        const control = document.createElement(printMode ? 'span' : 'button');
        control.className = `measure-annotation ${item.kind}`;
        control.dataset.annotationId = item.id;
        control.textContent = item.text;
        if (!printMode) {
          control.type = 'button';
          control.title = `跳到 ${item.start.toFixed(3)} 秒`;
          control.addEventListener('click', event => { event.stopPropagation(); seekAnnotation(item.start); });
        }
        annotationNodes.set(item.id, control);
        annotations.append(control);
      }
      node.append(annotations);
    }
    if (reviewByBar.has(index)) {
      const markers = document.createElement('div');
      markers.className = 'measure-annotations';
      for (const item of reviewByBar.get(index)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'measure-annotation measure-review';
        button.dataset.reviewId = item.id;
        button.textContent = reviewLabel(item);
        button.addEventListener('click', event => { event.stopPropagation(); seekAnnotation(item.time); });
        markers.append(button);
      }
      node.append(markers);
    }
    node.addEventListener('click', (event) => {
      const selected = event.target.closest('[data-beat]');
      seekAnnotation(selected ? bar.beats[Number(selected.dataset.beat) - 1] : bar.start);
    });
    if (!printMode) node.addEventListener('keydown', (event) => navigateMeasure(event, index));
    if (printMode) printRow.append(node);
    else fragment.append(node);
    return { node, beats, content };
  });
  score.replaceChildren(fragment);
  engraving?.render();
  const legend = get('legend');
  legend.replaceChildren(...visibleKit().map(({ id, name, cross }) => {
    const item = document.createElement('li');
    const mark = document.createElement('span');
    mark.className = 'legend-mark';
    if (gridView) mark.dataset.part = id;
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = gridView ? '■' : cross ? '×' : '●';
    item.append(mark, name);
    return item;
  }));
  currentBar = currentBeat = -1;
  if (!printMode) {
    studio.cues();
    coach.syncParts();
    updateLoopUI();
    refresh();
    studio.markLyrics();
    studio.reveal(true);
  }
  autoScroll = true;
}

function clockText(time) {
  const seconds = Math.floor(Math.max(0, time));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function clampTime(time) {
  return Math.min(Math.max(0, time), Math.max(0, duration - GUARD));
}

const shortLoop = !printMode && typeof createShortLoop === 'function' ? createShortLoop({
  current: () => ({volume:audio.muted ? 0 : audio.volume,
    drums:get('overlay-toggle').checked ? .45*Number(get('overlay-volume').value) : 0}),
  status:get('buffer-status'), onFrame:()=>refresh(false), onLap:()=>coach.wrapped(),
  onStop(time) {
    if (!transition && audio.readyState) audio.currentTime=clampTime(time);
    updatePlay();
    persistPractice();
  },
}) : null;
function bindShortLoop() {
  if (!shortLoop) return;
  window.addEventListener('pagehide', () => shortLoop.stop());
  audio.addEventListener('volumechange', shortLoop.gains);
  for (const id of ['overlay-toggle','overlay-volume','rounds-demo-volume']) {
    get(id).addEventListener('input',shortLoop.gains);
  }
  for (const id of ['loop-buffer','rounds-click']) get(id).addEventListener('change', () => {
    shortLoop.stop();
    if (id === 'loop-buffer') coach.stopAudio();
  });
}

function timeNow() {
  return transition?.time ?? shortLoop?.position() ?? audio.currentTime;
}

function jump(time) {
  shortLoop?.stop();
  drumOverlay?.resetPosition();
  rounds?.seek(time);
  coach?.count.cancel();
  const target = clampTime(time);
  if (transition) transition.time = target;
  else audio.currentTime = target;
  refresh(false);
  studio?.reveal();
}

function isLiteralCut(range, side) {
  return range?.cuts === 'both' || range?.cuts === side;
}

function loopBounds({start,end,cuts}) {
  return ['start','end','both'].includes(cuts) ? {start,end,cuts} : {start,end};
}

function selectedLoop() {
  if (!bars.length) return null;
  if (exactLoop) {
    return {
      ...exactLoop, first: locate(exactLoop.start, 0)[0],
      last: bars.findIndex(bar => exactLoop.end <= bar.end),
    };
  }
  const first = Math.max(0, loopStart.selectedIndex);
  const last = Math.max(first, loopEnd.selectedIndex);
  return { first, last, start: Math.max(0, bars[first].start), end: Math.min(duration, bars[last].end) };
}

function updateLoopUI() {
  shortLoop?.stop();
  loopButton.setAttribute('aria-pressed', String(loop));
  const label = loop ? '关闭循环' : '开启循环';
  loopButton.title = label;
  loopButton.setAttribute('aria-label',label);
  loopButton.querySelector('span').textContent = loop ? '循环中' : '循环';
  const range = selectedLoop();
  if (loop && !playableRange(range)) allowLoop(range);
  else if (get('message').dataset.short === 'true') showMessage();
  studio?.markLoop(range);
  score.classList.toggle('lesson-score',!!coach?.lessonActive);
  graphics.forEach(({ node, beats }, index) => {
    const active = loop && index >= range.first && index <= range.last;
    node.classList.toggle('is-loop', active);
    const bar = bars[index];
    const partial = active && (range.start > bar.start || range.end < bar.end);
    beats.forEach((beat,i) => {
      const overlaps = partial && bar.beats[i] < range.end && (bar.beats[i+1] ?? bar.end) > range.start;
      beat.classList.toggle('in-phrase', overlaps);
    });
    node.hidden = coach?.lessonActive && (index < range.first || index > range.last);
  });
  drumOverlay?.setEvents(coach.demoEvents(), bars);
  rounds?.sync();
  workshop?.refresh();
  engraving?.loop();
  deck?.sync();
  paper?.sync();
}

function progressWarning(text = '') {
  const warning = get('progress-warning');
  if (warning.textContent !== text) warning.textContent = text;
  warning.hidden = get('practice-retry').hidden = !text;
}

function persistPractice(force = true, phrases, nextBookmarks, memory, phraseCuts) {
  if (project?.recoveryRequired || !practiceKey || !bars.length || (!force && Date.now() - lastPracticeWrite < 1800)) return;
  lastPracticeWrite = Date.now();
  const bounds = selectedLoop();
  try {
    // Keep the newest list even if another tab saved a clip while this one played.
    const stored = JSON.parse(localStorage.getItem(practiceKey) || '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new Error();
    const library = phrases ?? stored.phrases;
    if (nextBookmarks && JSON.stringify(stored.bookmarks ?? []) !== JSON.stringify(bookmarks)) {
      get('practice-status').textContent = '书签已在别处修改。请刷新页面后再试。';
      return false;
    }
    localStorage.setItem(practiceKey, JSON.stringify({
      ...(library ? {phrases:library, phraseCuts:phrases ? phraseCuts : stored.phraseCuts} : {}),
      memory: memory ?? stored.memory,
      time: timeNow(), track, speed: speed.value, loop,
      range: loopBounds(bounds),
      bookmarks: nextBookmarks ?? stored.bookmarks ?? [], ...coach.practiceState(),
    }));
    if (!get('progress-warning').hidden) {
      progressWarning();
      get('practice-status').textContent = '练习进度已保存。';
    }
    return true;
  } catch {
    progressWarning('本机练习进度未保存。请检查浏览器存储空间或权限。');
    get('practice-status').textContent = nextBookmarks ? '书签变更未保存，请重试。' : '浏览器无法保存本地练习状态。';
    return false;
  }
}

function validPoint(time) {
  return Number.isFinite(time) && time >= 0 && time < duration;
}

function validRange(range) {
  return range && validPoint(range.start) && Number.isFinite(range.end) &&
    range.end > range.start && range.end <= duration;
}

// The audio scheduler looks ahead 75 ms. Reserve another 25 ms for a seek
// and animation tick even at the highest practice speed (125%). Bookmarks
// and text are recording timestamps and keep their millisecond precision.
function playableRange(range) {
  return validRange(range) && range.end - range.start >= .125;
}

function enclosingBeats(range) {
  const points = [...new Set([...bars.flatMap(bar => bar.slotStarts), duration])];
  let i = Math.max(0, points.findLastIndex(t => t <= range.start));
  let j = points.findIndex(t => t >= range.end);
  if (j < 0) return null;
  while (points[j] - points[i] < .125) {
    if (j + 1 < points.length) j++;
    else if (i > 0) i--;
    else return null;
  }
  return {start:points[i],end:points[j]};
}

function allowLoop(range = selectedLoop()) {
  if (playableRange(range)) {
    if (get('message').dataset.short === 'true') showMessage();
    return true;
  }
  coach.stopAudio();
  showMessage('选段过短，至少需要 0.125 秒。');
  const message = get('message');
  message.dataset.short = 'true';
  const next = enclosingBeats(range);
  if (next) {
    const extend = document.createElement('button');
    extend.type = 'button';
    extend.textContent = '扩到相邻拍 ' + next.start.toFixed(3) + ' – ' + next.end.toFixed(3) + ' 秒';
    extend.onclick = () => {
      exactLoop = next;
      alignLoopSelectors(next);
      loop = true;
      jump(next.start);
      updateLoopUI();
      workshop.fromBookmark();
      persistPractice();
    };
    message.append(extend);
  }
  return false;
}

function alignLoopSelectors(range) {
  loopStart.value = String(bars[locate(range.start, 0)[0]].number);
  loopEnd.value = String((bars.find(bar => range.end <= bar.end) ?? bars.at(-1)).number);
}

function commitBookmarks(next) {
  if (!persistPractice(true, undefined, next)) return false;
  bookmarks = next;
  renderBookmarks();
  if (!reviewPanel.hidden) audition?.refresh();
  return true;
}

function renderBookmarks() {
  const list = get('bookmark-list');
  get('bookmark-count').textContent = bookmarks.length || '';
  list.replaceChildren(...bookmarks.map(item => {
    const row = document.createElement('li');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'annotation-locate';
    open.textContent = `${item.name} · ${barLabel(bars[locate(item.start)[0]].number)} · ${clockText(item.start)}${item.end === null ? '' : '–' + clockText(item.end)}`;
    open.addEventListener('click', () => {
      coach.exitLesson(false);
      exactLoop = item.end === null ? null : loopBounds(item);
      loop = Boolean(exactLoop);
      if (!loop) coach.setCount(false);
      if (exactLoop) alignLoopSelectors(exactLoop);
      updateLoopUI();
      jump(item.start);
      workshop?.fromBookmark();
      persistPractice();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '删除';
    remove.setAttribute('aria-label', `删除书签 ${item.name}`);
    remove.addEventListener('click', () => {
      commitBookmarks(bookmarks.filter(bookmark => bookmark !== item));
    });
    row.append(open, remove);
    return row;
  }));
}

function restorePractice() {
  let saved;
  try {
    const raw = localStorage.getItem(practiceKey);
    if (raw === null) return;
    saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error();
  } catch {
    progressWarning('本机练习进度暂不可读，已按默认设置打开。');
    return;
  }
  bookmarks = Array.isArray(saved.bookmarks) ? saved.bookmarks.filter(item =>
    item && typeof item.name === 'string' && item.name.length <= 60 &&
    validPoint(item.start) && (item.end === null || validRange(item))
  ).slice(0, 100) : [];
  renderBookmarks();
  if (saved.gridView === true) {
    gridView = true;
    viewButton.setAttribute('aria-pressed','true');
    get('staff-view').setAttribute('aria-pressed','false');
    renderScore();
  }
  setPracticeSpeed(Number(saved.speed));
  if (validRange(saved.range)) {
    alignLoopSelectors(saved.range);
    exactLoop = loopBounds(saved.range);
    loop = saved.loop === true;
    coach.setCount(loop && saved.countIn === true);
    updateLoopUI();
  }
  return {time: validPoint(saved.time) || saved.time === duration ? saved.time : 0,
    track: Object.hasOwn(project.tracks, saved.track) ? saved.track : 'original'};
}

function bindDrillReturn() {
  const key = ProgressKeys.monitor(project.projectId);
  get('drills-link').addEventListener('click', event => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    try { sessionStorage.setItem(key, JSON.stringify(rounds.monitor())); } catch {}
  });
  try {
    const snapshot = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (location.hash !== '#resume-practice') return;
    history.replaceState(null, '', location.pathname + location.search);
    if (snapshot) rounds.applyMonitor(JSON.parse(snapshot), true);
  } catch { /* A missing session cannot block normal playback. */ }
}

function bindBookmarks() {
  get('practice-retry').onclick = () => persistPractice();
  const add = range => {
    const field = get('bookmark-name');
    const name = field.value.trim();
    const status = get('practice-status');
    if (!name) { status.textContent = '请输入书签名称。'; field.focus(); return; }
    if (bookmarks.length >= 100) { status.textContent = '最多可保存 100 条书签。'; return; }
    const bounds = range ? loopBounds(range) : {start:clampTime(timeNow()), end:null};
    if (!commitBookmarks([...bookmarks, {name, ...bounds}])) return;
    field.value = '';
    status.textContent = '已保存书签。';
  };
  get('bookmark-form').addEventListener('submit', event => { event.preventDefault(); add(null); });
  get('bookmark-range').addEventListener('click', () => add(selectedLoop()));
  window.addEventListener('pagehide', () => persistPractice());
}

function keepLoop(time) {
  if (!loop) return;
  const range = selectedLoop();
  if (time < range.start || time >= range.end) jump(range.start);
}

function refresh(enforce = true) {
  if (!bars.length) return;
  let time = timeNow();
  const running = enforce && loop && !audio.paused && !audio.seeking && !transition;
  if (running) rounds?.progress(time);
  if (running && time >= selectedLoop().end - GUARD && allowLoop()) {
    if (!rounds?.wrap()) {
      coach.wrapped();
      keepLoop(time + GUARD);
    }
    time = timeNow();
  }
  seek.value = time;
  if (!audio.paused || shortLoop?.active) persistPractice(false);
  studio?.markTime(time);
  refreshLyrics(time);
  const [index, beat] = locate(time);
  if (index !== currentBar || beat !== currentBeat) {
    const previous = graphics[currentBar];
    previous?.node.classList.remove('is-current');
    previous?.beats[currentBeat]?.classList.remove('is-current');
    previous?.node.querySelectorAll('.beat-slots.is-current').forEach((cell) => cell.classList.remove('is-current'));
    const { node, beats } = graphics[index];
    node.classList.add('is-current');
    beats[beat]?.classList.add('is-current');
    node.querySelectorAll(`.beat-slots[data-beat="${beat + 1}"]`).forEach((cell) => cell.classList.add('is-current'));
    const moved = currentBar !== index;
    currentBar = index;
    if (moved && autoScroll && (!audio.paused || shortLoop?.active)) studio?.reveal(false, true);
    if (moved) {
      studio?.positionChanged();
      if (!loop && !get('bridge-panel').hidden) workshop?.refresh();
    }
    currentBeat = beat;
    engraving?.position();
    paper?.sync();
    position.textContent = beat < 0 ? `${barLabel(bars[index].number)} · 拍前` : `${barLabel(bars[index].number)} · 第 ${beat + 1} 拍`;
  }
  if (gridView && coach.lessonActive) coach.highlight(time,index,beat);
  deck?.position();
  workshop?.memory.position();
}

function seekAnnotation(time) {
  const range = loop && selectedLoop();
  if (range && (time < range.start || time >= range.end)) {
    coach.exitLesson(false);
    loop = false;
    coach.setCount(false);
    exactLoop = null;
    updateLoopUI();
  }
  jump(time);
  if (!loop && (!get('practice-bookmarks').open || get('practice-drawer').hidden) && !coach.manualSelection) {
    coach.selectPair();
    updateLoopUI();
  }
  persistPractice();
}

function refreshLyrics(time) {
  const next = lyricSpans.filter(item => item.start <= time && time < item.end &&
    get(item.kind === 'note' ? 'show-notes' : 'show-lyrics').checked);
  if (next.length === activeLyricIds.length && next.every((row, i) => row.id === activeLyricIds[i])) return;
  for (const id of activeLyricIds) annotationNodes.get(id)?.classList.remove('is-active');
  activeLyricIds = next.map(row => row.id);
  for (const id of activeLyricIds) annotationNodes.get(id)?.classList.add('is-active');
  const lyric = get('now-lyric');
  lyric.textContent = next.map(row => row.text).join(' ／ ');
  lyric.hidden = !next.length;
  studio?.markLyrics();
}

function updatePlay() {
  const playing = coach.count.active || (transition?.resume ?? (shortLoop?.active || !audio.paused));
  play.dataset.playing = playing;
  play.setAttribute('aria-label', coach.count.active ? '取消预备拍' : playing ? '暂停' : '播放');
}

function requestPlay() {
  if (loop && !allowLoop()) return;
  rounds?.activateClick();
  if (loop && shortLoop && get('loop-buffer').checked && !rounds.ownsLoop) {
    const {start,end} = selectedLoop();
    if (end-start <= 8) {
      shortLoop.play({start,end,speed:Number(speed.value),url:audio.src,events:coach.demoEvents()})
        .catch(() => {
          get('loop-buffer').checked=false;
          if (!transition) requestPlay();
        });
      updatePlay();
      return;
    }
  }
  audio.play().catch((error) => {
    if (error.name === 'NotAllowedError') {
      showMessage('浏览器阻止了声音。请允许本站播放声音，然后');
      const retry = document.createElement('button');
      retry.textContent = '重新播放';
      retry.onclick = () => { showMessage(); requestPlay(); };
      get('message').append(retry);
    } else if (error.name !== 'AbortError') showMessage('无法播放这条音轨。请检查本地 WAV 文件。');
  });
}

function togglePlay() {
  audition?.stop();
  if (!project || play.disabled) return;
  if (shortLoop?.active) { shortLoop.stop(); return; }
  if (coach.count.cancel()) return;
  if (loop && audio.paused && !allowLoop()) return;
  coach.activateDemo();
  if (transition) { transition.resume = !transition.resume; transition.withCount=transition.resume; updatePlay(); return; }
  if (audio.paused) {
    keepLoop(audio.currentTime);
    studio.reveal();
    coach.playStart();
  } else audio.pause();
}

function trackLabel(name) {
  return tracks.find(button => button.dataset.track === name)?.textContent || '未知音轨';
}

function syncTracks() {
  const missing = [];
  for (const button of tracks) {
    const name = button.dataset.track;
    button.disabled = !project.tracks[name];
    button.setAttribute('aria-pressed', String(!button.disabled && name === track));
    if (button.disabled) missing.push(trackLabel(name));
  }
  const status = get('track-warning');
  status.hidden = !missing.length;
  if (missing.length) status.textContent = play.disabled ? '没有可用音轨，仍可查看谱面。'
    : `缺少${missing.join('、')}。当前音轨为${trackLabel(track)}。`;
}

function selectTrack(name) {
  if (!project.tracks[name]) {
    if (name) showMessage(`缺少${trackLabel(name)}，无法切换。`);
    return;
  }
  if (name === track && audio.getAttribute('src')) return;
  audition?.stop();
  rounds?.trackChanged();
  drumOverlay?.switchTrack();
  transition = { time: timeNow(), resume: transition?.resume ?? (shortLoop?.active || !audio.paused) };
  shortLoop?.stop();
  track = name;
  audio.pause();
  audio.src = project.tracks[name];
  setSpeed();
  showMessage();
  syncTracks();
}

function setPracticeSpeed(rate) {
  const pct = Math.round(Number(rate) * 100);
  if (!(pct >= 50 && pct <= 125)) return;
  const value = String(pct / 100);
  if (![...speed.options].some(o => o.value === value)) {
    const before = [...speed.options].find(o => Number(o.value) > pct / 100);
    speed.add(new Option(pct + '%', value), before ?? null);
  }
  speed.value = value;
  setSpeed();
}

function setSpeed() {
  audio.preservesPitch = true;
  if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;
  const value = Number(speed.value);
  const restart = shortLoop?.active && value !== audio.playbackRate;
  if (restart) shortLoop.stop();
  audio.defaultPlaybackRate = value;
  audio.playbackRate = value;
  if (restart) requestPlay();
  deck?.sync();
  paper?.sync();
}

function editNotice(text, kind = '') {
  editStatus.textContent = text;
  editStatus.dataset.kind = kind;
  get('review-status').textContent = text;
  get('review-status').dataset.kind = kind;
}

function chosenBarIndex() {
  return Math.max(0, bars.findIndex(({ number }) => String(number) === editBar.value));
}

function refreshEditControls() {
  get('edit-summary').textContent = saving ? '保存中' : dirty || calibrationPending ? '未保存' : savedEdits ? '已保存' : '';
  get('edit-summary').dataset.dirty = String(dirty || calibrationPending);
  editSave.disabled = project.recoveryRequired || saving || !dirty || calibrationPending;
  get('annotations-save').disabled = editSave.disabled;
  get('review-save').disabled = editSave.disabled;
  editDiscard.disabled = saving || !(dirty || calibrationPending);
  get('review-discard').disabled = editDiscard.disabled;
  editBar.disabled = saving || calibrationPending;
  firstBeat.disabled = saving || chosenBarIndex() === 0;
  get('edit-use-playhead').disabled = firstBeat.disabled;
  meter.disabled = saving;
  get('edit-apply').disabled = saving || !calibrationPending;
  stickingToggle.disabled = saving;
  refreshReviewControls();
  syncExport();
  revisions?.sync();
}

function revision() {
  return Number(savedEdits?.revision ?? 0);
}

function revisionLabel(value = revision()) {
  return value ? `修订 ${value}` : '转录原稿';
}


function reloadNotation() {
  bars = normaliseBars({ ...project.timeline, bars: draft.bars });
  assignEvents(draft.events);

  renderScore();
  if (exactLoop) alignLoopSelectors(exactLoop);
  renderBookmarks();
  if (!reviewPanel.hidden) refreshRegroup();
}

function baseDraft() {
  return ScoreTime.draft(project,savedEdits);
}

function savePayload(score) {
  return {...score, projectId: project.projectId};
}

function canWriteScore(score) {
  const issue = BarRules.validateBars(score.bars, project.timeline) ||
    (score.annotations.length > 2000 && '最多可保存 2000 条文字提示。') ||
    (score.reviewMarkers.length > 1000 && '最多可保存 1000 个待核点。') ||
    ScoreLimits.writeIssue(savePayload(score));
  if (issue) editNotice(issue, 'error');
  return !issue;
}

function markDirty(text = '修改尚未保存。') {
  dirty = revisions?.record() ?? true;
  refreshComparison();
  workshop?.memory.editing();
  editNotice(dirty ? text : '与已保存的谱面一致。');
  refreshEditControls();
}

function refreshComparison() {
  if (!reviewPanel.hidden) {
    audition?.refresh();
    referencePanel?.refresh();
    if (!get('compare-panel').hidden) comparison?.refresh();
  }
}

function stageScore(next, focusTime = timeNow(), replay = false) {
  if (saving || calibrationPending) return false;
  const candidate = {...next, revision: revision()};
  // Undo must still be able to return to a legacy score above today's write limits.
  if (!replay && !canWriteScore(candidate)) return false;
  audition?.stop();
  draft = structuredClone(candidate);
  if (!replay) markDirty('已放入草稿，可撤销。保存后才会生成新修订。');
  else {
    dirty = revisions.changed();
    workshop?.memory.editing();
    editNotice(dirty ? '修改尚未保存。' : '与已保存的谱面一致。');
  }
  replaceNotation(draft.bars, focusTime);
  annotationEditor?.reset();
  annotationEditor?.render();
  renderReviewMarkers();
  workshop?.refresh();
  refreshComparison();
  return true;
}

function chooseHit(barIndex, slotIndex, id, indexes) {
  const dialog = get('hit-picker');
  const current = draft;
  const name = KIT.find(drum => drum.id === id).name;
  get('hit-title').textContent = `${name} · 第 ${Math.floor(slotIndex / 4) + 1} 拍第 ${slotIndex % 4 + 1} 格`;
  const marks = new Map(draft.sticking.map(marker => [stickingKey(marker), marker.hand]));
  const remove = selected => {
    dialog.close();
    if (current === draft) toggleHit(barIndex, slotIndex, id, selected);
  };
  get('hit-options').replaceChildren(...indexes.map((index, i) => {
    const hit = hitAnchors.get(id)[index];
    const hand = marks.get(stickingKey(hit));
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `移除第 ${i + 1} 击 · ${hit.time.toFixed(3)} 秒` + (hand ? ' · ' + hand : '');
    button.onclick = () => remove([index]);
    return button;
  }));
  get('hit-clear').onclick = () => remove(indexes);
  dialog.showModal();
}

function toggleHit(barIndex, slotIndex, id, selection) {
  if (saving) return;
  const bar = bars[barIndex];
  const beatIndex = Math.floor(slotIndex / 4);
  const subdivision = slotIndex % 4;
  const offset = beatIndex + Number(bar.leading);
  const indexes = selection ?? bar.refs[offset][subdivision].get(id) ?? [];
  if (indexes.length > 1 && !selection) return chooseHit(barIndex, slotIndex, id, indexes);
  if (indexes.length) {
    const removed = new Set(indexes);
    const anchors = hitAnchors.get(id);
    const dropped = new Set(indexes.map(index => stickingKey(anchors[index])));
    // Equal-time hits are distinguished by their ordinal in the event array.
    // Deleting just one shifts the following ordinals, but never their hands.
    const single = indexes.length === 1 && anchors[indexes[0]];
    draft.sticking = draft.sticking.filter(mark => !dropped.has(stickingKey(mark))).map(mark =>
      single && mark.instrument === id && mark.time === single.time && mark.occurrence > single.occurrence
        ? {...mark, occurrence: mark.occurrence - 1} : mark);
    draft.events[id] = draft.events[id].filter((_, index) => !removed.has(index));
    markDirty(`移除 ${indexes.length} 个原始击打。修改尚未保存。`);
  } else {
    const start = bar.beats[beatIndex];
    const end = bar.beats[beatIndex + 1] ?? bar.end;
    const time = Math.round((start + (end - start) * subdivision / 4) * 1e6) / 1e6;
    const events = {...draft.events, [id]: [...draft.events[id], time].sort((a, b) => startOf(a) - startOf(b))};
    if (!canWriteScore({...draft, events})) return;
    draft.events = events;
    markDirty('补上 1 个击打。修改尚未保存。');
  }
  reloadNotation();
  renderEditMatrix();
  get('edit-matrix').querySelector(`[data-drum="${id}"][data-slot="${slotIndex}"]`)?.focus();
}

function appendStickingControls(cell, indexes, instrument, name, slot, subdivision) {
  if (!indexes.length || instrument === 'kick') {
    cell.textContent = indexes.length ? '●' : '·';
    if (instrument === 'kick' && indexes.length) cell.title = '脚踩底鼓';
    return;
  }
  for (const [position, index] of indexes.entries()) {
    const anchor = hitAnchors.get(instrument)[index];
    const key = stickingKey(anchor);
    const input = document.createElement('select');
    input.tabIndex = -1;
    input.dataset.stickingDrum = instrument;
    input.dataset.stickingSlot = slot;
    input.dataset.hitTime = anchor.time;
    input.dataset.occurrence = anchor.occurrence;
    const beat = slot < 0 ? '拍前' : `第 ${Math.floor(slot / 4) + 1} 拍`;
    input.setAttribute('aria-label', `${name} ${beat}第 ${subdivision + 1} 格，${anchor.time.toFixed(3)} 秒，击打 ${position + 1} 的左右手`);
    input.append(new Option('—', ''), new Option('L', 'L'), new Option('R', 'R'));
    input.value = draft.sticking.find(item => stickingKey(item) === key)?.hand ?? '';
    input.disabled = saving;
    input.addEventListener('change', () => {
      if (saving) return;
      const sticking = draft.sticking.filter(item => stickingKey(item) !== key);
      if (input.value) {
        sticking.push({...anchor, hand: input.value});
        if (!canWriteScore({...draft, sticking})) {
          input.value = draft.sticking.find(item => stickingKey(item) === key)?.hand ?? '';
          return;
        }
      }
      draft.sticking = sticking;
      markDirty('已更新左右手。修改尚未保存。');
      renderScore();
    });
    cell.append(input);
  }
}

function renderEditMatrix() {
  const index = chosenBarIndex();
  const bar = bars[index];
  const table = get('edit-matrix');
  const heading = document.createElement('thead');
  const row = document.createElement('tr');
  const blank = document.createElement('th');
  blank.textContent = '鼓件';
  row.append(blank);
  const hasEditableLead = stickingEdit && bar.leading;
  const beatCount = bar.beats.length + Number(hasEditableLead);
  const beatNumbers = Array.from({length: beatCount}, (_, index) => index - Number(hasEditableLead));
  const byHit = new Map(draft.sticking.map(item => [stickingKey(item), item]));
  for (const beat of beatNumbers) {
    const title = document.createElement('th');
    title.scope = 'colgroup';
    title.colSpan = 4;
    title.textContent = beat < 0 ? '拍前' : `第 ${beat + 1} 拍`;
    row.append(title);
  }
  heading.append(row);
  const body = document.createElement('tbody');
  table.dataset.editMode = stickingEdit ? 'sticking' : 'hits';
  table.setAttribute('aria-label', stickingEdit ? '逐击左右手编辑' : '十六分音符鼓击编辑');
  for (const { id, name } of KIT) {
    const line = document.createElement('tr');
    const label = document.createElement('th');
    label.scope = 'row';
    label.textContent = name;
    line.append(label);
    for (const beat of beatNumbers) {
      bar.refs[beat + Number(bar.leading)].forEach((refs, subdivision) => {
        const indexes = refs.get(id) ?? [];
        const count = indexes.length;
        const slot = beat * 4 + subdivision;
        const cell = document.createElement('td');
        cell.classList.toggle('beat-edge', subdivision === 3);
        const hands = stickingMarks(id, indexes, byHit).map(marker => marker.hand);
        const when = beat < 0 ? '拍前' : `第 ${beat + 1} 拍`;
        const summary = `${name} ${when}第 ${subdivision + 1} 格，${count} 个击打` +
          (hands.length ? '，手别 ' + hands.join('、') : '');
        if (stickingEdit) {
          cell.tabIndex = -1;
          cell.setAttribute('aria-label', summary + (count && id !== 'kick' ? '，按回车编辑手别' : ''));
          appendStickingControls(cell, indexes, id, name, slot, subdivision);
          line.append(cell);
          return;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.tabIndex = -1;
        button.dataset.drum = id;
        button.dataset.slot = slot;
        button.setAttribute('aria-pressed', String(count > 0));
        button.setAttribute('aria-label', summary + (count > 1 ? '，选择要移除的击打' : count ? '，移除' : '，添加击打'));
        button.textContent = count > 1 ? count : count ? '●' : '·';
        button.disabled = saving;
        button.addEventListener('click', () => toggleHit(index, slot, id));
        cell.append(button);
        line.append(cell);
      });
    }
    body.append(line);
  }
  table.replaceChildren(heading, body);
  if (!beatCount) {
    const caption = table.createCaption();
    caption.textContent = '这一段没有检测到可编辑的拍点。';
  }
}

function showCalibration() {
  const bar = bars[chosenBarIndex()];
  firstBeat.value = (bar.beats[0] ?? bar.start).toFixed(3);
  meter.querySelector('[data-original]')?.remove();
  if (!/^[2-7]\/4$/.test(bar.timeSignature)) {
    const original = new Option(bar.timeSignature + '（原谱）', bar.timeSignature);
    original.dataset.original = '';
    meter.add(original);
  }
  meter.value = bar.timeSignature;
  renderEditMatrix();
  refreshEditControls();
}

function remakeBeats(bar, start, end, count, keepObserved, alignFirst = true) {
  const remap = (value) => Math.round(value * 1e6) / 1e6;
  if (keepObserved && bar.beats.length === count) {
    const anchor = alignFirst ? bar.beats[0] : bar.start;
    return bar.beats.map((beat, index) => index === 0 && alignFirst
      ? start : remap(start + (beat - anchor) * (end - start) / (bar.end - anchor)));
  }
  return Array.from({ length: count }, (_, index) => index === 0 ? start : remap(start + (end - start) * index / count));
}

function applyCalibration() {
  if (saving || !calibrationPending) return;
  const index = chosenBarIndex();
  // Use the stored beats, including pickups and partial bars. The display
  // clock can omit beats very close to an edge.
  const bar = draft.bars[index];
  const previous = draft.bars[index - 1];
  const move = index > 0 && Math.abs(firstBeat.valueAsNumber - (bar.beats[0] ?? bar.start)) > 0.0005;
  if (index > 0 && !Number.isFinite(firstBeat.valueAsNumber)) {
    editNotice(`${barLabel(bar.number)}请输入有效的首拍秒数。`, 'error');
    return;
  }
  const start = move ? firstBeat.valueAsNumber : bar.start;
  const count = Number(meter.value.split('/')[0]);
  const meterChanged = meter.value !== bar.timeSignature;
  if (meterChanged && !/^[2-7]\/4$/.test(meter.value)) {
    editNotice(`${barLabel(bar.number)}请选择 2/4 至 7/4 范围内的拍号。`, 'error');
    return;
  }
  if (move && (start <= previous.start + 0.08 || start >= bar.end - 0.08)) {
    editNotice(`${barLabel(bar.number)}的首拍必须落在上一小节起点和本小节终点之间，间隔须大于 0.08 秒。`, 'error');
    return;
  }
  if (meterChanged || move) {
    const candidate = draft.bars.slice();
    if (move) {
      const pickup = previous.number === 0;
      const regular = /^[2-7]\/4$/.test(previous.timeSignature) &&
        (pickup || previous.timeSignature === previous.beats.length + '/4');
      candidate[index - 1] = {...previous, end: start, beats: regular
        ? remakeBeats(previous, previous.start, start, previous.beats.length, true, !pickup)
        : previous.beats};
    }
    candidate[index] = {
      number: bar.number, start, end: bar.end,
      beats: remakeBeats(bar, start, bar.end, meterChanged ? count : bar.beats.length, !meterChanged),
      timeSignature: meter.value,
    };
    if (!canWriteScore({...draft, bars: candidate})) return;
    draft.bars = candidate;
    markDirty('已应用校准。修改尚未保存。');
    reloadNotation();
    keepLoop(timeNow());
  }
  calibrationPending = false;
  if (!meterChanged && !move) editNotice(dirty ? '修改尚未保存。' : '没有需要应用的校准。');
  showCalibration();
}

async function saveEdits() {
  if (project.recoveryRequired || !dirty || saving || calibrationPending) return;
  if (!canWriteScore(draft)) return false;
  saving = true;
  refreshEditControls();
  renderEditMatrix();
  editNotice('正在保存…');
  try {
    const response = await BeatroomAPI.request(`/api/edits${songQuery}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(savePayload(draft)),
    }, project.baseDigest);
    const result = await response.json();
    if (response.status === 409 && Number.isSafeInteger(result.revision)) await revisions?.conflict();
    if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
    project.baseDigest = response.headers?.get('X-Score-Digest');
    savedEdits = result;
    project.previousRevision = result.revision > 1 ? result.revision - 1 : null;
    draft = baseDraft();
    dirty = false;
    revisions?.saved();
    editNotice('已保存到本地。', 'success');
    return true;
  } catch (error) {
    editNotice(`保存失败。修改仍在本页。 ${error.message}`, 'error');
    return false;
  } finally {
    saving = false;
    workshop?.refresh();
    refreshEditControls();
    renderEditMatrix();
    refreshComparison();
    renderReviewMarkers();
  }
}

function resetMeasureSelectors() {
  for (const select of [editBar, loopStart, loopEnd]) {
    const old = select.value;
    select.replaceChildren(...bars.map(({number}) => new Option(barLabel(number), number)));
    if (Array.from(select.options).some(option => option.value === old)) select.value = old;
  }
  if (exactLoop) alignLoopSelectors(exactLoop);
}

function reviewLabel(item) {
  return `待核 · ${item.time.toFixed(3)} 秒${item.text ? ` · ${item.text}` : ''}`;
}

function renderReviewMarkers() {
  const list = get('review-list');
  list.replaceChildren(...draft.reviewMarkers.map(item => {
    const row = document.createElement('li');
    const locateButton = document.createElement('button');
    locateButton.type = 'button';
    locateButton.className = 'annotation-locate';
    locateButton.textContent = reviewLabel(item);
    locateButton.addEventListener('click', () => {
      seekAnnotation(item.time);
      get('review-time').value = item.time.toFixed(3);
      const index = locate(item.time)[0];
      refreshRegroup(index > 0 && draft.bars[index - 1].timeSignature === '2/4' &&
        draft.bars[index].timeSignature === '2/4' ? index - 1 : index);
      refreshComparison();
    });
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = '清除';
    clear.setAttribute('aria-label', `清除 ${reviewLabel(item)}`);
    clear.addEventListener('click', () => {
      if (saving) return;
      draft.reviewMarkers = draft.reviewMarkers.filter(marker => marker.id !== item.id);
      markDirty('已清除待核点。修改尚未保存。');
      renderReviewMarkers();
      renderScore();
    });
    row.append(locateButton, clear);
    return row;
  }));
  const backup = get('review-backup');
  const revisionToDownload = project.previousRevision;
  backup.hidden = !revisionToDownload;
  if (revisionToDownload) {
    backup.href = BeatroomAPI.link(`/api/revisions/${revisionToDownload}.json${songQuery}`);
    backup.download = `edits-r${revisionToDownload}.json`;
  }
}

function refreshReviewControls() {
  const locked = saving || calibrationPending;
  for (const id of ['review-add', 'review-use-time']) get(id).disabled = saving;
  for (const button of get('review-list').querySelectorAll('button:last-child')) button.disabled = saving;
  regroupLeft.disabled = locked || !regroupLeft.options.length;
  regroupMode.disabled = regroupLeft.disabled || !regroupMode.options.length;
  get('regroup-apply').disabled = regroupMode.disabled;
}

function regroupChoices() {
  const index = bars.findIndex(bar => String(bar.number) === regroupLeft.value);
  const choices = DrumRegroup.options(draft.bars, index);
  const previous = regroupMode.value;
  regroupMode.replaceChildren(
    ...(choices.merge ? [new Option(bars[index+1].beats.length === 1
      ? '接回末拍，合并为 ' + bars[index+1].timeSignature : '合并为一小节', 'merge')] : []),
    ...choices.splits.map(({leftCount, rightCount}) => {
      const boundary = [...bars[index].beats, ...bars[index + 1].beats][leftCount];
      return new Option(`${leftCount}/4 + ${rightCount}/4 · 分界 ${boundary.toFixed(3)} 秒`, leftCount);
    }),
  );
  if (Array.from(regroupMode.options).some(option => option.value === previous)) regroupMode.value = previous;
  refreshReviewControls();
}

function refreshRegroup(preferred = Math.max(0, currentBar)) {
  const options = bars.flatMap((bar, index) => {
    const choices = DrumRegroup.options(draft.bars, index);
    if (!choices.merge && !choices.splits.length) return [];
    return [new Option(`${barLabel(bar.number)} + ${barLabel(bars[index + 1].number)} · ${bar.start.toFixed(3)} 秒`, bar.number)];
  });
  regroupLeft.replaceChildren(...options);
  const nearby = options.find(option => Number(option.value) >= bars[preferred].number) ?? options.at(-1);
  if (nearby) regroupLeft.value = nearby.value;
  regroupChoices();
}

function replaceNotation(newBars, focusTime) {
  const range = selectedLoop();
  if (loop) exactLoop = loopBounds(range);
  draft.bars = newBars;
  bars = normaliseBars({ ...project.timeline, bars: newBars });
  resetMeasureSelectors();
  editBar.value = bars[locate(focusTime)[0]].number;
  reloadNotation();
  refreshRegroup(locate(focusTime)[0]);
  showCalibration();
}

function bindReview() {
  const toggle = get('review-toggle');
  const time = get('review-time');
  const note = get('review-note');
  toggle.hidden = false;
  toggle.addEventListener('click', () => {
    reviewPanel.hidden = !reviewPanel.hidden;
    toggle.setAttribute('aria-expanded', String(!reviewPanel.hidden));
    if (reviewPanel.hidden) { audition?.stop(); return; }
    time.value = clampTime(timeNow()).toFixed(3);
    refreshRegroup();
    renderReviewMarkers();
    refreshComparison();
  });
  get('review-use-time').addEventListener('click', () => { time.value = clampTime(timeNow()).toFixed(3); });
  get('review-form').addEventListener('submit', event => {
    event.preventDefault();
    if (saving) return;
    if (!validPoint(time.valueAsNumber)) { editNotice('待核点必须落在录音范围内。', 'error'); return; }
    if (draft.reviewMarkers.length >= 1000) { editNotice('最多可保存 1000 个待核点。', 'error'); return; }
    const marker = {id: crypto.randomUUID(), time: time.valueAsNumber, text: note.value.trim()};
    const reviewMarkers = [...draft.reviewMarkers, marker].sort((a, b) => a.time - b.time);
    if (!canWriteScore({...draft, reviewMarkers})) return;
    draft.reviewMarkers = reviewMarkers;
    note.value = '';
    markDirty('已添加待核点。修改尚未保存。');
    renderReviewMarkers();
    renderScore();
  });
  regroupLeft.addEventListener('change', regroupChoices);
  get('regroup-apply').addEventListener('click', () => {
    if (saving || calibrationPending) return;
    const index = bars.findIndex(bar => String(bar.number) === regroupLeft.value);
    try {
      const newBars = DrumRegroup.apply(draft.bars, index, regroupMode.value === 'merge' ? null : Number(regroupMode.value));
      if (!canWriteScore({...draft, bars: newBars})) return;
      draft.bars = newBars;
      markDirty('已应用小节分组。修改尚未保存。');
      replaceNotation(newBars, bars[index].start);
      persistPractice();
    } catch (error) {
      editNotice(error.message, 'error');
    }
  });
  get('compare-toggle').addEventListener('click', event => {
    const panel = get('compare-panel');
    panel.hidden = !panel.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) audition?.stop();
    else comparison?.refresh();
  });
  get('review-save').addEventListener('click', saveEdits);
  get('review-discard').addEventListener('click', () => editDiscard.click());
}

function bindOverlay() {
  const toggle = get('overlay-toggle');
  const volume = get('overlay-volume');
  get('overlay-controls').hidden = false;
  toggle.addEventListener('change', async () => {
    volume.disabled = !toggle.checked;
    try {
      await drumOverlay.setEnabled(toggle.checked);
    } catch {
      toggle.checked = false;
      volume.disabled = true;
      showMessage('无法开启谱面鼓声，请检查浏览器音频设置。');
    }
  });
  volume.addEventListener('input', () => drumOverlay.setVolume(volume.valueAsNumber));
}

function bindStemStyle() {
  const select = get('stem-style');
  try { stemStyle = localStorage.getItem(stemPreferenceKey) === 'split' ? 'split' : 'up'; }
  catch { /* The current page can still use either style. */ }
  select.value = stemStyle;
  select.addEventListener('change', () => {
    stemStyle = select.value;
    try { localStorage.setItem(stemPreferenceKey, stemStyle); }
    catch { /* The current page retains the selection. */ }
    engraving.redraw();
  });
}

function bindEditing() {
  editBar.replaceChildren(...bars.map(({ number }) => new Option(barLabel(number), number)));
  editToggle.disabled = false;
  refreshEditControls();
  editToggle.addEventListener('click', () => {
    const wasHidden = editPanel.hidden;
    editPanel.hidden = !wasHidden;
    workshop?.memory.editing();
    editToggle.querySelector('span').textContent = wasHidden ? '收起编辑' : '编辑谱面';
    editToggle.setAttribute('aria-expanded', String(wasHidden));
    if (wasHidden && !calibrationPending) {
      if (!dirty) editBar.value = bars[Math.max(0, currentBar)].number;
      showCalibration();
    }
    if (wasHidden && !dirty && !calibrationPending) editNotice(savedEdits ? '已载入本地修改。' : '谱面修改不会改变录音或分轨。');
  });
  editBar.addEventListener('change', showCalibration);
  if (project.stickingSchemaVersion === 1) {
    const hint = editPanel.querySelector('.edit-header p');
    const hitHint = hint.textContent;
    stickingToggle.hidden = false;
    showSticking.closest('label').hidden = false;
    get('export-sticking').closest('label').hidden = false;
    showSticking.addEventListener('change', renderScore);
    stickingToggle.addEventListener('click', () => {
      stickingEdit = !stickingEdit;
      stickingToggle.setAttribute('aria-pressed', String(stickingEdit));
      stickingToggle.textContent = stickingEdit ? '返回鼓点编辑' : '编辑左右手';
      hint.textContent = stickingEdit ? '在已有鼓击上选择 L（左手）或 R（右手），用 — 清除。' : hitHint;
      renderEditMatrix();
    });
  }
  const pending = () => {
    calibrationPending = true;
    editNotice('校准参数尚未应用。请先应用校准，再保存谱面。');
    refreshEditControls();
  };
  for (const control of [firstBeat, meter]) control.addEventListener('input', pending);
  get('edit-use-playhead').addEventListener('click', () => {
    firstBeat.value = timeNow().toFixed(3);
    pending();
  });
  get('edit-apply').addEventListener('click', applyCalibration);
  editSave.addEventListener('click', saveEdits);
  editDiscard.addEventListener('click', () => {
    if (!confirm('放弃当前未保存的谱面和校准？')) return;
    const previous = baseDraft();
    dirty = calibrationPending = false;
    draft = previous;
    revisions?.saved(true);
    audition?.stop();
    replaceNotation(previous.bars, timeNow());
    annotationEditor?.reset();
    annotationEditor?.render();
    renderReviewMarkers();
    editNotice('已还原到上次保存的谱面。');
    refreshComparison();
  });
  window.addEventListener('beforeunload', (event) => {
    if (dirty || calibrationPending) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

play.addEventListener('click', togglePlay);
seek.addEventListener('input', () => seekAnnotation(Number(seek.value)));
speed.addEventListener('change', () => {
  const rate = Number(speed.value);
  rounds?.exit();
  setPracticeSpeed(rate);
  persistPractice();
});
tracks.forEach((button) => button.addEventListener('click', () => {
  if (project) { selectTrack(button.dataset.track); persistPractice(); }
}));
function setScoreView(showGrid) {
  if (!bars.length || showGrid === gridView) return;
  gridView = showGrid;
  get('staff-view').setAttribute('aria-pressed', String(!gridView));
  viewButton.setAttribute('aria-pressed', String(gridView));
  renderScore();
  persistPractice();
}
viewButton.addEventListener('click', () => setScoreView(true));
get('staff-view').addEventListener('click', () => setScoreView(false));
loopButton.addEventListener('click', () => {
  if (!bars.length) return;
  if (coach.lessonActive) {coach.exitLesson(false); return;}
  loop = !loop;
  if (!loop) coach.setCount(false);
  updateLoopUI();
  keepLoop(timeNow());
  persistPractice();
});
for (const [input, other, isStart] of [[loopStart, loopEnd, true], [loopEnd, loopStart, false]]) {
  input.addEventListener('change', () => {
    exactLoop = null;
    if (isStart ? input.selectedIndex > other.selectedIndex : input.selectedIndex < other.selectedIndex) other.value = input.value;
    coach.changeSelection();
    updateLoopUI();
    keepLoop(timeNow());
    persistPractice();
  });
}
document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return;
  if (event.defaultPrevented || event.repeat || event.key !== ' ' || event.target.closest('button, input, select, a, summary, [role="button"]')) return;
  event.preventDefault();
  togglePlay();
});
audio.addEventListener('loadedmetadata', () => {
  const pending = transition;
  transition = null;
  if (pending) audio.currentTime = clampTime(pending.time);
  setSpeed();
  updatePlay();
  if (pending?.resume) pending.withCount ? coach.playStart() : requestPlay();
  refresh();
});
audio.addEventListener('play', () => {
  updatePlay();
  cancelAnimationFrame(frame);
  function tick() {
    refresh();
    if (!audio.paused) frame = requestAnimationFrame(tick);
  }
  tick();
});
audio.addEventListener('pause', () => {
  cancelAnimationFrame(frame);
  updatePlay();
  refresh(false);
  persistPractice();
  workshop?.refresh();
});
audio.addEventListener('timeupdate', () => refresh());
audio.addEventListener('seeked', () => { refresh(false); persistPractice(); });
audio.addEventListener('ended', () => {
  if (loop && audio.ended && !audio.seeking && !transition && allowLoop() && !rounds?.wrap()) {
    coach.wrapped();
    jump(selectedLoop().start);
    requestPlay();
  }
  updatePlay();
});
audio.addEventListener('error', () => {
  if (!project) return;
  transition = null;
  updatePlay();
  showMessage('这条音轨无法打开。请尝试切换音轨或重新启动项目。');
});

async function init() {
  if (printMode) document.body.dataset.mode = 'print';
  try {
    if (!BeatroomAPI.belongsHere(query)) {
      location.replace('/?home=1');
      return;
    }
    // A navigation pin is consumed here. Keep saved song URLs portable, while
    // the current document keeps using its original library for API requests.
    if (!printMode && query.has('storage')) {
      const address = new URL(location.href);
      address.searchParams.delete('storage');
      history.replaceState(history.state, '', address);
    }
    const response = await BeatroomAPI.request(`/api/project${songQuery}`, { cache: 'no-store' });
    if (!response.ok) {
      const reason = await response.json().catch(() => null);
      if (!printMode && response.status === 404 && !reason?.code) {
        location.replace('/library.html?missing=1');
        return;
      }
      throw new Error(reason?.error || `服务返回 HTTP ${response.status}，请检查本机服务后重试。`);
    }
    project = await response.json();
    if (!songQuery || query.getAll('song').length !== 1 || query.get('song') !== project.projectId) {
      throw new Error('歌曲地址与曲库不一致，请从曲库重新选择歌曲。');
    }
    get('drills-link').href = BeatroomAPI.link(`/drills.html${songQuery}`);
    practiceKey = ProgressKeys.song(project.projectId, !printMode);
    globalThis.BeatroomMobile?.onProject(project, practiceKey, stemPreferenceKey);
    duration = Number(project.durationSeconds);
    savedEdits = project.edits ?? null;
    if (printMode) {
      const requested = query.get('revision');
      if ((query.has('digest') && query.get('digest') !== project.baseDigest) ||
          project.recoveryRequired || requested === null || !/^\d+$/.test(requested) || Number(requested) !== revision()) {
        throw new Error('谱面保存版本已变化。请从练习页重新打开打印。');
      }
    }
    draft = baseDraft();
    bars = normaliseBars({ ...project.timeline, bars: draft.bars });
    if (!(duration > 0) || !bars.length) throw new Error('没有可播放的音频或小节时间轴');
    assignEvents(draft.events);

    get('project-title').textContent = project.title || '本地鼓谱';
    const estimated = Number(project.estimatedBpm);
    const hasIntro = bars.some((bar) => Number(bar.number) === 0);
    get('project-meta').textContent = [
      project.artist, clockText(duration), `${bars.length - Number(hasIntro)} 小节${hasIntro ? ' + 开头片段' : ''}`,
      Number.isFinite(estimated) && estimated > 0 ? `约 ${Math.round(estimated)} BPM` : '',
      project.demo ? '本机合成示范' : printMode ? '自动拍点' : '',
      printMode ? `修订号 ${revision()}` : '',
    ].filter(Boolean).join(' · ');
    get('sample-credit').hidden = project.projectId !== '9ed241644c86c0422f8e308051b17894ec3f42d9e7e234b43e167f88fe46ca85';
    if (printMode) {
      document.title = `${project.title || '鼓谱'} · ${revisionLabel()}`;
      renderScore();
      document.querySelector('.project').append(get('legend'));
      const printNow = get('print-now');
      printNow.closest('.print-toolbar').hidden = false;
      printNow.disabled = false;
      printNow.addEventListener('click', () => window.print());
      document.body.dataset.revision = revision();
      document.body.dataset.state = 'ready';
      return;
    }
    get('song-backup').href = '/transfer.html?song=' + project.projectId;
    if (project.demo) {
      get('cue-title').textContent = '跟练提示';
      get('score-note').textContent = '鼓谱与示范同源生成。先跟 1、3 拍踩底鼓，熟悉后切换去鼓伴奏。';
    }
    seek.max = duration;
    get('total').textContent = clockText(duration);
    for (const select of [loopStart, loopEnd]) {
      select.replaceChildren(...bars.map(({ number }) => new Option(barLabel(number), number)));
    }
    play.disabled = seek.disabled = !Object.keys(project.tracks).length;
    if (play.disabled) syncTracks();
    document.body.classList.add('paper');
    paper = createPaper();
    paper.init();
    engraving = createEngraving();
    coach.init();
    studio.init();
    bindOverlay();
    bindStemStyle();
    renderScore();
    const permissions = project.capabilities ?? {};
    const editable = Object.hasOwn(project,'edits') && !project.recoveryRequired && permissions.edit !== false;
    const canExport = !project.recoveryRequired && Object.hasOwn(project,'edits') &&
      (editable || permissions.exportMidi || permissions.exportMusicXml || permissions.print);
    if (canExport) bindExport();
    else document.querySelector('.export-panel').hidden = true;
    if (editable) {
      bindEditing();
      if (Object.hasOwn(project, 'reviewSchemaVersion')) bindReview();
      if (Object.hasOwn(project, 'annotationSchemaVersion')) {
        get('annotations-toggle').hidden = false;
        get('annotation-visibility').hidden = false;
        get('export-text-options').hidden = false;
        annotationEditor = createAnnotationEditor({
          read: () => draft.annotations,
          write: rows => {
            // Removing a row is always available to shrink an oversized legacy score.
            if (rows.length >= draft.annotations.length && !canWriteScore({...draft, annotations: rows})) {
              return editStatus.textContent;
            }
            draft.annotations = rows.sort((a, b) => a.start - b.start);
            markDirty();
            renderScore();
            annotationEditor.render();
          },
          jumpTo: seekAnnotation, clock: timeNow, length: () => duration,
          save: saveEdits, enabled: () => !saving,
        });
        get('annotations-toggle').addEventListener('click', () => {
          const panel = get('annotations-panel');
          panel.hidden = !panel.hidden;
          get('annotations-toggle').setAttribute('aria-expanded', String(!panel.hidden));
          if (!panel.hidden && !get('annotation-start').value) annotationEditor.reset();
          annotationEditor.render();
        });
        for (const id of ['show-lyrics', 'show-notes']) get(id).addEventListener('change', renderScore);
      }
    } else {
      editToggle.hidden = true;
      get('notation-help').hidden = true;
    }
    const resume = restorePractice();
    bindBookmarks();
    const preferred = resume?.track ?? 'original';
    selectTrack(project.tracks[preferred] ? preferred : Object.keys(project.tracks)[0]);
    if (play.disabled) showMessage('未找到可用音轨。可以查看谱面，或从曲库恢复备份。');
    jump(resume?.time ?? studio.firstTime());
    if (!resume) {coach.selectPair(); updateLoopUI();}
    rounds.init();
    bindShortLoop();
    bindDrillReturn();
    if (project.recoveryRequired) {
      // Preview only. A missing working copy must not masquerade as an editable r0.
      get('notation-help').hidden = true;
      get('practice-tools').hidden = true;
      get('notation-tools').textContent = '只读恢复';
      get('edit-summary').textContent = '只读';
      revisions = createRevisionTools({apply: snapshot => {
        draft = structuredClone(snapshot);
        replaceNotation(draft.bars, timeNow());
      }});
      revisions.init();
    } else if (editable && project.reviewSchemaVersion) {
      revisions = createRevisionTools({apply: stageScore});
      revisions.init();
      audition = createAudition({apply: (nextBars, time) => stageScore({...draft, bars: nextBars}, time)});
      audition.init();
      comparison = createComparison({apply: stageScore, listen: options => audition.listen(options), stop: () => audition.stop()});
      comparison.init();
    }
    workshop.init();
    deck = createDeck();
    deck.init();
    paper.ready();
    studio.reveal(true);
    if (!editable && !project.recoveryRequired) {
      get('notation-tools').hidden = !canExport;
      get('notation-tools').textContent = '导出';
      if (permissions.reasons?.edit) showMessage(permissions.reasons.edit);
    }
    if (permissions.backup === false) get('song-backup').hidden = true;
    if (audition && permissions.reference !== false && get('reference')) {
      referencePanel = createReferencePanel(audition);
      referencePanel.load(query.get('review')==='1');
    }
    if (!project.recoveryRequired && /^\d+$/.test(query.get('practice') ?? '')) {
      paper.open('practice');
      coach.openAt(query.get('practice'));
    }
    document.body.dataset.state = 'ready';
  } catch (error) {
    document.body.dataset.state = 'error';
    get('project-title').textContent = '项目无法打开';
    showMessage(`读取失败。${error.message}`);
    const back = document.createElement('a');
    back.href = '/library.html';
    back.textContent = '返回曲库';
    get('project-meta').replaceChildren(back);
  }
}

init();
