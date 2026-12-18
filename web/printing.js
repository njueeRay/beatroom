'use strict';

// A4 portrait with 12 mm margins. Changing the line length stretches only
// the white space between hits. The same plan is used for preview and PDF.
function printPlan(bars, options) {
  const read = (key, valid, fallback) => {
    const values = options.getAll(key);
    const n = Number(values[0]);
    return values.length === 1 && String(n) === values[0] && valid(n) ? n : fallback;
  };
  const target = read('printBars', n => Number.isInteger(n) && n >= 1 && n <= 4, 3);
  const size = read('printSize', n => n >= 75 && n <= 150 && n % 5 === 0, 100);
  const rowWidth = 186 * 96 / 25.4;
  const scale = .88 * size / 100;
  function minimum(bar) {
    // Allow extra clearance for sixteenths and offset cymbals.
    let beat = 38;
    for (const slots of bar.slots) {
      for (const [i, hit] of slots.entries()) {
        if (i % 2 && hit.size) beat = Math.max(beat, 56);
        if (hit.has('hihat') && hit.has('cymbal')) {
          beat = Math.max(beat, i % 2 || slots[i+1]?.size ? 81 : 46);
        }
      }
    }
    return 38 + bar.slots.length * beat;
  }
  const minima = bars.map(minimum);
  const rows = [];
  for (let start = 0; start < bars.length;) {
    let columns = target;
    while (columns > 1 && minima.slice(start, start + columns).some(w => w * scale > rowWidth / columns)) {
      columns--;
    }
    const fitted = Math.min(scale, rowWidth / columns / minima[start]);
    const width = rowWidth / columns / fitted + 7;
    rows.push({start, columns, width, scale:fitted});
    start += columns;
  }
  const reduced = rows.filter(row => row.columns < target).length;
  const fitted = rows.filter(row => row.scale < scale).length;
  let summary = `每行 ${target} 节 · 音符 ${size}% · 共 ${rows.length} 行`;
  if (reduced) summary += `。为避免重叠，${reduced} 行少排小节`;
  if (fitted) summary += `。${fitted} 行超长小节单独缩小`;
  return {target, size, rows, summary};
}

function bindPrintLayout() {
  const key = 'studio/print-layout';
  const columns = get('print-bars');
  const size = get('print-size');
  for (let n = 1; n <= 4; n++) columns.add(new Option(n + ' 节', n));
  for (let n = 75; n <= 150; n += 5) size.add(new Option(n + '%', n));
  let saved;
  try { saved = localStorage.getItem(key); } catch { /* Device preferences are optional. */ }
  const previous = printPlan([], new URLSearchParams(saved || ''));
  columns.value = String(previous.target);
  size.value = String(previous.size);
  function describe() {
    get('print-summary').textContent = printPlan(bars, exportQuery('pdf')).summary;
  }
  function change() {
    describe();
    try {
      const settings = new URLSearchParams({printBars:columns.value, printSize:size.value});
      localStorage.setItem(key, settings.toString());
    } catch { /* Keep working if preference storage is unavailable. */ }
  }
  get('exports').addEventListener('toggle', event => {
    if (event.target.open) describe();
  });
  get('print-close').onclick = () => {
    get('exports').open = false;
    get('exports').querySelector('summary').focus();
  };
  columns.onchange = size.onchange = change;
  get('print-reset').onclick = () => {
    columns.value = '3';
    size.value = '100';
    change();
  };
}

if (typeof module !== 'undefined') module.exports = {printPlan};
