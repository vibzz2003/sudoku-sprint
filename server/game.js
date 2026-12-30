// One player's attempt at one puzzle. The solution never leaves the server.
export const MODES = ['timed', 'steps', 'combo'];
const MINUTE = 60_000;
const COMBO_LIMIT = 5 * MINUTE;

/** Time allowed. Steps mode only has a generous cap so games always end. */
export function limitMs(mode, size, difficulty) {
  if (mode === 'combo') return COMBO_LIMIT;
  if (mode === 'steps') return (size === 9 ? 45 : 20) * MINUTE;
  const minutes = size === 9 ? { easy: 10, medium: 15, hard: 25 } : { easy: 3, medium: 5, hard: 8 };
  return minutes[difficulty] * MINUTE;
}

/**
 * Time + steps score out of 1000, half for each:
 * the share of the 5 minutes left, and the fewest possible steps over the steps used.
 */
export function comboScore(ms, steps, blanks) {
  const time = Math.max(0, 1 - ms / COMBO_LIMIT);
  const accuracy = blanks / Math.max(steps, blanks);
  return Math.round(500 * time + 500 * accuracy);
}

export class Attempt {
  constructor(puzzle, startAt, mode = 'timed') {
    this.puzzle = puzzle;
    this.mode = mode;
    this.grid = [...puzzle.givens];
    this.blanks = puzzle.givens.filter((v) => !v).length;
    this.steps = 0;
    this.startAt = startAt;
    this.status = 'playing'; // playing | solved | timeout | quit
    this.ms = null;
    this.score = null;
  }

  /** Writes a number or erases a cell (0). Every change counts as one step. */
  move(cell, value, now = Date.now()) {
    if (this.status !== 'playing' || now < this.startAt) return false;
    if (!Number.isInteger(cell) || cell < 0 || cell >= this.grid.length) return false;
    if (!Number.isInteger(value) || value < 0 || value > this.puzzle.size) return false;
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
    if (status === 'solved' && this.mode === 'combo') this.score = comboScore(this.ms, this.steps, this.blanks);
  }

  /** Cells the player has filled, out of those that started empty. */
  get filled() {
    return this.grid.filter((v, i) => v && !this.puzzle.givens[i]).length;
  }
}

/** Sorts results, best first: solvers ahead, then by the mode's measure. */
export function compare(mode) {
  return (a, b) => {
    const solved = (b.status === 'solved') - (a.status === 'solved');
    if (solved) return solved;
    if (a.status !== 'solved') return b.filled - a.filled;
    if (mode === 'combo') return b.score - a.score || a.ms - b.ms;
    return mode === 'steps' ? a.steps - b.steps || a.ms - b.ms : a.ms - b.ms || a.steps - b.steps;
  };
}
