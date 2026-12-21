'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {run}=require('../../scripts/beatroom.cjs');
const {errorPayload}=require('../../scripts/cli-contract.cjs');

test('discovery describes alternate forms and side effects without touching a library',async ()=>{
  const {commands,schema}=await run(['capabilities']);
  const byName=Object.fromEntries(commands.map(c=>[c.name,c]));
  assert.equal(schema,1);
  assert.deepEqual(Object.keys(byName),Object.keys((await run(['--help'])).commands));
  assert.deepEqual(byName.open.forms,[
    {required:['review'],optional:['home']},
    {required:['home','song','bar'],optional:[]},
  ]);
  assert.deepEqual(byName.import.forms[0].optional,['home']);
  assert.deepEqual(byName.history.forms[0].optional,['version']);
  assert.deepEqual(byName.coach.forms[0].optional,['part','focus','speed','mix','reference','beats']);
  assert.deepEqual(byName['restore-edits'].forms[0].required,['home','song','version','confirm']);
  assert.ok(byName['learn-demo'].effects.includes('create-library'));
  assert.ok(byName['job-resume'].effects.includes('launch-worker'));
  assert.ok(byName['hits-check'].effects.includes('create-output'));
  assert.deepEqual(byName['job-status'].effects,[]);
  assert.equal(byName.open.desktopRequest,true);
  assert.equal(byName['hits-apply'].requiresConfirmation,true);
  for(const command of commands) {
    for (const {required,optional} of command.forms) {
      assert.ok(required.length>0);
      assert.equal(new Set([...required,...optional]).size,required.length+optional.length);
    }
    assert.equal(command.writesScore,command.effects.includes('revise-score'));
  }
  await assert.rejects(run(['open','--review','file','--song','x']),/参数错误/);
  await assert.rejects(run(['open','--song','x','--bar','1']),/缺少 --home/);
});

test('error categories retain existing fields and omit private native details',async ()=>{
  const native=Object.assign(Error('private-file'),{syscall:'open',code:'ENOENT'});
  const detail=errorPayload(native);
  assert.equal(detail.category,'not-found');
  assert.equal(detail.code,'ENOENT');
  assert.ok(detail.error && detail.recovery);
  assert.doesNotMatch(JSON.stringify(detail),/private-file/);
  const malformed=errorPayload(new SyntaxError('private-value'));
  assert.equal(malformed.category,'invalid-json');
  assert.doesNotMatch(JSON.stringify(malformed),/private-value/);
  assert.equal(errorPayload(Error('谱面已变更，请重新核对。')).category,'conflict');
  assert.equal(errorPayload(Error('已启动。')).category,'busy');
  assert.equal(errorPayload(Object.assign(Error('occupied'),{code:'EEXIST'})).category,'already-exists');
  await assert.rejects(run(['inspect']),e=>errorPayload(e).category==='invalid-arguments');
});
