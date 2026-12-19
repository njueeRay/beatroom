'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {alignGuide}=require('../../scripts/score-guide.cjs');
const {basis,validate}=require('../../scripts/reference.cjs');
const score={revision:1,events:{kick:[.51],tom:[],hihat:[],snare:[],cymbal:[]},
  bars:[[0,.5],[1,1.55],[2.3,3,3.7,4.2],[5]].map((beats,i)=>({
    number:i+1,beats,start:beats[0],end:[1,2.3,5,6][i]}))};
const section={first:8,stop:9,meter:4,start:1,end:3,hits:[
  {bar:8,beat:2,drum:'kick'},{bar:8,beat:3.5,drum:'tom'}]};
const guide={version:1,confirmed:true,source:{kind:'local',title:'谱',note:'反复'},
  spans:[section,{...section,start:3,end:4}]};

test('both 50 ms edges are inclusive after rounding seconds to microseconds',async()=>{
  const hits=[{bar:8,beat:3,drum:'kick'}];
  const single={...guide,spans:[{...section,hits}]};
  for (const distance of [.049,.05,.0500000000000001,.05000049,.05000051,.051]) {
    for (const direction of [-1,1]) {
      const time=1+direction*distance;
      const events={...score.events,kick:[time]};
      const {alignment}=await alignGuide(single,{...score,events});
      assert.equal(alignment.matched,Number(distance<.0500005),String(time));
      assert.deepEqual(events.kick,[time]);
    }
  }
});

test('close anchors consume each strike only once and leave simultaneous voices independent',async()=>{
  const hits=[{bar:8,beat:3.04,drum:'kick'},{bar:8,beat:3,drum:'kick'},{bar:8,beat:3,drum:'snare'}];
  for (const kick of [[1],[1,1],[1.03,.95]]) {
    const events={...score.events,kick,snare:[1.05]};
    const {alignment}=await alignGuide({...guide,spans:[{...section,hits}]},{...score,events});
    assert.equal(alignment.matched,kick.length+1);
  }
});
function drumTrack() {
  const b=Buffer.alloc(44+6*16000);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(8000,24);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);
  b.write('data',36);b.writeUInt32LE(b.length-44,40);
  for (let i=0;i<120;i++) b.writeInt16LE(12000,44+2*(10200+i));
  return b;
}
test('repeats, half bars and swung subdivisions use measured beats, not global tempo',async()=>{
  const result=await alignGuide(guide,score,drumTrack());
  assert.deepEqual(result.alignment.sections.map(s=>[s.begin,s.until]),[[0,2.3],[2.3,5]]);
  assert.equal(result.alignment.matched,1);
  const changes=result.items.filter(r=>r.to || r.from);
  assert.equal(changes.length,1);
  assert.equal(changes[0].to,'tom');
  assert.equal(changes[0].time,1.275);
  assert.equal(score.events.tom.length,0);
  const checked=validate({...result,version:1,revision:1,projectId:'id',basis:basis('id',score)},'id',score);
  assert.deepEqual(checked.sources,[guide.source]);
});
test('no attack, no confirmed variant or secondary sources only give listening cues',async()=>{
  for (const g of [{...guide,confirmed:false},...['metadata','arrangement'].map(kind=>({...guide,source:{kind}}))]) {
    const r=await alignGuide(g,score,drumTrack());
    assert.equal(r.alignment.suggested,0);
    assert.ok(r.items.every(x=>!x.from && !x.to && !x.merge));
  }
  const absent=await alignGuide(guide,score,null);
  assert.equal(absent.alignment.suggested,0);
  assert.ok(absent.alignment.sections.every(s=>!s.calibrate));
});
test('one attack cannot justify two missing instruments, or a phrase with no matching hits',async()=>{
  for (const hits of [[...section.hits,{bar:8,beat:3.5,drum:'cymbal'}],
    [...section.hits,{bar:8,beat:3.38,drum:'snare'}],section.hits.slice(1)]) {
    const r=await alignGuide({...guide,spans:[{...section,hits}]},score,drumTrack());
    assert.equal(r.alignment.suggested,0);
    assert.ok(r.items.every(x=>!x.to && !x.from));
  }
});
test('mixed subdivisions require exact measured positions and reject skipped beats',async()=>{
  const local={events:score.events,bars:[[0,.5,.75],[1,1.5],[2]].map((beats,i)=>({
    beats,number:i+1,start:beats[0],end:i+1}))};
  const spans=[{...section,indices:[0,1,3,4]}];
  const data=await alignGuide({...guide,spans},local,drumTrack());
  const {clockFromGuide}=require('../../core/clock-review.js');
  const plan=clockFromGuide(local.bars,data.alignment.sections[0]);
  assert.deepEqual(plan.rows[0].beats,[0,.5,1,1.5]);
  for (const indices of [[0,1,2,4],[1,2,3,4],[0,1,1,4],[0,1,3,5],null]) {
    await assert.rejects(alignGuide({...guide,spans:[{...section,indices}]},local,drumTrack()));
  }
});
test('inconsistent anchors, duplicates, non-finite beats and overlapping occurrences are rejected',async()=>{
  for (const patch of [{meter:3},{end:4},{start:0},{hits:section.hits.concat(section.hits)},
    {hits:[{bar:8,beat:NaN,drum:'kick'}]},{hits:[{bar:9,beat:1,drum:'kick'}]}]) {
    await assert.rejects(alignGuide({...guide,spans:[{...section,...patch}]},score));
  }
  await assert.rejects(alignGuide({...guide,spans:[section,section]},score));
});
