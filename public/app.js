const $ = (id) => document.getElementById(id);
const SCREENS = ['home', 'game', 'room', 'result', 'boards'];
const HELP = {
  timed: 'Beat the countdown. Fastest solve wins.',
  steps: 'Fewest entries wins; every number placed or erased counts. Time breaks ties.'
};

const pick = { difficulty: 'easy', mode: 'timed', scope: 'all' };
let ws;
let game = null; // the puzzle being played
let room = null;
let today = '';
let seq = 0;
let selected = null;
let noting = false;
let toastTimer;

function load(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be off */ }
}
// sessionStorage keeps each tab its own player, so two tabs can race each other.
function identity() {
  try {
    return JSON.parse(sessionStorage.getItem('sudoku.me')) ?? load('sudoku.me');
  } catch {
    return load('sudoku.me');
  }
}

const send = (msg) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
const myName = () => $('name').value.trim();

function show(screen) {
  for (const id of SCREENS) $(id).hidden = id !== screen;
}

function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3000);
}

let resume = false;
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => send({ type: 'hello', ...identity(), name: myName(), resume });
  ws.onmessage = (e) => handle(JSON.parse(e.data));
  ws.onclose = () => {
    $('conn').textContent = 'Reconnecting…';
    setTimeout(connect, 1500);
  };
}

const handlers = {
  welcome({ id, token, today: date }) {
    resume = true;
    today = date;
    save('sudoku.me', { id, token });
    try { sessionStorage.setItem('sudoku.me', JSON.stringify({ id, token })); } catch { /* fine */ }
    $('conn').textContent = 'Online';
    $('daily-date').textContent = `${date} · same puzzle for everyone · only your first try per level is ranked`;
  },
  home() {
    game = room = null;
    show('home');
  },
  error({ message }) {
    toast(message);
  },
  game(msg) {
    const same = game && String(game.givens) === String(msg.givens);
    game = { ...msg, startAt: performance.now() - msg.elapsedMs + msg.startsInMs, notes: same ? game.notes : {} };
    if (msg.kind !== 'room') room = null;
    if (!same) selected = null;
    seq = 0;
    $('level').textContent = `${msg.kind === 'daily' ? 'Daily · ' : ''}${msg.difficulty} · ${msg.mode}${msg.ranked === false ? ' · practice' : ''}`;
    $('rivals').hidden = msg.kind !== 'room';
    show('game');
    render();
    tick();
  },
  progress(msg) {
    if (!game || msg.seq !== seq) return; // a newer move is still on its way
    game.grid = msg.grid;
    game.steps = msg.steps;
    render();
  },
  room(msg) {
    room = msg;
    const me = msg.players.find((p) => p.you);
    if (game) game.status = me.status;
    if (msg.phase === 'playing' && me.status === 'playing') {
      renderRivals();
      show('game');
    } else {
      renderRoom(me);
      show('room');
    }
  },
  result(msg) {
    if (!game) return;
    game.status = msg.status;
    const solved = msg.status === 'solved';
    $('result-title').textContent = solved ? 'Solved!' : "Time's up";
    $('result-detail').textContent = solved
      ? `${time(msg.ms)} · ${msg.steps} steps${msg.ranked ? '' : ' · practice run, not ranked'}`
      : 'Have another go.';
    const { board } = msg;
    $('result-board-title').textContent =
      `${board.scope === 'all' ? 'All-time' : 'Daily ' + board.scope} · ${board.difficulty} · ${board.mode}`;
    renderBoard($('result-board'), board.rows);
    $('again').textContent = msg.kind === 'daily' ? 'Practise today again' : 'New puzzle';
    show('result');
  },
  board({ rows }) {
    renderBoard($('board-rows'), rows);
  }
};
const handle = (msg) => handlers[msg.type]?.(msg);

const time = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;
};

function row(left, right, you) {
  const li = document.createElement('li');
  if (you) li.className = 'you';
  for (const text of [left, right]) {
    const span = document.createElement('span');
    span.textContent = text;
    li.append(span);
  }
  return li;
}

