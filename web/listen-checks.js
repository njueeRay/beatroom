'use strict';

// Listening cues are hypotheses about the current score. Never manufacture a hit,
// delete a cymbal or treat a real meter change as an error.
function listeningChecks(measures, events) {
  if (!measures.length) return [];
  const tips = [];
  const groups = measures.map(() => []);
  const flat = [];
  for (const [index, bar] of measures.entries()) {
    for (const [beat, start] of bar.beats.entries()) {
      const length = (bar.beats[beat+1] ?? bar.end) - start;
      for (let sub=0; sub<4; sub++) {
        const cell = {time:start + sub * length / 4, index, beat, ids:new Set(), length};
        groups[index].push(cell);
        flat.push(cell);
      }
    }
  }
  if (!flat.length) return [];
  for (const [name,hits] of Object.entries(events)) {
    for (const hit of hits) {
      const t = Number(typeof hit === 'object' ? hit.time ?? hit.timeSec ?? hit.start : hit);
      if (!Number.isFinite(t) || t < flat[0].time - .06 || t >= measures.at(-1).end) continue;
      let lo = 0, hi = flat.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (t < (flat[mid].time + flat[mid+1].time)/2) hi = mid;
        else lo = mid+1;
      }
      const cell = flat[lo];
      // A roll can collapse to one symbol. Never use that cell to justify a meter change.
      if (cell.ids.has(name) || Math.abs(t-cell.time) > Math.min(.055, cell.length/10)) cell.unclear = true;
      cell.ids.add(name);
    }
  }
  const add = (kind,cell,title,detail,mergeIndex) => tips.push({
    kind, time:cell.time, number:measures[cell.index].number, beat:cell.beat+1,
    title, detail, mergeIndex,
  });
  const first = flat[0];
  if (first.time <= .06 && !first.ids.size && flat.slice(1,5).some(x=>x.ids.size)) {
    add('entrance',first,'开头第一拍','开头紧接着有鼓，第一格却是空的。听听原鼓是否从第一拍就进入。');
  }
  const stamps = groups.map(row=>row.map(c=>[...c.ids].sort().join('+')));
  const complete = b => b && b.beats[0] === b.start && b.timeSignature === b.beats.length + '/4';
  const joined = (a,b) => a && b && a.end === b.start && a.number+1 === b.number;
  const short = b => b?.number > 0 && b.timeSignature === '2/4' && complete(b);

  // An excess of downbeats can fragment a steady passage. Link to the first
  // dense cluster only, without guessing a replacement meter or a new clock.
  // The final bar lacks a following downbeat and can be a truncated excerpt.
  for (let i=0;i+6<measures.length;i++) {
    const row=measures.slice(i,i+6);
    if (!row.every((b,k)=>b.number>0 && complete(b) && joined(b,measures[i+k+1]))) continue;
    const single=b=>b.timeSignature==='1/4';
    const singles=row.filter(single);
    if (singles.length<3 || singles.length===6 ||
        !row.some((b,k)=>k>0 && single(b) && single(row[k-1]))) continue;
    add('fragmented',groups[i+row.indexOf(singles[0])][0],'首拍密集，核对分组',
      '第 '+row[0].number+' 到 '+row[5].number+' 节中有 '+singles.length+
      ' 节标作 1/4。可能把普通拍当成了首拍，也可能是真变拍。听原曲数重音，再决定是否手动校准。');
    break;
  }

  function checkShortRun(i) {
    const first = measures[i], cell = groups[i][0];
    if (short(measures[i-1]) && joined(measures[i-1],first)) return;
    let end = i+2;
    while (short(measures[end]) && joined(measures[end-1],measures[end])) end++;
    const title = end === i+2 ? '相邻两个 2/4' : '连续的 2/4';
    const listen = reason => add('pair',cell,title,reason+'听原曲的重音，先保留原分组。');
    const run = groups.slice(i,end);
    const silent = !run.some(row=>row.some(c=>c.ids.size));
    if (end > i+2) {
      return listen('连续 '+(end-i)+' 节都是 2/4，'+(silent?'谱面没有鼓点。':'可能是持续的两拍子。'));
    }
    if (silent) return listen('这两节的谱面没有鼓点。');

    // Compare occupied sixteenths of local beats. A plain two-beat pattern
    // repeated twice carries no information about where to count four.
    const cells = run.flat();
    if (cells.some(c=>c.unclear)) return listen('有击打落在同一格或偏离拍格。');
    if (cells.some(c=>c.ids.has('tom')) || groups[i+1][0].ids.has('cymbal')) {
      return listen('有通鼓或第二节开头的镲声，可能是过门或新的重音。');
    }
    const body = ['kick','snare'];
    const anchored = run.every(row=>body.every(id=>row.some(c=>c.ids.has(id))));
    const same = run[0].every((c,n)=>body.every(id=>c.ids.has(id)===run[1][n].ids.has(id)));
    if (!anchored || same) return listen('仅凭底鼓和军鼓，分不清数两次两拍还是一次四拍。');

    // Require steady pulse across the candidate and both direct neighbours.
    // Do not look past another meter change or abrupt tempo jump for evidence.
    const pulse = (measures[i+1].end-first.start)/4;
    const steady = row => row.every(c=>Math.abs(c.length-pulse) <= .12*pulse);
    const full = j => measures[j]?.number > 0 && measures[j].timeSignature === '4/4' &&
      complete(measures[j]) && steady(groups[j]);
    if (!steady(cells) || !full(i-1) || !full(end) ||
        !joined(measures[i-1],first) || !joined(measures[i+1],measures[end])) {
      return listen('这两节前后缺少拍速相近的完整 4/4。');
    }
    const pattern = stamps[i].concat(stamps[i+1]);
    const matches = [];
    for (const step of [-1,1]) {
      let prev = step < 0 ? i : i+1;
      for (let n=0;n<3;n++) {
        const j = prev+step;
        const left = Math.min(prev,j);
        if (!full(j) || !joined(measures[left],measures[left+1])) break;
        if (!groups[j].some(c=>c.unclear) && pattern.every((s,k)=>s===stamps[j][k])) matches.push(j);
        prev = j;
      }
    }
    if (matches.length < 2 || !matches.some(j=>j===i-1 || j===end)) {
      return listen('附近没有足够的 4/4 鼓型与这两节吻合。');
    }
    const numbers = matches.sort((a,b)=>a-b).map(j=>measures[j].number).join('、');
    add('pair',cell,title,'连数四拍时，谱面各鼓件的拍位与第 '+numbers+
      ' 节一致。也可能是真变拍，听第三拍是否需要重新数「一」。',i);
  }
  for (const [i,bar] of measures.entries()) {
    const next = measures[i+1], left = measures[i-1];
    const group = groups[i];
    if (!group.length || bar.number <= 0) continue;
    if (complete(bar) && joined(bar,next) && next.beats[0] === next.start) {
      if (next === measures.at(-1) && next.beats.length === 1 &&
          next.timeSignature === (bar.beats.length+1) + '/4' && bar.beats.length >= 2 && bar.beats.length < 7) {
        add('tail',groups[i+1][0],'末尾只剩一拍','最后一拍独立成节。听听连回前一节是否更顺，录音也可能在此截断。',i);
      }
      if (short(bar) && short(next)) checkShortRun(i);
    }
    const both = group.find(c=>c.ids.has('hihat') && c.ids.has('cymbal'));
    if (both) add('unison',both,'两种镲同格','踩镲和另一片镲同时记在这一格。对照原鼓，确认是否都有。');
    if (!left || !next || ![left,bar,next].every(complete) ||
        left.timeSignature !== bar.timeSignature || bar.timeSignature !== next.timeSignature) continue;
    const a = stamps[i-1], b = stamps[i], c = stamps[i+1];
    if (a.filter(Boolean).length < 4 || a.some((v,n)=>v!==c[n])) continue;
    const changes = group.filter((cell,n)=>a[n]!==b[n]);
    if (changes.length === 1) add('contrast',changes[0],'前后两节相同，这一格不同',
      '可能是特意的加花，也可能是漏击或多击。对照这一拍与相邻小节。');
  }
  return tips.sort((a,b)=>a.time-b.time);
}

