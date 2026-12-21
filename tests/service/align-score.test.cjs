'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {installDemo,score} = require('../../scripts/demo.cjs');
const {buildMusicXml} = require('../../scripts/score-export.cjs');
const {run} = require('../../scripts/beatroom.cjs');

test('align-score locates a shifted ending, exposes conflicts and flags repeated grooves',async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'br-align-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song=await installDemo(home);
  const file=path.join(home,'sample.xml');
  const source=path.join(home,'data',song,'edits.json');
  const before=await fs.readFile(source);
  async function align(which,extra=false) {
    const {bars,events}=score();
    const start=which*3;
    for (const id of Object.keys(events)) {
      events[id]=events[id].filter(t=>t>=start && t<start+3).map(t=>t-start);
    }
    if (extra) events.cymbal.push(0);
    const xml=buildMusicXml({bars:[bars[0]],events,durationSeconds:3,title:'Excerpt',annotations:[]});
    await fs.writeFile(file,xml);
    return run(['align-score','--home',home,'--song',song,'--file',file]);
  }
  const end=await align(7);
  assert.equal(end.status,'aligned');
  assert.equal(end.offsetBars,7);
  assert.equal(end.mapping[0].start,21);
  assert.equal(end.mapping[0].end,24);
  assert.equal(end.confidence,1);
  const changed=await align(7,true);
  assert.deepEqual(changed.conflicts,[8]);
  assert.equal(changed.mapping[0].referenceOnly,1);
  const repeated=await align(0);
  assert.equal(repeated.status,'review');
  assert.ok(repeated.risks.includes('ambiguous'));
  assert.equal(repeated.alternatives[0].confidence,1);
  assert.deepEqual(await fs.readFile(source),before);
});
