'use strict';

// Cut the same recording interval for all three listens. The next bar's
// downbeat lets the player check how the phrase resolves.
function clockExcerpt(plan,offset,context) {
  const {bars,first,rows}=plan;
  const begin=first+offset;
  const end=Math.min(first+rows.length,begin+8);
  const next=bars[end];
  return {
    start:bars[Math.max(0,begin-context)].start,
    end:!context || !next ? bars[end-1].end : context===1 ? next.beats[1] ?? next.end : next.end
  };
}

// Explicit indices are allowed only for locally doubled subdivisions.
// Preserve measured times, including the first anchor and the far boundary.
function guideBeats(times,indices,count,until) {
  if (!Array.isArray(indices) || indices.length!==count || indices[0]!==0) return null;
  const pulse=(until-times[0])/count;
  for (let i=0;i<count;i++) {
    const a=indices[i],b=indices[i+1]??times.length;
    if (!Number.isInteger(a) || !Number.isInteger(b) || b>times.length || (b-a!==1 && b-a!==2)) return null;
    const d=(times[b]??until)-times[a];
    if (!(d>0) || Math.abs(d-pulse)>.2*pulse ||
        (b-a===2 && Math.abs(times[a+1]-times[a]-d/2)>.12*d)) return null;
  }
  return indices.map(i=>times[i]);
}

// A recording section from a verified reference uses two exclusive right
// anchors, one in each score. Do not extrapolate, interpolate, or stretch.
function clockFromGuide(bars,section) {
  const {start,end,meter,step,first,stop,begin,until,calibrate,matched,indices}=section ?? {};
  if (!calibrate || !(matched>0) || ![first,stop,start,end,meter].every(Number.isSafeInteger) ||
      first<1 || stop<=first || start<1 || end<=start || meter<2 || meter>7 || ![1,2].includes(step)) return null;
  const left=bars.findIndex(b=>b.number===start),right=bars.findIndex(b=>b.number===end);
  if (left<0 || right<=left || bars[left].start!==begin || bars[right].start!==until ||
      bars[right].beats[0]!==until || bars[right-1].end!==until) return null;
  const span=bars.slice(left,right);
  const times=span.flatMap(b=>b.beats);
  if (span.some((b,i)=>b.start!==b.beats[0] || b.end!==bars[left+i+1].start) ||
      (!indices && times.length!==(stop-first)*meter*step) || !times.every((t,i)=>t<(times[i+1]??until))) return null;
  const reason='同版参考谱第 '+first+'–'+(stop-1)+' 节 · '+meter+'/4。';
  if (step===1 && !indices) {
    const clock=typeof module!=='undefined' ? require('./clock-repair.js') : DrumClock;
    const grouped=clock.regroupClock(bars,left,right-1,meter,begin);
    return grouped && {...grouped,reason:reason+'保留逐拍秒数，只调整分节。'};
  }

  // A doubled detector pulse is credible only when the two subdivisions
  // are comparable, and the resulting pulse stays steady across the cut.
  const beats=guideBeats(times,indices??times.map((_,i)=>i).filter(i=>i%2===0),(stop-first)*meter,until);
  if (!beats) return null;
  const rows=Array.from({length:stop-first},(_,k)=>({
    number:start+k,timeSignature:meter+'/4',start:beats[k*meter],end:beats[(k+1)*meter]??until,
    beats:beats.slice(k*meter,(k+1)*meter)
  }));
  const delta=rows.length-span.length;
  if (bars.length+delta>5000) return null;
  const suffix=bars.slice(right).map(b=>({...b,number:b.number+delta}));
  return {bars:[...bars.slice(0,left),...rows,...suffix],first:left,last:right-1,rows,
    oldCount:times.length,newCount:beats.length,kind:'pulse',start:begin,end:until,
    reason:reason+(indices?'按两端首拍和谱面保留指定拍点，只跳过中间的细分，鼓点不删。':'每两个拍点数一拍，只保留各对的第一拍，鼓点不删。')};
}

// Regrouping assumes one consistent unit of counting. Repeated jumps by
// nearly a factor of two can turn extra subdivisions into false downbeats.
function hasPulseChanges(rows) {
  const times=rows.flatMap(b=>b.beats);
  let jumps=0;
  for (let i=2;i<times.length;i++) {
    const a=times[i-1]-times[i-2],b=times[i]-times[i-1];
    const ratio=Math.max(a,b)/Math.min(a,b);
    if (ratio>=1.7 && ratio<=2.3 && ++jumps>=2) return true;
  }
  return false;
}

