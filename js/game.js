/*
 * Spielablauf: Menü, Countdown, Ticks, Kollisionen, Runden, Rendering,
 * Bestenliste (Einzelspieler) und 1v1-Statistik.
 * Einzel- und 2-Spieler-Modus nutzen dieselbe Snake-Klasse und denselben
 * step(): Er arbeitet einfach auf 1 oder 2 Schlangen.
 * Gespeichert wird ausschließlich über js/storage.js.
 */
(() => {
  'use strict';

  const C = window.CONFIG;
  /** Sound abspielen; als Online-Host auch beim Gast. */
  const play = (...a) => {
    window.Sound?.play(...a);
    if (isHost()) net?.send({ t: 'sfx', a });
  };
  const { Highscores, VersusStats, SkinStore } = window.GameStorage;
  const COLS = C.grid.cols;
  const ROWS = C.grid.rows;
  const CELL = C.grid.cellSize;

  const highscores = new Highscores();
  const stats = new VersusStats(C.players.map((p) => p.name));
  const SKINS = C.skins;
  const skinById = (id) => SKINS.find((k) => k.id === id) || SKINS[0];
  const skins = new SkinStore(
    SKINS.map((k) => k.id),
    C.players.map((p) => p.skin),
    SKINS.filter((k) => !k.unlock).map((k) => k.id),
  );

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const ui = {
    hud: $('hud'),
    p1: $('hud-p1'), p1Name: $('hud-p1-name'), p1Points: $('hud-p1-points'), p1Pips: $('hud-p1-pips'),
    p2: $('hud-p2'), p2Name: $('hud-p2-name'), p2Points: $('hud-p2-points'), p2Pips: $('hud-p2-pips'),
    round: $('hud-round'), score: $('hud-score'), total: $('hud-total'),
    toast: $('toast'),
    menu: $('menu'), menuHint: $('menu-hint'), nameInputs: [$('name-p1'), $('name-p2')],
    nameEntry: $('name-entry'), nameEntrySub: $('name-entry-sub'), nameEntryInput: $('name-entry-input'),
    result: $('result'), resultTitle: $('result-title'), resultSub: $('result-sub'),
    resultExtra: $('result-extra'), resultHint: $('result-hint'),
    stats: $('stats'), statsTop10: $('stats-top10'), statsVersus: $('stats-versus'),
    online: $('online'), roomCode: $('room-code'), joinCode: $('join-code'), onlineStatus: $('online-status'),
    confirm: $('confirm'), confirmText: $('confirm-text'),
  };
  const OVERLAYS = ['menu', 'online', 'nameEntry', 'result', 'stats', 'confirm'];

  /** Benutzertexte (Namen) nie ungeprüft in innerHTML. */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  // Online gelten die Namen und Skins, die beim Verbinden ausgetauscht wurden
  const playerName = (i) => (game.online ? game.online.names[i] : stats.name(i));
  const playerSkin = (i) => skinById(game.online ? game.online.skins[i] : skins.selected(i));
  const playerColor = (i) => playerSkin(i).head;
  /** Skins mit owner gehören nur dem Spieler mit diesem Namen. */
  const isOwner = (i, skin) => !skin.owner || playerName(i).trim().toLowerCase() === skin.owner.toLowerCase();
  const canUse = (i, skin) => skins.isUnlocked(skin.id) && isOwner(i, skin);

  // ---------- Tasten ----------
  const KEY_LABELS = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Space: 'Leertaste', Escape: 'Esc', Enter: 'Enter',
  };
  function keyLabel(code) {
    if (KEY_LABELS[code]) return KEY_LABELS[code];
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
    return code;
  }
  const kbd = (codes) => `<kbd>${keyLabel(codes[0])}</kbd>`;
  const isKey = (action, code) => C.keys.system[action].includes(code);
  const preventKeys = new Set(C.keys.preventDefault);

  /** code -> { idx: Schlangen-Index, dir } für den aktuellen Modus */
  function buildDirectionMap(mode) {
    const map = new Map();
    const add = (binding, idx) => {
      for (const [dir, codes] of Object.entries(binding)) {
        for (const code of codes) map.set(code, { idx, dir });
      }
    };
    add(C.keys.player1, 0);
    if (mode === 2) add(C.keys.player2, 1);
    else if (C.singlePlayer.allowArrowKeys) add(C.keys.player2, 0);
    return map;
  }

  // ---------- Zustand ----------
  const game = {
    // menu | lobby | stats | confirm | countdown | playing | paused | roundOver | enterName | matchOver | gameOver
    phase: 'menu',
    mode: 1,
    snakes: [],
    food: null,
    round: 0,
    roundWins: [0, 0],
    points: [0, 0],
    timer: 0,
    acc: 0,
    pausedFrom: null,
    roundMessage: null,     // { text, sub, color }
    matchDecided: false,
    dirMap: new Map(),
    // Einzelspieler
    bestAtStart: 0,
    recordAnnounced: false,
    boardFull: false,
    // 1v1
    recordSnapshot: null,
    matchResult: null,      // { winner, streak, notes[] }
    // Online: null oder { role: 'host'|'guest', names, skins, wins, ... } (siehe startOnline)
    online: null,
    // Sicherheitsabfrage
    confirmAction: null,
    confirmReturnFocus: null,
  };

  const snakePool = C.players.map((p) => new Snake({
    name: p.name, colors: p.colors, start: p.start, bufferSize: C.inputBufferSize,
  }));

  function showOverlay(name) {
    for (const o of OVERLAYS) ui[o].hidden = o !== name;
  }

  // ---------- Ablauf ----------
  function showMenu() {
    game.phase = 'menu';
    game.snakes = [];
    game.food = null;
    ui.hud.hidden = true;
    ui.nameInputs.forEach((el, i) => { el.value = playerName(i); });
    checkUnlocks(); // z. B. nach Import alter Statistik
    enforceOwnership();
    pickerView = [0, 1].map((i) => SKINS.indexOf(playerSkin(i)));
    applySkins();
    renderPickers();
    showOverlay('menu');
  }

  function startMatch(mode) {
    play('select');
    game.mode = mode;
    game.round = 0;
    game.roundWins = [0, 0];
    game.points = [0, 0];
    // Online steuert jeder nur seine eigene Schlange, mit WASD oder Pfeiltasten
    game.dirMap = buildDirectionMap(game.online ? 1 : mode);
    game.recordSnapshot = mode === 2 && !game.online ? stats.snapshot() : null;
    game.matchResult = null;
    showOverlay(null);
    ui.hud.hidden = false;
    startRound();
  }

  function startRound() {
    game.round++;
    if (game.mode === 1) {
      snakePool[0].reset(C.singlePlayer.start);
      game.snakes = [snakePool[0]];
      game.points[0] = 0;
      game.food = randomFreeCell();
      game.bestAtStart = highscores.best;
      game.recordAnnounced = false;
    } else {
      snakePool.forEach((s) => s.reset());
      game.snakes = snakePool.slice(0, 2);
      game.food = C.versus.firstFoodCentered
        ? { x: Math.floor(COLS / 2), y: Math.floor(ROWS / 2) }
        : randomFreeCell();
    }
    game.roundMessage = null;
    game.matchDecided = false;
    game.phase = 'countdown';
    game.timer = C.timing.countdownSteps * C.timing.countdownStepMs;
    game.lastCount = null;
    game.acc = 0;
    updateHud();
  }

  function randomFreeCell() {
    const free = [];
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const cell = { x, y };
        if (!game.snakes.some((s) => s.occupies(cell))) free.push(cell);
      }
    }
    return free.length ? free[Math.floor(Math.random() * free.length)] : null;
  }

  const sameCell = (a, b) => a.x === b.x && a.y === b.y;
  const outOfBounds = (c) => c.x < 0 || c.y < 0 || c.x >= COLS || c.y >= ROWS;

  /**
   * Ein Spielschritt. Erst planen ALLE Schlangen ihren Zug, dann werden
   * Kollisionen gegen die Körper NACH dem Zug geprüft, dann übernommen.
   * Dadurch ist die Reihenfolge der Schlangen im Array egal.
   */
  function step() {
    const snakes = game.snakes;
    snakes.forEach((s) => s.planMove());

    const eats = snakes.map((s) => !!game.food && sameCell(s.next, game.food));
    const future = snakes.map((s, i) => s.bodyAfterMove(eats[i]));

    // Fresser-Fähigkeit (nur 1v1): Wer den Gegner trifft, frisst ihn, statt selbst zu sterben
    const devours = snakes.map(() => false);
    const dies = snakes.map((s, i) => {
      const h = s.next;
      if (outOfBounds(h)) return true;
      return future.some((body, j) => {
        // eigener Körper ab Index 1, fremder inkl. Kopf (=> Kopf-an-Kopf / Durchfahren)
        for (let k = j === i ? 1 : 0; k < body.length; k++) {
          if (!sameCell(body[k], h)) continue;
          if (j !== i && s.powered) { devours[i] = true; return false; }
          return true;
        }
        return false;
      });
    });
    const devourer = devours.findIndex((d, i) => d && !dies[i]);
    if (devourer >= 0) {
      dies[1 - devourer] = true;
      snakes[1 - devourer].eaten = true;
    }

    const headOn = snakes.length === 2 && (
      sameCell(snakes[0].next, snakes[1].next) ||
      (sameCell(snakes[0].next, snakes[1].head) && sameCell(snakes[1].next, snakes[0].head))
    );

    let foodEaten = false;
    snakes.forEach((s, i) => {
      if (dies[i]) {
        s.alive = false;        // Körper bleibt an alter Position stehen
        s.next = null;
      } else {
        s.commit(eats[i]);
        if (eats[i]) { game.points[i]++; foodEaten = true; play('eat', i, s.body.length); }
      }
    });
    if (game.mode === 2 && !dies.some(Boolean)) eats.forEach((e, i) => { if (e) updateStreak(i); });
    if (foodEaten) game.food = randomFreeCell();
    if (devourer >= 0) play('devour');
    else if (dies.some(Boolean)) play('crash');

    if (game.mode === 1) {
      checkNewRecord();
      if (dies[0] || !game.food) endSinglePlayer(!game.food);
    } else {
      const deadCount = dies.filter(Boolean).length;
      if (devourer >= 0) endRound(devourer, `${playerName(devourer)} hat ${playerName(1 - devourer)} gefressen!`);
      else if (deadCount === 2) endRound(null, headOn ? 'Frontalzusammenstoß' : 'Beide sind gleichzeitig gecrasht');
      else if (deadCount === 1) endRound(dies[0] ? 1 : 0);
      else if (!game.food) endRound(null, 'Spielfeld voll');
    }
    if (game.online) game.online.dirty = true;
    updateHud();
  }

  /** Futter in Folge zählen; der Gegner verliert dabei seine Serie und die Fähigkeit. */
  function updateStreak(i) {
    const s = game.snakes[i], other = game.snakes[1 - i];
    other.streak = 0;
    other.powered = false;
    s.streak++;
    if (!s.powered && s.streak >= C.versus.devourStreak) {
      s.powered = true;
      play('power');
      showToast(`⚡ ${playerName(i)} kann ${playerName(1 - i)} fressen!`, playerColor(i));
    }
  }

  // ---------- Einzelspieler: Rekord & Bestenliste ----------
  function checkNewRecord() {
    if (game.recordAnnounced || game.bestAtStart <= 0) return;
    if (game.points[0] > game.bestAtStart) {
      game.recordAnnounced = true;
      showToast('Neuer Rekord!');
      play('record');
    }
  }

  function showToast(text, color = '') {
    if (isHost()) net?.send({ t: 'toast', text, color });
    ui.toast.textContent = text;
    ui.toast.style.color = color;
    ui.toast.classList.remove('show');
    void ui.toast.offsetWidth; // Animation neu starten
    ui.toast.classList.add('show');
  }

  function endSinglePlayer(boardFull) {
    const score = game.points[0];
    game.boardFull = boardFull;
    setTimeout(() => play(boardFull ? 'boardFull' : 'gameOver'), boardFull ? 0 : 350);
    if (highscores.qualifies(score)) showNameEntry(score);
    else showGameOver(score, 0);
  }

  function showNameEntry(score) {
    game.phase = 'enterName';
    const expectedRank = 1 + highscores.entries.filter((e) => e.score >= score).length;
    ui.nameEntrySub.textContent = `${score} Punkte – das ist Platz ${expectedRank} von ${Highscores.MAX_ENTRIES}!`;
    const input = ui.nameEntryInput;
    input.value = highscores.lastName;
    showOverlay('nameEntry');
    // Kurz sperren: Wer beim Crash noch eine Richtungstaste drückt, tippt sonst ins Feld
    input.readOnly = true;
    input.focus();
    input.select();
    setTimeout(() => { input.readOnly = false; }, 350);
  }

  /** @param {string|null} name  null = übersprungen */
  function submitName(name) {
    if (game.phase !== 'enterName') return;
    const score = game.points[0];
    const typed = (name ?? '').trim();
    const rank = typed
      ? highscores.add(typed, score)
      : highscores.add(Highscores.ANONYMOUS, score, { rememberName: false });
    ui.nameEntryInput.blur();
    showGameOver(score, rank);
  }

  function showGameOver(score, rank) {
    game.phase = 'gameOver';
    ui.resultTitle.textContent = game.boardFull ? 'Spielfeld voll – perfekt!' : 'Game Over';
    ui.resultTitle.style.color = '';
    ui.resultSub.textContent = '';
    const place = rank
      ? `Platz <b>${rank}</b> von ${Highscores.MAX_ENTRIES}`
      : `Nicht in den Top ${Highscores.MAX_ENTRIES}`;
    ui.resultExtra.innerHTML =
      `<p class="result-lines">Dein Score: <b>${score}</b> &nbsp;/&nbsp; Bester Score: <b>${highscores.best}</b>` +
      ` &nbsp;/&nbsp; ${place}</p>` +
      top10Table(rank) +
      unlockNotes(unlockedWithSound(checkUnlocks()));
    ui.resultHint.innerHTML = `${kbd(C.keys.system.confirm)} neues Spiel &nbsp;·&nbsp; ${kbd(C.keys.system.back)} Menü`;
    showOverlay('result');
    ui.result.scrollTop = 0;
  }

  function top10Table(highlightRank = 0) {
    const medal = ['gold', 'silver', 'bronze'];
    const rows = highscores.entries.map((e, i) => {
      const cls = [medal[i] || '', i + 1 === highlightRank ? 'is-new' : ''].join(' ').trim();
      return `<tr class="${cls}"><td class="rank">${i + 1}.</td><td class="name">${esc(e.name)}</td>` +
        `<td class="num">${e.score}</td><td class="num date">${esc(e.date)}</td></tr>`;
    }).join('');
    return `<table class="table"><thead><tr><th class="rank">#</th><th>Name</th><th class="num">Punkte</th>` +
      `<th class="num">Datum</th></tr></thead><tbody>` +
      (rows || '<tr><td class="empty" colspan="4">Noch keine Einträge – spiel eine Runde!</td></tr>') +
      '</tbody></table>';
  }

  // ---------- 1v1: Runden, Match & Statistik ----------
  function endRound(winner, reason = '') {
    if (winner === null) {
      game.roundMessage = { text: 'Unentschieden!', sub: reason, color: '#e8edf5' };
    } else {
      game.roundWins[winner]++;
      game.roundMessage = { text: `${playerName(winner)} gewinnt die Runde!`, sub: reason, color: playerColor(winner) };
    }
    // Körper wird nie kürzer: Länge am Rundenende = längste Länge der Runde
    // Online-Matches zählen nicht in die lokale 1v1-Statistik (die gehört den Spielern an dieser Tastatur)
    if (!game.online) stats.recordRound(winner, game.snakes.map((s) => s.body.length));

    game.matchDecided = game.roundWins.some((w) => w >= C.versus.roundsToWin);
    if (game.matchDecided) recordMatch(winner);
    game.phase = 'roundOver';
    game.timer = C.timing.roundResultMs;
    // Matchsieg bekommt seine Fanfare erst auf dem Ergebnisbildschirm
    if (!game.matchDecided) setTimeout(() => play(winner === null ? 'draw' : 'roundWin'), 300);
  }

  /** Sofort speichern (nicht erst nach der Ergebnisanzeige), damit nichts verloren geht. */
  function recordMatch(winner) {
    if (game.online) {
      game.online.wins[winner]++;
      game.matchResult = { winner, streak: 0, notes: [], unlocked: [] };
      return;
    }
    const streak = stats.recordMatch(winner);
    const before = game.recordSnapshot;
    const now = stats.players;
    const notes = [];
    if (before[winner].bestStreak > 0 && now[winner].bestStreak > before[winner].bestStreak) {
      notes.push(`Neuer Rekord: ${playerName(winner)} – längste Siegesserie (${now[winner].bestStreak})`);
    }
    [0, 1].forEach((i) => {
      if (before[i].longestSnake > 0 && now[i].longestSnake > before[i].longestSnake) {
        notes.push(`Neuer Rekord: ${playerName(i)} – längste Schlange (${now[i].longestSnake})`);
      }
    });
    game.matchResult = { winner, streak, notes, unlocked: checkUnlocks() };
  }

  function afterRound() {
    if (!game.matchDecided) { startRound(); return; }
    game.phase = 'matchOver';
    play('matchWin');
    if (game.matchResult.unlocked.length) setTimeout(() => play('unlock'), 1300);
    showMatchResult();
  }

  function showMatchResult() {
    const { winner, streak, notes, unlocked } = game.matchResult;
    ui.resultTitle.textContent = `🏆 ${playerName(winner)} gewinnt das Match!`;
    ui.resultTitle.style.color = playerColor(winner);
    ui.resultSub.textContent =
      `Runden ${game.roundWins[0]} : ${game.roundWins[1]} · Punkte ${game.points[0]} : ${game.points[1]}`;
    ui.resultExtra.innerHTML =
      `<p class="total-line">${totalScoreHtml()}</p>` +
      (game.online ? '' : `<p class="result-lines">Siegesserie von ${esc(playerName(winner))}: <b>${streak}</b> ` +
      `${streak === 1 ? 'Match' : 'Matches in Folge'}</p>`) +
      notes.map((n) => `<p class="record-note">★ ${esc(n)}</p>`).join('') +
      unlockNotes(unlocked);
    ui.resultHint.innerHTML = `${kbd(C.keys.system.confirm)} neues Match &nbsp;·&nbsp; ${kbd(C.keys.system.back)} ` +
      (game.online ? 'Spiel verlassen' : 'Menü');
    showOverlay('result');
    ui.result.scrollTop = 0;
  }

  /** z. B. "Jotham 7 : 5 Lisa" (gewonnene Matches insgesamt) */
  function totalScoreHtml() {
    const w = game.online ? game.online.wins : stats.players.map((p) => p.matchesWon);
    return `<span class="n1">${esc(playerName(0))}</span> ${w[0]} : ${w[1]} ` +
      `<span class="n2">${esc(playerName(1))}</span>`;
  }

  function togglePause() {
    if (game.phase === 'paused') {
      game.phase = game.pausedFrom;
      game.pausedFrom = null;
      play('resume');
    } else if (['countdown', 'playing', 'roundOver'].includes(game.phase)) {
      game.pausedFrom = game.phase;
      game.phase = 'paused';
      play('pause');
    }
  }

  // ---------- HUD ----------
  function pips(wins) {
    let html = '';
    for (let i = 0; i < C.versus.roundsToWin; i++) html += i < wins ? '<span class="won">●</span>' : '○';
    return html;
  }

  /** Fortschritt zur Fresser-Fähigkeit bzw. Hinweis, dass sie aktiv ist. */
  function powerBadge(i) {
    const s = game.snakes[i];
    if (!s || !s.streak) return '';
    if (s.powered) return '<span class="power on">⚡ Fresser</span>';
    return `<span class="power">🔥 ${s.streak}/${C.versus.devourStreak}</span>`;
  }

  function updateHud() {
    if (game.mode === 1) {
      ui.p1Name.textContent = 'Score';
      ui.p1Points.textContent = game.points[0];
      ui.p1Pips.innerHTML = '';
      ui.p2.classList.add('is-hidden');
      ui.round.textContent = 'Highscore';
      ui.score.textContent = Math.max(game.bestAtStart, game.points[0]); // läuft nach Rekord mit
      ui.total.innerHTML = '';
    } else {
      ui.p1Name.textContent = playerName(0);
      ui.p2Name.textContent = playerName(1);
      ui.p1Points.textContent = game.points[0];
      ui.p2Points.textContent = game.points[1];
      ui.p1Pips.innerHTML = pips(game.roundWins[0]) + powerBadge(0);
      ui.p2Pips.innerHTML = pips(game.roundWins[1]) + powerBadge(1);
      ui.p2.classList.remove('is-hidden');
      ui.round.textContent = `Runde ${game.round} · Best of ${C.versus.roundsToWin * 2 - 1}`;
      ui.score.textContent = `${game.roundWins[0]} : ${game.roundWins[1]}`;
      ui.total.innerHTML = `Gesamt: ${totalScoreHtml()}`;
    }
  }

  // ---------- Skins ----------
  /** Prüft die Freischalt-Bedingungen; liefert die neu freigeschalteten Skins. */
  function checkUnlocks() {
    const p = stats.players;
    const value = {
      highscore: highscores.best,
      streak: Math.max(...p.map((x) => x.bestStreak)),
      longestSnake: Math.max(...p.map((x) => x.longestSnake)),
      matches: p[0].matchesWon + p[1].matchesWon,
    };
    const reached = SKINS.filter((k) => k.unlock && (value[k.unlock.type] ?? 0) >= k.unlock.min);
    return skins.unlock(reached.map((k) => k.id)).map(skinById);
  }

  /** Freischalt-Sound mit kurzer Verzögerung (nach dem Game-Over-Jingle). */
  function unlockedWithSound(list) {
    if (list.length) setTimeout(() => play('unlock'), 1200);
    return list;
  }

  const unlockNotes = (list) =>
    list.map((k) => `<p class="record-note unlock">🔓 Neuer Skin freigeschaltet: <b>${esc(k.name)}</b></p>`).join('');

  /** Gewählte Skins auf die Schlangen und die Spielerfarben (HUD, Namen) übertragen. */
  function applySkins() {
    snakePool.forEach((s, i) => { s.skin = playerSkin(i); });
    document.documentElement.style.setProperty('--p1', playerColor(0));
    document.documentElement.style.setProperty('--p2', playerColor(1));
  }

  /** Spieler, die einen fremden Namens-Skin tragen (z. B. nach Namensänderung), bekommen einen freien Skin. */
  function enforceOwnership() {
    [0, 1].forEach((i) => {
      if (canUse(i, playerSkin(i))) return;
      const ids = [C.players[i].skin, ...SKINS.map((k) => k.id)];
      ids.some((id) => canUse(i, skinById(id)) && skins.select(i, id));
    });
  }

  // Im Menü angezeigter Skin pro Spieler (kann ein gesperrter sein, der nur angesehen wird)
  let pickerView = [0, 1];
  const picker = ['p1', 'p2'].map((n) => ({
    canvas: $(`skin-preview-${n}`), label: $(`skin-label-${n}`),
  }));

  function cycleSkin(i, delta) {
    let idx = pickerView[i];
    for (let n = 0; n < SKINS.length; n++) {
      idx = (idx + delta + SKINS.length) % SKINS.length;
      if (SKINS[idx].id !== skins.selected(1 - i)) break; // Skin des Gegners überspringen
    }
    pickerView[i] = idx;
    play('move');
    if (canUse(i, SKINS[idx]) && skins.select(i, SKINS[idx].id)) applySkins();
    renderPickers();
  }

  function renderPickers() {
    picker.forEach((pk, i) => {
      const skin = SKINS[pickerView[i]];
      const locked = !canUse(i, skin);
      const reason = skin.unlock && !skins.isUnlocked(skin.id) ? skin.unlock.text : `Nur für ${skin.owner}`;
      pk.label.textContent = locked ? `🔒 ${reason}` : skin.name;
      pk.label.parentElement.classList.toggle('locked', locked);
      pk.label.parentElement.title = locked ? `${skin.name} – gesperrt` : skin.name;
    });
  }

  const PREVIEW_LEN = 7;
  function setupPreviews() {
    const dpr = window.devicePixelRatio || 1;
    for (const { canvas: c } of picker) {
      const scale = ((c.clientWidth || 112) / (PREVIEW_LEN * CELL)) * dpr;
      c.width = Math.round(PREVIEW_LEN * CELL * scale);
      c.height = Math.round(CELL * scale);
      c.getContext('2d').setTransform(scale, 0, 0, scale, 0, 0);
    }
  }

  function drawPreviews() {
    const body = Array.from({ length: PREVIEW_LEN }, (_, k) => ({ x: PREVIEW_LEN - 1 - k, y: 0 }));
    picker.forEach((pk, i) => {
      const g = pk.canvas.getContext('2d');
      g.clearRect(0, 0, PREVIEW_LEN * CELL, CELL);
      paintSnake(g, body, Snake.DIRS.right, SKINS[pickerView[i]], true);
    });
  }

  // ---------- Bestenliste & Statistik ----------
  function openStats(focusId = 'btn-stats-back') {
    if (game.phase !== 'confirm') play('select');
    game.phase = 'stats';
    renderStats();
    showOverlay('stats');
    $(focusId)?.focus();
  }

  function renderStats() {
    ui.statsTop10.innerHTML = top10Table();
    const p = stats.players;
    const row = (label, key) =>
      `<tr><td>${label}</td><td class="num">${p[0][key]}</td><td class="num">${p[1][key]}</td></tr>`;
    ui.statsVersus.innerHTML =
      `<table class="table"><thead><tr><th></th>` +
      `<th class="num n1">${esc(playerName(0))}</th><th class="num n2">${esc(playerName(1))}</th></tr></thead><tbody>` +
      row('Matches gewonnen', 'matchesWon') +
      row('Runden gewonnen', 'roundsWon') +
      row('Aktuelle Siegesserie', 'currentStreak') +
      row('Längste Siegesserie', 'bestStreak') +
      row('Längste Schlange', 'longestSnake') +
      `<tr><td>Unentschiedene Runden</td><td class="num" colspan="2" style="text-align:center">${stats.draws}</td></tr>` +
      '</tbody></table>';
  }

  function openConfirm(text, action, returnFocusId) {
    game.phase = 'confirm';
    game.confirmAction = action;
    game.confirmReturnFocus = returnFocusId;
    ui.confirmText.textContent = text;
    ui.confirm.hidden = false;      // liegt über der Statistik
    $('btn-confirm-no').focus();    // sichere Wahl vorausgewählt
  }

  function closeConfirm(confirmed) {
    if (game.phase !== 'confirm') return;
    if (confirmed) game.confirmAction?.();
    game.confirmAction = null;
    ui.confirm.hidden = true;
    openStats(game.confirmReturnFocus);
  }

  /** Auswahl in Menüs mit Pfeiltasten verschieben. */
  function moveFocus(delta) {
    const layer = game.phase === 'confirm' ? ui.confirm : game.phase === 'stats' ? ui.stats
      : game.phase === 'lobby' ? ui.online : ui.menu;
    const items = [...layer.querySelectorAll('button, input')].filter((el) => !el.hidden && el.offsetParent !== null);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    const next = i < 0 ? (delta > 0 ? 0 : items.length - 1) : (i + delta + items.length) % items.length;
    items[next].focus();
    play('move');
  }

  // ---------- Eingabe ----------
  window.addEventListener('keydown', (e) => {
    // Textfelder haben eigene Handler (Spieltasten dürfen dort nichts auslösen)
    if (e.target instanceof HTMLInputElement) return;
    if (preventKeys.has(e.code)) e.preventDefault();
    const code = e.code;

    // Ton an/aus geht überall (M wird von keiner Spielsteuerung genutzt)
    if (isKey('mute', code)) {
      if (!e.repeat) toggleSound();
      return;
    }

    // F liegt direkt neben D -> während einer laufenden Runde ignorieren (versehentliches Umschalten)
    if (isKey('fullscreen', code) && !['playing', 'countdown', 'enterName'].includes(game.phase)) {
      if (!e.repeat) toggleFullscreen();
      return;
    }

    switch (game.phase) {
      case 'menu':
        if (isKey('onePlayer', code)) startMatch(1);
        else if (isKey('twoPlayer', code)) startMatch(2);
        else if (isKey('stats', code)) openStats();
        else if (isKey('online', code)) openLobby();
        else navigate(code);
        return;

      case 'lobby':
        if (isKey('back', code)) leaveLobby();
        else navigate(code);
        return;

      case 'stats':
        if (isKey('back', code)) { play('back'); showMenu(); }
        else navigate(code);
        return;

      case 'confirm':
        if (isKey('back', code)) closeConfirm(false);
        else navigate(code);
        return;

      case 'enterName':
        // Fokus ging verloren (Mausklick daneben) -> zurück ins Feld, sonst nichts auslösen
        ui.nameEntryInput.focus();
        return;

      case 'matchOver':
      case 'gameOver':
        if (e.repeat) return;
        if (isKey('confirm', code)) requestRematch();
        else if (isKey('back', code)) leaveToMenu();
        return;

      case 'paused':
        if (e.repeat) return;
        if (isKey('pause', code)) requestPause();
        else if (isKey('back', code)) leaveToMenu();
        return;

      default: // countdown | playing | roundOver
        if (isKey('pause', code) && !e.repeat) { requestPause(); return; }
        if (game.phase === 'countdown' || game.phase === 'playing') {
          const bind = game.dirMap.get(code);
          if (!bind) return;
          if (isGuest()) { if (!e.repeat) net?.send({ t: 'dir', dir: bind.dir }); }
          else game.snakes[bind.idx]?.queueDirection(bind.dir);
        }
    }
  });

  function navigate(code) {
    if (C.keys.menuPrev.includes(code)) moveFocus(-1);
    else if (C.keys.menuNext.includes(code)) moveFocus(1);
    // Enter löst beim fokussierten Button nativ "click" aus
  }

  // Namenseingabe nach Game Over
  ui.nameEntryInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.repeat && e.key.length === 1) { e.preventDefault(); return; } // gehaltene Spieltaste
    if (e.key === 'Enter') { e.preventDefault(); submitName(ui.nameEntryInput.value); }
    else if (e.key === 'Escape') { e.preventDefault(); submitName(null); }
  });

  // Spielernamen im Menü
  ui.nameInputs.forEach((input, i) => {
    const save = () => {
      input.value = stats.setName(i, input.value);
      // Namens-Skins: beim Umbenennen freigeben bzw. entziehen
      enforceOwnership();
      if (!canUse(i, SKINS[pickerView[i]])) pickerView[i] = SKINS.indexOf(playerSkin(i));
      else if (skins.select(i, SKINS[pickerView[i]].id)) pickerView[i] = SKINS.indexOf(playerSkin(i));
      applySkins();
      renderPickers();
    };
    input.addEventListener('change', save);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); save(); input.blur(); }
      else if (e.key === 'Escape') { e.preventDefault(); input.value = playerName(i); input.blur(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault(); save(); moveFocus(e.key === 'ArrowUp' ? -1 : 1);
      }
    });
  });

  // Bei Fokusverlust automatisch pausieren (sonst läuft eine Runde blind weiter).
  // Online nicht: Der Mitspieler soll nicht bei jedem Klick daneben angehalten werden.
  window.addEventListener('blur', () => {
    if (game.online) return;
    if (game.phase === 'playing' || game.phase === 'countdown') togglePause();
  });

  const onClick = (id, fn) => $(id).addEventListener('click', (e) => { e.currentTarget.blur(); fn(); });
  onClick('btn-1p', () => startMatch(1));
  onClick('btn-2p', () => startMatch(2));
  onClick('btn-stats', () => openStats());
  onClick('btn-online', () => openLobby());
  onClick('btn-host', () => hostRoom());
  onClick('btn-join', () => joinRoom());
  onClick('btn-online-back', () => leaveLobby());
  onClick('btn-fs', () => toggleFullscreen());
  onClick('btn-stats-back', () => { play('back'); showMenu(); });
  ui.joinCode.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); joinRoom(); }
    else if (e.key === 'Escape') { e.preventDefault(); ui.joinCode.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); moveFocus(e.key === 'ArrowUp' ? -1 : 1); }
  });
  ui.joinCode.addEventListener('input', () => {
    ui.joinCode.value = window.Net ? Net.normalizeCode(ui.joinCode.value) : ui.joinCode.value;
  });
  onClick('btn-sound', () => toggleSound());
  // Skin-Pfeile behalten den Fokus (mehrmals Enter drücken = weiterblättern)
  ['p1', 'p2'].forEach((n, i) => {
    $(`skin-prev-${n}`).addEventListener('click', () => cycleSkin(i, -1));
    $(`skin-next-${n}`).addEventListener('click', () => cycleSkin(i, 1));
  });
  onClick('btn-reset-top10', () => openConfirm(
    'Top-10-Bestenliste wirklich löschen?', () => highscores.reset(), 'btn-reset-top10'));
  onClick('btn-reset-versus', () => openConfirm(
    '1v1-Statistik wirklich zurücksetzen? (Namen bleiben erhalten)', () => stats.reset(), 'btn-reset-versus'));
  onClick('btn-confirm-yes', () => closeConfirm(true));
  onClick('btn-confirm-no', () => closeConfirm(false));
  // Klick auf den abgedunkelten Hintergrund = Abbrechen
  ui.confirm.addEventListener('click', (e) => { if (e.target === ui.confirm) closeConfirm(false); });

  // ---------- Online (PeerJS, siehe js/net.js) ----------
  // Der Host ist Spieler 1 (links) und rechnet das Spiel wie im lokalen 1v1.
  // Der Gast ist Spieler 2 (rechts): Er schickt nur Richtungen und zeigt den Zustand an.
  const PROTOCOL = 1;      // bei inkompatiblen Änderungen am Nachrichtenformat erhöhen
  const SYNC_MS = 100;     // spätestens so oft Zustand senden (Countdown, Pause …)
  const NET_ERRORS = {
    'peer-unavailable': 'Raum nicht gefunden. Stimmt der Code?',
    'network': 'Keine Verbindung zum Vermittlungsserver (Internet?).',
    'server-error': 'Der Vermittlungsserver antwortet nicht. Später nochmal versuchen.',
    'socket-error': 'Keine Verbindung zum Vermittlungsserver (Internet?).',
    'socket-closed': 'Verbindung zum Vermittlungsserver verloren.',
    'browser-incompatible': 'Dein Browser unterstützt kein WebRTC.',
    'webrtc': 'Direktverbindung fehlgeschlagen (Firewall oder Router?).',
  };
  let net = null; // aktuelle NetSession (Lobby oder laufendes Spiel)

  function isHost() { return game.online?.role === 'host'; }
  function isGuest() { return game.online?.role === 'guest'; }

  function setLobbyStatus(text, error = false) {
    ui.onlineStatus.textContent = text;
    ui.onlineStatus.classList.toggle('error', error);
  }

  function openLobby() {
    play('select');
    game.phase = 'lobby';
    ui.roomCode.hidden = true;
    setLobbyStatus('');
    showOverlay('online');
    $('btn-host').focus();
  }

  function leaveLobby() {
    closeNet();
    play('back');
    showMenu();
  }

  /** Neue Sitzung; Rückmeldungen einer alten (ersetzten) Sitzung werden ignoriert. */
  function newSession(role) {
    closeNet();
    if (!window.Net || !Net.NetSession.available) {
      setLobbyStatus('Online geht gerade nicht: PeerJS konnte nicht geladen werden (Internet?).', true);
      return null;
    }
    const session = new Net.NetSession({
      onHosting: (code) => {
        if (net !== session) return;
        ui.roomCode.textContent = code;
        ui.roomCode.hidden = false;
        setLobbyStatus('Warte auf Mitspieler … Gib ihm diesen Code.');
        play('select');
      },
      onOpen: () => {
        if (net !== session) return;
        if (role === 'guest') {
          setLobbyStatus('Verbunden, warte auf den Host …');
          session.send({
            t: 'hello', v: PROTOCOL, name: stats.name(0), skin: skins.selected(0), alt: skins.selected(1),
          });
        }
      },
      onMessage: (m) => { if (net === session) onNetMessage(m); },
      onError: (type) => { if (net === session) connectionLost(NET_ERRORS[type] || `Verbindungsfehler (${type}).`); },
      onClose: () => { if (net === session) connectionLost('Die Verbindung zum Mitspieler ist abgebrochen.'); },
    });
    net = session;
    return session;
  }

  function closeNet() {
    const session = net;
    net = null;
    session?.close();
  }

  function hostRoom() {
    const session = newSession('host');
    if (!session) return;
    ui.roomCode.hidden = true;
    setLobbyStatus('Raum wird erstellt …');
    session.host();
  }

  function joinRoom() {
    const code = Net?.normalizeCode(ui.joinCode.value) ?? '';
    if (code.length !== (Net?.CODE_LEN ?? 4)) {
      setLobbyStatus('Der Code hat 4 Zeichen.', true);
      ui.joinCode.focus();
      return;
    }
    const session = newSession('guest');
    if (!session) return;
    ui.roomCode.hidden = true;
    ui.joinCode.blur();
    setLobbyStatus(`Verbinde mit Raum ${code} …`);
    session.join(code);
  }

  function connectionLost(text) {
    net = null;
    if (game.online) {
      game.online = null;
      showMenu();
      showToast(text, '#ff9a9a');
    } else if (game.phase === 'lobby') {
      ui.roomCode.hidden = true;
      setLobbyStatus(text, true);
    }
  }

  function startOnline(role, names, skinIds) {
    game.online = {
      role, names, skins: skinIds, wins: [0, 0],
      dirty: true, sendAcc: 0, sentPhase: null, sentRound: 0,
    };
    applySkins();
  }

  /** Spiel verlassen: Mitspieler kurz informieren, dann Verbindung schließen. */
  function endOnline() {
    if (!game.online) return;
    const session = net;
    net = null;
    session?.send({ t: 'bye', reason: `${playerName(isHost() ? 0 : 1)} hat das Spiel verlassen.` });
    setTimeout(() => session?.close(), 250);
    game.online = null;
  }

  function leaveToMenu() {
    endOnline();
    play('back');
    showMenu();
  }

  function requestPause() {
    if (isGuest()) net?.send({ t: 'pause' });
    else togglePause();
  }

  function requestRematch() {
    if (isGuest()) net?.send({ t: 'rematch' });
    else startMatch(game.mode);
  }

  /** Host: Gast begrüßen, Skins abgleichen und das Match starten. */
  function acceptGuest(m) {
    if (m.v !== PROTOCOL) {
      net.send({ t: 'bye', reason: 'Ihr habt verschiedene Spielversionen. Bitte beide neu laden.' });
      connectionLost('Der Mitspieler hat eine andere Spielversion.');
      return;
    }
    const names = [stats.name(0), String(m.name ?? '').trim().slice(0, 10) || 'Gast'];
    const hostSkin = skins.selected(0);
    const ok = (id) => id !== hostSkin && SKINS.some((k) => k.id === id);
    const fallback = SKINS.find((k) => !k.unlock && !k.owner && k.id !== hostSkin).id;
    // Gleicher Skin wie der Host -> Skin von seinem Spieler 2, sonst ein freier
    const guestSkin = ok(m.skin) ? m.skin : ok(m.alt) && !skinById(m.alt).owner ? m.alt : fallback;
    startOnline('host', names, [hostSkin, guestSkin]);
    net.send({ t: 'welcome', v: PROTOCOL, names, skins: game.online.skins });
    startMatch(2);
  }

  /** Gast: Match beginnt, ab jetzt kommen Zustände vom Host. */
  function joinMatch(m) {
    startOnline('guest', m.names, m.skins);
    game.mode = 2;
    game.round = 0;
    game.roundWins = [0, 0];
    game.points = [0, 0];
    game.matchResult = null;
    game.dirMap = buildDirectionMap(1);
    snakePool.forEach((s) => s.reset());
    game.snakes = snakePool.slice(0, 2);
    game.phase = 'countdown';
    game.timer = C.timing.countdownSteps * C.timing.countdownStepMs;
    showOverlay(null);
    ui.hud.hidden = false;
    updateHud();
  }

  function onNetMessage(m) {
    if (game.phase === 'lobby' && !game.online) {
      if (m.t === 'hello' && net.code) acceptGuest(m); // nur der Host hat einen Raum-Code
      else if (m.t === 'welcome') joinMatch(m);
      else if (m.t === 'bye') { closeNet(); setLobbyStatus(m.reason, true); }
      return;
    }
    if (!game.online) return;
    if (m.t === 'bye') { closeNet(); connectionLost(m.reason); return; }
    if (isHost()) {
      switch (m.t) {
        case 'dir':
          if ((game.phase === 'countdown' || game.phase === 'playing') && Snake.DIRS[m.dir]) {
            game.snakes[1]?.queueDirection(m.dir);
          }
          break;
        case 'pause':
          if (['countdown', 'playing', 'roundOver', 'paused'].includes(game.phase)) togglePause();
          break;
        case 'rematch':
          if (game.phase === 'matchOver') startMatch(2);
          break;
      }
    } else {
      switch (m.t) {
        case 'state': applySnapshot(m); break;
        case 'sfx': window.Sound?.play(...m.a); break;
        case 'toast': showToast(m.text, m.color); break;
      }
    }
  }

  function snapshot() {
    return {
      t: 'state',
      phase: game.phase,
      round: game.round,
      roundWins: game.roundWins,
      points: game.points,
      food: game.food,
      timer: game.timer,
      matchDecided: game.matchDecided,
      roundMessage: game.roundMessage,
      wins: game.online.wins,
      winner: game.matchResult?.winner ?? null,
      snakes: game.snakes.map((s) => ({
        body: s.body, dir: s.dir, alive: s.alive, eaten: s.eaten,
        streak: s.streak, powered: s.powered, steps: s.steps,
      })),
    };
  }

  function applySnapshot(m) {
    const prev = game.phase;
    Object.assign(game, {
      phase: m.phase, round: m.round, roundWins: m.roundWins, points: m.points, food: m.food,
      timer: m.timer, matchDecided: m.matchDecided, roundMessage: m.roundMessage,
    });
    game.online.wins = m.wins;
    game.snakes = snakePool.slice(0, m.snakes.length);
    m.snakes.forEach((d, i) => Object.assign(snakePool[i], d));
    if (m.phase === 'matchOver' && prev !== 'matchOver') {
      game.matchResult = { winner: m.winner, streak: 0, notes: [], unlocked: [] };
      showMatchResult();
    } else if (prev === 'matchOver' && m.phase !== 'matchOver') {
      showOverlay(null);
    }
    updateHud();
  }

  /** Host: Zustand nach jedem Tick, bei jedem Phasenwechsel und sonst alle SYNC_MS senden. */
  function syncOnline(dt) {
    const o = game.online;
    if (!o || o.role !== 'host' || !net) return;
    o.sendAcc += dt;
    if (o.dirty || o.sendAcc >= SYNC_MS || game.phase !== o.sentPhase || game.round !== o.sentRound) {
      net.send(snapshot());
      o.dirty = false;
      o.sendAcc = 0;
      o.sentPhase = game.phase;
      o.sentRound = game.round;
    }
  }

  // ---------- Ton ----------
  function toggleSound() {
    window.Sound?.toggle();
    updateSoundLabel();
  }
  function updateSoundLabel() {
    $('btn-sound-label').textContent = window.Sound?.muted ? 'Ton: aus' : 'Ton: an';
  }
  if (!window.Sound) $('btn-sound').hidden = true;
  updateSoundLabel();

  // ---------- Vollbild ----------
  const fsSupported = !!document.documentElement.requestFullscreen;
  if (!fsSupported) $('btn-fs').hidden = true;

  function toggleFullscreen() {
    if (!fsSupported) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen({ navigationUI: 'hide' })
        .then(() => {
          // Chrome/Edge: Esc bleibt fürs Spiel nutzbar (Esc gedrückt halten verlässt das Vollbild)
          navigator.keyboard?.lock?.(['Escape']).catch(() => {});
        })
        .catch(() => {});
    }
  }

  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    if (!on) navigator.keyboard?.unlock?.();
    $('btn-fs-label').textContent = on ? 'Vollbild beenden' : 'Vollbild';
  });

  // ---------- Loop ----------
  function update(dt) {
    // Der Gast rechnet nicht selbst: Er zählt nur die Anzeige bis zum nächsten Zustand vom Host herunter
    if (isGuest()) {
      if (game.phase === 'countdown' || game.phase === 'roundOver') game.timer -= dt;
      return;
    }
    switch (game.phase) {
      case 'countdown':
        game.timer -= dt;
        if (game.timer <= 0) { game.phase = 'playing'; game.acc = 0; play('go'); }
        else {
          const n = Math.ceil(game.timer / C.timing.countdownStepMs);
          if (n !== game.lastCount) { game.lastCount = n; play('countdown'); }
        }
        break;
      case 'playing':
        game.acc += dt;
        while (game.acc >= C.timing.tickMs && game.phase === 'playing') {
          game.acc -= C.timing.tickMs;
          step();
        }
        break;
      case 'roundOver':
        game.timer -= dt;
        if (game.timer <= 0) afterRound();
        break;
    }
  }

  // ---------- Rendering ----------
  /** Canvas-Auflösung an die tatsächlich angezeigte Größe anpassen (scharf auch im Vollbild). */
  function setupCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = canvas.clientWidth || COLS * CELL;
    const scale = (cssWidth / (COLS * CELL)) * dpr;
    canvas.width = Math.round(COLS * CELL * scale);
    canvas.height = Math.round(ROWS * CELL * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0); // gezeichnet wird weiter in Spielfeld-Koordinaten
  }

  function roundedCell(g, x, y, inset, radius) {
    const px = x * CELL + inset, py = y * CELL + inset, s = CELL - inset * 2;
    g.beginPath();
    if (g.roundRect) g.roundRect(px, py, s, s, radius);
    else g.rect(px, py, s, s);
    g.fill();
  }

  const mod = (n, m) => ((n % m) + m) % m;

  /** Rassel o. ä.: Anzahl der Schwanzsegmente (nie mehr als die Hälfte des Körpers). */
  const tailCount = (skin, len) => (skin.tail ? Math.min(skin.tail.length, Math.floor((len - 1) / 2)) : 0);

  /**
   * Farbe von Segment i (0 = Kopf). phase = Schritte der Schlange: (phase - i) bleibt
   * für ein Feld gleich, während die Schlange darüberläuft -> das Muster flackert nicht.
   */
  function segmentColor(skin, i, len, phase) {
    if (i === 0) return skin.head;
    const fromEnd = len - 1 - i;
    if (fromEnd < tailCount(skin, len)) return skin.tail[fromEnd];
    if (skin.body === 'rainbow') return `hsl(${mod((phase - i) * 18 + performance.now() / 60, 360)}, 80%, 58%)`;
    return skin.body[mod(phase - i, skin.body.length)];
  }

  /** Kleines Detail auf einem Körpersegment, ebenfalls am Spielfeld verankert. */
  function drawAccent(g, skin, body, i, phase) {
    const a = skin.accent;
    if (!a || i === 0 || body.length - 1 - i < tailCount(skin, body.length)) return;
    const every = a.every || 1;
    const k = phase - i;
    if (mod(k, every) !== 0) return;
    const colors = Array.isArray(a.color) ? a.color : [a.color];
    g.fillStyle = colors[mod(Math.floor(k / every), colors.length)];
    const c = body[i];
    const cx = c.x * CELL + CELL / 2, cy = c.y * CELL + CELL / 2;
    const inner = CELL - 4; // wie roundedCell mit inset 2
    switch (a.type) {
      case 'dot': {
        g.beginPath(); g.arc(cx, cy, CELL * (a.size || 0.12), 0, Math.PI * 2); g.fill();
        break;
      }
      case 'diamond': {
        const r = CELL * (a.size || 0.24);
        const path = () => {
          g.beginPath();
          g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy);
          g.closePath();
        };
        path(); g.fill();
        if (a.rim) { g.strokeStyle = a.rim; g.lineWidth = 1.5; path(); g.stroke(); }
        break;
      }
      case 'bar': {
        // quer zur Laufrichtung an dieser Stelle (Richtung zum Vorgänger-Segment)
        const p = body[i - 1];
        const horizontal = p.y !== c.y; // Schlange läuft senkrecht -> waagerechter Streifen
        const w = CELL * (a.size || 0.18);
        if (horizontal) g.fillRect(cx - inner / 2, cy - w / 2, inner, w);
        else g.fillRect(cx - w / 2, cy - inner / 2, w, inner);
        break;
      }
      case 'shine': {
        g.beginPath(); g.ellipse(cx - CELL * 0.17, cy - CELL * 0.17, CELL * 0.12, CELL * 0.07, -Math.PI / 4, 0, Math.PI * 2);
        g.fill();
        break;
      }
    }
  }

  function drawBoard() {
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        ctx.fillStyle = (x + y) % 2 ? C.colors.boardB : C.colors.boardA;
        ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
      }
    }
  }

  function drawFood(f) {
    const cx = f.x * CELL + CELL / 2, cy = f.y * CELL + CELL / 2;
    const pulse = 1 + Math.sin(performance.now() / 180) * 0.08;
    ctx.fillStyle = C.colors.foodGlow;
    ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.48 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.colors.food;
    ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.32 * pulse, 0, Math.PI * 2); ctx.fill();
  }

  /**
   * Rassel als Schwanzspitze (skin.rattle): Glieder werden zur Spitze hin schmaler,
   * jedes hat einen Querring, und die ganze Rassel zittert quer zur Laufrichtung.
   * fromEnd = 0 ist das letzte Glied.
   */
  function drawRattleSegment(g, skin, body, i, fromEnd, count, alive) {
    const c = body[i];
    const p = body[i - 1]; // Richtung zum Körper hin
    const ax = Math.sign(c.x - p.x), ay = Math.sign(c.y - p.y); // zeigt zur Spitze
    const t = performance.now();
    const strength = (count - fromEnd) / count; // Spitze zittert am stärksten
    const shake = alive ? Math.sin(t / 22) * CELL * 0.09 * strength : 0;
    g.save();
    g.translate(-ay * shake, ax * shake); // quer zur Laufrichtung
    const cx = c.x * CELL + CELL / 2, cy = c.y * CELL + CELL / 2;
    const along = CELL - 4;
    const across = CELL * (0.5 + 0.2 * (fromEnd / Math.max(1, count - 1))); // Spitze am schmalsten
    const w = ax !== 0 ? along : across, h = ax !== 0 ? across : along;
    g.fillStyle = skin.tail[fromEnd];
    g.beginPath();
    if (g.roundRect) g.roundRect(cx - w / 2, cy - h / 2, w, h, Math.min(w, h) / 2);
    else g.rect(cx - w / 2, cy - h / 2, w, h);
    g.fill();
    // Querringe: teilen jedes Glied in zwei Wülste
    g.strokeStyle = skin.rattle.ring;
    g.lineWidth = 1.5;
    g.beginPath();
    for (const off of [-0.18, 0.18]) {
      const rx = cx + ax * CELL * off, ry = cy + ay * CELL * off;
      g.moveTo(rx - ay * across / 2, ry - ax * across / 2);
      g.lineTo(rx + ay * across / 2, ry + ax * across / 2);
    }
    g.stroke();
    g.restore();
  }

  /** Kopf der Klapperschlange: Schlitzpupillen, Kopfzeichnung, züngelnde Zunge. */
  function drawViperHead(g, skin, h, d, alive) {
    const v = skin.viper;
    const cx = h.x * CELL + CELL / 2, cy = h.y * CELL + CELL / 2;
    const px = -d.y, py = d.x; // quer zur Blickrichtung
    // Kopfzeichnung: dunkler Winkel hinter den Augen
    g.strokeStyle = v.mark;
    g.lineWidth = 2;
    g.lineCap = 'round';
    g.beginPath();
    const bx = cx - d.x * CELL * 0.22, by = cy - d.y * CELL * 0.22;
    g.moveTo(bx + px * CELL * 0.26 - d.x * CELL * 0.1, by + py * CELL * 0.26 - d.y * CELL * 0.1);
    g.lineTo(bx + d.x * CELL * 0.06, by + d.y * CELL * 0.06);
    g.lineTo(bx - px * CELL * 0.26 - d.x * CELL * 0.1, by - py * CELL * 0.26 - d.y * CELL * 0.1);
    g.stroke();
    // Augen: gelbe Iris mit senkrechter Schlitzpupille
    const fwd = CELL * 0.16, side = CELL * 0.22;
    for (const sign of [-1, 1]) {
      const ex = cx + d.x * fwd + px * side * sign;
      const ey = cy + d.y * fwd + py * side * sign;
      g.fillStyle = v.iris;
      g.beginPath(); g.arc(ex, ey, CELL * 0.11, 0, Math.PI * 2); g.fill();
      g.fillStyle = skin.eye;
      g.beginPath(); g.ellipse(ex, ey, CELL * 0.03, CELL * 0.09, Math.atan2(d.y, d.x), 0, Math.PI * 2); g.fill();
    }
    // Zunge: züngelt alle ~1,6 s kurz nach vorne
    if (!alive) return;
    const cycle = performance.now() % 1600;
    if (cycle > 260) return;
    const out = Math.sin((cycle / 260) * Math.PI); // raus und wieder rein
    const sx = cx + d.x * CELL * 0.45, sy = cy + d.y * CELL * 0.45;
    const len = CELL * 0.32 * out, fork = CELL * 0.1 * out;
    const tx = sx + d.x * len, ty = sy + d.y * len;
    g.strokeStyle = v.tongue;
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(sx, sy); g.lineTo(tx, ty);
    g.moveTo(tx, ty); g.lineTo(tx + d.x * fork + px * fork, ty + d.y * fork + py * fork);
    g.moveTo(tx, ty); g.lineTo(tx + d.x * fork - px * fork, ty + d.y * fork - py * fork);
    g.stroke();
  }

  /** Zeichnet eine Schlange in einen beliebigen Kontext (Spielfeld oder Menü-Vorschau). */
  function paintSnake(g, body, d, skin, alive, phase = 0) {
    g.save();
    if (!alive) g.globalAlpha = 0.4;
    const rattle = skin.rattle ? tailCount(skin, body.length) : 0;
    for (let i = body.length - 1; i >= 0; i--) {
      const fromEnd = body.length - 1 - i;
      if (fromEnd < rattle) {
        drawRattleSegment(g, skin, body, i, fromEnd, rattle, alive);
        continue;
      }
      g.fillStyle = segmentColor(skin, i, body.length, phase);
      roundedCell(g, body[i].x, body[i].y, i === 0 ? 1 : 2, i === 0 ? 6 : 4);
      drawAccent(g, skin, body, i, phase);
    }
    const h = body[0];
    if (skin.viper) {
      drawViperHead(g, skin, h, d, alive);
    } else {
      // Augen in Blickrichtung
      const cx = h.x * CELL + CELL / 2, cy = h.y * CELL + CELL / 2;
      const fwd = CELL * 0.18, side = CELL * 0.2;
      g.fillStyle = skin.eye;
      for (const sign of [-1, 1]) {
        const ex = cx + d.x * fwd + -d.y * side * sign;
        const ey = cy + d.y * fwd + d.x * side * sign;
        g.beginPath(); g.arc(ex, ey, CELL * 0.09, 0, Math.PI * 2); g.fill();
      }
    }
    g.restore();
  }

  /** Pulsierender Schein um eine Schlange mit Fresser-Fähigkeit. */
  function drawPowerGlow(s) {
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 120);
    ctx.save();
    ctx.fillStyle = `rgba(255, 216, 74, ${0.35 + 0.35 * pulse})`;
    ctx.shadowColor = '#ffd84a';
    ctx.shadowBlur = 8 + 8 * pulse;
    s.body.forEach((c, i) => roundedCell(ctx, c.x, c.y, i === 0 ? -3 : -1, 7));
    ctx.restore();
  }

  function drawSnake(s) {
    if (s.eaten) return; // vom Gegner gefressen
    if (s.powered && s.alive) drawPowerGlow(s);
    paintSnake(ctx, s.body, s.dir, s.skin, s.alive, s.steps);
    const h = s.head;
    ctx.save();
    if (!s.alive) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#ff5d5d';
      ctx.lineWidth = 2.5;
      const p = CELL * 0.25, x0 = h.x * CELL, y0 = h.y * CELL;
      ctx.beginPath();
      ctx.moveTo(x0 + p, y0 + p); ctx.lineTo(x0 + CELL - p, y0 + CELL - p);
      ctx.moveTo(x0 + CELL - p, y0 + p); ctx.lineTo(x0 + p, y0 + CELL - p);
      ctx.stroke();
    }
    ctx.restore();
  }

  function centerText(main, sub, color, size = 44) {
    const w = COLS * CELL, h = ROWS * CELL;
    ctx.fillStyle = 'rgba(8, 11, 17, 0.6)';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.font = `700 ${size}px system-ui, "Segoe UI", sans-serif`;
    ctx.fillText(main, w / 2, h / 2 - (sub ? 14 : 0));
    if (sub) {
      ctx.fillStyle = '#9aa6b8';
      ctx.font = '500 17px system-ui, "Segoe UI", sans-serif';
      ctx.fillText(sub, w / 2, h / 2 + size / 2 + 8);
    }
  }

  function drawPhaseText(phase) {
    if (phase === 'countdown') {
      const n = Math.max(1, Math.ceil(game.timer / C.timing.countdownStepMs));
      let sub = game.mode === 2 ? `Runde ${game.round}` : 'Mach dich bereit';
      if (game.online) sub += ` · Deine Schlange startet ${isHost() ? 'links' : 'rechts'}`;
      centerText(String(n), sub, '#ffffff', 80);
    } else if (phase === 'roundOver' && game.roundMessage) {
      const m = game.roundMessage;
      const sub = game.matchDecided ? 'Match entschieden!' : (m.sub || 'Nächste Runde startet gleich …');
      centerText(m.text, sub, m.color, 36);
    }
  }

  function render() {
    ctx.clearRect(0, 0, COLS * CELL, ROWS * CELL);
    drawBoard();
    if (game.food) drawFood(game.food);
    game.snakes.forEach(drawSnake);
    if (game.phase === 'menu') drawPreviews(); // Regenbogen läuft auch in der Vorschau

    if (game.phase === 'paused') {
      const back = game.online ? 'Spiel verlassen' : 'Menü';
      centerText('Pause', `${keyLabel(C.keys.system.pause[0])} = weiter · ${keyLabel(C.keys.system.back[0])} = ${back}`, '#ffffff', 48);
    } else {
      drawPhaseText(game.phase);
    }
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(now - last, 250); // Tab-Wechsel o. Ä. nicht nachholen
    last = now;
    update(dt);
    syncOnline(dt);
    render();
    requestAnimationFrame(frame);
  }

  // ---------- Menü-Inhalt aus der Konfiguration ----------
  function renderKeys(el, binding) {
    el.innerHTML = ['up', 'left', 'down', 'right']
      .map((d) => `<kbd class="${d}">${keyLabel(binding[d][0])}</kbd>`).join('');
  }
  renderKeys($('keys-p1'), C.keys.player1);
  renderKeys($('keys-p2'), C.keys.player2);
  const s = C.keys.system;
  ui.menuHint.innerHTML =
    `${kbd(s.online)} Online &nbsp;·&nbsp; ${kbd(s.pause)} Pause &nbsp;·&nbsp; ${kbd(s.back)} Menü &nbsp;·&nbsp; ${kbd(s.fullscreen)} Vollbild &nbsp;·&nbsp; ${kbd(s.mute)} Ton` +
    ' &nbsp;·&nbsp; Namen anklicken zum Ändern<br>' +
    `Best of ${C.versus.roundsToWin * 2 - 1}: Wer zuerst ${C.versus.roundsToWin} Runden gewinnt, holt das Match.<br>` +
    `⚡ ${C.versus.devourStreak} Futter in Folge (ohne dass der Gegner eins frisst): Du darfst ihn fressen.` +
    (C.singlePlayer.allowArrowKeys ? '<br>Im Einzelspieler gehen WASD und Pfeiltasten.' : '');

  document.documentElement.style.setProperty('--aspect', String(COLS / ROWS));
  setupCanvas();
  new ResizeObserver(() => { setupCanvas(); setupPreviews(); }).observe(canvas);
  setupPreviews();
  showMenu();
  requestAnimationFrame(frame);

  // Für Tests in der Konsole
  window.__snakeGame = { game, step, startMatch, showMenu, highscores, stats, skins, checkUnlocks };
})();
