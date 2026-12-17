'use strict';

// Pair exact occurrences before considering time offsets. A simultaneous hand
// or cymbal must not become the replacement for an unchanged hit.
const DrumComparison = (() => {
  const names = {kick:'底鼓', snare:'军鼓', tom:'通鼓', hihat:'踩镲', cymbal:'镲'};
  const kinds = {
    add:'疑似漏击', remove:'疑似多击', repeated:'疑似重击', swap:'疑似鼓件不同',
    shift:'落点不同', downbeat:'首拍待核', grouping:'分组待核', pulse:'拍点不同',
  };
  const order = (a,b) => a.time - b.time;
  const key = hit => hit.instrument + '/' + hit.time;

  function occurrences(events, instrument) {
    const counts = new Map();
    return events[instrument].map(time => {
      const occurrence = counts.get(time) ?? 0;
      counts.set(time, occurrence + 1);
      return {instrument, time, occurrence};
    }).sort(order);
  }

  // Inputs are sorted. Never pair a hit twice, even in rolls or unison.
  function pair(left, right, tolerance, matched) {
    const a = [], b = [];
    let i = 0, j = 0;
    while (i < left.length && j < right.length) {
      const delta = left[i].time - right[j].time;
      if (delta < -tolerance) a.push(left[i++]);
      else if (delta > tolerance) b.push(right[j++]);
      else matched(left[i++], right[j++]);
    }
    return [a.concat(left.slice(i)), b.concat(right.slice(j))];
  }

  function protection(original, draft, memory) {
    const marked = new Map();
    for (const hit of memory?.locks ?? []) marked.set(key(hit), hit.accent ? '重音标记' : '锁定鼓点');
    for (const hit of draft.sticking) marked.set(key(hit), '左右手标记');
    // Also protect deletions. A slightly jittered new analysis can otherwise
    // silently resurrect a removed note when a different hit is replaced.
    const edited = {};
    for (const instrument of Object.keys(names)) {
      const [removed, added] = pair(occurrences(original,instrument), occurrences(draft.events,instrument), 0, () => {});
      edited[instrument] = removed.concat(added).sort(order);
    }
    return hit => {
      if (!hit) return '';
      if (!memory) return '无法读取本机锁定记录';
      if (marked.has(key(hit))) return marked.get(key(hit));
      if (memory.keep.some(bar => bar.start <= hit.time && bar.end > hit.time)) return '整节保留';
      const times = edited[hit.instrument];
      let lo = 0, hi = times.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid].time < hit.time - .05) lo = mid + 1;
        else hi = mid;
      }
      return times[lo]?.time <= hit.time + .05 ? '手动增删或移动' : '';
    };
  }

  function pulses(bars) {
    return bars.flatMap(bar => bar.beats.map((time, i) => ({
      time, first:i === 0, signature:bar.timeSignature,
    })));
  }

  function meterDifferences(rows, barsA, barsB) {
    function add(kind, a, b) {
      rows.push({kind, a, b, time:a?.time ?? b.time, meter:true,
        reason:'拍表只供对照。听清重拍后，可在「小节重分组」或「编辑谱面」里调整。'});
    }
    function compare(x, y) {
      // A small timestamp offset must not obscure a changed meter or turn a
      // new downbeat on the old fourth beat into a mere timing adjustment.
      if (x.first !== y.first || x.first && x.signature !== y.signature) add('grouping', x, y);
      else if (x.time !== y.time) add(x.first ? 'downbeat' : 'pulse', x, y);
    }
    const [a, b] = pair(pulses(barsA), pulses(barsB), 0, compare);
    const [left, right] = pair(a,b,.25,compare);
    for (const x of left) add(x.first ? 'downbeat' : 'pulse', x, null);
    for (const y of right) add(y.first ? 'downbeat' : 'pulse', null, y);
  }

  function differences(original, draft, candidate, memory) {
    const rows = [];
    const blocked = protection(original, draft, memory);
    function add(kind, a, b) {
      rows.push({kind, a, b, time:a?.time ?? b.time, reason:blocked(a) || blocked(b)});
    }
    let left = [], right = [];
    for (const instrument of Object.keys(names)) {
      const a = occurrences(draft.events, instrument);
      const b = occurrences(candidate.events, instrument);
      for (const hits of [a,b]) hits.forEach((hit,i) => {
        if (hit.time - hits[i-1]?.time <= .03 || hits[i+1]?.time - hit.time <= .03) hit.close = true;
      });
      const rest = pair(a,b,0,() => {});
      const [removed, added] = pair(...rest,.05,(x,y) => add('shift',x,y));
      left = left.concat(removed);
      right = right.concat(added);
    }
    const [removed, added] = pair(left.sort(order),right.sort(order),.03,(x,y) => add('swap',x,y));
    for (const x of removed) add(x.close ? 'repeated' : 'remove', x, null);
    for (const y of added) add(y.close ? 'repeated' : 'add', null, y);
    meterDifferences(rows, draft.bars, candidate.timeline.bars);
    return rows.sort(order);
  }

  // Recompute on click so an intervening edit or a newly locked hit in a
  // second tab cannot change the meaning of the selected operation.
  function stage(original, draft, candidate, memory, row) {
    const sig = item => item ? [item.instrument, item.time, item.occurrence].join('/') : '';
    const match = differences(original,draft,candidate,memory).find(item =>
      item.kind === row.kind && sig(item.a) === sig(row.a) && sig(item.b) === sig(row.b));
    if (!match || match.reason || match.meter) return null;
    const next = structuredClone(draft);
    const {a,b} = match;
    if (a) {
      const times = next.events[a.instrument];
      let remaining = a.occurrence;
      const index = times.findIndex(t => t === a.time && remaining-- === 0);
      if (index < 0) return null;
      times.splice(index, 1);
    }
    if (b) {
      const times = next.events[b.instrument];
      times.push(b.time);
      times.sort((x,y) => x-y);
    }
    return next;
  }

  function describe(hit) {
    if (!hit) return '此处没有';
    const name = hit.instrument ? names[hit.instrument] + (hit.occurrence ? ' 第 ' + (hit.occurrence + 1) + ' 下' : '')
      : hit.signature + (hit.first ? ' 首拍' : ' 拍点');
    return name + ' · ' + hit.time.toFixed(3) + ' 秒';
  }
  return {kinds, differences, stage, describe, protection};
})();