if (typeof module!=='undefined') module.exports={clockExcerpt,clockFromGuide,hasPulseChanges,guideBeats};

function createClockReview({listen,stop}) {
  const host=document.createElement('details');
  host.id='clock-review';
  host.innerHTML=`
    <summary>首拍校准 <span>选一段重新分节</span></summary>
    <div class="clock-fields">
      <label>从<select id="clock-from"></select></label>
      <label>到<select id="clock-to"></select></label>
      <label>每节<select id="clock-meter"></select></label>
      <label>这里数「一」<select id="clock-anchor"></select></label>
    </div>
    <button type="button" id="clock-trial" hidden>试验 · 从全曲鼓声找拍</button>
    <p id="clock-note" aria-live="polite"></p>
    <div id="clock-options" hidden>
      <p id="clock-diff"></p>
      <div class="clock-fields">
        <label>试听候选<select id="clock-phrase"></select></label>
        <label>前后过渡<select id="clock-context">
          <option value="0">只听选段</option>
          <option value="1" selected>前一节与下一拍</option>
          <option value="2">前两节与后一节</option>
        </select></label>
      </div>
      <div id="clock-grid"></div>
      <p>竖线表示拍点，长线是每节的「一」。数拍会叠加谱面鼓声。</p>
      <div class="clock-actions">
        <button type="button" id="clock-drums" aria-pressed="false">原鼓</button>
        <button type="button" id="clock-before" aria-pressed="false">当前数拍</button>
        <button type="button" id="clock-after" aria-pressed="false">候选数拍</button>
      </div>
      <p id="clock-progress" role="status"></p>
      <div class="clock-actions">
        <button type="button" id="clock-stage">放入草稿</button>
        <button type="button" id="clock-cancel">取消</button>
      </div>
      <p id="clock-hint" role="status"></p>
    </div>
    <p id="clock-feedback" role="status"></p>`;
  const field=id=>host.querySelector('#clock-'+id);
  const from=field('from'),to=field('to'),meter=field('meter'),anchor=field('anchor');
  const trial=field('trial'),phrase=field('phrase'),context=field('context');
  const stage=field('stage'),feedback=field('feedback');
  const enabled=new URLSearchParams(location.search).get('clock')==='trial';
  let source,plan,excerpt,requireListen=false,referenceCurrent;
  let progress=new Map(),verifying=null;
  const seconds=t=>t.toFixed(3)+' 秒';
  const range=(a,b)=>a===b?'第 '+a+' 节':'第 '+a+'–'+b+' 节';

  function fingerprint() {
    return JSON.stringify([project.projectId,draft.revision,draft.bars,draft.events]);
  }

  function draw(bars,title) {
    const {start,end}=excerpt;
    const line=document.createElement('div');
    const grid=document.createElement('div');
    line.append(title,grid);
    const labels=[];
    for (const bar of bars) {
      if (bar.start>=end || bar.end<=start) continue;
      bar.beats.forEach((time,index)=>{
        if (time<start || time>=end) return;
        const tick=document.createElement(index?'i':'b');
        tick.style.left=(100*(time-start)/(end-start))+'%';
        tick.title=bar.number+' 节 · '+(index+1)+' 拍 · '+seconds(time);
        if (!index) labels.push(seconds(time));
        grid.append(tick);
      });
    }
    grid.setAttribute('role','img');
    grid.setAttribute('aria-label',title+'首拍 '+labels.join('、'));
    return line;
  }

  function check() {
    if (!plan) return;
    const memory=comparison?.locks();
    const blocked=!memory || memory.keep.some(k=>k.start<plan.end && k.end>plan.start);
    const stale=referenceCurrent && !referenceCurrent();
    const changed=source!==fingerprint();
    if (blocked || stale || changed) progress=new Map();
    const state=(offset,mode)=>progress.get(offset+':'+mode) ?? '未播放';
    let covered=0;
    for (let i=0;i<plan.rows.length;i+=8) {
      if (state(i,'before')==='已播完' && state(i,'after')==='已播完') covered++;
    }
    const count=Math.ceil(plan.rows.length/8);
    const needListen=requireListen && covered<count;
    field('progress').textContent=requireListen ?
      '已对听 '+covered+' / '+count+' 组。本组当前数拍'+state(phrase.value,'before')+
        '，候选数拍'+state(phrase.value,'after')+'。':'';
    stage.disabled=blocked || stale || changed || needListen || !!verifying || project.recoveryRequired || saving || calibrationPending;
    field('hint').textContent=stale?'参考段已变化或标为保留，请回到复核单重新选择。':
      changed?'谱面已更改，请重新选择并试听。':
      blocked?'选段有整节保留标记或无法核对保护状态，只能试听。':
      needListen?'每组都要播完当前和候选数拍。请在「试听候选」逐组选听。':
      verifying?'正在核对复核单与修订…':
      stage.disabled?'请先处理待保存或待校准的内容。':'只改小节和拍点。鼓声、歌词和书签都留在原秒数。';
  }

  function preview() {
    if (!plan) return;
    stop();
    verifying=null;
    excerpt=clockExcerpt(plan,Number(phrase.value),Number(context.value));
    field('grid').replaceChildren(draw(draft.bars,'当前'),draw(plan.bars,'候选'));
    field('drums').disabled=!project.tracks.drums;
    check();
  }

  function show(next,message) {
    stop();
    progress=new Map();
    verifying=null;
    plan=next;
    feedback.textContent='';
    field('options').hidden=!plan;
    field('note').textContent=plan?.reason ?? message;
    if (!plan) return;
    const {first,last,start,end,rows,oldCount,newCount,kind}=plan;
    if (rows.length>8) requireListen=true;
    if (kind==='group' && hasPulseChanges(rows)) {
      requireListen=true;
      field('note').textContent+=' 选段中拍距多次成倍变化，可能混入细分拍。请先听原鼓，必要时缩小选段。';
    }
    const action=kind==='pulse'?'改动拍点':'只重分组';
    field('diff').textContent=action+' · '+range(draft.bars[first].number,draft.bars[last].number)+
      '（'+seconds(start)+' – '+seconds(end)+'） · '+(last-first+1)+' 节 '+oldCount+' 拍 → '+
      rows.length+' 节 '+newCount+' 拍。'+(last-first+1!==rows.length?'后续小节号随之更新。':'');
    const options=[];
    for (let i=0;i<rows.length;i+=8) {
      options.push(new Option(range(rows[i].number,rows[Math.min(i+7,rows.length-1)].number),i));
    }
    phrase.replaceChildren(...options);
    preview();
  }

  function manual() {
    referenceCurrent=null;
    verifyReference=null;
    requireListen=false;
    const first=Number(from.value),last=Number(to.value);
    const n=Number(meter.value);
    if (!n) return show(null,'选择每节几拍，再听听重音的位置。');
    const next=DrumClock.regroupClock(draft.bars,first,last,n,Number(anchor.value));
    const beats=draft.bars.slice(first,last+1).reduce((sum,b)=>sum+b.beats.length,0);
    const aligned=Number(anchor.value)===draft.bars[first].start && draft.bars.slice(first,last+1)
      .every(b=>b.timeSignature===n+'/4');
    show(next,aligned?'选段和当前分节一致。可改拍号或指定另一拍为「一」。':
      '这段共有 '+beats+' 拍。请调整首拍或范围，让两端能完整分节，开头不能单留一拍。');
  }

  function anchors() {
    const bar=draft.bars[Number(from.value)];
    anchor.replaceChildren(...bar.beats.map((t,i)=>new Option('第 '+(i+1)+' 拍 · '+seconds(t),t)));
    const n=Number.parseInt(bar.timeSignature,10);
    meter.value=n>=2 && n<=7 ? String(n) : '';
    if (!meter.value) meter.selectedIndex=0;
  }

  function reset() {
    source=fingerprint();
    const at=timeNow();
    const choices=draft.bars.flatMap((bar,i)=>bar.number>0 && bar.beats.length?[new Option(range(bar.number,bar.number),i)]:[]);
    host.hidden=!choices.length;
    if (host.hidden) return;
    from.replaceChildren(...choices);
    to.replaceChildren(...choices.map(opt=>opt.cloneNode(true)));
    const focus=draft.bars.findIndex(b=>b.start<=at && at<b.end);
    from.selectedIndex=Math.max(0,choices.findIndex(opt=>Number(opt.value)===focus));
    to.selectedIndex=Math.min(choices.length-1,from.selectedIndex+1);
    anchors();
    manual();
  }

  function refresh() {
    if (!host.open) return;
    if (source!==fingerprint()) reset();
    else if (plan) check();
  }

  document.addEventListener('beatroom-reference-changed',refresh);
  window.addEventListener('storage',event=>{if (event.key===practiceKey || event.key===null) refresh();});

  meter.replaceChildren(new Option('选择拍号',''),...[2,3,4,5,6,7].map(n=>new Option(n+'/4',n)));
  from.onchange=()=>{
    if (from.selectedIndex>to.selectedIndex) to.selectedIndex=from.selectedIndex;
    anchors();
    manual();
  };
  to.onchange=()=>{
    if (to.selectedIndex<from.selectedIndex) {
      from.selectedIndex=to.selectedIndex;
      anchors();
    }
    manual();
  };
  meter.onchange=anchor.onchange=manual;
  trial.hidden=!enabled;
  let verifyReference=null;
  function offer(next,reason,current,verify) {
    verifyReference=typeof verify==='function'?verify:null;
    referenceCurrent=typeof current==='function' ? current : null;
    requireListen=true;
    show(next,reason);
    if (plan) {
      from.value=String(plan.first);
      to.value=String(plan.last);
      anchors();
      meter.value=String(Number.parseInt(plan.rows[0].timeSignature,10));
    }
  }
  if (enabled) trial.onclick=()=>offer(DrumClock.proposeClock(draft.bars,draft.events),
    '全曲没有找到足够证据，保留当前分节。');
  document.addEventListener('beatroom-align',event=>{
    if (!draft || !comparison || dirty || saving || calibrationPending || project.recoveryRequired) return;
    host.open=true;
    reset();
    offer(clockFromGuide(draft.bars,event.detail),'拍距或边界不匹配，或与原谱分节一致。保留当前谱面。',
      event.detail?.current,event.detail?.verify);
    host.scrollIntoView({block:'nearest'});
    if (plan) field('before').focus({preventScroll:true});
  });
  phrase.onchange=context.onchange=preview;
  for (const mode of ['drums','before','after']) {
    field(mode).onclick=async event=>{
      if (!plan) return;
      stop();
      const current=excerpt,button=event.currentTarget,records=progress;
      const offset=Number(phrase.value),key=offset+':'+mode;
      const group=clockExcerpt(plan,offset,0);
      const update=status=>{
        if (mode==='drums' || progress!==records || current!==excerpt || !plan) return;
        records.set(key,status);
        check();
      };
      update('准备播放');
      const played=await listen({...current,source:mode==='drums'?'drums':'score',click:mode!=='drums',
        bars:mode==='after'?plan.bars:draft.bars,label:button.textContent,button,
        onStop:({through})=>update(through>=group.end?'已播完':'已中断')});
      if (played) update('播放中');
    };
  }
  field('cancel').onclick=()=>{
    requireListen=false;
    show(null,'已取消，谱面保持原样。');
  };
  stage.onclick=async()=>{
    if (!plan) return;
    if (source!==fingerprint()) {
      reset();
      feedback.textContent='谱面已更改，请重新试听。';
      return;
    }
    check();
    if (stage.disabled) return;
    const next=plan;
    if (referenceCurrent && verifyReference) {
      const clip=verifying=excerpt;
      check();
      const ok=await verifyReference().catch(()=>false);
      if (next!==plan || clip!==verifying || !host.open) return;
      verifying=null;
      if (!ok || source!==fingerprint()) {
        show(null,'复核单或谱面可能已更新，请刷新复核单后重试。');
        return;
      }
      check();
      if (stage.disabled) return;
    }
    if (stageScore({...draft,bars:next.bars},next.start)) {
      show(null,'已放入草稿。用修订栏的「撤销」恢复，或点「另存副本」单独保留。');
    }
  };
  host.ontoggle=()=>{
    if (host.open) refresh();
    else {
      source=null;
      stop();
    }
  };
  get('listen-checks').before(host);
  return {refresh};
}
