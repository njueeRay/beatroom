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
    const clock=require('./clock-repair.js');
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

module.exports={clockExcerpt,clockFromGuide,hasPulseChanges,guideBeats};
