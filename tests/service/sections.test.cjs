'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {installDemo,score}=require('../../scripts/demo.cjs');
const {buildMusicXml}=require('../../scripts/score-export.cjs');
const {run}=require('../../scripts/beatroom.cjs');

test('sections preserves bar times across cuts and marks tied repeat locations',async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'br-sections-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song=await installDemo(home);
  const file=path.join(home,'reference.musicxml');
  const source=path.join(home,'data',song,'edits.json');
  const before=await fs.readFile(source);
  async function compare(order,alter=false) {
    const {bars,events}=score();
    for (const [instrument,hits] of Object.entries(events)) {
      events[instrument]=order.flatMap((n,i)=>hits.filter(x=>x>=3*(n-1)&&x<3*n)
        .map(x=>x+3*(i+1-n)));
    }
    if(alter) events.hihat=events.hihat.filter(t=>t!==9.75);
    const arranged=order.map((_,i)=>({number:i+1,start:i*3,end:i*3+3,
      beats:bars[0].beats.map(x=>x+3*i),timeSignature:'4/4'}));
    const xml=buildMusicXml({bars:arranged,events,durationSeconds:3*order.length,title:'Test',annotations:[]});
    await fs.writeFile(file,xml);
    return run(['sections','--home',home,'--song',song,'--file',file]);
  }
  const full=await compare([1,2,3,4,5,6,7,8]);
  assert.equal(full.status,'aligned');
  const out=path.join(home,'lesson');
  const args=['coach','--song',song,'--home',home,'--file',file,'--out',out];
  await assert.rejects(run([...args,'--speed','20']));
  const plan=await run([...args,'--focus','coordination','--speed','65']);
  assert.ok(plan.lessons.length>0 && plan.lessons.every(l=>l.training.initial===65));
  const report=JSON.parse(await fs.readFile(path.join(out,'review.json')));
  assert.equal(report.instrumentVerified,false);
  await assert.rejects(run(args),{code:'EEXIST'});
  const caps=await run(['capabilities']);
  assert.equal(caps.commands.find(c=>c.name==='coach').writesScore,false);
  assert.equal(caps.commands.find(c=>c.name==='restore-edits').requiresConfirmation,true);
  const one=await compare([1,2,3,4,5,6,7,8],true);
  assert.deepEqual(one.mapping[3].differences,[
    {instrument:'hihat',beat:2,division:1,side:'local',count:1}
  ]);
  const cut=await compare([1,2,3,5,6,7,8]);
  assert.deepEqual(cut.gaps,[{bar:4,start:9,end:12}]);
  assert.equal(cut.mapping[3].start,12);
  assert.equal(cut.mapping[3].sourceBar,4);
  const insert=await compare([1,2,3,4,8,5,6,7,8]);
  assert.deepEqual(insert.gaps,[{sourceBar:5}]);
  assert.equal(insert.mapping[4].bar,5);
  assert.equal(insert.mapping[4].sourceBar,6);
  const repeated=await compare([1,2,4,5,6,7,8]);
  assert.ok(repeated.risks.includes('ambiguous'));
  assert.equal(repeated.status,'review');
  await assert.doesNotReject(fs.access(file));
  assert.deepEqual(await fs.readFile(source),before);
});
