'use strict';

// A proposal is a single change at an exact recording time. Re-evaluate
// its preconditions whenever the draft changes and again on acceptance.
function referenceChange(row, original, saved, current, memory) {
  const {time, from, to, merge} = row;
  if (!merge && !from && !to) return {blocked:'仅供复听，不改谱。'};
  if (!memory) return {blocked:'无法核对本机保留记录。'};
  const sameBar = (a,b)=>b && a.number===b.number && a.start===b.start && a.end===b.end &&
    a.timeSignature===b.timeSignature && a.beats.length===b.beats.length && a.beats.every((t,i)=>t===b.beats[i]);
  if (saved.bars.length!==current.bars.length || !saved.bars.every((b,i)=>sameBar(b,current.bars[i]))) {
    return {blocked:'拍表已变，请先保存或撤销分组。'};
  }
  if (merge) {
    const i = current.bars.findIndex(b=>b.start===time);
    const pair = current.bars.slice(i,i+2);
    if (i<0 || pair.length<2 || !DrumRegroup.options(current.bars,i).merge ||
        pair.some((b,n)=>!sameBar(b,original.timeline.bars[i+n]))) {
      return {blocked:'分组已调整，请手动核对。'};
    }
    if (memory.keep.some(b=>b.start<pair[1].end && b.end>time)) return {blocked:'整节保留'};
    const bars = DrumRegroup.apply(current.bars,i);
    return {next:{...current,bars},pair};
  }
  const protect = DrumComparison.protection(original.events,current,memory);
  for (const instrument of [from,to].filter(Boolean)) {
    const reason = protect({instrument,time});
    if (reason) return {blocked:reason};
  }
  if (from && current.events[from].filter(t=>t===time).length!==1 ||
      to && current.events[to].some(t=>Math.abs(t-time)<=.03)) return {blocked:'这处鼓点已变动。'};
  const events = {...current.events};
  if (from) events[from] = events[from].filter(t=>t!==time);
  if (to) events[to] = [...events[to],time].sort((a,b)=>a-b);
  return {next:{...current,events}};
}

