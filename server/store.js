// Leaderboards and daily attempts, kept in one JSON file.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { compare } from './game.js';

const KEPT_PER_BOARD = 200;
const DAYS_KEPT = 30;

export class Store {
  constructor(file = null) {
    this.file = file;
    this.boards = {}; // "scope|size|difficulty|mode" -> [{ id, name, ms, steps, score, at }]
    this.attempts = {}; // "date|size|difficulty|guestId" -> true
    if (!file) return;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      this.boards = saved.boards ?? {};
      this.attempts = saved.attempts ?? {};
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`Could not load leaderboard: ${err.message}`);
    }
  }

  /** Marks a daily puzzle as tried. Returns true the first time only. */
  claimDaily(date, { size, difficulty }, guestId) {
    const key = `${date}|${size}|${difficulty}|${guestId}`;
    if (this.attempts[key]) return false;
    this.attempts[key] = true;
    this.save();
    return true;
  }

  /** Keeps each player's best result on a board. */
  record(scope, { size, difficulty, mode }, entry) {
    const key = `${scope}|${size}|${difficulty}|${mode}`;
    const order = compare(mode);
    const solved = (e) => ({ ...e, status: 'solved' });
    const board = this.boards[key] ?? [];
    const old = board.find((e) => e.id === entry.id);
    if (old && order(solved(old), solved(entry)) <= 0) {
      old.name = entry.name;
    } else {
      this.boards[key] = [...board.filter((e) => e !== old), entry]
        .sort((a, b) => order(solved(a), solved(b)))
        .slice(0, KEPT_PER_BOARD);
    }
    this.save();
  }

  /** Top rows, plus the asking player's own row if it is further down. */
  leaderboard(scope, { size, difficulty, mode }, guestId, limit = 10) {
    const board = this.boards[`${scope}|${size}|${difficulty}|${mode}`] ?? [];
    return board
      .map((e, i) => ({ rank: i + 1, name: e.name, ms: e.ms, steps: e.steps, score: e.score, you: e.id === guestId }))
      .filter((row) => row.rank <= limit || row.you);
  }

  prune(now = Date.now()) {
    const oldest = new Date(now - DAYS_KEPT * 86_400_000).toISOString().slice(0, 10);
    for (const map of [this.boards, this.attempts]) {
      for (const key of Object.keys(map)) {
        const scope = key.split('|')[0];
        if (scope !== 'all' && scope < oldest) delete map[key];
      }
    }
  }

  save() {
    if (!this.file) return;
    this.prune();
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify({ boards: this.boards, attempts: this.attempts }));
      renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      console.warn(`Could not save leaderboard: ${err.message}`);
    }
  }
}
