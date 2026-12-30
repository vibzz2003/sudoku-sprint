const $ = (id) => document.getElementById(id);
const SCREENS = ['home', 'game', 'room', 'result', 'boards'];
const HELP = {
  timed: 'Beat the countdown. Fastest solve wins.',
  steps: 'Fewest entries wins; every number placed or erased counts. Time breaks ties.',
  combo: '5 minutes. Highest score wins: half for time left, half for using no extra steps.'
};
const MODE_NAMES = { timed: 'timed', steps: 'steps', combo: 'time + steps' };
const title = ({ size, difficulty, mode }) => `${size}×${size} · ${difficulty} · ${MODE_NAMES[mode]}`;

const pick = { size: 6, difficulty: 'easy', mode: 'timed', scope: 'all' };
let invited = new URLSearchParams(location.search).get('room');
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

function toast(text, good = false) {
  $('toast').textContent = text;
  $('toast').classList.toggle('good', good);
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
    $('daily-date').textContent = `${date} · same puzzle for everyone · only your first try per board and level is ranked`;
  },
  home() {
    game = room = null;
    show('home');
    if (!invited) return;
    $('code').value = invited;
    invited = null;
    history.replaceState(null, '', location.pathname);
    toast('Enter your name, then press Join.', true);
  },
  error({ message }) {
    toast(message);
  },
  game(msg) {
    const same = game && String(game.givens) === String(msg.givens);
    game = {
      ...msg,
      startAt: performance.now() - msg.elapsedMs + msg.startsInMs,
      blanks: msg.givens.filter((v) => !v).length,
      notes: same ? game.notes : {},
      undo: same ? game.undo : []
    };
    if (msg.kind !== 'room') room = null;
    if (!same) selected = null;
    seq = 0;
    $('level').textContent = `${msg.kind === 'daily' ? 'Daily · ' : ''}${title(msg)}${msg.ranked === false ? ' · practice' : ''}`;
    $('score-box').hidden = msg.mode !== 'combo';
    buildBoard(msg.size);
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
      ? `${result(msg)}${msg.ranked ? '' : ' · practice run, not ranked'}`
      : 'Have another go.';
    const { board } = msg;
    $('result-board-title').textContent =
      `${board.scope === 'all' ? 'All-time' : 'Daily ' + board.scope} · ${title(board)}`;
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

const result = ({ ms, steps, score }) => `${score == null ? '' : `${score} pts · `}${time(ms)} · ${steps} steps`;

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
      ? rows.map((r) => row(`${r.rank}. ${r.name}`, result(r), r.you))
      : [row('No times yet. Be the first!', '')])
  );
}

function describe(p) {
  if (p.status === 'solved') return result(p);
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
  if (!isHost && phase !== 'playing') $('room-status').textContent += ` (${title(room)})`;
  syncPicks();
}

// Boxes are 3 wide on both boards, and 2 (6x6) or 3 (9x9) tall.
const boxRows = (n) => (n === 6 ? 2 : 3);
function peers(a, b, n) {
  const [ra, rb, ca, cb] = [Math.floor(a / n), Math.floor(b / n), a % n, b % n];
  const sameBox = Math.floor(ra / boxRows(n)) === Math.floor(rb / boxRows(n)) && Math.floor(ca / 3) === Math.floor(cb / 3);
  return a !== b && (ra === rb || ca === cb || sameBox);
}

function buildBoard(n) {
  if ($('grid').childElementCount === n * n) return;
  for (const el of [$('grid'), $('pad')]) el.style.setProperty('--n', n);
  $('grid').classList.toggle('big', n === 9);
  $('grid').replaceChildren(
    ...Array.from({ length: n * n }, (_, i) => {
      const cell = document.createElement('button');
      cell.onclick = () => {
        selected = i;
        render();
      };
      return cell;
    })
  );
  $('pad').replaceChildren(
    ...Array.from({ length: n }, (_, i) => {
      const key = document.createElement('button');
      key.append(i + 1, document.createElement('small'));
      key.onclick = () => enter(i + 1);
      return key;
    })
  );
}

function render() {
  const { grid, givens, notes, size: n } = game;
  [...$('grid').children].forEach((cell, i) => {
    const value = grid[i];
    cell.textContent = value || '';
    if (!value && notes[i]?.size) {
      const pencil = document.createElement('span');
      pencil.className = 'pencil';
      for (let v = 1; v <= n; v++) pencil.append(Object.assign(document.createElement('span'), { textContent: notes[i].has(v) ? v : '' }));
      cell.append(pencil);
    }
    cell.className = [
      givens[i] && 'given',
      i % n % 3 === 2 && i % n !== n - 1 && 'box-right',
      Math.floor(i / n) % boxRows(n) === boxRows(n) - 1 && Math.floor(i / n) !== n - 1 && 'box-bottom',
      selected !== null && peers(selected, i, n) && 'peer',
      selected !== null && value && value === grid[selected] && 'same',
      selected === i && 'selected',
      value && grid.some((v, j) => v === value && peers(i, j, n)) && 'conflict'
    ].filter(Boolean).join(' ');
    cell.setAttribute('aria-label', `Row ${Math.floor(i / n) + 1} column ${(i % n) + 1}: ${value || 'empty'}`);
  });
  // Under each number, how many of it are still to be placed.
  [...$('pad').children].forEach((key, i) => {
    const left = n - grid.filter((v) => v === i + 1).length;
    key.lastChild.textContent = left > 0 ? left : '✓';
    key.classList.toggle('done', left <= 0);
  });
  $('steps').textContent = game.steps;
  $('undo').disabled = !game.undo.length;
}