function createReferencePanel(player) {
  const host=get('reference');
  host.innerHTML=`
    <summary>交叉复核 <span id="ref-count"></span></summary>
    <p id="ref-intro">可用本机工具对照鼓轨和参考资料。只把确认的改动放进草稿。</p>
    <button type="button" id="ref-attached" hidden>对照随曲参考谱</button>
    <button type="button" id="ref-scan" hidden>检查本机鼓轨与节奏</button>
    <div id="ref-mode" hidden>
      <span id="ref-source"></span>
      <button type="button" id="ref-preview">重新检查</button>
    </div>
    <div id="ref-body" hidden>
      <select id="ref-position" aria-label="复核位置"></select>
      <strong id="ref-title"></strong>
      <p id="ref-reason"></p>
      <div id="ref-citation"></div>
      <div class="ref-actions">
        <button type="button" id="ref-locate">定位</button>
        <button type="button" id="ref-drums" aria-pressed="false">原鼓</button>
        <button type="button" id="ref-current" aria-pressed="false">当前谱</button>
        <button type="button" id="ref-next" aria-pressed="false">建议谱</button>
      </div>
      <div class="ref-actions">
        <button type="button" id="ref-calibrate" hidden>按参考谱试分节</button>
        <button type="button" id="ref-adopt">放入草稿</button>
        <button type="button" id="ref-keep">保留原样</button>
      </div>
      <p id="ref-guard"></p>
    </div>
    <details id="ref-sources" hidden><summary>查看全部来源</summary><div></div></details>
    <details id="ref-guide">
      <summary>用参考谱对照录音</summary>
      <p>下载本曲模板，交给本机助手，附上乐谱、歌名和演奏版本。助手标出谱面与录音的对应小节后，选择填好的 JSON 文件。只预览，原单不变。</p>
      <div class="ref-actions">
        <button type="button" id="ref-template">下载模板</button>
        <button type="button" id="ref-match">选择参考谱</button>
        <input type="file" id="ref-json" accept=".json" hidden>
      </div>
    </details>
    <p id="ref-summary" hidden></p>
    <p id="ref-message" role="status"></p>
    <div class="ref-actions">
      <button type="button" id="ref-read">刷新复核单</button>
      <button type="button" id="ref-file">导入复核单</button>
      <input type="file" id="ref-input" accept=".json" hidden>
    </div>`;
  host.hidden=false;
  const el=k=>get('ref-'+k);
  const names={kick:'底鼓',snare:'军鼓',hihat:'踩镲',tom:'通鼓',cymbal:'其他镲'};
  const selector=el('position');
  const say=text=>{el('message').textContent=text;};
  let state, pending=false, feedback={}, feedbackKey, savedIndex=0, savedHash;
  const item=()=>state?.review?.items[selector.selectedIndex];
  // Row order and explanations can change across checks. Match the action.
  const identity=row=>JSON.stringify([row.time,row.from,row.to,row.merge]);
  const kept=new Set();
  const inherited=()=>Boolean(state.preview && kept.has(identity(item())));
  const protectedRow=()=>inherited() || feedback[selector.value]==='keep';
  const change=()=>referenceChange(item(),project,baseDraft(),draft,comparison.locks());
  function title(row) {
    if (row.merge) {
      const i=baseDraft().bars.findIndex(b=>b.start===row.time);
      const [a,b]=baseDraft().bars.slice(i,i+2);
      return a.timeSignature+' + '+b.timeSignature+' → '+(a.beats.length+b.beats.length)+'/4';
    }
    if (row.from && row.to) return names[row.from]+' → '+names[row.to];
    return row.to?'补一记'+names[row.to]:row.from?'去掉一记'+names[row.from]:'核对原鼓';
  }
  function cite(source) {
    const box=document.createElement('div');
    if (source.kind==='local') {
      box.textContent='本机参考谱 · '+source.title+' · '+source.note;
      return box;
    }
    const a=document.createElement('a');
    a.target='_blank';
    a.rel='noreferrer noopener';
    a.href=source.url;
    const kind={arrangement:'改编谱',recording:'录音资料',metadata:'曲目信息'};
    a.textContent=kind[source.kind]+' · '+source.title+' ↗';
    box.append(a,document.createElement('br'),source.note);
    return box;
  }
  function refresh() {
    if (!state) return;
    const outdated=state.revision!==revision();
    el('body').hidden=outdated || !state.review?.items.length;
    el('intro').hidden=!outdated && Boolean(state.review?.items.length);
    el('intro').textContent=outdated?'修订已更新。请用新修订重新复核。':
      !state.review && state.hasGuide?'这首歌附有参考资料。先对照一段，或独立检查鼓轨。':
      state.review?'没有待听位置。':'先检查已保存的谱。需要与公开资料比较时，可让本地 Codex 补充来源。';
    el('scan').hidden=outdated || Boolean(state.review);
    el('guide').hidden=outdated || Boolean(state.preview);
    el('attached').hidden=outdated || !state.hasGuide || Boolean(state.preview);
    el('attached').disabled=pending || dirty || saving || calibrationPending;
    el('template').disabled=el('match').disabled=pending || dirty || saving || calibrationPending;
    el('summary').hidden=outdated || !state.alignment;
    el('scan').disabled=pending || saving || calibrationPending || dirty;
    if (!el('scan').hidden && (dirty || calibrationPending)) el('intro').textContent='请完成校准并保存草稿后再检查。';
    el('sources').hidden=outdated || !state.review?.sources.length;
    el('mode').hidden=outdated || !state.review;
    el('source').textContent=state.preview?'本次检查 · 未覆盖原单':'已存复核单 · 修订 '+state.revision;
    el('preview').textContent=state.preview?'返回原单':'重新检查';
    el('preview').disabled=pending || saving || (!state.preview && (dirty || calibrationPending));
    el('read').disabled=el('file').disabled=pending;
    if (outdated) el('count').textContent='需刷新';
    if (el('body').hidden) return;
    const row=item();
    const {blocked,next}=change();
    el('title').textContent=title(row)+' · '+row.time.toFixed(3)+' 秒';
    el('reason').textContent=row.reason;
    el('citation').replaceChildren(...(row.source===null?[]:[cite(state.review.sources[row.source])]));
    el('drums').disabled=!project.tracks.drums;
    el('next').hidden=el('adopt').hidden=!row.merge && !row.to && !row.from;
    el('next').disabled=!next || pending || saving || calibrationPending;
    el('adopt').disabled=el('next').disabled || protectedRow();
    el('keep').disabled=pending || inherited();
    el('calibrate').hidden=!section()?.calibrate || Boolean(row.to);
    el('calibrate').disabled=dirty || saving || pending || calibrationPending || protectedRow();
    el('guard').textContent=inherited()?'原单已选保留。请返回原单取消后再试。':
      protectedRow()?'已记为保留原样。再点可取消。':
      blocked || (row.merge?'只改分组，后续节号减一。请听第三拍是否需要重数。':'先对听三种声音。放入草稿后可撤销。');
    el('keep').setAttribute('aria-pressed',String(protectedRow()));
  }
  function display(data) {
    kept.clear();
    if (data.preview) {
      state.review?.items.forEach((row,i)=>{
        if (feedback[i]==='keep') kept.add(identity(row));
      });
    }
    state=data;
    const a=data.alignment;
    el('summary').textContent=!a?'':!a.total?'仅对照段落与拍号，未提供逐击鼓谱。':
      '参考谱 · '+a.sections.length+' 段，'+a.total+' 处中已对上 '+a.matched+
      ' 处，列出 '+a.shown+' 处可试听补击。';
    const rows=state.review?.items ?? [];
    const sources=state.review?.sources ?? [];
    feedbackKey=practiceKey+'/reference/'+data.previous+(data.preview?'/preview/'+data.preview:'');
    feedback={};
    try {
      const saved=JSON.parse(localStorage.getItem(feedbackKey));
      if (saved && typeof saved==='object') feedback=saved;
    } catch { /* Optional, local feedback only. */ }
    const measures=baseDraft().bars;
    selector.replaceChildren(...rows.map((row,i)=>{
      const b=measures.find(b=>row.time<b.end);
      const span=!row.to && a?.sections.find(s=>s.begin===row.time);
      const text=span?'谱 '+span.first+'–'+(span.stop-1)+' 节'+(span.calibrate?' · 可试分节':''):title(row);
      return new Option(b.number+' 节 · '+clockText(row.time)+' · '+text,String(i));
    }));
    if (!data.preview && rows.length && savedHash===data.previous) selector.selectedIndex=savedIndex;
    el('count').textContent=rows.length?rows.length+' 处':'';
    el('sources').hidden=!sources.length;
    el('sources').querySelector('div').replaceChildren(...sources.map(cite));
    refresh();
  }
  async function request(options,suffix='') {
    const res=await BeatroomAPI.request('/api/reference'+suffix+songQuery,{cache:'no-store',...options});
    const data=await res.json();
    if (!res.ok) throw new Error(data.error||'无法读取复核单。');
    if (data.revision!==revision()) throw new Error('已保存的修订发生变化，请重新打开歌曲。');
    return data;
  }
  async function load(open=false,file=null) {
    if (pending) return;
    pending=true;
    refresh();
    try {
      if (file && file.size>1024*1024) throw new Error('复核单超过 1 MiB。');
      const body=file?await file.text():null;
      const data=await request(file?{method:'PUT',headers:{'content-type':'application/json'},body:body.replace(/^\uFEFF/,'')}:undefined);
      display(data);
      say(file?'已导入，谱面保持原样。':'');
    } catch (error) {say(error.message);}
    finally {pending=false;refresh();}
    if (open) {
      if (reviewPanel.hidden) get('review-toggle').click();
      host.open=true;
      if (item()) locate();
    }
  }
  function locate() {
    player.stop();
    coach.stopAudio();
    seekAnnotation(item().time);
    get('review-time').value=item().time.toFixed(3);
  }
  function remember(value) {
    feedback[selector.value]=value;
    try {localStorage.setItem(feedbackKey,JSON.stringify(feedback));}
    catch {say('未能保存本机取舍记录。');}
  }
  el('keep').onclick=()=>{
    if (pending) return;
    player.stop();say('');
    remember(feedback[selector.value]==='keep'?'':'keep');
    refresh();
    document.dispatchEvent(new Event('beatroom-reference-changed'));
  };
  const section=()=>!item()?.to && state?.alignment?.sections.find(s=>s.begin===item()?.time);
  el('calibrate').onclick=()=>{
    const detail=section();
    if (!detail?.calibrate || dirty || saving || pending || calibrationPending || protectedRow()) return;
    player.stop();
    const origin=state,row=item();
    const current=()=>state===origin && revision()===origin.revision && row===item() &&
      section()===detail && !dirty && !pending && !protectedRow();
    const verify=async()=>{
      const latest=await request();
      return current() && latest.basis===origin.basis && latest.previous===origin.previous;
    };
    document.dispatchEvent(new CustomEvent('beatroom-align',{detail:{...detail,current,verify}}));
  };
  el('locate').onclick=locate;
  selector.onchange=()=>{
    player.stop();say('');refresh();locate();
    document.dispatchEvent(new Event('beatroom-reference-changed'));
  };
  for (const mode of ['drums','current','next']) el(mode).onclick=()=>{
    const row=item();
    const {pair,next}=change();
    if (mode==='next' && !next) return refresh();
    const target=mode==='next'?next:draft;
    const range=pair?auditionCuts(draft.bars,{left:pair[0],right:pair[1],index:draft.bars.indexOf(pair[0]),
      start:pair[0].start,end:pair[1].end}):auditionWindow(draft.bars,row.time);
    if (!range) return;
    // The sound can precede the notated beat. Use identical audio cuts for A/B.
    player.listen({...range,events:target.events,bars:target.bars,click:Boolean(pair),
      source:mode==='drums'?'drums':'score',label:el(mode).textContent,button:el(mode)});
  };
  el('adopt').onclick=async()=>{
    if (pending || saving || calibrationPending) return;
    const row=item();
    pending=true;
    try {
      const latest=await request();
      if (row!==item() || latest.previous!==state.previous || latest.basis!==state.basis || protectedRow()) {
        throw new Error('建议已变化或已选保留，请刷新复核单。');
      }
      const {next,blocked}=change();
      if (!next || !stageScore(next,row.time)) throw new Error(blocked||'请先完成校准或保存。');
      say('已放入草稿，可撤销。请保存谱面后再导出。');
      remember('staged');
    } catch (error) {say(error.message);}
    finally {pending=false;refresh();}
  };
  async function scan(preview,guide,attached=false) {
    if (pending || dirty || saving || calibrationPending) return;
    player.stop();
    if (preview) {
      savedHash=state.previous;
      savedIndex=Math.max(0,selector.selectedIndex);
    }
    pending=true;
    refresh();
    say('正在本机核对鼓轨与拍表…');
    try {
      const data=await request({method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({projectId:project.projectId,revision:revision(),preview,previous:state.previous,guide,attached})},'/check');
      if ((guide || attached) && !data.alignment) throw new Error('当前服务不支持参考谱。请重新打开应用。');
      if (preview && !data.preview) throw new Error('当前服务不支持对照预览。请重新打开应用。');
      display(data);
      if (item() && !dirty && !calibrationPending) locate();
      say(data.notice || (preview?'仅预览本机判断，原单和来源仍保留。':'已检查，谱面没有改动。'));
    } catch (error) {say(error.message);}
    finally {pending=false;refresh();}
  }
  el('attached').onclick=()=>scan(true,undefined,true);
  el('template').onclick=()=>{
    if (!state || state.revision!==revision()) return say('请刷新复核单。');
    const bars=baseDraft().bars.filter(b=>b.number>0 && b.beats.length);
    if (bars.length<2) return say('需要至少两处能对齐的小节首拍。');
    const template={version:1,projectId:project.projectId,basis:state.basis,confirmed:false,
      source:{kind:'local',title:project.title,note:'请填写谱面出处和版本。核对同版及两端首拍后才设置 confirmed。'},
      spans:[{first:1,stop:2,meter:bars[0].beats.length,start:bars[0].number,end:bars[1].number,step:1,hits:[]}]};
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify(template,null,2)],{type:'application/json'}));
    link.download='beatroom-guide.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  el('match').onclick=()=>el('json').click();
  el('json').onchange=async event=>{
    const file=event.target.files[0];
    event.target.value='';
    if (!file) return;
    if (file.size>1024*1024) return say('参考文件超过 1 MiB。');
    try {
      const guide=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
      if (!guide || typeof guide!=='object') throw new Error();
      await scan(true,guide);
    } catch {say('请使用填好的参考谱 JSON 文件。');}
  };
  el('scan').onclick=()=>scan(false);
  el('preview').onclick=async()=>{
    if (!state.preview) return scan(true);
    player.stop();
    await load();
    if (!state.preview && item() && !dirty && !calibrationPending) locate();
  };
  el('read').onclick=()=>{player.stop();load();};
  el('file').onclick=()=>el('input').click();
  el('input').onchange=event=>{
    const file=event.target.files[0];
    if (file) load(false,file);
    event.target.value='';
  };
  host.ontoggle=()=>{if (!host.open) player.stop();};
  return {load,refresh};
}
