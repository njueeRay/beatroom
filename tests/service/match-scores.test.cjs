'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {installDemo,score} = require('../../scripts/demo.cjs');
const {buildMusicXml} = require('../../scripts/score-export.cjs');
const {run} = require('../../scripts/beatroom.cjs');
const match = require('../../scripts/match-scores.cjs');

test('offline candidates rank complete arrangements ahead of excerpts without editing', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'br-candidates-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song = await installDemo(home);
  const source = path.join(home,'data',song,'edits.json');
  const before = await fs.readFile(source);
  const file = path.join(home,'list.json');
  const original = score();
  for (const count of [2,8]) {
    const durationSeconds = count*3;
    const events = Object.fromEntries(Object.entries(original.events)
      .map(([id,times])=>[id,times.filter(t=>t<durationSeconds)]));
    await fs.writeFile(path.join(home,count+'.xml'),buildMusicXml({
      bars:original.bars.slice(0,count),events,durationSeconds,title:'Sample',annotations:[],
    }));
  }
  await fs.writeFile(file, JSON.stringify({candidates:[
    {score:'2.xml',start:1}, {score:'8.xml'}, {score:'missing.xml'}, {score:'../outside.xml'},
  ]}));
  const result = await run(['match-scores','--home',home,'--song',song,'--file',file]);
  assert.deepEqual(result.ranked.map(c=>c.index),[1,0]);
  assert.deepEqual(result.ranked.map(c=>c.coverage),[1,.25]);
  assert.deepEqual(result.unresolved.map(c=>c.index),[2,3]);
  assert.deepEqual(await fs.readFile(source),before);
  const mock = async ([command])=>command==='inspect' ? {baseDigest:'a'} :
    {baseDigest:'a', needsPart:true, tracks:[{part:0},{part:1}]};
  assert.equal((await match({run:mock,home,opt:{song,file}})).unresolved[0].tracks.length,2);
  await assert.rejects(match({run:async ([command])=>({baseDigest:command}),home,opt:{song,file}}),
    /谱面发生变化/);
});
