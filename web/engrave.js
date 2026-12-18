'use strict';

// Only reflow from the selected pair onward. Earlier lines keep their positions.
function paperOffset(index) {
  if (coach?.lessonActive) return loopStart.selectedIndex;
  if (!loop || paperColumns === 1) return 0;
  // A meter edit may have moved a bar before its selectors get refreshed.
  const first = exactLoop ? locate(exactLoop.start, 0)[0] : loopStart.selectedIndex;
  const pair = exactLoop
    ? exactLoop.end > bars[first].end && exactLoop.end <= bars[first + 1]?.end
    : loopEnd.selectedIndex === first + 1;
  return pair && index >= first ? first : 0;
}

// A fill begins on the final beat and includes the entire next downbeat.
// Saved ranges may start between beats, or include a pickup with no pulse.
function fillCounts(a, b, {start, end}) {
  if (!a.beats.length || a.beats.at(-1) !== start || b.beats[0] !== b.start ||
      end !== (b.beats[1] ?? b.end)) return null;
  const n = a.beats.length;
  const counts = ['〇一二三四五六七八九十'[n] || String(n), '', '', ''];
  const slots = a.slots.at(-1);
  for (const i of [1,2,3]) if (slots[i].size) counts[i] = ['', 'e', '和', 'a'][i];
  return [counts, ['一']];
}

// Project seconds through each beat's own width, never through an average BPM.
function staffPoint(time, bar, cells) {
  if (time <= bar.start) return 0;
  if (time >= bar.end) return 100;
  if (!bar.beats.length) return 100 * (time - bar.start) / (bar.end - bar.start);
  if (time < bar.beats[0]) return cells[0].x * (time - bar.start) / (bar.beats[0] - bar.start);
  const i = bar.beats.findIndex((_, j) => time < (bar.beats[j+1] ?? bar.end));
  const start = bar.beats[i];
  const end = bar.beats[i+1] ?? bar.end;
  return cells[i].x + cells[i].width * (time - start) / (end - start);
}

if (typeof module !== 'undefined') module.exports = {fillCounts, staffPoint};

// The most crowded bar sets the minimum row width, in staff coordinates.
// Leave room for a second cymbal head and keep the last subdivision in bounds.
function minimumStaffWidth(source) {
  let width = 257;
  for (const {slots} of source) {
    const dense = slots.some(beat => beat.some((slot, i) =>
      slot.has('cymbal') && slot.has('hihat') && beat[i+1]?.size));
    width = Math.max(width, 45 + slots.length * (dense ? 81 : 56));
  }
  return width;
}

// Tab moves between bars and lyrics. Arrows explore the beats without seeking.
function navigateMeasure(event, index) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const {node, beats} = graphics[index];
  const i = beats.indexOf(event.target);
  if (i === -1 && !event.target.matches('.bar-name,.measure')) return;
  if (event.key === 'Enter' || event.key === ' ') {
    if (event.target.matches('button')) return;
    event.preventDefault();
    seekAnnotation(i < 0 ? bars[index].start : bars[index].beats[i]);
    return;
  }
  if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  event.preventDefault();
  const target = event.key === 'Home' ? -1 : event.key === 'End' ? beats.length - 1 :
    i + (event.key === 'ArrowLeft' ? -1 : 1);
  (beats[Math.min(target, beats.length - 1)] || node.querySelector('.bar-name')).focus();
}

