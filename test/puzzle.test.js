import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, countSolutions, seeded, PEERS, DIFFICULTIES } from '../server/puzzle.js';
import { Attempt, compare } from '../server/game.js';

test('puzzles are valid, uniquely solvable and harder per level', () => {
  const givens = {};
  for (const level of Object.keys(DIFFICULTIES)) {
    givens[level] = 0;
    for (let n = 0; n < 50; n++) {
      const p = generate(level);
      assert.equal(countSolutions([...p.givens]), 1);
      p.solution.forEach((v, i) => assert.ok(PEERS[i].every((j) => p.solution[j] !== v)));
      p.givens.forEach((v, i) => assert.ok(!v || v === p.solution[i]));
      givens[level] += p.givens.filter(Boolean).length;
    }
  }
  assert.ok(givens.easy > givens.medium && givens.medium > givens.hard);
});

test('the same seed gives the same puzzle', () => {
  assert.deepEqual(generate('hard', seeded('a')), generate('hard', seeded('a')));
  assert.notDeepEqual(generate('hard', seeded('a')), generate('hard', seeded('b')));
});

test('attempt counts steps, protects givens and detects the solve', () => {
  const p = generate('easy', seeded('x'));
  const a = new Attempt(p, 1000);
  const given = p.givens.findIndex(Boolean);
  const empty = p.givens.flatMap((v, i) => (v ? [] : [i]));
  assert.equal(a.move(given, 0, 2000), false);
  assert.equal(a.move(empty[0], 7, 2000), false);
  assert.equal(a.move(empty[0], p.solution[empty[0]], 500), false, 'before the start');
  a.move(empty[0], (p.solution[empty[0]] % 6) + 1, 2000);
  a.move(empty[0], 0, 2000);
  for (const i of empty) a.move(i, p.solution[i], 6000);
  assert.equal(a.status, 'solved');
  assert.equal(a.ms, 5000);
  assert.equal(a.steps, empty.length + 2);
});

test('ranking depends on the mode', () => {
  const fast = { status: 'solved', ms: 10, steps: 30 };
  const tidy = { status: 'solved', ms: 20, steps: 14 };
  const out = { status: 'quit', filled: 9 };
  assert.deepEqual([out, tidy, fast].sort(compare('timed')), [fast, tidy, out]);
  assert.deepEqual([out, fast, tidy].sort(compare('steps')), [tidy, fast, out]);
});
