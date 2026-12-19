'use strict';
const {readLayout}=require('./practice-waveform.cjs');
const {guideBeats}=require('../core/clock-review.js');
const kit=['kick','snare','tom','hihat','cymbal'];
const names=['底鼓','军鼓','通鼓','踩镲','其他镲'];
// Shared with match_onsets in build-timeline.py. Only comparisons use
// microseconds. Keep every original second value for display and playback.
const micros=seconds=>Math.floor(seconds*1e6+.5);
const within=(a,b,ms)=>Math.abs(micros(a)-micros(b))<=ms*1000;
function check(ok,message='请核对参考谱的版本、段落、拍位与鼓件。') {
  if (!ok) throw new Error(message);
}

// A transient supports the time, never the identity of the instrument.
// Compare adjacent windows near the beat, not the loudness of the whole song.
async function detector(buffer) {
  if (!buffer) return null;
  const file={read:(b,i,n,p)=>({bytesRead:buffer.copy(b,i,p,p+n)})};
  const {stride,start,frames,read,sampleRate:rate,width}=await readLayout(file,buffer.length);
  if (rate<8000 || rate>192000) return null;
  const n=Math.round(rate*.012);
  function power(offset) {
    let total=0;
    for (let i=0;i<n;i+=2) {
      const pos=start+(offset+i)*stride;
      const x=read(buffer,pos);
      const y=stride>width?read(buffer,pos+width):x;
      total+=x*x+y*y;
    }
    return total/n;
  }
  return time=>{
    const center=Math.round(time*rate);
    for (let i=-3;i<=3;i++) {
      const at=center+n*i;
      if (at>=2*n && at+n<=frames && power(at)>Math.max(.0001,5*power(at-2*n))) return true;
    }
    return false;
  };
}