function renderBoard(list, rows) {
  list.replaceChildren(
    ...(rows.length
      ? rows.map((r) => row(`${r.rank}. ${r.name}`, `${time(r.ms)} · ${r.steps} steps`, r.you))
      : [row('No times yet. Be the first!', '')])
  );
}

function describe(p) {
  if (p.status === 'solved') return `${time(p.ms)} · ${p.steps} steps`;
  if (p.status === 'playing') return `${p.filled}/${p.total} filled`;
  if (p.status === 'quit') return 'gave up';
  if (p.status === 'timeout') return `time up · ${p.filled}/${p.total}`;
  return 'waiting';
}

const playerName = (p, i, ranked) =>
  `${ranked ? `${i + 1}. ` : ''}${p.name}${p.you ? ' (you)' : ''}${p.host ? ' ★' : ''}`;

function renderRivals() {
  $('rivals').replaceChildren(...room.players.map((p, i) => row(playerName(p, i, false), describe(p), p.you)));
}

function renderRoom(me) {
  const { phase, players, isHost, code } = room;
  const winner = players[0]?.status === 'solved' ? players[0] : null;
  $('room-code').textContent = code;
  let status = isHost ? 'Share the code, then press Start.' : 'Waiting for the host to start.';
  if (phase === 'playing') {
    status = me.status === 'waiting'
      ? 'A round is in progress. You are in the next one.'
      : 'Live standings. Waiting for the others to finish.';
  }
  if (phase === 'over') status = winner ? `🏆 ${winner.you ? 'You win' : `${winner.name} wins`}!` : 'Nobody solved it.';
  $('room-status').textContent = status;
  $('players').replaceChildren(
    ...players.map((p, i) => row(playerName(p, i, phase !== 'lobby'), phase === 'lobby' ? '' : describe(p), p.you))
  );
  $('host-controls').hidden = !isHost || phase === 'playing';
  $('start').textContent = phase === 'over' ? 'Play again' : 'Start';
  $('start').disabled = players.length < 2;
  if (!isHost && phase !== 'playing') $('room-status').textContent += ` (${room.difficulty} · ${room.mode})`;
  syncPicks();
}

const boxOf = (i) => Math.floor(i / 12) * 2 + Math.floor((i % 6) / 3);
const peers = (a, b) => a !== b && (Math.floor(a / 6) === Math.floor(b / 6) || a % 6 === b % 6 || boxOf(a) === boxOf(b));

function render() {
  const { grid, givens, notes } = game;
  [...$('grid').children].forEach((cell, i) => {
    const value = grid[i];
    cell.textContent = value || '';
    if (!value && notes[i]?.size) {
      const pencil = document.createElement('span');
      pencil.className = 'pencil';
      for (let n = 1; n <= 6; n++) pencil.append(Object.assign(document.createElement('span'), { textContent: notes[i].has(n) ? n : '' }));
      cell.append(pencil);
    }
    cell.className = [
      givens[i] && 'given',
      selected !== null && peers(selected, i) && 'peer',
      selected !== null && value && value === grid[selected] && 'same',
      selected === i && 'selected',
      value && grid.some((v, j) => v === value && peers(i, j)) && 'conflict'
    ].filter(Boolean).join(' ');
    cell.setAttribute('aria-label', `Row ${Math.floor(i / 6) + 1} column ${(i % 6) + 1}: ${value || 'empty'}`);
  });
  $('steps').textContent = game.steps;
}

function tick() {
  if (!game) return;
  const now = performance.now();
  const wait = game.startAt - now;
  $('countdown').hidden = wait <= 0;
  if (wait > 0) $('countdown').textContent = Math.ceil(wait / 1000);
  if (game.status !== 'playing') return;
  const elapsed = Math.max(0, now - game.startAt);
  const shown = game.mode === 'timed' ? Math.max(0, game.limitMs - elapsed) : elapsed;
  $('clock').textContent = time(shown).slice(0, -2);
}
setInterval(tick, 100);

