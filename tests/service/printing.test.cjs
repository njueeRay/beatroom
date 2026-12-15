'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {printPlan} = require('../../web/printing.js');

function bar(n = 4, dense = false) {
  return {slots: Array.from({length:n}, () => [new Set(['kick']),
    new Set(dense ? ['hihat', 'cymbal'] : []), new Set(['hihat']), new Set()])};
}

function plan(bars, columns, size) {
  return printPlan(bars, new URLSearchParams({printBars:columns, printSize:size}));
}

test('A4 print layout keeps the previous three-bar default and sanitizes malformed parameters', () => {
  const bars = Array.from({length:8}, () => bar());
  const main = printPlan(bars, new URLSearchParams());
  assert.deepEqual(main.rows.map(r=>r.start), [0,3,6]);
  assert.equal(main.size, 100);
  assert.deepEqual(plan(bars, 0, 9999), main);
  assert.deepEqual(plan(bars, 5, '85abc'), main);
  assert.deepEqual(plan(bars, 2.5, 76), main);
  const four = plan(bars, 4, 85);
  const two = plan(bars, 2, 125);
  assert.deepEqual(four.rows.map(r=>r.start), [0,4]);
  assert.deepEqual(two.rows.map(r=>r.start), [0,2,4,6]);
  assert.ok(Math.abs(two.rows[0].scale / four.rows[0].scale - 125 / 85) < 1e-6);
});

test('dense and unusually long bars only constrain their own rows, including the final row', () => {
  const bars = [bar(), bar(), bar(), bar(), bar(4,true), bar(4,true), bar(32,true)];
  const {rows} = plan(bars, 4, 100);
  assert.deepEqual(rows.map(r=>r.start), [0,4,6]);
  assert.deepEqual(rows.map(r=>r.columns), [4,2,1]);
  assert.equal(rows[0].scale, rows[1].scale);
  assert.ok(rows[2].scale < rows[1].scale);
  assert.ok(rows[2].width >= 45 + 32 * 81);
});
