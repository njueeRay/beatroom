'use strict';

// Keep original indices for both hand annotations and playback. Two events can
// occupy one cell, even at exactly the same time, with different protections.
function derivePracticeLayer(measures, anchors, {locks, keep}, level) {
  const marks = new Map(locks.map(hit => [stickingKey(hit), hit]));
  const whole = new Set(keep.map(({start, end}) => start + '/' + end));
  const omitted = new Map();
  const entries = [];
  let previous, gap = 0;
  for (const bar of measures) {
    const key = bar.start + '/' + bar.end;
    const entry = {bar, hits:[], whole:whole.delete(key)};
    entries.push(entry);
    let first = true;
    bar.refs.forEach((beat, i) => {
      let firstDrum = true, firstHat = true;
      beat.forEach((cell, sub) => {
        if (!cell.size) {
          gap++;
          return;
        }
        const group = {reason:''};
        if (first) group.reason = '小节入口';
        if (gap >= 4 && previous) {
          group.reason = '停顿后进入';
          previous.reason = '停顿前收住';
        }
        if (bar.leading && i === 0) group.reason = '弱起';
        if (!/^\d+\/4$/.test(bar.timeSignature)) group.reason = '保留原拍组';
        const drums = ['kick', 'snare', 'tom'].some(id => cell.has(id));
        for (const [id, indices] of cell) for (const index of indices) {
          const anchor = anchors.get(id)[index];
          const mark = marks.get(stickingKey(anchor));
          if (mark) marks.delete(stickingKey(anchor));
          entry.hits.push({anchor, index, beat:i, sub, group, mark,
            basic:firstDrum && (drums ? id !== 'hihat' : firstHat),
            change:id !== 'hihat' || firstHat});
        }
        if (drums) firstDrum = false;
        if (cell.has('hihat')) firstHat = false;
        if (!bar.leading || i > 0) first = false;
        previous = group;
        gap = 0;
      });
    });
  }
  if (gap >= 4 && previous) previous.reason = '停顿前收住';

  for (const entry of entries) {
    const {bar, hits} = entry;
    entry.removed = 0;
    for (const hit of hits) {
      const {anchor, index, mark, group} = hit;
      const id = anchor.instrument;
      if (mark) hit.reason = mark.accent ? '标记重音' : '已锁定';
      else if (entry.whole) hit.reason = '本节不简化';
      else if (group.reason) hit.reason = group.reason;
      else if (id === 'cymbal') hit.reason = '镲声提示';
      else if (level === 'full') hit.reason = '原谱';
      else if (level === 'changes' && hit.change) hit.reason = id === 'hihat' ? '踩镲数拍' : '保留鼓点变化';
      else if (hit.basic) hit.reason = '保留节拍';
      else {
        hit.reason = id === 'hihat' ? (hit.change ? '先练鼓点' : '减少密集踩镲') : '先打这拍第一下鼓';
        hit.removed = true;
        entry.removed++;
        if (!omitted.has(id)) omitted.set(id, new Set());
        omitted.get(id).add(index);
      }
    }
    if (entry.removed) {
      const refs = bar.refs.map(beat => beat.map(cell => {
        const kept = new Map();
        for (const [id, indices] of cell) {
          const filtered = indices.filter(i => !omitted.get(id)?.has(i));
          if (filtered.length) kept.set(id, filtered);
        }
        return kept;
      }));
      const slots = refs.map(beat => beat.map(cell => new Set(cell.keys())));
      entry.shown = {...bar, refs, slots};
    }
  }
  return {
    entries, unmatched:marks.size + whole.size,
    events(source) {
      if (!omitted.size) return source;
      const result = {...source};
      for (const [id, indices] of omitted) {
        if (source[id]) result[id] = source[id].filter((_, i) => !indices.has(i));
      }
      return result;
    },
  };
}

