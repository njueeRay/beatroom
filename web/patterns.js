'use strict';

// Compare the written grid, independent of tempo, section labels and practice filters.
const DrumPatterns = (() => {
  const anchor = ({start,end}) => start + '/' + end;
  const names = {kick:'底鼓', snare:'军鼓', hihat:'踩镲', cymbal:'镲', tom:'通鼓'};
  const positions = ['正拍', '第 2 格', '后半拍', '第 4 格'];
  const values = {1:'十六分音符', 2:'八分音符', 4:'四分音符'};

  function readBar(bar) {
    const beats = bar.slots.map((beat,i) => {
      // These are the same chord lengths as the staff notation in app.js.
      const cells = beat.map((slot,j) => {
        const kit = [...slot].sort();
        const span = j === 0 && !beat.slice(1).some(s => s.size) ? 4 :
          j % 2 === 0 && !beat[j+1].size ? 2 : 1;
        return {kit, span};
      });
      const hits = cells.reduce((n,cell) => n + cell.kit.length,0);
      const key = cells.map(({kit,span}) => kit.length ? kit.join('+') + span : '').join(',');
      return {key,hits,cells,start:bar.slotStarts[i],end:bar.slotStarts[i+1] ?? bar.end};
    });
    const [count,unit] = bar.timeSignature.split('/').map(Number);
    const hits = beats.reduce((n,b) => n + b.hits,0);
    const last = beats.at(-1);
    const previous = beats.slice(0,-1).map(b => b.end - b.start).sort((a,b) => a-b);
    const cut = previous.length && last.end - last.start < .6 * previous[Math.floor(previous.length/2)];
    let part = '';
    if (bar.leading || +bar.number === 0) part = '弱起';
    else if (unit !== 4) part = '单独数拍';
    else if (beats.length < count || cut || count < 2) part = '短节';
    else if (beats.length !== count || count > 7) part = '单独数拍';
    const key = bar.timeSignature + '/' + beats.map(b => b.key).join('/');
    return {bar, beats, key, part, hits};
  }

  function describe(a,b) {
    const changes = new Map();
    for (const [j,before] of a.cells.entries()) {
      const after = b.cells[j];
      const list = ids => ids.map(id => names[id]).join('、');
      const removed = list(before.kit.filter(id => !after.kit.includes(id)));
      const added = list(after.kit.filter(id => !before.kit.includes(id)));
      const common = list(before.kit.filter(id => after.kit.includes(id)));
      const details = [];
      if (removed && added) details.push(removed + '换成' + added);
      else if (added) details.push('多了' + added);
      else if (removed) details.push('少了' + removed);
      if (common && before.span !== after.span) details.push(common + '变为' + values[after.span]);
      if (!details.length) continue;
      const key = details.join('，');
      if (!changes.has(key)) changes.set(key,[]);
      changes.get(key).push(positions[j]);
    }
    return (b.hits ? '' : '空一拍，') +
      [...changes].map(([text,where]) => where.join('和') + text).join('，');
  }

  function differences(a,b) {
    if ([a,b].some(row => row.part === '弱起' || !row.bar.timeSignature.endsWith('/4'))) return null;
    const diff = [];
    for (let i=0; i<Math.max(a.beats.length,b.beats.length); i++) {
      const from = a.beats[i], to = b.beats[i];
      if (from?.key === to?.key) continue;
      const text = !from ? '仅对照小节有这一拍' : !to ? '仅参考小节有这一拍' : describe(from,to);
      diff.push({i,text,from,to});
    }
    return diff;
  }

  function letter(index) {
    return (index < 26 ? '' : letter(Math.floor(index/26)-1)) + String.fromCharCode(65 + index%26);
  }

  // A variation is its own group. Match one changed beat to a representative,
  // never a chain of increasingly different variations. Sparse bars can abstain.
  function families(groups) {
    const candidates = new Map();
    const roots = [];
    const order = [...groups].sort((a,b) => b.members.length-a.members.length || a.head.index-b.head.index);
    let pair, alternative;
    for (const group of order) {
      const {beats,hits,bar} = group.head;
      const keys = beats.map((_,i) => bar.timeSignature + '/' +
        beats.map((beat,j) => i === j ? '*' : beat.key).join('/'));
      let match;
      if (!group.manual) {
        for (const [i,key] of keys.entries()) {
          const other = candidates.get(key);
          if (!other || other.head.key === group.head.key) continue;
          const common = hits - beats[i].hits;
          const score = 2 * common / (hits + other.head.hits);
          if (common >= 2 && score >= 2/3 && (!match || score > match.score)) match = {other,score,i};
        }
      }
      if (match) {
        const {other,i} = match;
        group.base = other;
        const sibling = other.variants.find(g => g.beat === i);
        if (sibling && !pair) pair = [sibling.head.index,group.head.index];
        alternative ??= [other.head.index,group.head.index];
        group.beat = i;
        other.variants.push(group);
      } else {
        roots.push(group);
        if (!group.manual) for (const key of keys) if (!candidates.has(key)) candidates.set(key,group);
      }
    }
    let n = 0;
    const taken = new Set(roots.map(g => g.name));
    for (const group of roots) {
      if (!group.manual && group.members.length === 1 && !group.variants.length) continue;
      while (taken.has(letter(n))) n++;
      group.label = group.name || letter(n++);
      group.variants.forEach((variant,i) => {
        variant.label = group.label + (['′','″','‴'][i] || '′' + (i+1));
      });
    }
    return pair || alternative || order[0]?.members.slice(0,2);
  }

  function analyse(bars,edits) {
    const saved = new Map(edits.map(item => [anchor(item),item]));
    const groups = new Map();
    const rows = bars.map((bar,index) => {
      const row = {...readBar(bar),index};
      const seconds = +(bar.end - bar.start).toFixed(2) + ' 秒';
      if (row.part || !row.hits) {
        row.label = row.hits ? row.part : '休止';
        row.detail = [row.part && !row.hits ? row.part : '',bar.timeSignature,seconds].filter(Boolean).join(' · ');
        return row;
      }
      const manual = saved.get(anchor(bar));
      const key = manual ? 'manual/' + bar.timeSignature + '/' + manual.group : row.key;
      saved.delete(anchor(bar));
      if (!groups.has(key)) groups.set(key, {manual, name:manual?.name || '', head:row, members:[], variants:[]});
      row.group = groups.get(key);
      row.group.members.push(index);
      return row;
    });
    const pair = families(groups.values());
    for (const row of rows) {
      const group = row.group;
      if (!group) continue;
      row.label = group.label || '';
      const ref = (group.base || group).head;
      const diff = row.key === ref.key ? [] : differences(ref,row);
      const pauses = row.beats.flatMap((b,i) => b.hits ? [] : [i+1]);
      const first = diff[0];
      row.detail = first ? '第 ' + (first.i+1) + ' 拍' + first.text + (diff.length > 1 ? ' 等 ' + diff.length + ' 处' : '') :
        pauses.length ? '第 ' + pauses.join('、') + ' 拍休止' :
        row.label ? '按 ' + row.bar.timeSignature + ' 数拍' : '听这一节的变化';
    }
    return {rows,pair,unmatched:saved.size};
  }

  // Pin only explicit decisions. Leave old anchors intact if the time grid has moved.
  function edit(edits,rows,from,to,action,name) {
    const source = rows[from].group;
    const target = rows[to].group;
    const next = new Map(edits.map(item => [anchor(item),item]));
    const merge = action === 'merge';
    const members = merge ? [...source.members,...target.members] : target.members;
    const group = crypto.randomUUID();
    const detached = action === 'split' ? crypto.randomUUID() : '';
    for (const i of members) {
      const {start,end} = rows[i].bar;
      const key = anchor(rows[i].bar);
      if (action === 'reset') next.delete(key);
      else if (detached && i === to) next.set(key,{start,end,group:detached,name:''});
      else next.set(key,{start,end,group,name:merge ? source.name || target.name : detached ? target.name : name});
    }
    return [...next.values()];
  }
  return {analyse, differences, edit};
})();