if (typeof module !== 'undefined') module.exports = {listeningChecks};

function createListeningGuide({listen, stop}) {
  const host = document.createElement('details');
  host.id = 'listen-checks';
  host.innerHTML = `
    <summary>建议复听 <span></span></summary>
    <select aria-label="建议复听位置"></select>
    <p class="check-detail"></p>
    <div class="check-actions">
      <button type="button" id="check-jump">定位</button>
      <button type="button" id="check-drums" aria-pressed="false">听原鼓</button>
      <button type="button" id="check-score" aria-pressed="false">听谱面</button>
    </div>
    <div class="check-actions">
      <button type="button" id="check-keep">保留原样</button>
      <button type="button" id="check-mark">标为待核</button>
      <button type="button" id="check-preview" aria-expanded="false">预览合并</button>
    </div>
    <div id="check-change" hidden>
      <p></p>
      <div class="check-actions">
        <button type="button" id="check-before">听原分组</button>
        <button type="button" id="check-after">听合并后</button>
        <button type="button" id="check-copy">只改副本</button>
      </div>
    </div>
    <p id="check-feedback" role="status"></p>`;
  get('audition-status').parentElement.before(host);
  const clock = typeof createClockReview==='function' && typeof DrumClock!=='undefined'
    ? createClockReview({listen,stop}) : null;
  const selector = host.querySelector('select');
  const feedback = get('check-feedback');
  const skipped = new Set();
  let tips = [], active, proposed;
  function key(tip) {return tip.kind + '@' + tip.time;}
  function choose() {
    active = tips.find(t=>key(t) === selector.value);
    proposed = null;
    get('check-change').hidden = true;
    get('check-preview').setAttribute('aria-expanded','false');
    if (!active) return;
    host.querySelector('.check-detail').textContent = active.detail;
    get('check-drums').disabled = !project.tracks.drums;
    get('check-preview').hidden = active.mergeIndex == null;
    get('check-mark').disabled = draft.reviewMarkers.some(r=>r.time===active.time);
  }
  function refresh() {
    clock?.refresh();
    const old = selector.value;
    tips = listeningChecks(draft.bars,draft.events).filter(t=>!skipped.has(key(t)));
    host.hidden = !tips.length;
    const options = tips.map(t=>new Option(t.number+' 节 · '+t.beat+' 拍 · '+t.time.toFixed(2)+' 秒  '+t.title,key(t)));
    selector.replaceChildren(...options);
    if (tips.some(t=>key(t)===old)) selector.value = old;
    host.querySelector('summary span').textContent = tips.length+' 处';
    choose();
  }
  selector.onchange = () => {stop(); feedback.textContent = ''; choose();};
  get('check-keep').onclick = () => {
    stop();
    skipped.add(key(active));
    refresh();
    if (tips.length) feedback.textContent = '本次已略过，谱面保持原样。';
    else get('audition-marker').focus();
  };
  get('check-jump').onclick = () => {
    stop();
    coach.stopAudio();
    seekAnnotation(active.time);
    get('review-time').value = active.time.toFixed(3);
  };
  get('check-mark').onclick = () => {
    if (saving || calibrationPending || !active) return;
    if (draft.reviewMarkers.length >= 1000) { feedback.textContent='待核点已达上限。'; return; }
    const marker = {id:crypto.randomUUID(),time:active.time,text:active.title};
    const reviewMarkers = [...draft.reviewMarkers,marker].sort((a,b)=>a.time-b.time);
    if (stageScore({...draft,reviewMarkers},marker.time)) feedback.textContent='已加入待核点，可撤销。保存后保留。';
  };
  for (const source of ['drums','score']) get('check-'+source).onclick = e => {
    if (!active) return;
    const range = auditionWindow(draft.bars,active.time);
    if (range) listen({...range,byBeat:true,source,button:e.currentTarget});
  };
  get('check-preview').onclick = () => {
    stop();
    const i = active?.mergeIndex;
    if (i == null || !get('check-change').hidden) return choose();
    const bars = DrumRegroup.apply(draft.bars,i);
    proposed = {...draft,bars};
    get('check-change').hidden=false;
    get('check-preview').setAttribute('aria-expanded','true');
    get('check-change').querySelector('p').textContent = '把第 '+bars[i].number+'、'+(bars[i].number+1)+
      ' 节合为 '+bars[i].timeSignature+'。副本包含当前草稿和音轨，后续节号减一，歌词与鼓点时间不变。原曲练习进度留在本页。';
  };
  for (const mode of ['before','after']) get('check-'+mode).onclick = e => {
    if (!proposed) return;
    const i = active.mergeIndex;
    const {start,end} = proposed.bars[i];
    listen({start,end,bars:mode==='before'?draft.bars:proposed.bars,byBeat:true,click:true,
      label:mode==='before'?'原分组':'合并后',button:e.currentTarget});
  };
  get('check-copy').onclick = async () => {
    if (!proposed || saving || calibrationPending) return;
    stop();
    const button = get('check-copy');
    button.disabled = true;
    try {
      const result = await revisions.saveCopy(proposed);
      if (result) {
        const link = document.createElement('a');
        link.href = '/?song='+encodeURIComponent(result.projectId);
        link.textContent = '打开副本';
        link.target='_blank';
        link.rel='noopener';
        feedback.replaceChildren('原谱未改。',link);
      } else feedback.textContent='未另存，请查看修订栏。';
    } finally {button.disabled=false;}
  };
  host.ontoggle = () => {if (!host.open) stop();};
  return {refresh};
}