function tick() {
  if (!game) return;
  const now = performance.now();
  const wait = game.startAt - now;
  $('countdown').hidden = wait <= 0;
  if (wait > 0) $('countdown').textContent = Math.ceil(wait / 1000);
  if (game.status !== 'playing') return;
  const elapsed = Math.max(0, now - game.startAt);
  const shown = game.mode === 'steps' ? elapsed : Math.max(0, game.limitMs - elapsed);
  $('clock').textContent = time(shown).slice(0, -2);
  if (game.mode === 'combo') {
    // Same formula as the server, which decides the real score.
    const left = Math.max(0, 1 - elapsed / game.limitMs);
    $('score').textContent = Math.round(500 * left + 500 * (game.blanks / Math.max(game.steps, game.blanks)));
  }
}
setInterval(tick, 100);

const canPlay = () => game?.status === 'playing' && performance.now() >= game.startAt;

function place(cell, value) {
  game.grid[cell] = value;
  game.steps++;
  send({ type: 'move', cell, value, seq: ++seq });
  render();
}

function enter(value) {
  if (!canPlay() || selected === null || game.givens[selected]) return;
  if (noting && value) {
    if (game.grid[selected]) return;
    const set = (game.notes[selected] ??= new Set());
    set.delete(value) || set.add(value);
    return render();
  }
  delete game.notes[selected];
  if (game.grid[selected] === value) return render();
  game.undo.push([selected, game.grid[selected]]);
  place(selected, value);
}

// Undo is a change to the board, so it counts as a step too.
function undo() {
  if (!canPlay() || !game.undo.length) return;
  const [cell, value] = game.undo.pop();
  selected = cell;
  place(cell, value);
}

function toggleNotes() {
  noting = !noting;
  $('notes').textContent = `Notes: ${noting ? 'on' : 'off'}`;
  $('notes').setAttribute('aria-pressed', noting);
}

addEventListener('keydown', (e) => {
  if ($('game').hidden || !game || e.metaKey || e.ctrlKey || e.altKey) return;
  const n = game.size;
  const step = { ArrowUp: -n, ArrowDown: n, ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (step) {
    e.preventDefault();
    selected = selected === null ? 0 : (selected + step + n * n) % (n * n);
    render();
    $('grid').children[selected].focus();
  } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= n) enter(Number(e.key));
  else if (['Backspace', 'Delete', '0'].includes(e.key)) enter(0);
  else if (e.key === 'n') toggleNotes();
  else if (e.key === 'u') undo();
});

function syncPicks() {
  for (const seg of document.querySelectorAll('.seg')) {
    const key = seg.dataset.pick;
    // Room buttons show the room's settings, not the personal ones.
    const value = seg.closest('#room') && room ? room[key] : pick[key];
    for (const b of seg.children) b.setAttribute('aria-pressed', b.dataset.value === String(value));
  }
  document.querySelector('.mode-help').textContent = HELP[pick.mode];
}

const askBoard = () => send({ type: 'board', ...pick });

for (const seg of document.querySelectorAll('.seg')) {
  seg.onclick = (e) => {
    const key = seg.dataset.pick;
    let value = e.target.dataset.value;
    if (!value) return;
    if (key === 'size') value = Number(value);
    if (seg.closest('#room')) return send({ type: 'config', [key]: value });
    pick[key] = value;
    save('sudoku.pick', pick);
    syncPicks();
    if (seg.closest('#boards')) askBoard();
  };
}

const chosen = () => ({ size: pick.size, difficulty: pick.difficulty, mode: pick.mode });
const play = (kind) => send({ type: 'play', kind, name: myName(), ...chosen() });
$('solo').onclick = () => play('solo');
$('daily').onclick = () => play('daily');
$('again').onclick = () => send({ type: 'play', kind: game.kind, name: myName(), size: game.size, difficulty: game.difficulty, mode: game.mode });
$('create').onclick = () => send({ type: 'create', name: myName(), ...chosen() });
$('join-form').onsubmit = (e) => {
  e.preventDefault();
  if ($('code').value.trim()) send({ type: 'join', code: $('code').value, name: myName() });
};
$('start').onclick = () => send({ type: 'start' });
$('invite').onclick = async () => {
  const link = `${location.origin}/?room=${room.code}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('Invite link copied.', true);
  } catch {
    prompt('Copy this invite link:', link);
  }
};
$('undo').onclick = undo;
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
