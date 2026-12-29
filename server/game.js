// One player's attempt at one puzzle. The solution never leaves the server.
import { CELLS } from './puzzle.js';

export const MODES = ['timed', 'steps'];
const MINUTE = 60_000;
// Timed mode is a countdown. Steps mode only has a generous cap so games always end.
export const LIMITS = {
  timed: { easy: 3 * MINUTE, medium: 5 * MINUTE, hard: 8 * MINUTE },
  steps: { easy: 20 * MINUTE, medium: 20 * MINUTE, hard: 20 * MINUTE }
};

export class Attempt {
  constructor(puzzle, startAt) {
    this.puzzle = puzzle;
    this.grid = [...puzzle.givens];
    this.steps = 0;
    this.startAt = startAt;
    this.status = 'playing'; // playing | solved | timeout | quit
    this.ms = null;
  }

  /** Writes (1-6) or erases (0) a cell. Every change counts as one step. */
  move(cell, value, now = Date.now()) {
    if (this.status !== 'playing' || now < this.startAt) return false;
    if (!Number.isInteger(cell) || cell < 0 || cell >= CELLS) return false;
    if (!Number.isInteger(value) || value < 0 || value > 6) return false;
    if (this.puzzle.givens[cell] || this.grid[cell] === value) return false;
    this.grid[cell] = value;
    this.steps++;
    if (this.grid.every((v, i) => v === this.puzzle.solution[i])) this.end('solved', now);
    return true;
  }

  end(status, now = Date.now()) {
    if (this.status !== 'playing') return;
    this.status = status;
    this.ms = Math.max(0, now - this.startAt);
  }

  /** Cells the player has filled, out of those that started empty. */
  get filled() {
    return this.grid.filter((v, i) => v && !this.puzzle.givens[i]).length;
  }
}

/** Sorts results, best first: solvers ahead, then by the mode's score. */
export function compare(mode) {
  return (a, b) => {
    const solved = (b.status === 'solved') - (a.status === 'solved');
    if (solved) return solved;
    if (a.status !== 'solved') return b.filled - a.filled;
    return mode === 'steps' ? a.steps - b.steps || a.ms - b.ms : a.ms - b.ms || a.steps - b.steps;
  };
}
