// Run just the catalogue and recommendation logic without a browser or music library.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const source = ['scripts/drill-library.cjs', 'web/bridge.js'].map(file =>
  readFileSync(join(__dirname, '../..', file), 'utf8')).join('\n');
const {library, actions, recommend} = runInNewContext(
  source + '\n({library:DRILL_LIBRARY, actions:drillActions, recommend:recommendDrill})',
);

function measure(number) {
  const start = (number - 1) * 4;
  const slotStarts = [0, 1, 2, 3].map(i => start + i);
  const slots = slotStarts.map(() => Array.from({length:4}, () => new Set()));
  return {number, start, end:start + 4, timeSignature:'4/4', slotStarts, slots};
}

test('fill match is bounded by the selected beat and next downbeat, including track end', () => {
  const bar = measure(1);
  const next = measure(2);
  bar.slots[3][0].add('snare');
  bar.slots[3][2].add('snare');
  next.slots[0][0].add('kick').add('hihat');
  next.slots[0][2].add('hihat');
  const song = [bar, next];
  const range = {start:3, end:4};
  const result = recommend(song, range);
  assert.equal(result.exercise.id, 'fill-one');
  assert.equal(result.same, true);
  assert.equal(recommend(song, {start:3, end:3.5}).exercise.id, 'alternating');
  assert.equal(recommend(song, {start:0, end:3}).exercise.id, 'rests');
  assert.match(recommend([bar], range).reason, /曲尾/);
  next.slots[0][0].delete('hihat');
  next.slots[0][0].add('cymbal');
  assert.equal(recommend(song, range).same, false);
  assert.match(recommend(song, range).reason, /踩镲/);
  assert.equal(recommend(song, {start:8, end:9}), null);
});

test('kick, sixteenth fills and simple beats use distinct drills and local beat length', () => {
  const bar = measure(1);
  bar.slots[0][0].add('kick');
  assert.equal(recommend([bar], bar).exercise.id, 'four-floor');
  for (const [index, beat] of bar.slots.entries()) {
    beat[0].add(index % 2 ? 'snare' : 'kick').add('hihat');
    beat[2].add('hihat');
  }
  assert.equal(recommend([bar], bar).same, true);
  bar.slots[1][2].add('kick');
  assert.equal(recommend([bar], bar).exercise.id, 'pop-sync');
  bar.slots[3] = ['snare', 'snare', 'tom', 'tom'].map(id => new Set([id]));
  bar.end = 3.6;
  const fill = recommend([bar], bar);
  assert.equal(fill.exercise.id, 'fill-sixteenth');
  assert.ok(Math.abs(fill.seconds - .6) < 1e-6);
  assert.equal(fill.same, false);
});

test('every library step has one limb per hit without assigning a hand to two simultaneous drums', () => {
  assert.equal(library.length, 71);
  for (const exercise of library) {
    const steps = (exercise.beats ?? 4) * exercise.subdivisions * exercise.bars;
    for (let i = 0; i < steps; i++) {
      const moves = actions(exercise, i);
      assert.equal(moves.length, Object.values(exercise.drums).filter(list => list.includes(i)).length);
      assert.equal(new Set(moves.map(move => move.side)).size, moves.length, exercise.id);
    }
  }
  const fill = library.find(ex => ex.id === 'fill-one');
  assert.deepEqual([6, 7, 8].map(i => actions(fill, i).map(move => move.limb).join('')), ['R', 'L', 'R脚']);
  const lead = library.find(ex => ex.id === 'pas-31');
  assert.equal(actions(lead, 0, 'L')[0].limb, 'L');
});
