// Sudoku in two sizes: 6x6 (boxes 2 rows x 3 columns) and 9x9. A grid is size*size numbers, 0 = empty.
import { createHash, randomInt } from 'node:crypto';

export const SIZES = [6, 9];
export const DIFFICULTIES = ['easy', 'medium', 'hard'];
// Target number of givens. A puzzle may keep a few more if removing them would allow a second solution.
export const GIVENS = {
  6: { easy: 22, medium: 16, hard: 10 },
  9: { easy: 40, medium: 32, hard: 26 }
};

const layout = (size) => {
  const [rows, cols] = size === 6 ? [2, 3] : [3, 3];
  const row = (i) => Math.floor(i / size);
  const col = (i) => i % size;
  const box = (i) => Math.floor(row(i) / rows) * rows + Math.floor(col(i) / cols);
  const cells = [...Array(size * size).keys()];
  return cells.map((i) => cells.filter((j) => j !== i && (row(i) === row(j) || col(i) === col(j) || box(i) === box(j))));
};

export const PEERS = { 6: layout(6), 9: layout(9) };
const sizeOf = (grid) => (grid.length === 36 ? 6 : 9);

/** Repeatable random integers in [0, n) from a text seed. */
export function seeded(seed) {
  let counter = 0;
  return (n) => createHash('sha256').update(`${seed}:${counter++}`).digest().readUInt32BE(0) % n;
}

function shuffle(list, rand) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** The empty cell with the fewest options, or null when the grid is full. */
function tightest(grid) {
  const size = sizeOf(grid);
  const peers = PEERS[size];
  let best = null;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i]) continue;
    let used = 0;
    for (const p of peers[i]) used |= 1 << grid[p];
    const options = [];
    for (let v = 1; v <= size; v++) if (!(used & (1 << v))) options.push(v);
    if (!best || options.length < best.options.length) best = { i, options };
    if (options.length < 2) break;
  }
  return best;
}

export function countSolutions(grid, limit = 2) {
  const cell = tightest(grid);
  if (!cell) return 1;
  let found = 0;
  for (const value of cell.options) {
    grid[cell.i] = value;
    found += countSolutions(grid, limit - found);
    grid[cell.i] = 0;
    if (found >= limit) break;
  }
  return found;
}

function fill(grid, rand) {
  const cell = tightest(grid);
  if (!cell) return true;
  for (const value of shuffle(cell.options, rand)) {
    grid[cell.i] = value;
    if (fill(grid, rand)) return true;
    grid[cell.i] = 0;
  }
  return false;
}

/** A puzzle with exactly one solution. */
export function generate(size, difficulty, rand = randomInt) {
  const solution = new Array(size * size).fill(0);
  fill(solution, rand);
  const givens = [...solution];
  let count = givens.length;
  for (const i of shuffle([...givens.keys()], rand)) {
    if (count <= GIVENS[size][difficulty]) break;
    givens[i] = 0;
    if (countSolutions([...givens]) === 1) count--;
    else givens[i] = solution[i];
  }
  return { size, givens, solution };
}