function enter(value) {
  if (!game || game.status !== 'playing' || selected === null || game.givens[selected]) return;
  if (performance.now() < game.startAt) return;
  if (noting && value) {
    if (game.grid[selected]) return;
    const set = (game.notes[selected] ??= new Set());
    set.delete(value) || set.add(value);
    return render();
  }
  delete game.notes[selected];
  if (game.grid[selected] === value) return render();
  game.grid[selected] = value;
  game.steps++;
  send({ type: 'move', cell: selected, value, seq: ++seq });
  render();
}

for (let i = 0; i < 36; i++) {
  const cell = document.createElement('button');
  cell.onclick = () => { selected = i; render(); };
  $('grid').append(cell);
}
for (let n = 1; n <= 6; n++) {
  const key = Object.assign(document.createElement('button'), { textContent: n });
  key.onclick = () => enter(n);
  $('pad').append(key);
}

function toggleNotes() {
  noting = !noting;
  $('notes').textContent = `Notes: ${noting ? 'on' : 'off'}`;
  $('notes').setAttribute('aria-pressed', noting);
}

addEventListener('keydown', (e) => {
  if ($('game').hidden || !game || e.metaKey || e.ctrlKey || e.altKey) return;
  const step = { ArrowUp: -6, ArrowDown: 6, ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (step) {
    e.preventDefault();
    selected = selected === null ? 0 : (selected + step + 36) % 36;
    render();
    $('grid').children[selected].focus();
  } else if (/^[1-6]$/.test(e.key)) enter(Number(e.key));
  else if (['Backspace', 'Delete', '0'].includes(e.key)) enter(0);
  else if (e.key === 'n') toggleNotes();
});

function syncPicks() {
  for (const seg of document.querySelectorAll('.seg')) {
    const key = seg.dataset.pick;
    // Room buttons show the room's settings, not the personal ones.
    const value = seg.closest('#room') && room ? room[key] : pick[key];
    for (const b of seg.children) b.setAttribute('aria-pressed', b.dataset.value === value);
  }
  document.querySelector('.mode-help').textContent = HELP[pick.mode];
}

const askBoard = () => send({ type: 'board', ...pick });

for (const seg of document.querySelectorAll('.seg')) {
  seg.onclick = (e) => {
    const value = e.target.dataset.value;
    if (!value) return;
    const key = seg.dataset.pick;
    if (seg.closest('#room')) return send({ type: 'config', difficulty: room.difficulty, mode: room.mode, [key]: value });
    pick[key] = value;
    save('sudoku.pick', pick);
    syncPicks();
    if (seg.closest('#boards')) askBoard();
  };
}

const play = (kind) => send({ type: 'play', kind, name: myName(), difficulty: pick.difficulty, mode: pick.mode });
$('solo').onclick = () => play('solo');
$('daily').onclick = () => play('daily');
$('again').onclick = () => play(game.kind);
$('create').onclick = () => send({ type: 'create', name: myName(), difficulty: pick.difficulty, mode: pick.mode });
$('join-form').onsubmit = (e) => {
  e.preventDefault();
  if ($('code').value.trim()) send({ type: 'join', code: $('code').value, name: myName() });
};
$('start').onclick = () => send({ type: 'start' });
$('erase').onclick = () => enter(0);
$('notes').onclick = toggleNotes;
$('giveup').onclick = () => {
  if (!confirm('Give up this puzzle?')) return;
  send({ type: room ? 'giveup' : 'quit' });
};
for (const b of document.querySelectorAll('.leave')) b.onclick = () => send({ type: 'quit' });
$('show-board').onclick = () => {
  show('boards');
  askBoard();
};
$('name').onchange = () => save('sudoku.name', myName());

$('name').value = load('sudoku.name') ?? '';
Object.assign(pick, load('sudoku.pick'));
syncPicks();
connect();
