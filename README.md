# Sudoku Sprint

6x6 Sudoku in the browser: single player, daily challenge, and races in rooms of 2 to 8.

## Run

```bash
npm install
npm start          # http://localhost:3300
npm test
```

To try a room alone, open two tabs: create in one, join with the code in the other.
A friend on the same Wi-Fi can open `http://<your-mac-ip>:3300`.

## Rules

- Boxes are 2 rows by 3 columns. Every puzzle has exactly one solution.
- Levels: easy starts with about 22 numbers, medium 16, hard 10 to 12.
- **Timed:** countdown of 3 / 5 / 8 minutes. Fastest solve wins.
- **Steps:** fewest entries wins, time breaks ties. Each number placed, changed or erased is a step;
  pencil notes are free. 20 minute cap.
- Clashing numbers are shown in red. Being wrong without a clash is not revealed.
- **Daily:** one puzzle per level per day (India time; set `DAILY_TIMEZONE` to change).
  Only your first try at each level is ranked.
- **Rooms:** the host picks level and mode. Others see how many cells you have filled, not your numbers.
- Leaderboards keep each player's best, per level and mode, all-time and per day.

Players are guests identified by a token in the browser, so clearing site data makes a new player.
That also allows a second ranked try at the daily; add sign-in if that matters.

## Layout

| File | What it does |
|---|---|
| `server/puzzle.js` | Generates puzzles |
| `server/game.js` | One attempt: moves, steps, ranking |
| `server/room.js` | A room's round |
| `server/store.js` | Leaderboards (`data/leaderboard.json`) |
| `server/app.js` | HTTP and WebSocket |
| `public/` | Web client |

## Hosting

[render.yaml](render.yaml) describes a Render free web service. Rooms live in memory, so run one instance.
Free tiers wipe the disk on restart, which resets the leaderboards.
