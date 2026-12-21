'use strict';

const {normaliseBars,assignEvents,drumNotes,locate}=require('../core/score-time.js');

function describe(bar) {
  const cells=new Set();
  let coordination=0, offbeat=0;
  bar.slots.flat().forEach((hits,index)=>{
    for (const id of hits) cells.add(id+':'+index);
    coordination+=Math.max(0,hits.size-1);
    if (index%2) offbeat+=hits.size;
  });
  const difficulty=(cells.size+coordination+offbeat)/bar.slotStarts.length;
  return {bar,cells,difficulty,coordination,offbeat};
}

function plan(rows,focus) {
  const lessons=[];
  const ranked=rows.filter(r=>r.cells.size && r.bar.number>0)
    .sort((a,b)=>['coordination','offbeat'].includes(focus)
      ? b[focus]-a[focus] || b.difficulty-a.difficulty : b.difficulty-a.difficulty);
  for (const row of ranked) {
    const {bar,coordination,offbeat,difficulty}=row;
    if (lessons.some(l=>Math.abs(l.start-bar.number)<2)) continue;
    const initial=difficulty>=5?60:difficulty>=3?70:80;
    lessons.push({start:bar.number,count:1,from:bar.start,until:bar.end,
      hits:row.cells.size,coordination,offbeat,
      focus:focus==='coordination'?'先分开练手和脚，再对齐同时落下的击打。':offbeat?'先数十六分音符，单练反拍，再合手脚。':
        coordination?'先练脚，再把同拍的手加回来。':'跟节拍器保持落点均匀。',
      training:{initial,target:100,every:3,step:5}});
    if (lessons.length===3) break;
  }
  return lessons;
}

// Only flag a single changed onset between two identical full bars.
function compare(rows,i,flag) {
  const {bar,cells}=rows[i], left=rows[i-1], right=rows[i+1];
  if (!left || !right || !bar.number) return;
  const expected=left.cells;
  if ([left.bar,bar,right.bar].some(b=>b.timeSignature!==bar.timeSignature ||
      b.leading || !b.number || b.beats.length!==parseInt(b.timeSignature,10))) return;
  if (expected.size<4 || expected.size!==right.cells.size ||
      [...expected].some(k=>!right.cells.has(k))) return;
  const missing=[...expected].filter(k=>!cells.has(k));
  const extra=[...cells].filter(k=>!expected.has(k));
  if (missing.length+extra.length!==1) return;
  const [instrument,key]=(missing[0]??extra[0]).split(':');
  const beat=Math.floor(Number(key)/4), division=Number(key)%4;
  const start=bar.beats[beat];
  const time=start+((bar.beats[beat+1]??bar.end)-start)*division/4;
  flag({kind:missing.length?'missing':'extra',bar:bar.number,beat:beat+1,
    division:division+1,time,instrument,neighbors:[left.bar.number,right.bar.number]});
}

module.exports=async function diagnose({command,opt,project,timeline,events,edits,baseDigest}) {
  const bars=normaliseBars(edits??timeline), hits=edits?.events??events;
  assignEvents(bars,hits,Object.keys(drumNotes).map(id=>({id})));
  const rows=bars.map(describe);
  const meta={song:project.projectId,baseDigest,revision:edits?.revision??0};
  if (command==='practice-plan') return {...meta,lessons:plan(rows,opt?.focus)};
  const totals={},findings=[];
  function flag(issue) {
    totals[issue.kind]=(totals[issue.kind]??0)+1;
    if (totals[issue.kind]<=32) findings.push(issue);
  }
  for (const [instrument,times] of Object.entries(hits)) {
    const seen=new Set();
    for (const time of times) {
      if (seen.has(time)) {
        const [index,beat]=locate(bars,time);
        flag({kind:'duplicate',instrument,time,bar:bars[index].number,beat:beat<0?null:beat+1});
      }
      seen.add(time);
    }
  }
  bars.forEach((bar,i)=>{
    const previous=bars[i-1], next=bars[i+1];
    if (previous?.number>0 && next && previous.timeSignature===next.timeSignature &&
        bar.timeSignature!==previous.timeSignature)
      flag({kind:'meter',bar:bar.number,time:bar.start,
        signature:bar.timeSignature,surrounding:previous.timeSignature});
    compare(rows,i,flag);
  });
  findings.sort((a,b)=>a.time-b.time);
  return {...meta,totals,findings,limitPerKind:32};
};
