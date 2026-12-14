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

function createEngraving() {
  function prepare(row, i) {
    row.marker = (i - paperOffset(i)) % paperColumns === 0;
    if (gridView) return;
    const staff = row.node.querySelector('.notation');
    const width = staff.viewBox.baseVal.width - 7;
    // Crop the SVG padding so neighbouring staves meet at the bar line.
    staff.setAttribute('viewBox', '4 17 ' + width + (stemStyle === 'split' ? ' 96' : ' 77'));
    staff.setAttribute('preserveAspectRatio', 'none');
    row.cells = row.beats.map(beat => ({
      x:100 * (beat.x.baseVal.value - 4) / width,
      width:100 * beat.width.baseVal.value / width
    }));
    for (const beat of row.beats) {
      beat.setAttribute('y', 18);
      beat.setAttribute('height', stemStyle === 'split' ? 94 : 75);
    }
    row.unit = 100 / width;
  }
  function render() {
    graphics.forEach((row, i) => {
      const number = bars[i].number;
      row.node.querySelector('.bar-name').textContent = +number ? String(number).padStart(2, '0') : '拍前';
      prepare(row, i);
    });
  }
  // Preserve focused annotations, hit targets and lyric references across a
  // line break. Only measure SVGs that gained or lost a clef need redrawing.
  function reflow() {
    let byHit;
    graphics.forEach((row, i) => {
      if (row.marker === ((i - paperOffset(i)) % paperColumns === 0)) return;
      byHit ??= new Map(showSticking.checked ? draft.sticking.map(item => [stickingKey(item), item]) : []);
      const fragment = document.createDocumentFragment();
      const beats = renderStaff(fragment, practiceBar(bars[i], i), i, byHit);
      row.node.querySelector('.notation').replaceWith(fragment);
      row.beats.forEach((old, j) => beats[j].setAttribute('class', old.getAttribute('class')));
      row.beats = beats;
      prepare(row, i);
    });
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
      node.append(bracket);
      if (left > 0 || right < 100) {
        node.querySelector('.notation').prepend(svg('rect', {
          class:'phrase-shade', x:4 + left / row.unit, y:18, rx:3,
          width:(right - left) / row.unit, height:stemStyle === 'split' ? 94 : 75,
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
  }
  return {render, loop:markLoop, position};
}
