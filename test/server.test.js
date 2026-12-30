import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createApp } from '../server/app.js';
import { PEERS } from '../server/puzzle.js';

let app;
let url;
before(async () => {
  app = createApp({ countdownMs: 0 });
  await new Promise((r) => app.server.listen(0, r));
  url = `ws://localhost:${app.server.address().port}/ws`;
});
after(() => app.close());

async function player(name) {
  const ws = new WebSocket(url);
  const inbox = [];
  let waiting = () => {};
  ws.on('message', (d) => {
    inbox.push(JSON.parse(d));
    waiting();
  });
  await new Promise((r) => ws.on('open', r));
  const send = (m) => ws.send(JSON.stringify(m));
  const next = async (type, match = () => true) => {
    for (;;) {
      const i = inbox.findIndex((m) => m.type === type && match(m));
      if (i >= 0) return inbox.splice(0, i + 1).at(-1);
      await new Promise((r) => (waiting = r));
    }
  };
  send({ type: 'hello', name });
  await next('home');
  return { send, next, name };
}

function solve(givens) {
  const grid = [...givens];
  const peers = PEERS[grid.length === 36 ? 6 : 9];
  const size = Math.sqrt(grid.length);
  const step = (i) => {
    if (i === grid.length) return true;
    if (grid[i]) return step(i + 1);
    for (let v = 1; v <= size; v++) {
      if (peers[i].some((j) => grid[j] === v)) continue;
      grid[i] = v;
      if (step(i + 1)) return true;
      grid[i] = 0;
    }
    return false;
  };
  step(0);
  return grid;
}

async function fill(p, givens) {
  const solution = solve(givens);
  for (let i = 0; i < givens.length; i++) {
    if (givens[i]) continue;
    p.send({ type: 'move', cell: i, value: solution[i], seq: i });
    await p.next('progress');
    if (givens.length > 36) await new Promise((r) => setTimeout(r, 40));
  }
}

test('single player: solving puts you on the leaderboard', async () => {
  const p = await player('Asha');
  p.send({ type: 'play', kind: 'solo', difficulty: 'easy', mode: 'steps', name: 'Asha' });
  const game = await p.next('game');
  assert.equal(game.solution, undefined);
  await fill(p, game.givens);
  const result = await p.next('result');
  assert.equal(result.status, 'solved');
  assert.equal(result.board.rows[0].name, 'Asha');
  assert.equal(result.board.rows[0].you, true);
});

test('daily: same puzzle for all, only the first try ranked', async () => {
  const [a, b] = [await player('A'), await player('B')];
  const start = { type: 'play', kind: 'daily', difficulty: 'medium', mode: 'timed' };
  a.send(start);
  b.send(start);
  const [first, other] = [await a.next('game'), await b.next('game')];
  assert.deepEqual(first.givens, other.givens);
  assert.equal(first.ranked, true);
  a.send(start);
  const replay = await a.next('game');
  assert.equal(replay.ranked, false);
  await fill(a, replay.givens);
  assert.deepEqual((await a.next('result')).board.rows, []);
  await fill(b, other.givens);
  assert.equal((await b.next('result')).board.rows.length, 1);
});

test('room: join by code, race, fastest wins', async () => {
  const [host, guest] = [await player('Host'), await player('Guest')];
  host.send({ type: 'create', name: 'Host', difficulty: 'easy', mode: 'timed' });
  const { code } = await host.next('room');
  guest.send({ type: 'join', code: code.toLowerCase(), name: 'Guest' });
  await host.next('room', (r) => r.players.length === 2);
  guest.send({ type: 'start' });
  await guest.next('error');
  host.send({ type: 'start' });
  const [g1, g2] = [await host.next('game'), await guest.next('game')];
  assert.deepEqual(g1.givens, g2.givens);
  await fill(guest, g2.givens);
  const live = await host.next('room', (r) => r.players[0].status === 'solved');
  assert.equal(live.phase, 'playing');
  await fill(host, g1.givens);
  const over = await host.next('room', (r) => r.phase === 'over');
  assert.deepEqual(over.players.map((p) => p.name), ['Guest', 'Host']);
});

test('9x9 time + steps: scored, and kept apart from other boards', async () => {
  const p = await player('Nine');
  p.send({ type: 'play', kind: 'solo', size: 9, difficulty: 'easy', mode: 'combo', name: 'Nine' });
  const game = await p.next('game');
  assert.equal(game.givens.length, 81);
  assert.equal(game.limitMs, 300_000);
  await fill(p, game.givens);
  const result = await p.next('result');
  assert.ok(result.score > 900 && result.score <= 1000);
  assert.equal(result.board.rows[0].score, result.score);
  p.send({ type: 'board', size: 6, difficulty: 'easy', mode: 'combo' });
  assert.deepEqual((await p.next('board')).rows, []);
});
