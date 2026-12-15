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
        const cell = {time:start + sub * length / 4, index, beat, ids:new Set()};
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
      flat[lo].ids.add(name);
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
  for (const [i,bar] of measures.entries()) {
    const next = measures[i+1], left = measures[i-1];
    const group = groups[i];
    if (!group.length || bar.number <= 0) continue;
    const complete = b => b && b.beats[0] === b.start && b.timeSignature === b.beats.length + '/4';
    if (complete(bar) && next && bar.end === next.start && next.beats[0] === next.start && next?.number === bar.number+1) {
      if (next === measures.at(-1) && next.beats.length === 1 &&
          next.timeSignature === (bar.beats.length+1) + '/4' && bar.beats.length >= 2 && bar.beats.length < 7) {
        add('tail',groups[i+1][0],'末尾只剩一拍','最后一拍独立成节。听听连回前一节是否更顺，录音也可能在此截断。',i);
      }
      if (bar.timeSignature === '2/4' && next.timeSignature === '2/4' && complete(next) &&
          (left?.timeSignature !== '2/4' || measures[i+2]?.timeSignature !== '2/4')) {
        add('pair',group[0],'相邻两个 2/4','可能是真变拍。分别听两次重音和一次重音，判断哪种分法更贴近乐句。',i);
      }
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