if (typeof module !== 'undefined') module.exports = DrumPatterns;

function createPatterns({load,save,listen,changed}) {
  const panel = get('patterns-panel');
  const field = id => get('pattern-' + id);
  let edits, previous, rows = [], from, to, controlsLocked;
  const lock = () => dirty || calibrationPending || saving;
  const label = row => barLabel(row.bar.number);
  const subtitle = row => row.group ? row.label || '未分组' : row.label + ' · ' + row.detail;
  const playRange = ({start,end}) => listen(start,end);

  function sequence() {
    const strip = field('sequence');
    strip.replaceChildren();
    for (let i = 0; i < rows.length;) {
      const row = rows[i++];
      while (row.group && i < rows.length && rows[i].group === row.group && rows[i].key === row.key) i++;
      const count = i - row.index;
      const button = document.createElement('button');
      const place = document.createElement('span');
      const name = document.createElement('b');
      place.textContent = count > 1 ? row.bar.number + '–' + rows[i-1].bar.number : row.bar.number || '起';
      name.textContent = (row.label || '·') + (count > 1 ? ' × ' + count : '');
      button.append(place,name);
      button.title = '对照' + label(row) + ' · ' + subtitle(row);
      button.setAttribute('aria-label',button.title);
      button.onclick = () => {
        field('to').value = row.index;
        select();
      };
      for (let j=row.index; j<i; j++) rows[j].button = button;
      strip.append(button);
    }
  }

  function select() {
    from = +field('from').value;
    to = +field('to').value;
    const a = rows[from], b = rows[to];
    field('sequence').querySelector('[aria-current]')?.removeAttribute('aria-current');
    b.button.setAttribute('aria-current','true');
    const strip = field('sequence');
    if (strip.clientWidth && (b.button.offsetLeft < strip.scrollLeft ||
        b.button.offsetLeft + b.button.offsetWidth > strip.scrollLeft + strip.clientWidth)) {
      strip.scrollLeft = b.button.offsetLeft - 10;
    }
    const diff = DrumPatterns.differences(a,b);
    const target = b.group;
    const merge = target && a.group && target !== a.group && a.bar.timeSignature === b.bar.timeSignature;
    const incompatible = a.part || b.part || a.bar.timeSignature !== b.bar.timeSignature;
    field('status').textContent = '';
    field('result').textContent = incompatible ?
      [a,b].map(row => row.part || row.bar.timeSignature).join(' → ') + ' · 各自数拍' :
      !diff.length ? (a.hits ? '鼓件、落点和时值相同' : '两节都休止') :
      label(b) + ' 比 ' + label(a) + ' 有 ' + diff.length + ' 拍不同';
    field('diff').replaceChildren(...(diff || []).map(({i,text,from,to}) => {
      const item = document.createElement('div');
      const beat = document.createElement('strong');
      beat.textContent = '第 ' + (i+1) + ' 拍';
      const detail = document.createElement('span');
      detail.textContent = text;
      item.append(beat,detail);
      for (const [row,range] of [[a,from],[b,to]]) {
        if (!range) continue;
        const button = document.createElement('button');
        button.textContent = '听第 ' + row.bar.number + ' 节';
        button.setAttribute('aria-label','听' + label(row) + '第 ' + (i+1) + ' 拍');
        button.onclick = () => playRange(range);
        item.append(button);
      }
      return item;
    }));
    field('tools').hidden = !target || lock();
    if (!target) return;
    field('members').textContent = label(b) + ' · ' + subtitle(b) + ' · 共 ' + target.members.length + ' 节' +
      (merge && target.name && a.group.name ? '（合并后沿用参考组名）' : '');
    field('name').value = target.name;
    field('split').disabled = target.members.length < 2;
    field('merge').disabled = !merge;
    field('reset').disabled = !target.manual;
  }

  function refresh() {
    if (!edits || !bars.length || (previous === bars && controlsLocked === lock())) return;
    previous = bars;
    controlsLocked = lock();
    const plan = DrumPatterns.analyse(bars,edits);
    rows = plan.rows;
    const [x,y] = plan.pair || [];
    from = rows[from] ? from : x ?? 0;
    to = rows[to] ? to : y ?? ((from + 1) % rows.length);
    sequence();
    for (const id of ['from','to']) {
      const select = field(id);
      select.replaceChildren(...rows.map(row => new Option(label(row) + ' · ' + subtitle(row),row.index)));
      select.value = id === 'from' ? from : to;
    }
    field('hint').textContent = [
      controlsLocked ? '请先保存或放弃改谱，再调整分组。' : '',
      plan.unmatched ? plan.unmatched + ' 处旧分组暂未匹配，已保留。' : '',
    ].join(' ').trim();
    select();
  }

  function commit(action) {
    if (lock()) return;
    const name = field('name').value.trim();
    const status = field('status');
    if (action === 'rename' && !name) {
      status.textContent = '请先写一个鼓型名。';
      field('name').focus();
      return;
    }
    const next = DrumPatterns.edit(edits,rows,from,to,action,name);
    if (next.length > 10000 || !save({edits:next})) {
      status.textContent = '分组未能保存，原记录已保留。';
      return;
    }
    edits = next;
    previous = null;
    refresh();
    changed();
    status.textContent = ({rename:'已保存鼓型名', split:'已将对照小节单独分组', merge:'已合并两组', reset:'已恢复本组自动判断'})[action];
  }

  function init() {
    panel.innerHTML = `
      <div id="pattern-sequence" role="group" aria-label="按播放顺序选择对照小节"></div>
      <div class="pattern-pair">
        <label>参考<select id="pattern-from"></select></label><button id="pattern-left">听参考</button>
        <label>对照<select id="pattern-to"></select></label><button id="pattern-right">听对照</button>
        <strong id="pattern-result" aria-live="polite"></strong>
      </div>
      <div id="pattern-diff"></div>
      <details id="pattern-tools">
        <summary>调整鼓型分组</summary>
        <p>按完整谱比较，每拍分四格。相同字母带撇表示一拍有变化，圆点表示还没找到相近鼓型。拆合只改变练习分组。</p>
        <div class="pattern-edit">
          <span id="pattern-members"></span>
          <input id="pattern-name" maxlength="24" aria-label="对照组鼓型名" placeholder="给对照组取个名字">
          <button id="pattern-rename">保存组名</button>
          <button id="pattern-split">拆出对照小节</button>
          <button id="pattern-merge">合并两组</button>
          <button id="pattern-reset">本组恢复自动</button>
        </div>
      </details>
      <p id="pattern-hint"></p><p id="pattern-status" role="status"></p>`;
    edits = load()?.edits || [];
    field('from').onchange = field('to').onchange = select;
    field('left').onclick = () => playRange(rows[from].bar);
    field('right').onclick = () => playRange(rows[to].bar);
    for (const action of ['rename','split','merge','reset']) field(action).onclick = () => commit(action);
    refresh();
  }

  return {init,refresh,at(index) {
    const row = rows[index];
    return row && {label:row.label,detail:row.detail};
  }};
}
