'use strict';

// The eight ruler cells represent measures, not seconds. The original waveform
// below them keeps a continuous recording-time scale, including any pickup.
function deckRange(rows, {start, end}) {
  const first = rows.findIndex(bar => bar.end > start);
  const last = rows.findIndex(bar => bar.end >= end);
  const a = rows[first], b = rows[last];
  const seconds = t => String(+t.toFixed(3));
  const stamp = seconds(start) + ' – ' + seconds(end) + ' 秒';
  const label = n => Number(n) === 0 ? '开头片段' : '第 ' + n + ' 小节';
  let text = stamp;
  if (a && b && start === a.start && end === b.end) {
    text = first === last ? label(a.number) : label(a.number) + ' 至 ' + label(b.number);
  } else if (a && b) {
    // The exclusive end of a beat is the next onset, even across a bar line.
    const from = a.beats.indexOf(start) + 1;
    const to = end === b.end ? b.beats.length : b.beats.indexOf(end);
    if (from > 0 && to > 0) {
      text = first === last
        ? label(a.number) + ' 第 ' + from + (from === to ? '' : '–' + to) + ' 拍'
        : label(a.number) + ' ' + from + ' 拍 至 ' + label(b.number) + ' ' + to + ' 拍';
    }
  }
  return {first, last, text, stamp};
}

function deckWindow(length, index, range) {
  const max = Math.max(0, length - 8);
  const page = Math.floor(index / 8) * 8;
  // Keep a short loop across an eight-bar boundary on one stable page.
  if (range && range.first >= 0 && index >= range.first && index <= range.last &&
      range.last - range.first < 8) {
    return Math.min(max, Math.max(Math.floor(range.first / 8) * 8, range.last - 7));
  }
  return Math.min(max, Math.max(0, page));
}

if (typeof module !== 'undefined') module.exports = {deckRange, deckWindow};

function createDeck() {
  const rail = document.createElement('div');
  const ticks = document.createElement('div');
  const restart = document.createElement('button');
  const name = document.createElement('strong');
  const detail = document.createElement('span');
  const cursor = document.createElement('i');
  let windowStart = -1, active = -1, lastOffset = -1, ready = false;
  let range;

  function renderWindow(first) {
    windowStart = first;
    const selected = loop && selectedLoop();
    const visible = bars.slice(first, first + 8);
    ticks.style.setProperty('--cells', visible.length);
    for (const [offset, bar] of visible.entries()) {
      const i = first + offset;
      const tick = ticks.children[offset];
      tick.dataset.index = i;
      tick.textContent = Number(bar.number) === 0 ? '引' : String(bar.number).padStart(2, '0');
      tick.title = '跳到' + barLabel(bar.number);
      tick.setAttribute('aria-label', tick.title);
      tick.hidden = false;
      const chosen = selected && bar.start < selected.end && bar.end > selected.start;
      tick.classList.toggle('in-range', !!chosen);
      if (chosen) {
        const left = Math.max(0, selected.start - bar.start) / (bar.end - bar.start);
        const right = Math.max(0, bar.end - selected.end) / (bar.end - bar.start);
        tick.style.setProperty('--begin', left * 100 + '%');
        tick.style.setProperty('--finish', right * 100 + '%');
        tick.classList.toggle('begins', selected.start >= bar.start);
        tick.classList.toggle('ends', selected.end <= bar.end);
      }
    }
    for (let i = visible.length; i < 8; i++) ticks.children[i].hidden = true;
    active = -1;
  }

  function position() {
    if (!ready || !bars[currentBar]) return;
    const first = deckWindow(bars.length, currentBar, range);
    if (first !== windowStart) renderWindow(first);
    const bar = bars[currentBar];
    if (active !== currentBar) {
      active = currentBar;
      for (const tick of ticks.children) {
        if (+tick.dataset.index === active && !tick.hidden) tick.setAttribute('aria-current', 'location');
        else tick.removeAttribute('aria-current');
      }
      if (!loop) detail.textContent = barLabel(bar.number);
    }
    const at = Math.max(0, Math.min(1, (timeNow() - bar.start) / (bar.end - bar.start)));
    const offset = Math.round(10000 * (currentBar - first + at) / Math.min(8, bars.length));
    if (offset !== lastOffset) {
      cursor.style.left = offset / 100 + '%';
      lastOffset = offset;
    }
  }

  function sync() {
    if (!ready) return;
    range = loop ? deckRange(bars, selectedLoop()) : null;
    name.textContent = loop ? '循环重来' : '本节重来';
    restart.disabled = play.disabled;
    restart.classList.toggle('with-loop', loop);
    if (range) detail.textContent = range.text;
    restart.title = range ? '从循环起点重新播放 · ' + range.stamp : '从当前小节重新播放';
    windowStart = -1;
    position();
  }

  function init() {
    const deck = play.closest('.transport');
    restart.id = 'deck-restart';
    restart.type = 'button';
    restart.append(loopButton.querySelector('.ui-icon').cloneNode(true), name, detail);
    restart.onclick = () => {
      coach.stopAudio();
      jump(loop ? selectedLoop().start : bars[currentBar].start);
      togglePlay();
    };
    rail.className = 'deck-rail';
    ticks.id = 'deck-bars';
    ticks.setAttribute('role', 'group');
    ticks.setAttribute('aria-label', '按小节跳播，跳出选区将关闭循环');
    for (let i = 0; i < 8; i++) {
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.onclick = () => seekAnnotation(bars[+tick.dataset.index].start);
      ticks.append(tick);
    }
    cursor.className = 'deck-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    rail.append(ticks, cursor, deck.querySelector('.wave-line'));
    deck.prepend(restart, rail);
    deck.querySelector('.sources').before(speed.closest('label'));
    play.setAttribute('aria-keyshortcuts', 'Space');
    ready = true;
    sync();
  }
  return {init, sync, position};
}
