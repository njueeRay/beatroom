'use strict';

// A recording-time suggestion has two listenable ranges. Never inspect drum
// events or infer a section name from a repeated groove.
function suggestSections({sections, annotations, bars, duration, peaks = []}) {
  const byTime = (a, b) => a.start - b.start;
  const overlaps = (a, b) => a.start < b.end && b.start < a.end;
  const available = range => range.start >= 0 && range.start < range.end && range.end <= duration &&
    !sections.some(section => overlaps(section, range));
  const lyrics = annotations.filter(item => item.kind === 'lyric')
    .map(line => ({...line, key:line.text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '')}))
    .sort(byTime);
  const results = [];
  function propose(target, from, evidence) {
    if (!available(target) || overlaps(target, from)) return;
    const section = sections.find(row => row.start <= from.start && row.end >= from.end);
    results.push({start:target.start, end:target.end, source:{start:from.start, end:from.end, name:section?.name},
      ...evidence});
  }

  // Anchor on two different, consecutive lines with similar spacing. Repeated
  // one-word refrains and duplicate timestamps are not boundaries on their own.
  const pairs = new Map();
  function matches(i, j, n) {
    const a = lyrics[i+n], b = lyrics[j+n];
    if (!b || !a.key || a.key !== b.key) return false;
    const gap = a.start - lyrics[i+n-1].start;
    const other = b.start - lyrics[j+n-1].start;
    return Math.min(gap, other) >= .5 && Math.max(gap, other) <= 20 &&
      Math.abs(gap - other) <= .3 * Math.min(gap, other) + .5;
  }
  function span(i, length) {
    const last = lyrics[i+length-1], next = lyrics[i+length];
    if (lyrics[i-1]?.start === lyrics[i].start || next?.start === last.start) return null;
    const gap = last.start - lyrics[i+length-2].start;
    // A missing end is only an estimate. Avoid extending a line through a long instrumental.
    const end = last.end ?? (next && next.start - last.start <= 2 * gap ? next.start : last.start + gap);
    return {start:lyrics[i].start, end:Math.min(end, next?.start ?? duration, duration)};
  }
  for (let j = 0; j + 1 < lyrics.length; j++) {
    const left = lyrics[j].key, right = lyrics[j+1].key;
    if (!left || !right || left === right) continue;
    const key = JSON.stringify([left, right]);
    const i = pairs.get(key);
    if (i === undefined) {
      pairs.set(key, j);
      continue;
    }
    let length = 1;
    while (i + length < j && length < 32 && matches(i, j, length)) length++;
    if (length < 2) continue;
    const a = span(i, length), b = span(j, length);
    if (!a || !b) continue;
    propose(b, a, {lines:length, cue:lyrics[j].text});
    propose(a, b, {lines:length, cue:lyrics[i].text});
  }

  // The server's original-mix envelope is coarse. Only compare a confirmed
  // interval to a bar-aligned translation, never report melody or confidence.
  const density = peaks.length / duration;
  const bin = t => Math.round(t * density);
  function similar(a, b, n) {
    if (n < 24 || b + n > peaks.length) return false;
    let x = 0, y = 0, xx = 0, yy = 0, xy = 0;
    for (let k = 0; k < n; k++) {
      const u = peaks[a+k], v = peaks[b+k];
      x += u; y += v; xx += u*u; yy += v*v; xy += u*v;
    }
    const vx = xx - x*x/n, vy = yy - y*y/n;
    return Math.min(x, y) > n * .03 && Math.min(vx, vy) > n * .0009 &&
      (xy - x*y/n) / Math.sqrt(vx * vy) >= .985;
  }
  const words = range => lyrics.filter(line => line.start < range.end &&
    (line.start >= range.start || line.end > range.start))
    .map(line => line.key);
  for (const section of sections) {
    const length = section.end - section.start;
    if (length < 2 || length * density < 24) continue;
    const anchor = bars.find(bar => bar.start <= section.start && section.start < bar.end);
    if (!anchor) continue;
    const sourceWords = words(section);
    for (const bar of bars) {
      const start = bar.start + (section.start - anchor.start);
      const range = {start, end:start + length};
      if (start >= bar.end || !available(range)) continue;
      if (!similar(bin(section.start), bin(start), bin(section.end) - bin(section.start))) continue;
      const targetWords = words(range);
      if (targetWords.length !== sourceWords.length || targetWords.some((word, i) => word !== sourceWords[i])) continue;
      propose(range, section, {waveform:true});
    }
  }

  // A run of many lines also contains many shorter matches. Offer the longest
  // coherent run once, preferring a confirmed reference when lengths tie.
  const unique = [];
  results.sort((a, b) => (b.lines || 0) - (a.lines || 0) ||
    Number(!!b.source.name) - Number(!!a.source.name) || byTime(a, b));
  for (const item of results) {
    if (!unique.some(other => overlaps(other, item))) unique.push(item);
    if (unique.length >= 100) break;
  }
  return unique.sort(byTime);
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({data}) => {
    if (data.sections.length) {
      try {
        const response = await BeatroomAPI.request('/api/waveform' + data.songQuery, {signal:AbortSignal.timeout(8000)});
        if (response.ok) {
          const {peaks} = await response.json();
          if (Array.isArray(peaks)) data.peaks = peaks;
        }
      } catch { /* Lyric pairs can still be reviewed without a waveform. */ }
    }
    self.postMessage({items:suggestSections(data), missing:data.sections.length > 0 && !data.peaks?.length});
  };
}
if (typeof module !== 'undefined') module.exports = {suggestSections};

