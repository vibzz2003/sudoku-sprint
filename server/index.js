import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createApp } from './app.js';
import { Store } from './store.js';

const dataDir = process.env.DATA_DIR ?? new URL('../data', import.meta.url).pathname;

// Keep the signing secret across restarts so guest ids and the daily puzzle stay the same.
function loadSecret() {
  if (process.env.GUEST_SECRET) return process.env.GUEST_SECRET;
  const file = `${dataDir}/secret`;
  try {
    return readFileSync(file, 'utf8');
  } catch {
    const secret = randomBytes(32).toString('hex');
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  }
}

const { server } = createApp({
  secret: loadSecret(),
  store: new Store(`${dataDir}/leaderboard.json`),
  timeZone: process.env.DAILY_TIMEZONE || 'Asia/Kolkata'
});
const port = Number(process.argv[2] || process.env.PORT) || 3300;
server.listen(port, () => console.log(`Sudoku Sprint running on http://localhost:${port}`));
