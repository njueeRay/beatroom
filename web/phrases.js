'use strict';

// Bounds are recording seconds. Beat references are suggestions after a score edit.
function createPhrases({load, save, snapshot, apply, changed}) {
  const panel = get('phrase-panel');
  const field = id => get('phrase-' + id);
  const kinds = ['前奏', '主歌', '预副歌', '副歌', '间奏', '桥段', '尾奏', 'A', 'B'];
  const same = (a, b) => a.start === b.start && a.end === b.end;
  const byTime = (a, b) => a.start - b.start || a.end - b.end;
  const stamp = t => {
    const ms = Math.round(t * 1000);
    return clockText(ms / 1000) + ('.' + String(ms % 1000).padStart(3, '0')).replace(/\.?0+$/, '');
  };
  const interval = (a, b) => stamp(a) + ' – ' + stamp(b);
  const contains = (item, time) => item.start <= time && time < item.end;
  let data, locked, selection, editing, previousBars, previousCues, previousRevision;
  let phraseCuts = {};
  function cutMode(start, end) {
    return start ? (end ? 'both' : 'start') : end ? 'end' : undefined;
  }
  function playback(sel) {
    const cuts = cutMode(!sel.lead && isLiteralCut(sel, 'start'), !sel.tail && isLiteralCut(sel, 'end'));
    return loopBounds({start:sel.from, end:sel.to, cuts});
  }

  const validData = value => validPhraseLibrary(value, validRange);

  // Resolve the exclusive end to the previous beat. Do not borrow a neighbouring
  // onset using the playhead's seek tolerance, or the loop may gain a whole beat.
  function at(t, end = false) {
    const index = bars.findIndex(bar => end ? bar.end >= t : bar.end > t);
    const i = index < 0 ? bars.length - 1 : index;
    const bar = bars[i];
    const beat = bar.beats.filter(time => end ? time < t : time <= t).length;
    return {i, bar, beat};
  }
  function references({start, end}) {
    const a = at(start), b = at(end, true);
    return {startBar:+a.bar.number, startBeat:a.beat, endBar:+b.bar.number, endBeat:b.beat};
  }
  function extended({start, end, lead = false, tail = false, cuts}) {
    const a = at(start), b = at(end, true);
    lead = lead && start > 0;
    const from = lead ? Math.max(0, bars[Math.max(0, a.i - 1)].start) : start;
    // The next bar's first beat includes the interval up to its second onset.
    const next = bars[b.i + 1];
    tail = tail && !!next;
    const to = tail ? Math.min(duration, next.beats[1] ?? next.end) : end;
    return {start, end, lead, tail, cuts, from:Math.min(start, from), to:Math.max(end, to)};
  }
  function anchored(item) {
    const ref = item.anchors;
    const a = bars.find(bar => +bar.number === ref.startBar);
    const b = bars.find(bar => +bar.number === ref.endBar);
    if (!a || !b || ref.startBeat > a.beats.length || ref.endBeat > b.beats.length) return null;
    const start = ref.startBeat ? a.beats[ref.startBeat - 1] : a.start;
    const end = b.beats[ref.endBeat] ?? b.end;
    return validRange({start, end}) ? extended({...item, start, end, cuts:undefined}) : null;
  }
  function label(range) {
    const {startBar:a, startBeat:s, endBar:b, endBeat:e} = references(range);
    const beat = n => n ? '第 ' + n + ' 拍' : '拍前';
    return a === b ? barLabel(a) + ' · ' + (s === e ? beat(s) : (s || '拍前') + '–' + e + ' 拍')
      : barLabel(a) + ' ' + beat(s) + ' → ' + barLabel(b) + ' ' + beat(e);
  }
  function range() {
    const r = loop && selectedLoop();
    return r && selection && r.start === selection.from && r.end === selection.to
      ? {start:selection.start, end:selection.end} : null;
  }

  function tell(text, error = false) {
    field('status').textContent = text;
    field('status').classList.toggle('bad', error);
  }
  function select(item, name = '', saved = null, settings) {
    if (!validRange(item)) return tell('起点要早于终点，并且都在这首歌里。', true);
    const picked = {...item, cuts:item.cuts ?? phraseCuts[item.id] ?? (item.kind ? 'both' : undefined)};
    selection = item.from === undefined ? extended(picked) : picked;
    editing = saved;
    field('name').value = name.slice(0, 60).replace(/[\ud800-\udbff]$/, '');
    field('remove').hidden = true;
    field('fine').hidden = true;
    field('adjust').setAttribute('aria-expanded', 'false');
    if (!locked) tell('');
    renderSelection();
    apply(playback(selection), settings);
  }

  function renderSelection() {
    const clip = editing?.anchors ? editing : null;
    const section = editing && !clip;
    const sel = selection;
    field('span').textContent = sel ? interval(sel.from, sel.to) : field('cue').disabled
      ? '点底部波形定位，再用「波形 / 拍位」取起点和终点。'
      : '选段时，直接点歌词或提示也能循环这一句。';
    field('meter').textContent = sel ? label(sel) : '';
    field('timing').hidden = !sel && field('fine').hidden;
    field('actions').hidden = !sel || !field('fine').hidden;
    field('lead').checked = !!sel?.lead;
    field('tail').checked = !!sel?.tail;
    field('lead').disabled = !sel || sel.start <= 0;
    field('tail').disabled = !sel || (!sel.tail && at(sel.end, true).i === bars.length - 1);
    field('save').textContent = clip ? '更新难点' : '保存难点';
    field('copy').hidden = !clip;
    field('section').textContent = section ? '更新段落' : '标为段落';
    field('delete').hidden = !editing;
    field('delete').textContent = section ? '删除段落' : '删除难点';
    field('compare').hidden = true;
    if (clip && clip.revision !== revision()) {
      const next = anchored(clip);
      field('compare').hidden = false;
      field('old').textContent = '原录音 ' + interval(clip.from, clip.to);
      field('snap').disabled = !next;
      field('snap').textContent = next ? '按新拍位 ' + interval(next.from, next.to) : '原拍位已不存在';
      field('snap').onclick = () => select(next, field('name').value, clip);
      field('old').onclick = () => select(clip, field('name').value, clip);
    }
    for (const node of field('saved').querySelectorAll('button')) {
      node.setAttribute('aria-pressed', String(node.dataset.id === editing?.id));
    }
  }

  function chooseBar(i, fill = false) {
    const bar = bars[Math.max(0, Math.min(i, bars.length - 1))];
    if (fill && !bar.beats.length) return tell('这里没有检测到拍点，请用波形选段。', true);
    const last = bar === bars.at(-1);
    const start = fill ? bar.beats.at(-1) : bar.start;
    select({start, end:Math.min(duration, bar.end), tail:fill && !last});
    if (fill && last) tell('已到曲尾，只练最后一拍。');
  }

  function renderCues() {
    const options = field('cue');
    const rows = lyricSpans.filter(validRange);
    const total = new Map(), seen = new Map();
    for (const item of rows) total.set(item.text, (total.get(item.text) || 0) + 1);
    const first = new Option(rows.length ? '点歌词或在此选句' : '没有歌词，可用波形选段', '');
    options.replaceChildren(first, ...rows.map((item, i) => {
      const n = (seen.get(item.text) || 0) + 1;
      seen.set(item.text, n);
      const occurrence = total.get(item.text) > 1 ? '第 ' + n + ' 次 · ' : '';
      return new Option(stamp(item.start) + ' · ' + occurrence + item.text, i);
    }));
    options.disabled = !rows.length;
    options.onchange = () => {
      if (!options.value) return;
      const cue = rows[+options.value];
      options.value = '';
      select(cue, cue.text);
    };
  }

  function showFine(open) {
    field('fine').hidden = !open;
    field('adjust').setAttribute('aria-expanded', String(open));
    field('remove').hidden = true;
    field('actions').hidden = open || !selection;
    field('timing').hidden = !open && !selection;
    if (!locked) tell('');
    if (!open) return renderSelection();
    const bar = at(timeNow()).bar;
    const source = selection || (loop ? selectedLoop() : bar);
    for (const key of ['start', 'end']) {
      const seconds = field(key);
      const barSelect = field(key + '-bar');
      const beatSelect = field(key + '-beat');
      const end = key === 'end';
      seconds.max = duration;
      barSelect.replaceChildren(...bars.map((row, i) => new Option(barLabel(row.number), i)));
      function renderBeats(row, beat) {
        const options = row.beats.map((_, i) => new Option('第 ' + (i+1) + ' 拍', i+1));
        if (row.leading) options.unshift(new Option('拍前', 0));
        beatSelect.replaceChildren(...options);
        beatSelect.value = beat;
      }
      function sync(literal = true) {
        seconds.dataset.literal = String(!!literal);
        const {i, bar:row, beat} = at(seconds.valueAsNumber, end);
        barSelect.value = i;
        renderBeats(row, beat);
      }
      function snap() {
        const row = bars[+barSelect.value];
        const beat = +beatSelect.value;
        seconds.value = end ? (row.beats[beat] ?? row.end) : (row.beats[beat-1] ?? row.start);
        seconds.dataset.literal = 'false';
        preview();
      }
      seconds.value = source[key];
      sync(isLiteralCut(source, key));
      seconds.oninput = () => { sync(); preview(); };
      barSelect.onchange = () => {
        const row = bars[+barSelect.value];
        renderBeats(row, end ? row.beats.length : row.leading ? 0 : 1);
        snap();
      };
      beatSelect.onchange = snap;
      field(key + '-now').onclick = () => {
        seconds.value = Math.min(duration, +timeNow().toFixed(3));
        sync();
        preview();
      };
    }
    field('lead').checked = !!source.lead;
    field('tail').checked = !!source.tail;
    preview();
  }

  function fineRange() {
    const cuts = cutMode(...['start','end'].map(key => field(key).dataset.literal === 'true'));
    return extended({start:field('start').valueAsNumber, end:field('end').valueAsNumber,
      lead:field('lead').checked, tail:field('tail').checked, cuts});
  }

  function preview() {
    const sel = fineRange();
    const valid = validRange(sel);
    field('lead').disabled = !valid || sel.start <= 0;
    field('tail').disabled = !valid || at(sel.end, true).i === bars.length-1;
    const wide = valid && !playableRange(playback(sel)) && enclosingBeats(playback(sel));
    field('preview').textContent = valid ?
      '选中 ' + interval(sel.start, sel.end) + '　实际播放 ' + interval(sel.from, sel.to) +
        (sel.lead ? ' · 提前一小节' : '') + (sel.tail ? ' · 接下节首拍' : '') +
        (wide ? ' · 过短，请扩大到相邻拍。' : '') :
      '请在歌曲范围内输入有效起止时间。';
    field('widen').hidden = !wide;
    if (wide) {
      field('widen').textContent = '扩到 ' + interval(wide.start, wide.end);
      field('widen').onclick = () => {
        for (const key of ['start','end']) {
          field(key).value = wide[key];
          field(key).oninput();
          field(key).dataset.literal = 'false';
        }
        field('lead').checked = field('tail').checked = false;
        preview();
      };
    }
  }

  function renderSaved() {
    const saved = field('saved');
    saved.replaceChildren();
    for (const [items, title] of [[data.sections, '段落'], [data.clips, '难点']]) {
      if (!items.length) continue;
      const strip = document.createElement('div');
      strip.className = 'phrase-strip';
      const heading = document.createElement('strong');
      heading.textContent = title;
      strip.append(heading);
      for (const item of [...items].sort(byTime)) {
        const button = document.createElement('button');
        const title = document.createElement('span');
        title.textContent = item.name;
        const time = document.createElement('time');
        time.textContent = stamp(item.start);
        button.type = 'button';
        button.dataset.id = item.id;
        button.title = item.name + ' · ' + interval(item.start, item.end);
        button.append(title, time);
        button.onclick = () => select(item, item.name, item, item.settings);
        strip.append(button);
      }
      saved.append(strip);
    }
    saved.hidden = !saved.children.length;
  }

  function commit(next, edited) {
    if (locked || !validData(next)) {
      tell('段落或难点数据异常，原记录已保留。请先备份再检查。', true);
      return false;
    }
    const cuts = {};
    for (const {id} of [...next.clips, ...next.sections]) {
      const mode = id === edited ? selection.cuts : phraseCuts[id];
      if (mode) cuts[id] = mode;
    }
    if (!save(next, Object.keys(cuts).length ? cuts : undefined)) {
      tell('保存失败，原记录已保留。请检查浏览器存储或其他标签页。', true);
      return false;
    }
    data = next;
    phraseCuts = cuts;
    renderSaved();
    changed();
    return true;
  }
  function store(section, copy = false) {
    const {start, end, from, to, lead, tail} = selection;
    const key = section ? 'sections' : 'clips';
    const list = data[key];
    const old = !copy && list.find(row => row.id === editing?.id);
    if (!old && list.length >= 100) return tell('已达 100 条，请先删除不用的记录。', true);
    const name = field('name').value.trim() || label(selection);
    const item = {id:old?.id || crypto.randomUUID(), name, start, end};
    if (section) {
      const overlap = list.find(s => s.id !== item.id && s.start < end && start < s.end);
      if (overlap) return tell('与「' + overlap.name + '」重叠，请调整起止位置。', true);
    } else {
      const sectionId = data.sections.find(s => contains(s, start))?.id ?? null;
      const unchanged = old && same(item, old) && old.from === from && old.to === to;
      Object.assign(item, {lead, tail, from, to, sectionId, settings:snapshot(),
        revision:unchanged ? old.revision : revision(),
        anchors:unchanged ? old.anchors : references(item)});
    }
    const next = {...data, [key]:[...list.filter(row => row !== old), item]};
    if (section) next.clips = linkClips(item);
    if (!commit(next, item.id)) return;
    editing = item;
    field('name').value = name;
    field('remove').hidden = true;
    renderSelection();
    tell(section ? '已保存段落。' : '已保存难点和当前练习设置。');
  }
  function confirmDelete() {
    const section = !editing.anchors;
    const count = section ? data.clips.filter(row => row.sectionId === editing.id).length : 0;
    field('confirm-text').textContent = '删除「' + editing.name + '」？';
    field('keep').checked = true;
    field('keep').parentNode.hidden = !count;
    field('keep-count').textContent = '保留关联的 ' + count + ' 个难点';
    field('remove').hidden = false;
    field('cancel').focus();
  }
  function remove() {
    const id = editing.id;
    const next = {
      sections:data.sections.filter(s => s.id !== id),
      clips:data.clips.filter(c => c.id !== id && (c.sectionId !== id || field('keep').checked))
        .map(c => c.sectionId === id ? {...c, sectionId:null} : c),
    };
    if (!commit(next)) return;
    editing = null;
    field('remove').hidden = true;
    renderSelection();
    field('name').focus();
    tell('已删除记录，当前选段仍可练习。');
  }

  function refresh() {
    if (!data) return;
    if (previousCues !== lyricSpans) {
      previousCues = lyricSpans;
      renderCues();
      if (!selection) renderSelection();
    }
    if (previousBars !== bars || previousRevision !== revision()) {
      previousBars = bars;
      previousRevision = revision();
      renderSelection();
      if (!field('fine').hidden) showFine(true);
    }
  }

  function adoptLoop() {
    const current = selectedLoop();
    const matches = data.clips.filter(c => c.from === current.start && c.to === current.end &&
      playback({...c, cuts:phraseCuts[c.id]}).cuts === current.cuts);
    // Several saved arrangements may use identical seconds. Require an explicit
    // selection before overwriting any of them.
    editing = matches.length > 1 ? null : matches[0] ||
      data.sections.find(s => same(current, s) && phraseCuts[s.id] === current.cuts);
    selection = editing?.anchors ? {...editing, cuts:phraseCuts[editing.id]} : extended(current);
    field('name').value = editing?.name || '';
    showFine(false);
  }

  function init() {
    panel.innerHTML = `
      <div class="phrase-row phrase-picker">
        <select id="phrase-cue" aria-label="从歌词或提示选段"></select>
        <div class="phrase-step">
          <button id="phrase-prev" aria-label="选前一小节">‹</button>
          <button id="phrase-bar">当前小节</button>
          <button id="phrase-next" aria-label="选后一小节">›</button>
        </div>
        <button id="phrase-fill" title="从当前小节的最后一拍，练到下一小节第一拍结束">过门接首拍</button>
        <button id="phrase-adjust" aria-expanded="false" aria-controls="phrase-fine">波形 / 拍位</button>
        <div id="phrase-timing" hidden>
          <label><input id="phrase-lead" type="checkbox">提前一小节</label>
          <label><input id="phrase-tail" type="checkbox">接下节首拍</label>
        </div>
      </div>
      <div id="phrase-fine" hidden>
        <p>先在底部波形定位，再取起点和终点。也可以直接输入秒数，或按拍选到末拍结束。</p>
        <div class="phrase-row">
          ${['start', 'end'].map((key, i) => {
            const label = i ? '终点' : '起点';
            return `<div class="phrase-end">
              <strong>${label}</strong>
              <input id="phrase-${key}" aria-label="${label}秒数" type="number" min="0" step="any">
              <button id="phrase-${key}-now" aria-label="用播放位置作为${label}">取当前位置</button>
              <select id="phrase-${key}-bar" aria-label="${label}小节"></select>
              <select id="phrase-${key}-beat" aria-label="${label}拍位"></select>
            </div>`;
          }).join('')}
          <button id="phrase-widen" hidden></button>
          <button id="phrase-apply" class="play">循环选段</button>
          <button id="phrase-close">取消</button>
        </div>
        <p id="phrase-preview" role="status"></p>
      </div>
      <div class="phrase-row phrase-editor">
        <div class="phrase-span"><strong id="phrase-span"></strong><span id="phrase-meter"></span></div>
        <div id="phrase-actions" hidden>
          <button id="phrase-replay" title="从所选片段起点重新循环">重练</button>
          <input id="phrase-name" aria-label="难点或段落名称" list="phrase-kinds" maxlength="60" placeholder="取名或写下哼唱提示">
          <datalist id="phrase-kinds">${kinds.map(name => '<option>' + name + '</option>').join('')}</datalist>
          <button id="phrase-save" class="play">保存难点</button>
          <button id="phrase-copy" hidden>另存难点</button>
          <button id="phrase-section" title="段落只记录所选范围，不含提前和收尾">标为段落</button>
          <button id="phrase-delete" class="phrase-delete" hidden></button>
        </div>
      </div>
      <div id="phrase-compare" class="phrase-row" hidden>
        <span>鼓谱已修改。保留原录音位置，或试听新拍位后更新。</span>
        <button id="phrase-old"></button><button id="phrase-snap"></button>
      </div>
      <div id="phrase-remove" class="phrase-row" hidden>
        <span id="phrase-confirm-text"></span>
        <label><input id="phrase-keep" type="checkbox"><span id="phrase-keep-count"></span></label>
        <button id="phrase-cancel">取消</button><button id="phrase-confirm" class="phrase-delete">确认删除</button>
      </div>
      <p id="phrase-status" role="status"></p>
      <div id="phrase-saved" hidden></div>`;
    const {data:stored, phraseCuts:cuts} = load();
    locked = !validData(stored) || !validPhraseCuts(cuts,stored);
    if (!locked && cuts) phraseCuts = cuts;
    data = locked ? {sections:[], clips:[]} : stored;
    if (locked) {
      tell('段落或难点数据异常，已保留原记录并停用写入。', true);
      field('save').disabled = field('section').disabled = true;
    }
    renderSaved();
    if (loop) adoptLoop();
    for (const picker of [loopStart, loopEnd]) picker.addEventListener('change', adoptLoop);
    field('prev').onclick = () => chooseBar(at(timeNow()).i - 1);
    field('bar').onclick = () => chooseBar(at(timeNow()).i);
    field('next').onclick = () => chooseBar(at(timeNow()).i + 1);
    field('fill').onclick = () => chooseBar(at(timeNow()).i, true);
    field('adjust').onclick = () => showFine(field('fine').hidden);
    field('close').onclick = () => {
      showFine(false);
      field('adjust').focus();
    };
    for (const container of [score, get('line-list')]) {
      container.addEventListener('click', event => {
        if (panel.hidden || !field('fine').hidden || !panel.getClientRects().length) return;
        const node = event.target.closest('[data-line],[data-annotation-id]');
        if (!node) return;
        const cue = lyricSpans.find(row => row.id === (node.dataset.line ?? node.dataset.annotationId));
        if (!validRange(cue)) return;
        event.stopPropagation();
        select(cue, cue.text);
      }, true);
    }
    field('apply').onclick = () => {
      const candidate = fineRange();
      if (validRange(candidate) && !playableRange(playback(candidate))) {
        return tell('选段过短，已保留原练习。请扩大播放范围。', true);
      }
      select(candidate, field('name').value, editing);
    };
    for (const key of ['lead', 'tail']) {
      field(key).onchange = () => {
        if (!field('fine').hidden) return preview();
        const next = extended({...selection, [key]:field(key).checked});
        // Leave the opposite boundary untouched, even after a meter change.
        if (key === 'lead') Object.assign(next, {tail:selection.tail, to:selection.to});
        else Object.assign(next, {lead:selection.lead, from:selection.from});
        select(next, field('name').value, editing);
      };
    }
    field('replay').onclick = () => apply(playback(selection));
    field('save').onclick = () => store(false);
    field('copy').onclick = () => store(false, true);
    field('section').onclick = () => store(true);
    field('delete').onclick = confirmDelete;
    field('cancel').onclick = () => {field('remove').hidden = true; field('delete').focus();};
    field('confirm').onclick = remove;
    refresh();
  }
  function fromBookmark() {
    tell('');
    field('remove').hidden = true;
    if (loop) return adoptLoop();
    selection = editing = null;
    field('name').value = '';
    showFine(false);
  }
  function linkClips(item) {
    return data.clips.map(row => {
      if (contains(item, row.start)) return {...row, sectionId:item.id};
      return row.sectionId === item.id ? {...row, sectionId:null} : row;
    });
  }
  function addSection({start, end, name}) {
    const item = {id:crypto.randomUUID(), start, end, name};
    return commit({sections:[...data.sections,item], clips:linkClips(item)});
  }
  const sections = () => data.sections.map(row => ({...row})).sort(byTime);
  return {init, refresh, range, fill:i => chooseBar(i, true), fromBookmark, sections, addSection};
}