function createSections({load, save, sections, listen, apply, manual}) {
  const panel = get('sections-panel');
  const field = key => get('section-' + key);
  const keyOf = row => Math.round(row.start * 1000) + '-' + Math.round(row.end * 1000);
  const stamp = time => {
    const ms = Math.round(time * 1000);
    return clockText(ms / 1000) + ('.' + String(ms % 1000).padStart(3, '0')).replace(/\.?0+$/, '');
  };
  const interval = row => stamp(row.start) + ' – ' + stamp(row.end);
  let signature, worker, items = [], skipped = [], current, missing = false;
  function tell(message, error = false) {
    field('status').textContent = message;
    field('status').classList.toggle('bad', error);
  }
  function choose() {
    current = items.find(row => keyOf(row) === field('choice').value);
    if (!current) return;
    const {source, waveform, lines, cue} = current;
    field('reason').textContent = waveform ? '与已标段落的原曲音量起伏相似' :
      '连续 ' + lines + ' 句歌词重复，从「' + cue + '」开始';
    field('source').textContent = '对照听' + (source.name ? '「' + source.name + '」' : '') + ' ' + interval(source);
    field('name').value = '';
    field('start').value = current.start;
    field('end').value = current.end;
  }
  function render() {
    const visible = items.filter(item => !skipped.includes(keyOf(item)));
    field('choice').replaceChildren(...visible.map((item,i) =>
      new Option('建议 ' + (i+1) + ' / ' + visible.length + '　' + interval(item), keyOf(item))));
    field('candidate').hidden = !visible.length;
    field('empty').hidden = !!visible.length;
    field('empty').textContent = items.length ? '当前建议均已跳过。' :
      '未命名段落 · 暂无足够依据。可先手动标一段，或保存重复出现的连续两句歌词。';
    field('restore').hidden = !skipped.length;
    field('restore').textContent = '恢复已跳过的建议（' + skipped.length + '）';
    field('note').textContent = missing ? '原曲波形暂不可用，仅比较已保存的歌词。' : '';
    choose();
  }
  function setSkipped(next) {
    if (next.length > 100) return tell('已跳过 100 条，请先恢复再选择。', true);
    if (!save({skipped:next})) return tell('跳过记录保存失败，请先备份并刷新。', true);
    skipped = next;
    render();
    tell(next.length ? '已跳过，可随时恢复。' : '已恢复所有跳过的建议。');
  }
  function previewOrApply(commit) {
    const start = field('start').valueAsNumber, end = field('end').valueAsNumber;
    if (!current || !validRange({start, end})) return tell('请选择曲内的起点和终点，起点要早于终点。', true);
    if (!commit) {
      tell('试听选段 ' + interval({start, end}));
      return listen(start, end);
    }
    const name = field('name').value.trim() || '未命名段落';
    const conflict = sections().find(row => start < row.end && row.start < end);
    if (conflict) return tell('与「' + conflict.name + '」重叠，请调整起点或终点。', true);
    if (!apply({start, end, name})) return tell('未能保存，请检查段名和已有段落，或备份后刷新。', true);
    refresh();
    tell('已保存「' + name + '」，可在手动选段中修改或删除。');
  }

  function refresh() {
    if (!panel.getClientRects().length) {
      if (worker) {
        worker.terminate();
        worker = null;
        signature = null;
      }
      if (missing) signature = null;
      return;
    }
    const confirmed = sections();
    const next = JSON.stringify([revision(), confirmed]);
    if (signature === next) return;
    signature = next;
    worker?.terminate();
    field('candidate').hidden = true;
    field('empty').hidden = false;
    field('empty').textContent = '正在比较已保存的歌词和段落…';
    field('restore').hidden = true;
    field('note').textContent = '';
    tell('');
    function stop() {
      worker?.terminate();
      worker = null;
    }
    function failed() {
      stop();
      missing = true;
      field('empty').textContent = '未命名段落 · 暂时无法比较，请手动选段。';
    }
    try {
      worker = new Worker('/sections.js');
      worker.onerror = failed;
      worker.onmessage = ({data}) => {
        stop();
        items = data.items;
        missing = data.missing;
        render();
      };
      worker.postMessage({
        songQuery, duration, sections:confirmed, annotations:savedEdits?.annotations ?? [],
        bars:(savedEdits?.bars ?? project.timeline.bars).map(({start, end}) => ({start, end})),
      });
    } catch { failed(); }
  }

  function init() {
    panel.innerHTML = `
      <p id="section-empty"></p>
      <div id="section-candidate" hidden>
        <div class="section-row">
          <select id="section-choice" aria-label="选择建议段落"></select>
          <span id="section-reason"></span>
          <button id="section-source"></button>
        </div>
        <div class="section-row">
          <label>段名<input id="section-name" maxlength="60" placeholder="未命名段落"></label>
          <label>起点（秒）<input type="number" id="section-start" min="0" step="any"></label>
          <label>终点（秒）<input type="number" id="section-end" min="0" step="any"></label>
          <div class="section-actions">
            <button id="section-listen">试听选段</button>
            <button id="section-apply">应用段落</button>
            <button id="section-skip">跳过</button>
          </div>
        </div>
      </div>
      <div class="section-row">
        <button id="section-manual">手动选段</button>
        <button id="section-restore" hidden></button>
        <span id="section-note"></span>
        <span id="section-status" role="status"></span>
      </div>`;
    skipped = load()?.skipped ?? [];
    field('choice').onchange = () => { choose(); tell(''); };
    field('source').onclick = () => {
      tell('对照试听 ' + interval(current.source));
      listen(current.source.start, current.source.end);
    };
    field('listen').onclick = () => previewOrApply(false);
    field('apply').onclick = () => previewOrApply(true);
    field('skip').onclick = () => setSkipped([...skipped, keyOf(current)]);
    field('restore').onclick = () => setSkipped([]);
    field('manual').onclick = manual;
    refresh();
  }
  return {init, refresh};
}