function createEngraving() {
  const zoom = get('staff-zoom'), columns = get('staff-columns');
  const pref = 'studio/staff-layout';
  let drawingWidth, minWidth, previous, signature;
  for (let n = 75; n <= 150; n += 5) zoom.add(new Option(n + '%',n));
  zoom.value = '100';
  try {
    const saved = JSON.parse(localStorage.getItem(pref));
    if (saved && [...zoom.options].some(o => o.value === saved.zoom)) zoom.value = saved.zoom;
    if (saved && [...columns.options].some(o => o.value === saved.columns)) columns.value = saved.columns;
  } catch { /* A damaged or disabled preference must not block playback. */ }
  function change() {
    try {
      localStorage.setItem(pref, JSON.stringify({zoom:zoom.value,columns:columns.value}));
    } catch { /* Keep this tab usable without persistence. */ }
    redraw();
  }
  columns.onchange = zoom.onchange = change;
  get('staff-minus').onclick = () => { zoom.selectedIndex--; change(); };
  get('staff-plus').onclick = () => { zoom.selectedIndex++; change(); };
  get('staff-reset').onclick = () => { zoom.value = '100'; columns.value = '0'; change(); };

  function layout() {
    const w = score.clientWidth || previous || 600;
    previous = w;
    const range = loop && selectedLoop();
    const paired = range && range.last === range.first + 1;
    const target = +columns.value;
    const automatic = target === 0;
    const compact = w < 650;
    const scale = (compact ? .97 : 1.18) * +zoom.value / 100;
    if (minWidth === undefined) minWidth = minimumStaffWidth(bars) - 7;
    const limit = Math.max(1, Math.floor(w / (minWidth * scale)));
    const preferred = paired || coach.lessonActive ? 2 : Math.min(4, Math.floor(w / (335 * scale)));
    const fitted = Math.max(1,Math.min(limit,automatic ? preferred : target));
    // A pair stays together while reading. In the grid preserve the simple one/two-column layout.
    const narrow = matchMedia('(max-width:680px)').matches;
    paperColumns = gridView ? (narrow || w < 580 ? 1 : 2) : automatic && narrow ? 1 : fitted;
    drawingWidth = Math.max(minWidth, w / paperColumns / scale) + 7;
    const overflow = minWidth * scale > w + .01;
    const withHands = showSticking.checked && draft.sticking.length;
    const height = (stemStyle === 'split' ? 96 : 77) + (withHands ? 43 : 0);
    const s = score.style;
    s.setProperty('--columns', String(paperColumns));
    s.setProperty('--staff-min', (minWidth * scale) + 'px');
    s.setProperty('--stave', (height * scale) + 'px');
    get('staff-controls').hidden = gridView;
    const summary = get('staff-summary');
    const label = gridView ? '显示设置' : '谱面 ' + zoom.value + '%';
    if (summary.textContent !== label) summary.textContent = label;
    get('staff-minus').disabled = zoom.selectedIndex === 0;
    get('staff-plus').disabled = zoom.selectedIndex === zoom.length-1;
    const status = get('staff-status');
    const value = overflow ? '每行 1 节，左右滑动读谱或缩小谱面' :
      !automatic && fitted < target ? '每行 ' + fitted + ' 节，当前宽度放不下 ' + target + ' 节' :
        '每行 ' + paperColumns + ' 节' + (automatic ? ' · 随窗口调整' : '');
    if (status.textContent !== value) status.textContent = value;
    score.classList.toggle('one-column', paperColumns === 1);
    score.classList.toggle('scroll-staff', overflow);
    signature = drawingWidth + '/' + stemStyle + '/' + height;
  }

  function prepare(row, i) {
    row.marker = (i - paperOffset(i)) % paperColumns === 0;
    row.signature = signature;
    row.stemStyle = stemStyle;
    if (row.targets !== row.beats) row.beats.forEach((beat,j) => {
      beat.setAttribute('tabindex', '-1');
      beat.setAttribute('role','button');
      beat.setAttribute('aria-label', barLabel(bars[i].number) + '第 ' + (j+1) + ' 拍，按回车跳转');
    });
    row.targets = row.beats;
    if (gridView) return;
    const viewBox = row.node.querySelector('.notation').viewBox.baseVal;
    const width = viewBox.width;
    row.cells = row.beats.map(beat => ({
      x:100 * (beat.x.baseVal.value - 4) / width,
      width:100 * beat.width.baseVal.value / width
    }));
    row.unit = 100 / width;
    row.top = viewBox.y;
    row.height = viewBox.height;
  }
  function render() {
    graphics.forEach((row, i) => {
      const number = bars[i].number;
      row.node.querySelector('.bar-name').textContent = +number ? String(number).padStart(2, '0') : '拍前';
      prepare(row, i);
    });
  }
  // Preserve the lyric DOM, hit identities and selection during a line break.
  function reflow() {
    let byHit;
    const focus = document.activeElement;
    let nextFocus;
    graphics.forEach((row, i) => {
      const marker = (i - paperOffset(i)) % paperColumns === 0;
      if (row.signature === signature && row.marker === marker) return;
      if (row.stemStyle === stemStyle) {
        const meterChange = i && bars[i - 1].timeSignature !== bars[i].timeSignature;
        staffLayouts.get(row.node.querySelector('.notation'))(drawingWidth, !i || marker || meterChange);
        prepare(row, i);
        return;
      }
      byHit ??= new Map(showSticking.checked ? draft.sticking.map(item => [stickingKey(item), item]) : []);
      const fragment = document.createDocumentFragment();
      const beats = renderStaff(fragment, practiceBar(bars[i], i), i, byHit);
      row.node.querySelector('.notation').replaceWith(fragment);
      row.beats.forEach((old, j) => {
        if (old === focus) nextFocus = beats[j];
        beats[j].setAttribute('class', old.getAttribute('class'));
      });
      row.beats = beats;
      prepare(row, i);
    });
    nextFocus?.focus({preventScroll:true});
  }

  function redraw() {
    if (!graphics.length || !score.clientWidth) return;
    markLoop();
    if (score.contains(document.activeElement)) {
      document.activeElement.scrollIntoView({block:'nearest',inline:'nearest'});
    } else studio.reveal(true);
  }
  function cue(row, counts, tail) {
    const cell = tail ? row.cells[0] : row.cells.at(-1);
    const line = document.createElement('div');
    line.className = 'fill-counts';
    counts.forEach((text, i) => {
      if (!text) return;
      const syllable = document.createElement('span');
      syllable.style.left = cell.x + 8 * row.unit + i * (cell.width - 5 * row.unit) / 4 + '%';
      syllable.dataset.beat = tail ? 1 : row.beats.length;
      syllable.textContent = text;
      line.append(syllable);
    });
    row.node.querySelector('.notation').after(line);
  }
  function markLoop() {
    const range = loop && selectedLoop();
    const pair = range && range.last === range.first + 1;
    const counts = pair && !gridView && fillCounts(practiceBar(bars[range.first], range.first), bars[range.last], range);
    layout();
    if (!gridView) reflow();
    for (const node of score.querySelectorAll('.phrase-bracket,.fill-counts,.phrase-shade')) node.remove();
    graphics.forEach((row, i) => {
      const {node} = row;
      node.classList.toggle('pair-start', !!pair && i === range.first);
      node.classList.toggle('pair-end', !!pair && i === range.last);
      node.classList.remove('top-label');
      if (!range || i < range.first || i > range.last || gridView) return;
      const bar = bars[i];
      const left = staffPoint(range.start, bar, row.cells);
      const right = staffPoint(range.end, bar, row.cells);
      node.style.setProperty('--range-start', left + '%');
      node.style.setProperty('--range-end', right + '%');
      node.classList.toggle('top-label', left < 20 && !(counts && i === range.last && right < 75));
      const bracket = document.createElement('div');
      bracket.className = 'phrase-bracket';
      bracket.style.left = left + '%';
      bracket.style.right = 100 - right + '%';
      bracket.classList.toggle('starts', i === range.first);
      bracket.classList.toggle('ends', i === range.last);
      if (counts) {
        if (i === range.first) {
          const title = document.createElement('strong');
          title.textContent = '过门接首拍';
          bracket.append(title);
        }
        cue(row, counts[i - range.first], i === range.last);
      }
      row.content.append(bracket);
      if (left > 0 || right < 100) {
        node.querySelector('.notation').prepend(svg('rect', {
          class:'phrase-shade', x:4 + left / row.unit, y:row.top+1, rx:3,
          width:(right - left) / row.unit, height:row.height-2,
          fill:'none', 'pointer-events':'none'
        }));
      }
    });
    position();
  }
  function position() {
    const row = graphics[currentBar];
    if (!row || gridView) return;
    const cell = row.cells[currentBeat];
    row.node.style.setProperty('--cursor', (cell?.x ?? 0) + '%');
    const frame = row.content.parentElement;
    if (cell && frame.scrollWidth > frame.clientWidth + 1) {
      const start = cell.x * row.content.clientWidth / 100;
      const end = start + cell.width * row.content.clientWidth / 100;
      if (start < frame.scrollLeft || end > frame.scrollLeft + frame.clientWidth) {
        frame.scrollLeft = Math.max(0,start - frame.clientWidth * .15);
      }
    }
  }
  return {render, loop:markLoop, position, redraw, layout:() => { minWidth = undefined; layout(); }, width:() => drawingWidth};
}
