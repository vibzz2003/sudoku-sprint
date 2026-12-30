import { createServer } from 'node:http';
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { WebSocketServer } from 'ws';
import { generate, seeded, DIFFICULTIES, SIZES } from './puzzle.js';
import { Attempt, limitMs, MODES } from './game.js';
import { Room, MAX_PLAYERS } from './room.js';
import { Store } from './store.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript']
};
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
const CODE_LENGTH = 6;
const MAX_ROOMS = 5000;
const MESSAGES_PER_SECOND = 30;

const cleanName = (name) =>
  String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16) || 'Guest';

export function createApp({
  secret = randomBytes(32),
  store = new Store(),
  timeZone = 'Asia/Kolkata',
  countdownMs = 3000,
  graceMs = 60_000
} = {}) {
  const rooms = new Map();
  const solos = new Map(); // guestId -> solo or daily game in progress
  const online = new Map(); // guestId -> socket
  let closing = false;

  // The token proves a guest owns their id, so nobody can play as someone else.
  const sign = (id) => createHmac('sha256', secret).update(id).digest('base64url');
  const verify = (id, token) => {
    if (typeof id !== 'string' || typeof token !== 'string') return false;
    const a = Buffer.from(sign(id));
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

  // Everyone gets the same puzzle for a date; the secret stops it being worked out early.
  const dailyCache = new Map();
  const dailyPuzzle = (date, size, difficulty) => {
    const key = `daily|${date}|${size}|${difficulty}`;
    if (!dailyCache.has(key)) {
      if (dailyCache.size > 50) dailyCache.clear();
      const seed = createHmac('sha256', secret).update(key).digest('hex');
      dailyCache.set(key, generate(size, difficulty, seeded(seed)));
    }
    return dailyCache.get(key);
  };

  // Which board a request is about, with anything unknown replaced by the default.
  const settings = (msg) => ({
    size: SIZES.includes(msg.size) ? msg.size : 6,
    difficulty: DIFFICULTIES.includes(msg.difficulty) ? msg.difficulty : 'easy',
    mode: MODES.includes(msg.mode) ? msg.mode : 'timed'
  });

  const roomOf = (guestId) => [...rooms.values()].find((r) => r.members.has(guestId)) ?? null;

  const newCode = () => {
    let code;
    do {
      code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    } while (rooms.has(code));
    return code;
  };

  const roomOptions = (msg) => ({
    ...settings(msg),
    countdownMs,
    graceMs,
    onSolved: (room, m, a) =>
      store.record('all', room, { id: m.id, name: m.name, ms: a.ms, steps: a.steps, score: a.score, at: Date.now() }),
    onEmpty: (room) => rooms.delete(room.code)
  });

  const boardMessage = (guestId, scope, { size, difficulty, mode }) => ({
    scope,
    size,
    difficulty,
    mode,
    rows: store.leaderboard(scope, { size, difficulty, mode }, guestId)
  });

  const soloGame = (s) => ({
    type: 'game',
    kind: s.kind,
    date: s.date,
    ranked: s.ranked,
    size: s.size,
    difficulty: s.difficulty,
    mode: s.mode,
    givens: s.attempt.puzzle.givens,
    grid: s.attempt.grid,
    steps: s.attempt.steps,
    status: s.attempt.status,
    startsInMs: 0,
    elapsedMs: Date.now() - s.attempt.startAt,
    limitMs: limitMs(s.mode, s.size, s.difficulty)
  });

  function endSolo(guestId, status) {
    const s = solos.get(guestId);
    if (!s) return;
    solos.delete(guestId);
    clearTimeout(s.timer);
    const a = s.attempt;
    a.end(status);
    const scope = s.kind === 'daily' ? s.date : 'all';
    if (a.status === 'solved' && s.ranked) {
      const entry = { id: guestId, name: s.name, ms: a.ms, steps: a.steps, score: a.score, at: Date.now() };
      store.record('all', s, entry);
      if (s.kind === 'daily') store.record(s.date, s, entry);
    }
    if (a.status === 'quit') return;
    s.send({
      type: 'result',
      kind: s.kind,
      status: a.status,
      ranked: s.ranked,
      ms: a.ms,
      steps: a.steps,
      score: a.score,
      board: boardMessage(guestId, scope, s)
    });
  }

  function startSolo(guest, msg, send) {
    const kind = msg.kind === 'daily' ? 'daily' : 'solo';
    const { size, difficulty, mode } = settings(msg);
    endSolo(guest.id, 'quit');
    const date = kind === 'daily' ? today() : null;
    // Only the first try at a daily puzzle is ranked, since replays already know the answers.
    const ranked = kind === 'solo' || store.claimDaily(date, { size, difficulty }, guest.id);
    const puzzle = kind === 'daily' ? dailyPuzzle(date, size, difficulty) : generate(size, difficulty);
    const attempt = new Attempt(puzzle, Date.now(), mode);
    const s = { kind, date, ranked, size, difficulty, mode, name: guest.name, send, attempt };
    s.timer = setTimeout(() => endSolo(guest.id, 'timeout'), limitMs(mode, size, difficulty));
    solos.set(guest.id, s);
    send(soloGame(s));
  }

  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    }
    const file = Object.hasOwn(FILES, path) ? FILES[path] : null;
    if (!file) {
      res.writeHead(404);
      return res.end('Not found');
    }
    try {
      const body = await readFile(new URL(file[0], PUBLIC));
      res.writeHead(200, {
        'content-type': `${file[1]}; charset=utf-8`,
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'self'; connect-src 'self' ws: wss:"
      });
      res.end(body);
    } catch {
      res.writeHead(500);
      res.end('Server error');
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });

  wss.on('connection', (ws) => {
    let guest = null;
    let windowStart = Date.now();
    let count = 0;
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
    ws.on('error', () => {});

    const send = (msg) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const fail = (message) => send({ type: 'error', message });

    const hello = (msg) => {
      let id = verify(msg.id, msg.token) ? msg.id : null;
      // A second tab using the same saved identity becomes a new guest.
      // A reconnecting tab (resume) takes its old identity back.
      if (id && online.has(id)) {
        if (msg.resume) online.get(id).replaced = true;
        else id = null;
      }
      const old = id && msg.resume ? online.get(id) : null;
      id ??= randomUUID();
      guest = { id, name: cleanName(msg.name) };
      online.set(id, ws);
      old?.close();
      send({ type: 'welcome', id, token: sign(id), today: today() });
      if (roomOf(id)?.reconnect(id, send)) return;
      const s = solos.get(id);
      if (!s) return send({ type: 'home' });
      s.send = send;
      send(soloGame(s));
    };

    ws.on('message', (data) => {
      const now = Date.now();
      if (now - windowStart > 1000) [windowStart, count] = [now, 0];
      if (++count > MESSAGES_PER_SECOND) return;

      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'hello') return guest ? undefined : hello(msg);
      if (!guest || ws.replaced) return;

      const room = roomOf(guest.id);
      switch (msg.type) {
        case 'play':
          room?.leave(guest.id);
          guest.name = cleanName(msg.name);
          startSolo(guest, msg, send);
          break;
        case 'create': {
          if (rooms.size >= MAX_ROOMS) return fail('Server is full, try again soon.');
          room?.leave(guest.id);
          endSolo(guest.id, 'quit');
          guest.name = cleanName(msg.name);
          const created = new Room(newCode(), roomOptions(msg));
          rooms.set(created.code, created);
          created.join(guest, send);
          break;
        }
        case 'join': {
          const found = rooms.get(String(msg.code ?? '').toUpperCase().trim());
          if (!found) return fail('No room with that code.');
          if (found === room) return found.broadcast();
          if (found.members.size >= MAX_PLAYERS) return fail('That room is full.');
          guest.name = cleanName(msg.name);
          room?.leave(guest.id);
          endSolo(guest.id, 'quit');
          found.join(guest, send);
          break;
        }
        case 'config':
          room?.configure(guest.id, msg);
          break;
        case 'start': {
          const problem = room?.start(guest.id);
          if (problem) fail(problem);
          break;
        }
        case 'move': {
          if (room) return room.move(guest.id, msg.cell, msg.value, msg.seq);
          const s = solos.get(guest.id);
          if (!s) return;
          s.attempt.move(msg.cell, msg.value);
          send({ type: 'progress', seq: msg.seq, grid: s.attempt.grid, steps: s.attempt.steps });
          if (s.attempt.status === 'solved') endSolo(guest.id, 'solved');
          break;
        }
        case 'giveup':
          room?.giveUp(guest.id);
          break;
        case 'quit':
          room?.leave(guest.id);
          endSolo(guest.id, 'quit');
          send({ type: 'home' });
          break;
        case 'board': {
          const scope = msg.scope === 'daily' ? today() : 'all';
          send({ type: 'board', ...boardMessage(guest.id, scope, settings(msg)) });
          break;
        }
      }
    });

    ws.on('close', () => {
      if (closing || !guest || online.get(guest.id) !== ws) return;
      online.delete(guest.id);
      roomOf(guest.id)?.disconnect(guest.id);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) ws.terminate();
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);

  server.on('close', () => clearInterval(heartbeat));

  const close = () =>
    new Promise((resolve) => {
      closing = true;
      for (const room of rooms.values()) room.close();
      for (const s of solos.values()) clearTimeout(s.timer);
      for (const ws of wss.clients) ws.terminate();
      server.close(() => resolve());
    });

  return { server, close };
}
