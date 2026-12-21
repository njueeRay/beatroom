'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const phrases=require('../../scripts/phrases.cjs');

function song(n=4) {
  const bars=[],events={kick:[],snare:[],hihat:[],tom:[]};
  for (let i=0;i<n;i++) {
    const start=i*4,beats=[start,start+1,start+2,start+3];
    bars.push({start,end:start+4,beats});
    events.kick.push(start,start+2);
    events.snare.push(start+1,start+3);
    events.hihat.push(...beats);
  }
  return {timeline:{bars},events};
}

test('four-bar groove tolerates a missing snare and never invents labels',()=>{
  const ctx=song();
  ctx.events.snare.splice(2,1);
  const copy=structuredClone(ctx);
  const rows=phrases(ctx);
  assert.deepEqual(rows[1].peers,[1,3,4]);
  assert.ok(rows.every(r=>r.section==='' && r.reasons.includes('repeated-groove-and-neighbor')));
  assert.deepEqual(ctx,copy);
});

test('edited labels protect both sides of transitions, ignore lyrics and expire',()=>{
  const ctx=song(12);
  ctx.edits={...ctx.timeline,events:ctx.events,annotations:[
    {kind:'note',start:20,end:36,text:'副歌'},
    {kind:'lyric',start:4,text:'Verse'},
    {kind:'note',start:0,text:'主歌 A'},
  ]};
  const rows=phrases(ctx);
  assert.equal(rows[1].section,'主歌 A');
  assert.equal(rows[5].section,'副歌');
  assert.equal(rows[9].section,'');
  for (const index of [0,4,5,8,9]) {
    assert.ok(rows[index].boundary);
    assert.deepEqual(rows[index].peers,[]);
  }
  assert.deepEqual(rows[1].peers,[3,4]);
});

test('fills, meter changes, isolated repeats and silence do not vote',()=>{
  const ctx=song(10);
  ctx.events.tom.push(7,7.25);
  ctx.events.snare.push(15.25,15.5);
  ctx.timeline.bars[5].timeSignature='2/4';
  const rows=phrases(ctx);
  assert.ok(rows[1].fill && rows[3].fill);
  assert.ok(rows.slice(4,7).every(r=>r.boundary));
  assert.ok(rows.slice(0,7).every(r=>!r.peers.length));
  assert.ok(phrases({...song(),events:{}}).every(r=>!r.peers.length));
  assert.deepEqual(phrases(song(0)),[]);
});

test('bounded neighborhood on long repeated tracks',()=>{
  const rows=phrases(song(512));
  assert.equal(rows[250].peers.length,32);
});

test('pickup never votes even when leading slot brings length to four',()=>{
  const ctx=song();
  ctx.timeline.bars[0].beats.shift();
  const rows=phrases(ctx);
  assert.deepEqual(rows[0].reasons,['partial']);
  assert.deepEqual(rows[0].peers,[]);
});