if (typeof module !== 'undefined') module.exports = DrumComparison;

function createComparison({apply, listen, stop}) {
  const {kinds, differences, stage, describe} = DrumComparison;
  const field = id => get('compare-' + id);
  const panel = field('panel');
  const phases = {
    preparing:'检查本机环境', separation:'分离音轨', transcription:'识别鼓点',
    timing:'分析拍点', finishing:'核对候选谱',
  };
  let job, candidate, current, range, poll, index = 0, rows = [], visible = [];
  let started = false, listing = false, pending = false, generation = 0;

  function locks() {
    try {
      const {memory = {}} = JSON.parse(localStorage.getItem(practiceKey) || '{}');
      if (validMemory(memory,duration)) return memory.layers ?? {locks:[], keep:[]};
    } catch { /* Stay read-only if the saved practice record cannot be checked. */ }
    return null;
  }

  async function request(id, action) {
    const params = new URLSearchParams(songQuery);
    if (id) params.set('id',id);
    const path = '/api/reanalysis' + (action === 'cancel' ? '/cancel' : '');
    const response = await BeatroomAPI.request(path + '?' + params, action
      ? {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'}
      : {cache:'no-store'});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '请求失败，请刷新候选列表。');
    return result;
  }

  function showJob() {
    const active = {queued:'等待分析引擎',validating:'核对候选谱',committing:'保存候选谱',
      cancelling:'正在取消'}[job?.state] || phases[job?.phase];
    field('start').hidden = !!active;
    field('start').disabled = pending || listing;
    field('cancel').hidden = !active;
    field('cancel').disabled = pending || listing || ['committing','cancelling'].includes(job?.state);
    field('refresh').disabled = pending || listing;
    if (!field('select').value) field('hint').hidden = !!active || pending;
    field('status').textContent = pending ? (active ? '正在取消…' : '正在提交…')
      : active ? active + '… 可以继续练习。'
      : job?.phase === 'failed' ? '识别失败。' + (job.error || '请重试。')
      : job?.phase === 'cancelled' ? '已取消，原谱和已有候选均保留。'
      : '在本机生成独立候选，原曲和当前谱保持不变。';
  }

  async function readCandidate(id) {
    const token = ++generation;
    if (!field('stop').hidden) stop();
    candidate = current = null;
    field('content').hidden = true;
    field('hint').hidden = false;
    field('hint').textContent = id ? '正在核对候选与原曲…' : '还没有候选谱。点「重新识别」开始。';
    if (!id) return;
    try {
      const result = await request(id);
      if (token !== generation) return;
      const next = result.candidate;
      const limit = Math.min(duration,draft.bars.at(-1).end);
      if (next?.id !== id || !Number.isFinite(next.timeline?.durationSeconds) ||
          Math.abs(next.timeline.durationSeconds - duration) >= .001 ||
          next.timeline.bars.some(bar => bar.beats.some(time => time >= limit)) ||
          Object.values(next.events).some(hits => hits.some(time => time >= limit))) {
        throw new Error('候选与当前曲目不匹配。');
      }
      const {name, version, separator, transcriber, device} = next.engine;
      field('source').textContent = [next.source, name + ' ' + version, separator, transcriber, device,
        next.eventCount + ' 下', next.beatCount + ' 拍'].join(' · ');
      field('hint').textContent = '';
      field('filter').value = '';
      index = 0;
      candidate = next;
      refresh();
      field('content').hidden = false;
    } catch (error) {
      if (token !== generation) return;
      candidate = null;
      field('hint').textContent = '无法打开这份候选。' + error.message + ' 可换一份或刷新重试。';
    }
  }

  async function list(force = false) {
    if (listing || pending) return;
    clearTimeout(poll);
    listing = true;
    showJob();
    try {
      const result = await request();
      if (pending) return;
      const select = field('select');
      const last = select.value;
      const completed = phases[job?.phase] && result.job?.phase === 'done';
      job = result.job;
      field('error').textContent = '';
      select.replaceChildren(...result.candidates.map(item => new Option(
        new Date(item.createdAt).toLocaleString('zh-CN',{hour12:false}) + ' · ' + item.engine.version, item.id)));
      select.hidden = !select.options.length;
      if (!completed && result.candidates.some(item => item.id === last)) select.value = last;
      if (force || select.value !== last || !candidate && !last) readCandidate(select.value);
      if (phases[job?.phase]) poll = setTimeout(() => list(), 1800);
    } catch (error) {
      field('error').textContent = '无法更新列表。' + error.message;
    } finally {
      listing = false;
      showJob();
    }
  }

  async function run(action) {
    if (pending) return;
    clearTimeout(poll);
    pending = true;
    showJob();
    try {
      job = (await request(action === 'cancel' ? job.id : null, action)).job;
      field('error').textContent = '';
    } catch (error) {
      field('error').textContent = error.message + ' 可刷新查看进度。';
      return;
    } finally {
      pending = false;
      showJob();
    }
    list();
  }

  function choose(next) {
    if (!field('stop').hidden) stop();
    index = next;
    current = visible[index];
    field('result').textContent = '';
    field('detail').hidden = !current;
    if (!current) return;
    const {a,b,kind,reason,time,meter} = current;
    const excerpt = auditionWindow(draft.bars,time);
    if (!excerpt) {
      field('detail').hidden = true;
      field('result').textContent = '该差异已超出当前拍表，请刷新后重新核对。';
      return;
    }
    const left = Math.min(a?.time ?? time, b?.time ?? time);
    const right = Math.max(a?.time ?? time, b?.time ?? time);
    range = {
      start:Math.max(0,left-8,Math.min(excerpt.start,left-.12)),
      end:Math.min(duration,right+8,Math.max(excerpt.end,right+.12)),
    };
    field('prev').disabled = !index;
    field('next').disabled = index + 1 === visible.length;
    field('bar').value = String(excerpt.number);
    field('count').textContent = (index + 1) + ' / ' + visible.length;
    field('place').textContent = barLabel(excerpt.number) + ' · ' +
      (excerpt.beat ? '第 ' + excerpt.beat + ' 拍' : '拍前') + ' · ' + kinds[kind];
    field('before').textContent = describe(a);
    const delta = a && b ? Math.round((b.time - a.time) * 1000) : 0;
    const offset = delta ? ' · ' + (delta > 0 ? '晚 ' : '早 ') + Math.abs(delta) + ' 毫秒' : '';
    field('after').textContent = describe(b) + offset;
    field('range').textContent = range.start.toFixed(3) + ' – ' + range.end.toFixed(3) + ' 秒' +
      (meter ? ' · 两版均叠加节拍，请听强拍。' : ' · 对照同一段录音。');
    field('reason').textContent = meter ? reason : reason ? '已保护 · ' + reason + '，仅供试听。' : '';
    field('apply').hidden = !!reason;
    field('apply').textContent = b ? (a ? '替换这一击' : '补上这一击') : '移除这一击';
  }

  function filter() {
    const kind = field('filter').value;
    visible = kind ? rows.filter(row => row.kind === kind) : rows;
    // Jump by recording position, even when the two bar maps disagree.
    const barJump = field('bar');
    let barIndex = 0;
    const options = [];
    visible.forEach((row,i) => {
      while (barIndex + 1 < draft.bars.length && row.time >= draft.bars[barIndex].end) barIndex++;
      const number = String(draft.bars[barIndex].number);
      if (options.at(-1)?.value === number) return;
      const option = new Option(barLabel(number), number);
      option.dataset.row = i;
      options.push(option);
    });
    barJump.replaceChildren(...options);
    barJump.hidden = options.length < 2;
    choose(Math.max(0,Math.min(index,visible.length - 1)));
  }

  function refresh() {
    if (!started) { started = true; list(); }
    if (!candidate) return;
    rows = differences(project.events,draft,candidate,locks());
    field('summary').textContent = rows.length
      ? '按当前谱定位。差异只供核对，逐击采纳后可撤销。' : '鼓点和拍表一致，无需修改。';
    const select = field('filter');
    select.hidden = !rows.length;
    const previous = select.value;
    const options = [new Option('全部差异 · ' + rows.length,'')];
    for (const [kind,label] of Object.entries(kinds)) {
      const count = rows.filter(row => row.kind === kind).length;
      if (count) options.push(new Option(label + ' · ' + count,kind));
    }
    select.replaceChildren(...options);
    if (options.some(item => item.value === previous)) select.value = previous;
    filter();
  }

  function init() {
    panel.innerHTML = `
      <div class="compare-row">
        <button id="compare-start" type="button">重新识别</button>
        <button id="compare-cancel" type="button" hidden>取消识别</button>
        <select id="compare-select" aria-label="选择候选生成时间和版本" hidden></select>
        <button id="compare-refresh" type="button">刷新列表</button>
        <p id="compare-status" role="status"></p>
      </div>
      <p id="compare-error" role="alert"></p>
      <p id="compare-hint" role="status"></p>
      <div id="compare-content" hidden>
        <p id="compare-source"></p>
        <div class="compare-row">
          <select id="compare-filter" aria-label="筛选差异"></select>
          <select id="compare-bar" aria-label="跳到当前谱的小节"></select>
          <p id="compare-summary"></p>
        </div>
        <div id="compare-detail" hidden>
          <div class="compare-row">
            <strong id="compare-place" aria-live="polite"></strong>
            <button id="compare-prev" type="button">上一处</button>
            <span id="compare-count"></span>
            <button id="compare-next" type="button">下一处</button>
          </div>
          <div class="compare-pair">
            <button id="compare-a" aria-pressed="false" type="button">
              <b>A · 听当前谱</b><span id="compare-before"></span>
            </button>
            <button id="compare-b" aria-pressed="false" type="button">
              <b>B · 听候选谱</b><span id="compare-after"></span>
            </button>
          </div>
          <div class="compare-row">
            <button id="compare-drums" type="button" aria-pressed="false">听原鼓</button>
            <button id="compare-stop" type="button" hidden>停止</button>
            <p id="compare-range"></p>
            <button id="compare-apply" type="button"></button>
          </div>
          <p id="compare-reason"></p>
        </div>
        <p id="compare-result" role="status"></p>
      </div>`;
    field('start').onclick = () => run('start');
    field('cancel').onclick = () => run('cancel');
    field('refresh').onclick = () => list(true);
    field('select').onchange = event => readCandidate(event.target.value);
    field('filter').onchange = () => { index = 0; filter(); };
    field('bar').onchange = event => choose(Number(event.target.selectedOptions[0].dataset.row));
    field('prev').onclick = () => choose(index - 1);
    field('next').onclick = () => choose(index + 1);
    field('stop').onclick = stop;
    field('drums').disabled = !project.tracks.drums && !project.tracks.original;
    if (!project.tracks.drums) field('drums').textContent = '听原曲';
    for (const id of ['a','b','drums']) {
      const button = field(id);
      button.onclick = () => {
        if (!candidate || !current) return;
        stop();
        const useB = id === 'b';
        const source = id !== 'drums' ? 'score' : project.tracks.drums ? 'drums' : 'original';
        field('stop').hidden = false;
        listen({...range, source, button, click:!!current.meter,
          events:useB ? candidate.events : draft.events,
          bars:useB ? candidate.timeline.bars : draft.bars,
          label:button.querySelector('b')?.textContent ?? button.textContent,
          onStop:() => {field('stop').hidden = true;}});
      };
    }
    field('apply').onclick = event => {
      if (!candidate || !current || current.reason || event.detail > 1) return;
      const next = stage(project.events,draft,candidate,locks(),current);
      if (!next) {
        refresh();
        field('result').textContent = '谱面或锁定记录已变动，已保留当前谱，请重新核对。';
        return;
      }
      const summary = field('apply').textContent + ' · ' + describe(current.b ?? current.a);
      const accepted = apply(next,current.time);
      field('result').textContent = accepted === false ? '请先完成校准，或等待保存结束。'
        : summary + '。已放入草稿，点「保存谱面」后生效。';
    };
  }
  return {init, refresh, locks};
}