// Each phrase has two explicit score / recording anchors. The second is
// exclusive. A repeated phrase gets its own pair, even at the same tempo.
async function alignGuide(guide,score,buffer) {
  const {spans,source,confirmed}=guide;
  check(guide.version===1 && typeof confirmed==='boolean' && source &&
    Array.isArray(spans) && spans.length>0 && spans.length<=64);
  const eligible=confirmed && ['local','recording'].includes(source.kind);
  let detect=null;
  try {detect=await detector(buffer);} catch { /* Listen only without a readable drum track. */ }
  const items=[],sections=[];
  let last=-1,total=0,matched=0,suggested=0;
  const strikes=Object.fromEntries(kit.map(k=>[k,(score.events[k]??[]).map(micros).sort((a,b)=>a-b)]));
  const cursor=Object.fromEntries(kit.map(k=>[k,0]));
  for (const span of spans) {
    const {first,stop,start,end,meter,step=1,hits,indices}=span??{};
    check([first,stop,start,end,meter].every(Number.isSafeInteger) &&
      first>=1 && first<stop && meter>=1 && meter<=12 && [1,2,.5].includes(step) &&
      Array.isArray(hits) && (total+=hits.length)<=4096);
    const a=score.bars.findIndex(b=>b.number===start);
    const z=score.bars.findIndex(b=>b.number===end);
    check(a>=0 && a>=last && z>a,'录音锚点越界、倒置或重叠，请按播放顺序标注。');
    last=z;
    const bars=score.bars.slice(a,z);
    const raw=bars.flatMap(b=>b.beats);
    const right=score.bars[z].beats[0];
    const count=(stop-first)*meter;
    let grid=raw;
    if (indices!==undefined) {
      grid=guideBeats(raw,indices,count,right);
      check(step===1 && grid && raw.length>count,'指定拍点无效，或跳过的拍点并非均匀细分。');
    } else if (step===2 && raw.length===count*2) {
      check(guideBeats(raw,raw.map((_,i)=>i).filter(i=>i%2===0),count,right),'双倍速拍距不稳，请拆成更短的片段。');
    }
    check(bars.every(b=>b.beats.length) && Number.isFinite(right) &&
      grid.length===(stop-first)*meter*step && grid.every((t,i)=>t<(grid[i+1]??right)),
      '两端锚点之间的拍数不符。请核对反复、弱起、倍速或变拍处。');
    grid.push(right);
    const seen=new Set(), missing=[];
    const label='谱第 '+first+'–'+(stop-1)+' 节 → 录音第 '+start+'–'+(end-1)+' 节';
    let found=0,adds=0;
    const cues=new Map();
    const cue=(time,text)=>cues.set(time,[cues.get(time),text].filter(Boolean).join(' '));
    // Match in chronological order, including when the input was entered
    // one instrument at a time. The earliest eligible event wins a tie.
    for (const hit of [...hits].sort((a,b)=>a?.bar-b?.bar || a?.beat-b?.beat)) {
      const {bar,beat,drum}=hit??{};
      const key=[bar,beat,drum].join('/');
      check(Number.isInteger(bar) && bar>=first && bar<stop && Number.isFinite(beat) &&
        beat>=1 && beat<meter+1 && kit.includes(drum) && !seen.has(key));
      seen.add(key);
      const pos=((bar-first)*meter+beat-1)*step;
      const i=Math.floor(pos);
      check(i<grid.length-1);
      const time=grid[i]+(grid[i+1]-grid[i])*(pos-i);
      const list=score.events[drum];
      const times=strikes[drum],target=micros(time);
      while (times[cursor[drum]]<target-50000) cursor[drum]++;
      if (times[cursor[drum]]<=target+50000) {cursor[drum]++;found++;continue;}
      const what='谱第 '+bar+' 节第 '+beat+' 拍的'+names[kit.indexOf(drum)];
      if (!eligible || !detect) {
        if (cues.size<2 && !cues.has(time)) cue(time,what+'未匹配，仅供复听。');
        continue;
      }
      missing.push({time,drum,what,list});
    }
    for (const {time,drum,what,list} of missing) {
      // One onset cannot justify assigning two missing instruments.
      // A 12 ms energy block can be tested up to three blocks either side.
      if (found>0 && !missing.some(x=>(x.drum!==drum || x.time!==time) && within(x.time,time,90)) &&
          detect(time) && !list.some(t=>within(t,time,80)) &&
          !items.some(row=>row.to && within(row.time,time,90))) {
        items.push({time,to:drum,source:0,reason:what+'在初稿附近没有匹配。鼓轨此处有起音，可能来自同拍其他鼓件，请对听后判断。'});
        adds++;
      } else if (cues.size<2 && !cues.has(time)) cue(time,what+'未可靠匹配，仅供复听。');
    }
    matched+=found;suggested+=adds;
    cue(grid[0],label+'。'+(hits.length?'已对上 '+found+'/'+hits.length+' 处。':'请对听这段的第一拍。')+
      (!eligible?'版本未确认或仅为旁证，不据此改谱。':''));
    for (const [time,reason] of cues) items.push({time,source:0,reason});
    sections.push({first,stop,start,end,meter,step,indices,begin:grid[0],until:right,total:hits.length,matched:found,suggested:adds,
      calibrate:Boolean(detect) && eligible && found>0 && start>0 && step>=1 && meter>=2 && meter<=7 &&
        (indices!==undefined || step!==1 || bars.some(b=>b.beats.length!==meter))});
  }
  // Keep every section reachable even when a long guide fills the review limit.
  const anchors=new Set(sections.map(s=>s.begin));
  const rank=item=>!item.to && anchors.has(item.time)?0:item.to?1:2;
  items.sort((a,b)=>rank(a)-rank(b)||a.time-b.time);
  const visible=items.slice(0,100);
  return {items:visible,omitted:items.length-visible.length,sources:[source],
    alignment:{sections,total,matched,suggested,shown:visible.filter(x=>x.to).length},
    warning:!eligible?'仅对齐复听，版本未确认或来源仅供参考。':!detect?'未读到鼓轨，仅对齐复听。':''};
}
module.exports={alignGuide};
