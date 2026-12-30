// A room of players racing on the same puzzle. Phases: lobby -> playing -> over.
import { generate, DIFFICULTIES, SIZES } from './puzzle.js';
import { Attempt, compare, limitMs, MODES } from './game.js';

export const MAX_PLAYERS = 8;

export class Room {
  constructor(code, { size, difficulty, mode, countdownMs, graceMs, onSolved, onEmpty }) {
    this.code = code;
    this.size = SIZES.includes(size) ? size : 6;
    this.difficulty = DIFFICULTIES.includes(difficulty) ? difficulty : 'easy';
    this.mode = MODES.includes(mode) ? mode : 'timed';
    this.options = { countdownMs, graceMs, onSolved, onEmpty };
    this.phase = 'lobby';
    this.members = new Map(); // guestId -> { id, name, send, attempt, dropTimer }
    this.host = null;
    this.results = []; // players who left during a round
    this.timer = null;
  }

  join(guest, send) {
    if (this.members.size >= MAX_PLAYERS) return false;
    this.members.set(guest.id, { id: guest.id, name: guest.name, send, attempt: null, dropTimer: null });
    this.host ??= guest.id;
    this.broadcast();
    return true;
  }

  configure(guestId, { size, difficulty, mode }) {
    if (guestId !== this.host || this.phase === 'playing') return;
    if (SIZES.includes(size)) this.size = size;
    if (DIFFICULTIES.includes(difficulty)) this.difficulty = difficulty;
    if (MODES.includes(mode)) this.mode = mode;
    this.broadcast();
  }

  start(guestId) {
    if (guestId !== this.host || this.phase === 'playing') return 'Only the host can start.';
    if (this.members.size < 2) return 'Waiting for at least one more player.';
    const puzzle = generate(this.size, this.difficulty);
    const startAt = Date.now() + this.options.countdownMs;
    this.phase = 'playing';
    this.results = [];
    for (const m of this.members.values()) m.attempt = new Attempt(puzzle, startAt, this.mode);
    this.timer = setTimeout(() => this.finish(), this.options.countdownMs + limitMs(this.mode, this.size, this.difficulty));
    for (const m of this.members.values()) this.sendGame(m);
    this.broadcast();
    return null;
  }

  sendGame(member) {
    const a = member.attempt;
    if (!a || this.phase !== 'playing') return;
    member.send({
      type: 'game',
      kind: 'room',
      size: this.size,
      difficulty: this.difficulty,
      mode: this.mode,
      givens: a.puzzle.givens,
      grid: a.grid,
      steps: a.steps,
      status: a.status,
      startsInMs: Math.max(0, a.startAt - Date.now()),
      elapsedMs: Math.max(0, Date.now() - a.startAt),
      limitMs: limitMs(this.mode, this.size, this.difficulty)
    });
  }

  move(guestId, cell, value, seq) {
    const m = this.members.get(guestId);
    const a = m?.attempt;
    if (this.phase !== 'playing' || !a) return;
    const changed = a.move(cell, value);
    m.send({ type: 'progress', seq, grid: a.grid, steps: a.steps });
    if (!changed) return;
    if (a.status === 'solved') {
      this.options.onSolved(this, m, a);
      this.settle();
    }
    this.broadcast();
  }

  giveUp(guestId) {
    const a = this.members.get(guestId)?.attempt;
    if (this.phase !== 'playing' || !a) return;
    a.end('quit');
    this.settle();
    this.broadcast();
  }

  /** Ends the round once nobody is still solving. */
  settle() {
    if (this.phase !== 'playing') return;
    if ([...this.members.values()].some((m) => m.attempt?.status === 'playing')) return;
    this.phase = 'over';
    clearTimeout(this.timer);
  }

  finish() {
    for (const m of this.members.values()) m.attempt?.end('timeout');
    this.settle();
    this.broadcast();
  }

  leave(guestId) {
    const m = this.members.get(guestId);
    if (!m) return;
    clearTimeout(m.dropTimer);
    if (m.attempt && this.phase !== 'lobby') {
      m.attempt.end('quit');
      this.results.push({ id: m.id, name: m.name, attempt: m.attempt });
    }
    this.members.delete(guestId);
    if (!this.members.size) {
      clearTimeout(this.timer);
      return this.options.onEmpty(this);
    }
    if (this.host === guestId) this.host = this.members.keys().next().value;
    this.settle();
    this.broadcast();
  }

  disconnect(guestId) {
    const m = this.members.get(guestId);
    if (!m) return;
    m.send = () => {};
    clearTimeout(m.dropTimer);
    m.dropTimer = setTimeout(() => this.leave(guestId), this.options.graceMs);
  }

  reconnect(guestId, send) {
    const m = this.members.get(guestId);
    if (!m) return false;
    clearTimeout(m.dropTimer);
    m.send = send;
    this.sendGame(m);
    this.broadcast();
    return true;
  }

  standings() {
    const rows = [...this.members.values(), ...this.results].map(({ id, name, attempt: a }) => ({
      id,
      name,
      status: a?.status ?? 'waiting',
      filled: a?.filled ?? 0,
      total: a?.blanks ?? 0,
      steps: a?.steps ?? 0,
      ms: a?.ms ?? null,
      score: a?.score ?? null
    }));
    return this.phase === 'lobby' ? rows : rows.sort(compare(this.mode));
  }

  broadcast() {
    const rows = this.standings();
    for (const me of this.members.values()) {
      me.send({
        type: 'room',
        code: this.code,
        phase: this.phase,
        size: this.size,
        difficulty: this.difficulty,
        mode: this.mode,
        isHost: me.id === this.host,
        players: rows.map(({ id, ...row }) => ({ ...row, you: id === me.id, host: id === this.host }))
      });
    }
  }

  close() {
    clearTimeout(this.timer);
    for (const m of this.members.values()) clearTimeout(m.dropTimer);
  }
}
