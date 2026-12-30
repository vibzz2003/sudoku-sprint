import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, countSolutions, seeded, PEERS, DIFFICULTIES, SIZES } from '../server/puzzle.js';
import { Attempt, compare, comboScore } from '../server/game.js';

test('puzzles of both sizes are valid, uniquely solvable and harder per level', () => {
  for (const size of SIZES) {
    const givens = {};
    for (const level of DIFFICULTIES) {
      givens[level] = 0;
      for (let n = 0; n < (size === 6 ? 50 : 10); n++) {
        const p = generate(size, level);
        assert.equal(p.givens.length, size * size);
        assert.equal(countSolutions([...p.givens]), 1);
        p.solution.forEach((v, i) => assert.ok(v >= 1 && v <= size && PEERS[size][i].every((j) => p.solution[j] !== v)));
        p.givens.forEach((v, i) => assert.ok(!v || v === p.solution[i]));
        givens[level] += p.givens.filter(Boolean).length;
      }
    }
    assert.ok(givens.easy > givens.medium && givens.medium > givens.hard);
  }
});

test('the same seed gives the same puzzle', () => {
  assert.deepEqual(generate(9, 'hard', seeded('a')), generate(9, 'hard', seeded('a')));
  assert.notDeepEqual(generate(9, 'hard', seeded('a')), generate(9, 'hard', seeded('b')));
});

test('time + steps score weighs both equally', () => {
  assert.equal(comboScore(0, 14, 14), 1000);
  assert.equal(comboScore(150_000, 14, 14), 750);
  assert.equal(comboScore(0, 28, 14), 750);
  assert.equal(comboScore(300_000, 14, 14), 500);
  const fastSloppy = { status: 'solved', ms: 30_000, score: comboScore(30_000, 28, 14) };
  const slowClean = { status: 'solved', ms: 90_000, score: comboScore(90_000, 14, 14) };
  assert.deepEqual([fastSloppy, slowClean].sort(compare('combo')), [slowClean, fastSloppy]);
});

test('attempt counts steps, protects givens and detects the solve', () => {
  const p = generate(6, 'easy', seeded('x'));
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
