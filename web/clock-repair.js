'use strict';

// Work only in recording seconds. A proposal is inert until a listener
// explicitly stages it. Neither the input clock nor any attack is edited.
const DrumClock = (() => {
  const close = (a,b,window) => Math.abs(a-b) <= window;
  const count = bar => bar?.number > 0 && bar.timeSignature===bar.beats.length+'/4' ? bar.beats.length : 0;
  const intervals = times => times.slice(1).map((t,i)=>t-times[i]);
  const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const supported = n => Number.isInteger(n) && n>=2 && n<=7;
  const same = (a,b) => a.length===b.length && a.every((t,i)=>t===b[i]);

  function nearest(times,target,window) {
    let lo=0,hi=times.length;
    while (lo<hi) {
      const mid=(lo+hi)>>1;
      if (times[mid]<target) lo=mid+1;
      else hi=mid;
    }
    const t=lo && (lo===times.length || target-times[lo-1]<times[lo]-target) ? times[lo-1] : times[lo];
    return close(t,target,window) ? t : undefined;
  }

  // Return a single replacement range, with untouched absolute boundaries.
  function replace(bars,first,last,points,meter,reason,lead=0) {
    if (!supported(meter) || !bars[first] || !bars[last] || last<first ||
        bars[first].number<1 || points[0]!==bars[first].start || lead && !supported(lead)) return null;
    const before=bars.slice(first,last+1);
    const end=bars[last].end, start=points[0], base=bars[first].number;
    if (lead>=points.length || points.some((t,i)=>!Number.isFinite(t) || t>=end || i && t<=points[i-1])) return null;
    const rows=[];
    for (let i=0;i<points.length;) {
      const n=i===0 && lead ? lead : meter;
      const beats=points.slice(i,i+n);
      if (beats.length<n && last!==bars.length-1) return null;
      rows.push({number:base+rows.length, start:beats[0], end:points[i+n] ?? end,
        beats,timeSignature:n+'/4'});
      i+=n;
    }
    const delta=rows.length-before.length;
    if (bars.length+delta>5000) return null;
    const old=before.flatMap(b=>b.beats);
    const regroup=same(old,points);
    if (regroup && !delta && rows.every((b,k)=>b.start===before[k].start && b.timeSignature===before[k].timeSignature)) return null;
    const after=bars.slice(last+1).map(b=>({...b,number:b.number+delta}));
    const changed=[...bars.slice(0,first),...rows,...after];
    return {bars:changed,start,end,first,last,rows,kind:regroup?'group':'pulse',reason,oldCount:old.length,newCount:points.length};
  }

  // User-selected beat one is an actual beat in the selected passage.
  // A partial entry should never silently pull in an adjacent measure.
  function regroupClock(bars,first,last,meter,anchor) {
    if (!Number.isInteger(first) || !Number.isInteger(last) || first<0 || last>=bars.length || first>last ||
        !supported(meter)) return null;
    const beats=bars.slice(first,last+1).flatMap(b=>b.beats);
    const index=beats.indexOf(anchor);
    if (index<0) return null;
    return replace(bars,first,last,beats,meter,'按你指定的第一拍分节，保留每个拍点的原秒数。',index%meter);
  }

  // Only use a new onset where the original sequence has a timing gap.
  // A lone cymbal on an offbeat is insufficient evidence for a new pulse.
  function pulseAt(times,voices,target,pulse,history=[]) {
    const tolerance=Math.min(.09,pulse*.16);
    const observed=nearest(times,target,tolerance);
    if (observed!=null) return observed;
    const body=voices.slice(0,2);
    const hits=body.map(seq=>nearest(seq,target,tolerance));
    // If both drums land nearby, prefer the voice already keeping the beat.
    if (history.length>=8 && hits.every(Number.isFinite)) {
      const strength=body.map(seq=>history.slice(-8).filter(t=>nearest(seq,t,pulse*.08)!=null).length);
      if (Math.abs(strength[0]-strength[1])>=5) return hits[Number(strength[0]<strength[1])];
    }
    return hits.filter(Number.isFinite).sort((a,b)=>Math.abs(a-target)-Math.abs(b-target))[0];
  }

  function steady(bar,n,pulse) {
    return count(bar)===n && intervals([...bar.beats,bar.end]).every(d=>close(d,pulse,pulse*.15));
  }

  // Reconnect a gap or spurious double beat between two steady runs of the
  // same meter. A real change with normal beat spacing is left alone.
  function bounded(bars,voices) {
    for (let first=2;first<bars.length-3;first++) {
      const prev=bars[first-1], n=count(prev);
      const pulse=(prev.end-prev.start)/n;
      if (!supported(n) || pulse<.23 || pulse>1.25 || !steady(bars[first-2],n,pulse) ||
          !steady(prev,n,pulse) || steady(bars[first],n,pulse)) continue;
      for (let last=first;last<=Math.min(first+3,bars.length-4);last++) {
        if (!steady(bars[last+1],n,pulse) || !steady(bars[last+2],n,pulse)) continue;
        const start=bars[first].start,end=bars[last].end, span=end-start;
        const size=Math.round(span/(pulse*n))*n, step=span/size;
        if (size<n || size>n*4 || !close(step,pulse,.08*pulse)) continue;
        const seen=bars.slice(first,last+1).flatMap(b=>b.beats);
        const gaps=intervals([...seen,end]);
        if (!gaps.some(d=>d<.62*step || d>1.55*step)) {
          // A transient downbeat slip (e.g. 3+5) can leave the pulse intact.
          // Require the recurring kick accent on both sides and at the missing
          // barline, and none at the detected one. Never guess at 2+2.
          if (last!==first+1 || size!==2*n || seen.length!==size ||
              Math.abs(count(bars[first])-n)!==1 || count(bars[last])+count(bars[first])!==size ||
              !gaps.every(d=>close(d,step,.12*step))) continue;
          const accent=t=>nearest(voices[0],t,.10*step)!=null;
          if (!accent(bars[last].start) && [prev.start,start,seen[n],end,bars[last+2].start].every(accent)) {
            return replace(bars,first,last,seen,n,'前后底鼓重音相隔 '+n+' 拍，中间的小节线偏离重音。对听是否需要移回一拍。');
          }
          continue;
        }
        const points=Array.from({length:size},(_,i)=>pulseAt(seen,voices,start+i*step,step));
        const backed=points.filter(t=>voices.some(v=>nearest(v,t,.10*step)!=null));
        if (points.includes(undefined) || backed.length<Math.ceil(size/2)) continue;
        const plan=replace(bars,first,last,points,n,'前后拍速相近，夹在中间的拍距突然改变。对听这段能否继续按 '+n+' 拍数下去。');
        if (plan) return plan;
      }
    }
    return null;
  }

  // Recover a clock after the tracker alternates between subdivisions and
  // the offbeat. Require an opening accent pair defining the meter, an
  // independently recurring drum pulse and a fractured original clock.
  function fragmented(bars,voices) {
    const first=bars[0]?.number===0 ? 1 : 0;
    const main=bars.slice(first);
    const singles=main.slice(0,-1).filter(b=>count(b)===1);
    if (singles.length<3 || singles.length<main.length*.20 || main.length>256) return null;
    const seen=main.flatMap(b=>b.beats);
    if (seen.length<16 || seen.length>512) return null;
    const early=intervals(seen.slice(0,9));
    const pulse=median(early);
    if (pulse<.23 || pulse>1.25 || early.some(d=>!close(d,pulse,pulse*.12))) return null;
    const [kick,snare,,cymbal]=voices;
    const accent=t=>nearest(kick,t,.08*pulse)!=null && nearest(cymbal,t,.08*pulse)!=null;
    const n=seen.findIndex((t,i)=>i>0 && i<8 && accent(t));
    if (!accent(seen[0]) || !supported(n) || !main.some(b=>b.start===seen[n])) return null;
    const lengths=intervals(seen);
    if (!lengths.some(d=>close(d,pulse/2,pulse*.09) || close(d,pulse*2,pulse*.18))) return null;
    const points=[seen[0]];
    let step=pulse, run=0, supportedBeats=0;
    const end=main.at(-1).end;
    while (points.length<=512) {
      const t=points.at(-1)+step;
      if (t>=end || t>seen.at(-1)+.75*step) break;
      const point=pulseAt(seen,voices,t,step,points);
      if (point==null) {
        // Stop at a silent or truncated tail, never extrapolate through a break.
        if (seen.at(-1)>t+.25*step) return null;
        break;
      }
      if (point>=end || point-points.at(-1)<.8*pulse || point-points.at(-1)>1.2*pulse) return null;
      const supported=[kick,snare].some(v=>nearest(v,point,.10*pulse)!=null);
      if (supported) supportedBeats++;
      run=supported ? 0 : run+1;
      if (run>n) return null;
      points.push(point);
      // Follow local fluctuations without extending a global BPM through a song.
      const tail=points.slice(-9);
      step=(tail.at(-1)-tail[0])/(tail.length-1);
    }
    if (points.length>512 || points.length<n*4 || supportedBeats<points.length*.60 ||
        end-points.at(-1)>pulse*3 || points.filter(t=>!seen.includes(t)).length<3) return null;
    return replace(bars,first,bars.length-1,points,n,
      '开头两次底鼓与镲同击相隔 '+n+' 拍，随后有密集的单拍小节。依照附近鼓声重新找拍，听听重音是否接得上。');
  }

  function proposeClock(bars,events) {
    if (!Array.isArray(bars) || bars.length<6 || !events) return null;
    const voices=['kick','snare','hihat','cymbal'].map(k=>(events[k]??[]).filter(Number.isFinite).sort((a,b)=>a-b));
    if (!voices[0].length && !voices[1].length) return null;
    return fragmented(bars,voices) ?? bounded(bars,voices);
  }

  return {proposeClock,regroupClock};
})();

if (typeof module!=='undefined') module.exports=DrumClock;