function createLayers({load, save, changed, listen}) {
  const panel = get('layers-panel');
  const names = {basic:'入门伴奏', changes:'保留关键变化', full:'完整转录'};
  const empty = {locks:[], keep:[]};
  let level = 'full', cache, displayed;
  function disabled() {
    return dirty || calibrationPending || !editPanel.hidden || coach.lessonActive;
  }
  function index() {
    return currentBar >= 0 ? currentBar : locate(timeNow())[0];
  }
  function plan() {
    if (cache?.bars !== bars || cache.level !== level) {
      const state = load() ?? empty;
      cache = {bars, level, state, ...derivePracticeLayer(bars, hitAnchors, state, level)};
    }
    return cache;
  }

  function apply(next) {
    if (disabled()) return;
    if (next && !save(next)) {
      get('layer-notice').textContent = '未能保存，仍使用上次设置。';
      displayed = null;
      refresh();
      return;
    }
    get('layer-notice').textContent = '';
    cache = null;
    changed();
    refresh();
  }

  function renderList(entry) {
    const list = get('layer-list');
    const offset = list.scrollTop;
    const focus = list.contains(document.activeElement) && displayed?.bar === entry.bar
      ? document.activeElement.dataset.row : null;
    const rows = entry.hits.map((hit, i) => {
      const {anchor, mark, beat, sub} = hit;
      const number = beat + 1 - Number(entry.bar.leading);
      const position = number ? '第 ' + number + ' 拍' + ['', '第二格', '后半', '第四格'][sub] : '拍前';
      const name = KIT.find(item => item.id === anchor.instrument).name;
      const label = document.createElement('label');
      const where = document.createElement('b');
      const note = document.createElement('span');
      const select = document.createElement('select');
      where.textContent = position + ' · ' + name;
      if (entry.bar.refs[beat][sub].get(anchor.instrument).length > 1) {
        where.textContent += ' ' + anchor.time + ' 秒' + (anchor.occurrence ? ' #' + (anchor.occurrence + 1) : '');
      }
      note.textContent = (hit.removed ? '略过 · ' : '') + hit.reason;
      label.dataset.removed = !!hit.removed;
      select.dataset.row = i;
      select.setAttribute('aria-label', where.textContent + '，' + anchor.time + ' 秒，第 ' + (anchor.occurrence + 1) + ' 下');
      select.append(new Option('自动', 'auto'), new Option('锁定', 'lock'), new Option('重音', 'accent'));
      select.value = mark ? (mark.accent ? 'accent' : 'lock') : 'auto';
      select.onchange = () => {
        if (disabled() || entry !== plan().entries[index()]) return;
        const {locks, keep} = plan().state;
        const next = locks.filter(row => stickingKey(row) !== stickingKey(anchor));
        if (select.value !== 'auto') next.push({...anchor, accent:select.value === 'accent'});
        apply({locks:next, keep});
      };
      label.append(where, note, select);
      return label;
    });
    list.replaceChildren(...rows);
    if (displayed?.bar === entry.bar) list.scrollTop = offset;
    if (focus != null) rows[focus]?.querySelector('select').focus({preventScroll:true});
    displayed = entry;
  }

  function refresh() {
    if (panel.hidden || get('memory-panel').hidden || !get('layer-options') || !bars.length) return;
    const block = disabled();
    get('layer-options').hidden = block;
    const hint = get('layer-hint');
    if (block) {
      hint.textContent = coach.lessonActive ? '结束分步练习后可切换简化谱。' : '请先保存或放弃改动，退出编辑后再简化。';
      return;
    }
    const {entries, unmatched} = plan();
    const entry = entries[index()];
    const {bar, hits, removed} = entry;
    for (const button of panel.querySelectorAll('[data-layer]')) {
      button.setAttribute('aria-pressed', String(button.dataset.layer === level));
    }
    get('layer-count').textContent = barLabel(bar.number) + ' · ' +
      (hits.length ? (removed ? hits.length + ' 下 → ' : '') + (hits.length - removed) + ' 下' : '休止，默数拍子');
    get('layer-keep').hidden = !entry.whole && (!hits.length || level === 'full');
    get('layer-keep').textContent = entry.whole ? '本节跟随档位' : '本节不简化';
    get('layer-keep').setAttribute('aria-pressed', String(entry.whole));
    get('layer-details').hidden = !hits.length;
    get('layer-listen').disabled = play.disabled;
    const extra = visibleKit().length < KIT.length ? ' 当前只显示和示范已选鼓件。' : '';
    const stale = unmatched ? ' ' + unmatched + ' 处旧标记未匹配，已保留。' : '';
    hint.textContent = ({
      full:'全曲照原谱练。导出始终使用已保存的完整谱。',
      basic:'每拍先练第一组鼓点，保留入口和停顿。',
      changes:'每拍保留第一下踩镲，跟着原谱练鼓点和加花。',
    })[level] + extra + stale;
    if (entry !== displayed) renderList(entry);
  }

  function init() {
    panel.innerHTML = `
      <div id="layer-options">
        <div class="layer-bar">
          <div role="group" aria-label="全曲练习难度" class="layer-levels">
            <button type="button" data-layer="basic">入门伴奏</button>
            <button type="button" data-layer="changes">保留关键变化</button>
            <button type="button" data-layer="full">完整转录</button>
          </div>
          <strong id="layer-count"></strong>
          <button type="button" id="layer-keep"></button>
          <button type="button" id="layer-listen">听本节示范</button>
        </div>
        <details id="layer-details">
          <summary>逐击查看原因、锁定或标重音</summary>
          <p>锁定和重音在三档都保留，不改变声音力度。选「自动」取消标记。</p>
          <div id="layer-list"></div>
        </details>
      </div>
      <p id="layer-hint"></p><p id="layer-notice" role="status"></p>`;
    for (const button of panel.querySelectorAll('[data-layer]')) {
      button.onclick = () => {
        if (disabled() || level === button.dataset.layer) return;
        level = button.dataset.layer;
        apply();
      };
    }
    get('layer-keep').onclick = () => {
      if (disabled()) return;
      const {entries, state} = plan();
      const {bar, whole} = entries[index()];
      const {start, end} = bar;
      const keep = whole ? state.keep.filter(item => item.start !== start || item.end !== end)
        : [...state.keep, {start, end}];
      apply({locks:state.locks, keep});
    };
    get('layer-listen').textContent = project.tracks.backing ? '听本节 · 伴奏＋示范' : '听本节 · 音轨＋示范';
    get('layer-listen').onclick = () => {
      if (disabled()) return;
      const {start, end} = bars[index()];
      rounds.exit();
      if (project.tracks.backing) selectTrack('backing');
      coach.setDemo(true);
      listen(start, end);
    };
    refresh();
  }
  return {
    init, refresh,
    reset() { level = 'full'; cache = null; },
    label:() => disabled() ? names.full : names[level],
    bar:(source, index) => level === 'full' || disabled() ? source : plan().entries[index].shown ?? source,
    events:source => level === 'full' || disabled() ? source : plan().events(source),
  };
}
