// 6x6 sudoku: boxes are 2 rows x 3 columns. A grid is 36 numbers, 0 = empty.
import { createHash, randomInt } from 'node:crypto';

export const SIZE = 6;
export const CELLS = 36;
export const DIFFICULTIES = { easy: 22, medium: 16, hard: 10 }; // target number of givens

const boxOf = (i) => Math.floor(Math.floor(i / 6) / 2) * 2 + Math.floor((i % 6) / 3);

export const PEERS = Array.from({ length: CELLS }, (_, i) =>
  Array.from({ length: CELLS }, (_, j) => j).filter(
    (j) => j !== i && (Math.floor(i / 6) === Math.floor(j / 6) || i % 6 === j % 6 || boxOf(i) === boxOf(j))
  )
);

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

const candidates = (grid, i) => [1, 2, 3, 4, 5, 6].filter((v) => PEERS[i].every((p) => grid[p] !== v));

/** The empty cell with the fewest options, or null when the grid is full. */
function tightest(grid) {
  let best = null;
  for (let i = 0; i < CELLS; i++) {
    if (grid[i]) continue;
    const options = candidates(grid, i);
    if (!best || options.length < best.options.length) best = { i, options };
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
export function generate(difficulty, rand = randomInt) {
  const solution = new Array(CELLS).fill(0);
  fill(solution, rand);
  const givens = [...solution];
  let count = CELLS;
  for (const i of shuffle([...Array(CELLS).keys()], rand)) {
    if (count <= DIFFICULTIES[difficulty]) break;
    givens[i] = 0;
    if (countSolutions([...givens]) === 1) count--;
    else givens[i] = solution[i];
  }
  return { givens, solution };
}
