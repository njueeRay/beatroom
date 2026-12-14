'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {test} = require('node:test');
const {installDemo} = require('../../scripts/demo.cjs');
const {loadEdits} = require('../../scripts/practice-edits.cjs');

test('an offline installation contains an aligned mix, playable score and non-destructive re-entry', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'beatroom-demo-'));
  t.after(() => fs.rm(root, {recursive: true, force: true, maxRetries: 4}));
  const ids = await Promise.all([installDemo(root), installDemo(root)]);
  const id = ids[0];
  assert.equal(id, ids[1]);
  const dir = path.join(root, 'data', id);
  const read = name => fs.readFile(path.join(dir, name));
  const [mix, drums, backing] = await Promise.all(['input.wav','drums.wav','drumless.wav'].map(read));
  assert.equal(createHash('sha256').update(mix).digest('hex'), id);
  let peak = 0;
  for (const wav of [mix, drums, backing]) {
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(24), 24000);
    assert.equal(wav.length, 44 + 24 * 24000 * 2);
  }
  for (let i = 44; i < mix.length; i += 2) {
    const sample = mix.readInt16LE(i);
    assert.equal(sample, drums.readInt16LE(i) + backing.readInt16LE(i));
    peak = Math.max(peak, Math.abs(sample));
  }
  assert.ok(peak > 16000 && peak < 32767);
  const timeline = JSON.parse(await read('timeline.json'));
  const file = path.join(dir, 'edits.json');
  const edits = loadEdits(file, timeline);
  assert.equal(edits.annotations.length, 8);
  assert.equal(edits.bars.length, 8);
  assert.equal(edits.events.kick.length, 16);
  assert.equal(edits.events.hihat.length, 59);
  assert.deepEqual(edits.events.tom, [23.25,23.625]);
  assert.deepEqual(edits.events.cymbal, [12]);
  assert.deepEqual(edits.events, JSON.parse(await read('events.json')).events);
  edits.annotations[0].text = '保留我的练习提示';
  await fs.writeFile(file, JSON.stringify(edits));
  assert.equal(await installDemo(root), id);
  assert.deepEqual(loadEdits(file, timeline), edits);
  assert.deepEqual(await fs.readdir(path.join(root,'data')), [id]);
});
