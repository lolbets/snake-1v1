/*
 * Spielablauf: Menü, Countdown, Ticks, Kollisionen, Runden, Rendering,
 * Bestenliste (Einzelspieler) und 1v1-Statistik.
 * Alle Modi nutzen dieselbe Snake-Klasse und denselben step(): Er arbeitet
 * einfach auf 1 bis 4 Schlangen. Lokal gibt es 1 und 2 Spieler, online 2–4
 * (ab 3 Spielern auf der großen Map, CONFIG.maps.large).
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
  const CELL = C.grid.cellSize;
  // Größe der aktuellen Map (setMap); 3–4 Spieler spielen auf der großen
  let COLS = C.maps.normal.cols;
  let ROWS = C.maps.normal.rows;
  const LOCAL_IDS = C.players.map((_, i) => i); // lokale Spieler an dieser Tastatur: [0, 1]
  const MAX_PLAYERS = 4;                          // online: Host + 3 Gäste
  const SLOTS = Array.from({ length: MAX_PLAYERS }, (_, i) => i);

  // Eigene Bestenliste für den Modus ohne Wände (dort sind höhere Scores leichter)
  const highscoreLists = {
    classic: new Highscores(),
    wrap: new Highscores({ key: 'snake_highscores_wrap', legacy: false }),
    crazy: new Highscores({ key: 'snake_highscores_crazy', legacy: false }),
    crazyWrap: new Highscores({ key: 'snake_highscores_crazy_wrap', legacy: false }),
  };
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
    hudPlayers: SLOTS.map((i) => ({
      root: $(`hud-p${i + 1}`), name: $(`hud-p${i + 1}-name`),
      points: $(`hud-p${i + 1}-points`), pips: $(`hud-p${i + 1}-pips`),
    })),
    round: $('hud-round'), score: $('hud-score'), total: $('hud-total'),
    toast: $('toast'),
    menu: $('menu'), menuHint: $('menu-hint'), nameInputs: LOCAL_IDS.map((i) => $(`name-p${i + 1}`)),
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
  const skinColor = (skin) => skin.ui || skin.head;
  const playerColor = (i) => skinColor(playerSkin(i));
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
    if (code.startsWith('Numpad')) return 'Num' + code.slice(6);
    return code;
  }
  const kbd = (codes) => `<kbd>${keyLabel(codes[0])}</kbd>`;
  const isKey = (action, code) => C.keys.system[action].includes(code);
  const preventKeys = new Set(C.keys.preventDefault);

  const PLAYER_KEYS = [C.keys.player1, C.keys.player2];

  /** code -> { idx: Schlangen-Index, dir } für den aktuellen Modus (Anzahl Spieler) */
  function buildDirectionMap(mode) {
    const map = new Map();
    const add = (binding, idx) => {
      for (const [dir, codes] of Object.entries(binding)) {
        for (const code of codes) map.set(code, { idx, dir });
      }
    };
    for (let i = 0; i < mode; i++) add(PLAYER_KEYS[i], i);
    if (mode === 1 && C.singlePlayer.allowArrowKeys) add(C.keys.player2, 0);
    return map;
  }

  // ---------- Spielmodus (Wände) ----------
  const OPTIONS_KEY = 'snake_options';
  function loadOptions() {
    try {
      const o = JSON.parse(localStorage.getItem(OPTIONS_KEY));
      return { wrap: o?.wrap === true, crazy: o?.crazy === true };
    } catch { return { wrap: false, crazy: false }; }
  }
  function saveOptions() {
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify({ version: 1, wrap: game.wrap, crazy: game.crazy }));
    } catch { /* voll/gesperrt */ }
  }
  /** Bestenliste des aktuellen Modus (Crazy und Ohne Wände haben jeweils eigene). */
  const hs = () => highscoreLists[game.crazy ? (game.wrap ? 'crazyWrap' : 'crazy') : (game.wrap ? 'wrap' : 'classic')];
  const modeLabel = () => (game.crazy ? (game.wrap ? 'Crazy · Ohne Wände' : 'Crazy') : (game.wrap ? 'Ohne Wände' : 'Klassisch'));
  /** Zusatz für die HUD-Zeile, z. B. " · Crazy · Ohne Wände" */
  const modeSuffix = () => (game.crazy ? ' · Crazy' : '') + (game.wrap ? ' · Ohne Wände' : '');

  // ---------- Zustand ----------
  const game = {
    // menu | lobby | stats | confirm | countdown | playing | paused | roundOver | enterName | matchOver | gameOver
    phase: 'menu',
    mode: 1,               // Anzahl Spieler (1–4)
    map: C.maps.normal,
    snakes: [],
    foods: [],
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
    // Modus ohne Wände: Wer über den Rand fährt, kommt auf der gegenüberliegenden Seite heraus
    wrap: loadOptions().wrap,
    // Crazymodus: Gegenstände mit Spezialfähigkeit statt Futter
    crazy: loadOptions().crazy,
    bombs: [],   // abgelegte Bomben { id, x, y, ms, owner }
    blasts: [],  // Explosionen (nur Anzeige) { id, x, y, ms, debris: [{x, y, color}] }
    fxId: 0,
    // Sicherheitsabfrage
    confirmAction: null,
    confirmReturnFocus: null,
  };

  const snakePool = SLOTS.map((i) => new Snake({
    name: C.players[i]?.name ?? `Spieler ${i + 1}`, colors: C.players[i]?.colors,
    start: C.maps.normal.starts[i] || C.maps.large.starts[i], bufferSize: C.inputBufferSize,
  }));

  const mapIdFor = (mode) => C.mapForPlayers[mode] || 'normal';

  /** Spielfeldgröße wechseln (Canvas und Seitenlayout passen sich an). */
  function setMap(id) {
    const m = C.maps[id];
    game.map = m;
    COLS = m.cols;
    ROWS = m.rows;
    document.documentElement.dataset.map = id;
    document.documentElement.style.setProperty('--aspect', String(COLS / ROWS));
    setupCanvas();
  }

  function showOverlay(name) {
    for (const o of OVERLAYS) ui[o].hidden = o !== name;
  }

  // ---------- Ablauf ----------
  function showMenu() {
    game.phase = 'menu';
    Object.assign(game, loadOptions()); // Gäste haben online den Modus des Hosts übernommen
    updateWrapLabel();
    game.snakes = [];
    game.foods = [];
    game.bombs = [];
    game.blasts = [];
    setMap('normal');
    ui.hud.hidden = true;
    ui.nameInputs.forEach((el, i) => { el.value = playerName(i); });
    checkUnlocks(); // z. B. nach Import alter Statistik
    enforceOwnership();
    pickerView = LOCAL_IDS.map((i) => SKINS.indexOf(playerSkin(i)));
    applySkins();
    renderPickers();
    showOverlay('menu');
  }

  function startMatch(mode) {
    play('select');
    game.mode = mode;
    game.round = 0;
    game.roundWins = Array(Math.max(2, mode)).fill(0);
    game.points = Array(Math.max(2, mode)).fill(0);
    setMap(mapIdFor(mode));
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
    game.bombs = [];
    game.blasts = [];
    blastSeen.clear();
    if (game.mode === 1) {
      snakePool[0].reset(C.singlePlayer.start);
      game.snakes = [snakePool[0]];
      game.points[0] = 0;
      game.foods = [];
      refillFoods();
      game.bestAtStart = hs().best;
      game.recordAnnounced = false;
    } else {
      game.snakes = snakePool.slice(0, game.mode);
      game.snakes.forEach((s, i) => {
        s.reset(game.map.starts[i]);
        // Online: Wer das Spiel verlassen hat, spielt nicht mehr mit (unsichtbar, kein Hindernis)
        if (game.online?.left[i]) { s.alive = false; s.eaten = true; }
      });
      // Erstes Futter genau in der Mitte (fair), weitere kommen erst, wenn es gefressen ist
      game.foods = [];
      if (C.versus.firstFoodCentered) game.foods.push(makeFood({ x: Math.floor(COLS / 2), y: Math.floor(ROWS / 2) }));
      else refillFoods();
    }
    game.roundMessage = null;
    game.matchDecided = false;
    game.phase = 'countdown';
    game.timer = C.timing.countdownSteps * C.timing.countdownStepMs;
    game.lastCount = null;
    game.acc = 0;
    game.half = 0;
    updateHud();
  }

  function randomFreeCell() {
    const free = [];
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const cell = { x, y };
        if (game.foods.some((f) => sameCell(f, cell)) || game.bombs.some((b) => sameCell(b, cell))) continue;
        if (!game.snakes.some((s) => !s.eaten && s.occupies(cell))) free.push(cell);
      }
    }
    return free.length ? free[Math.floor(Math.random() * free.length)] : null;
  }

  /** Futter bis zur Anzahl der Map auffüllen (solange Platz ist). */
  function refillFoods() {
    while (game.foods.length < (game.map.food || 1)) {
      const cell = randomFreeCell();
      if (!cell) break;
      game.foods.push(makeFood(cell));
    }
  }

  /**
   * Normales Futter (evtl. Speed-Futter). Im Crazymodus ist ein Teil davon ein zufälliger
   * Gegenstand, der Rest normales Futter (ohne Speed-Futter, Speed gibt es dort als Gegenstand).
   */
  function makeFood(cell) {
    if (!game.crazy) return { ...cell, boost: Math.random() < C.boost.chance };
    if (Math.random() >= C.crazy.itemChance) return { ...cell };
    const items = C.crazy.items;
    const pool = Object.keys(items).filter((k) => game.mode >= 2 || C.crazy.solo.includes(k));
    let r = Math.random() * pool.reduce((sum, k) => sum + items[k].weight, 0);
    const item = pool.find((k) => (r -= items[k].weight) < 0) || pool[0];
    return { ...cell, item };
  }

  // ---------- Crazymodus: Gegenstände ----------
  const BLAST_MS = 650; // so lange ist eine Explosion zu sehen
  const shielded = (s) => s.shieldMs > 0;
  /** Lebende Gegner, die nicht vom Schild geschützt sind. */
  const victimsOf = (i) => game.snakes.filter((o, j) => j !== i && o.alive && !shielded(o));

  /** Schlange i hat einen Gegenstand eingesammelt. */
  function useItem(i, food) {
    const s = game.snakes[i];
    const cz = C.crazy;
    const who = game.mode === 1 ? 'Du hast' : `${playerName(i)} hat`;
    switch (food.item) {
      case 'speed':
        s.boostMs = cz.speedMs;
        play('itemSpeed');
        break;
      case 'shield':
        s.shieldMs = cz.shieldMs;
        play('itemShield');
        showToast(`🛡️ ${who} ein Schild!`, playerColor(i));
        break;
      case 'bomb':
        // Die Bombe bleibt dort liegen, wo sie eingesammelt wurde
        game.bombs.push({ id: ++game.fxId, x: food.x, y: food.y, ms: cz.bombFuseMs, owner: i });
        play('itemBomb');
        showToast(`💣 ${who} eine Bombe gelegt! Weg da!`, playerColor(i));
        break;
      case 'flash':
        victimsOf(i).forEach((o) => { o.blindMs = cz.flashMs; });
        play('itemFlash');
        showToast(`💥 ${playerName(i)} zündet eine Blendgranate!`, playerColor(i));
        break;
      case 'ice': {
        const victims = victimsOf(i);
        victims.forEach((o) => { o.frozenMs = cz.iceMs; o.clearInput(); });
        play('itemIce');
        showToast(`❄️ ${playerName(i)} friert ${game.snakes.length === 2 ? playerName(1 - i) : 'die anderen'} ein!`, playerColor(i));
        break;
      }
    }
  }

  /** Quadrierter Abstand zweier Felder (ohne Wände auch über den Rand hinweg). */
  function cellDist2(a, b) {
    let dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
    if (game.wrap) { dx = Math.min(dx, COLS - dx); dy = Math.min(dy, ROWS - dy); }
    return dx * dx + dy * dy;
  }
  /** Liegt ein Feld im Explosionsradius? (+1: runder Kreis statt Raute) */
  const inBlast = (c, b) => cellDist2(c, b) <= C.crazy.bombRadius ** 2 + 1;

  /**
   * Zündschnüre herunterzählen und Bomben explodieren lassen. Körperteile im Radius werden
   * abgetrennt (alles ab dem ersten getroffenen Segment bis zum Schwanz); liegt der Kopf im
   * Radius, ist die Schlange raus. Liefert pro Schlange, ob sie dadurch ausgeschieden ist.
   */
  function tickBombs(dt) {
    const blown = game.snakes.map(() => false);
    game.blasts = game.blasts.filter((b) => (b.ms -= dt) > 0);
    const exploding = game.bombs.filter((b) => (b.ms -= dt) <= 0);
    if (!exploding.length) return blown;
    game.bombs = game.bombs.filter((b) => b.ms > 0);
    for (const bomb of exploding) {
      const blast = { id: ++game.fxId, x: bomb.x, y: bomb.y, ms: BLAST_MS, debris: [] };
      game.snakes.forEach((s, i) => {
        if (!s.alive || shielded(s)) return;
        const k = s.body.findIndex((c) => inBlast(c, bomb));
        if (k < 0) return;
        if (k === 0) {
          s.alive = false; // Körper bleibt als Hindernis liegen
          s.next = null;
          blown[i] = true;
          return;
        }
        const color = segmentColor(s.skin, k, s.body.length, s.steps);
        blast.debris.push(...s.body.slice(k).map((c) => ({ x: c.x, y: c.y, color })));
        s.body = s.body.slice(0, k);
      });
      game.blasts.push(blast);
    }
    play('explosion');
    return blown;
  }

  const sameCell = (a, b) => a.x === b.x && a.y === b.y;
  const outOfBounds = (c) => c.x < 0 || c.y < 0 || c.x >= COLS || c.y >= ROWS; // ohne Wände wird vorher umgebrochen
  const wrapCell = (c) => ({ x: mod(c.x, COLS), y: mod(c.y, ROWS) });

  /** Fahren zwei Schlangen, die gerade ziehen, Kopf an Kopf ineinander (gleiches Zielfeld oder tauschen die Felder)? */
  function frontal(i, j, moving) {
    if (!moving[i] || !moving[j]) return false;
    const a = game.snakes[i], b = game.snakes[j];
    if (a.forfeit || b.forfeit || shielded(a) || shielded(b)) return false;
    return sameCell(a.next, b.next) || (sameCell(a.next, b.head) && sameCell(b.next, a.head));
  }

  /**
   * Ein Spielschritt. Erst planen ALLE lebenden Schlangen ihren Zug, dann werden
   * Kollisionen gegen die Körper NACH dem Zug geprüft, dann übernommen.
   * Dadurch ist die Reihenfolge der Schlangen im Array egal.
   * Ausgeschiedene Schlangen (3–4 Spieler) bleiben bis Rundenende als Hindernis liegen.
   * Läuft im Halbtakt: Normal ziehen die Schlangen nur bei full, mit Speedboost bei jedem Halbtakt.
   */
  function step(full) {
    const snakes = game.snakes;
    const half = C.timing.tickMs / 2;
    const blown = game.crazy ? tickBombs(half) : snakes.map(() => false); // von einer Bombe erwischt
    const alive = snakes.map((s) => s.alive);
    // Eingefrorene Schlangen stehen still
    const moving = snakes.map((s, i) => alive[i] && s.frozenMs <= 0 && (full || s.boostMs > 0));
    snakes.forEach((s) => {
      s.boostMs = Math.max(0, s.boostMs - half);
      s.shieldMs = Math.max(0, s.shieldMs - half);
      s.frozenMs = Math.max(0, s.frozenMs - half);
      s.blindMs = Math.max(0, s.blindMs - half);
    });
    if (!moving.some(Boolean) && !blown.some(Boolean)) return;
    snakes.forEach((s, i) => {
      if (!moving[i]) return;
      s.planMove();
      // Ohne Wände, und mit Schild auch sonst: am Rand auf der anderen Seite heraus
      if (game.wrap || shielded(s)) s.next = wrapCell(s.next);
    });

    // Index des Futters, das die Schlange frisst (-1 = keins)
    const eats = snakes.map((s, i) => (moving[i] ? game.foods.findIndex((f) => sameCell(s.next, f)) : -1));
    const future = snakes.map((s, i) => {
      if (!alive[i]) return s.eaten ? [] : s.body;
      if (!moving[i]) return s.body; // steht in diesem Halbtakt still
      return s.bodyAfterMove(eats[i] >= 0);
    });

    // Frontalzusammenstoß: Die längere Schlange frisst die kürzere (gleich lang = beide raus).
    // Hat einer die Fresser-Fähigkeit, gilt die (siehe unten), nicht die Länge.
    const headOnEater = snakes.map(() => -1); // Index der Schlange, die diese frontal frisst
    let headOn = false;
    for (let i = 0; i < snakes.length; i++) {
      for (let j = i + 1; j < snakes.length; j++) {
        if (!frontal(i, j, moving)) continue;
        headOn = true;
        const [a, b] = [snakes[i], snakes[j]];
        if (a.powered || b.powered || a.body.length === b.body.length) continue;
        const [big, small] = a.body.length > b.body.length ? [i, j] : [j, i];
        const prev = headOnEater[small];
        if (prev < 0 || snakes[big].body.length > snakes[prev].body.length) headOnEater[small] = big;
      }
    }
    // Wer frontal gefressen wird, ist kein Hindernis mehr
    headOnEater.forEach((e, j) => { if (e >= 0) future[j] = []; });

    // Fresser-Fähigkeit: Wer eine lebende Schlange trifft, frisst sie, statt selbst zu sterben
    const prey = snakes.map(() => []);
    const dies = snakes.map((s, i) => {
      if (!moving[i]) return false;
      if (s.forfeit) return true; // online: Spieler hat das Spiel verlassen
      if (headOnEater[i] >= 0) return true;
      const h = s.next;
      if (outOfBounds(h)) return true;
      return future.some((body, j) => {
        // eigener Körper ab Index 1, fremder inkl. Kopf (=> Kopf-an-Kopf / Durchfahren)
        for (let k = j === i ? 1 : 0; k < body.length; k++) {
          if (!sameCell(body[k], h)) continue;
          // Wer ein Schild hat, kann nicht gefressen werden
          if (j !== i && s.powered && alive[j] && !shielded(snakes[j])) { prey[i].push(j); return false; }
          if (shielded(s)) return false; // Schild: fährt durch alles hindurch
          return true;
        }
        return false;
      });
    });
    const devoured = []; // [Fresser, Opfer]
    headOnEater.forEach((e, j) => {
      if (e < 0) return;
      snakes[j].eaten = true;
      devoured.push([e, j]);
    });
    prey.forEach((list, i) => {
      if (dies[i]) return;
      for (const j of new Set(list)) {
        if (snakes[j].eaten) continue;
        dies[j] = true;
        snakes[j].eaten = true;
        devoured.push([i, j]);
      }
    });

    const eatenFood = new Set();
    snakes.forEach((s, i) => {
      if (!alive[i]) return;
      if (dies[i]) {
        s.alive = false;        // Körper bleibt an alter Position stehen
        s.next = null;
      } else if (moving[i]) {
        s.commit(eats[i] >= 0);
        if (eats[i] >= 0) {
          game.points[i]++;
          eatenFood.add(eats[i]);
          const food = game.foods[eats[i]];
          if (food.boost) s.boostMs = C.boost.durationMs;
          play('eat', i, s.body.length);
          if (food.item) useItem(i, food);
        }
      }
    });
    if (game.mode >= 2) eats.forEach((e, i) => { if (e >= 0 && !dies[i]) updateStreak(i); });
    if (eatenFood.size) {
      game.foods = game.foods.filter((_, k) => !eatenFood.has(k));
      refillFoods();
    }
    if (devoured.length) play('devour');
    else if (dies.some(Boolean)) play('crash');
    blown.forEach((b, i) => { if (b) dies[i] = true; });

    if (game.mode === 1) {
      checkNewRecord();
      if (dies[0] || !game.foods.length) endSinglePlayer(!game.foods.length);
    } else {
      const living = SLOTS.filter((i) => snakes[i]?.alive);
      const ate = (w) => devoured.filter(([i]) => i === w).map(([, j]) => playerName(j));
      if (living.length === 1) {
        const w = living[0];
        const victims = ate(w);
        endRound(w, victims.length ? `${playerName(w)} hat ${victims.join(' und ')} gefressen!`
          : blown.some(Boolean) ? 'Die Bombe hat zugeschlagen!'
          : snakes.length > 2 ? 'Als Letzte übrig!' : '');
      } else if (living.length === 0) {
        endRound(null, blown.some(Boolean) ? 'Die Bombe hat alle erwischt'
          : headOn ? 'Frontalzusammenstoß – gleich lang'
          : snakes.length === 2 ? 'Beide sind gleichzeitig gecrasht' : 'Alle sind gleichzeitig gecrasht');
      } else if (!game.foods.length) {
        endRound(null, 'Spielfeld voll');
      } else if (dies.some(Boolean)) {
        // 3–4 Spieler: Runde läuft weiter, kurz anzeigen, wer raus ist
        const out = SLOTS.filter((i) => dies[i] && !snakes[i].forfeit);
        const eater = devoured.length ? devoured[0][0] : null;
        if (eater !== null) showToast(`⚡ ${playerName(eater)} hat ${ate(eater).join(' und ')} gefressen!`, playerColor(eater));
        else if (out.length) showToast(`${blown.some(Boolean) ? '💣' : '💥'} ${out.map(playerName).join(' und ')} ${out.length > 1 ? 'sind' : 'ist'} raus!`, playerColor(out[0]));
      }
    }
    if (game.online) game.online.dirty = true;
    updateHud();
  }

  /** Futter in Folge zählen; der Gegner verliert dabei seine Serie und die Fähigkeit. */
  function updateStreak(i) {
    const s = game.snakes[i];
    game.snakes.forEach((other) => {
      if (other === s) return;
      other.streak = 0;
      other.powered = false;
    });
    s.streak++;
    if (!s.powered && s.streak >= C.versus.devourStreak) {
      s.powered = true;
      play('power');
      const prey = game.snakes.length === 2 ? playerName(1 - i) : 'die anderen';
      showToast(`⚡ ${playerName(i)} kann ${prey} fressen!`, playerColor(i));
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
    if (hs().qualifies(score)) showNameEntry(score);
    else showGameOver(score, 0);
  }

  function showNameEntry(score) {
    game.phase = 'enterName';
    const expectedRank = 1 + hs().entries.filter((e) => e.score >= score).length;
    ui.nameEntrySub.textContent = `${score} Punkte – das ist Platz ${expectedRank} von ${Highscores.MAX_ENTRIES}!`;
    const input = ui.nameEntryInput;
    input.value = hs().lastName;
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
      ? hs().add(typed, score)
      : hs().add(Highscores.ANONYMOUS, score, { rememberName: false });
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
      `<p class="result-lines">Dein Score: <b>${score}</b> &nbsp;/&nbsp; Bester Score: <b>${hs().best}</b>` +
      ` &nbsp;/&nbsp; ${place}</p>` +
      top10Table(rank) +
      unlockNotes(unlockedWithSound(checkUnlocks()));
    ui.resultHint.innerHTML = `${kbd(C.keys.system.confirm)} neues Spiel &nbsp;·&nbsp; ${kbd(C.keys.system.back)} Menü`;
    setResultButtons('Neues Spiel');
    showOverlay('result');
    ui.result.scrollTop = 0;
  }

  function top10Table(highlightRank = 0) {
    const medal = ['gold', 'silver', 'bronze'];
    const rows = hs().entries.map((e, i) => {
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
    // 3–4 Spieler zählen ebenfalls nicht hinein (die Statistik ist Kopf an Kopf)
    if (!game.online && game.mode === 2) stats.recordRound(winner, game.snakes.map((s) => s.body.length));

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
    if (game.mode > 2) {
      showMultiResult();
      return;
    }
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
    setResultButtons('Neues Match');
    showOverlay('result');
    ui.result.scrollTop = 0;
  }

  /** 3–4 Spieler: Tabelle mit Runden, Punkten und Matchsiegen dieser Sitzung. */
  function showMultiResult() {
    const wins = game.online.wins;
    const order = game.snakes.map((_, i) => i)
      .sort((a, b) => game.roundWins[b] - game.roundWins[a] || game.points[b] - game.points[a]);
    const rows = order.map((i) =>
      `<tr><td class="name" style="color:${playerColor(i)}">${esc(playerName(i))}</td>` +
      `<td class="num">${game.roundWins[i]}</td><td class="num">${game.points[i]}</td><td class="num">${wins[i]}</td></tr>`).join('');
    ui.resultSub.textContent = `${game.mode} Spieler · Runde ${game.round}`;
    ui.resultExtra.innerHTML =
      `<table class="table multi-table"><thead><tr><th>Name</th><th class="num">Runden</th>` +
      `<th class="num">Punkte</th><th class="num">Matches gesamt</th></tr></thead><tbody>${rows}</tbody></table>`;
    ui.resultHint.innerHTML = `${kbd(C.keys.system.confirm)} neues Match &nbsp;·&nbsp; ${kbd(C.keys.system.back)} Spiel verlassen`;
    setResultButtons('Neues Match');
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

  /** Crazymodus: aktive Effekte (Schild, eingefroren, geblendet) mit Restsekunden. */
  function effectBadges(i) {
    const s = game.snakes[i];
    if (!game.crazy || !s?.alive) return '';
    const sec = (ms) => Math.ceil(ms / 1000);
    return (s.shieldMs > 0 ? `<span class="effect shield">🛡️${sec(s.shieldMs)}</span>` : '') +
      (s.frozenMs > 0 ? `<span class="effect ice">❄️${sec(s.frozenMs)}</span>` : '') +
      (s.blindMs > 0 ? `<span class="effect flash">💫${sec(s.blindMs)}</span>` : '');
  }

  function updateHud() {
    const hp = ui.hudPlayers;
    $('btn-online-leave').hidden = !game.online;
    if (game.mode === 1) {
      hp[0].name.textContent = 'Score';
      hp[0].points.textContent = game.points[0];
      hp[0].pips.innerHTML = effectBadges(0);
      hp[0].root.classList.remove('out');
      hp[1].root.classList.add('is-hidden');
      hp[2].root.hidden = hp[3].root.hidden = true;
      ui.round.textContent = `Highscore${modeSuffix()}`;
      ui.score.textContent = Math.max(game.bestAtStart, game.points[0]); // läuft nach Rekord mit
      ui.total.innerHTML = '';
      return;
    }
    hp[1].root.classList.remove('is-hidden');
    hp.forEach((h, i) => {
      const playing = i < game.mode;
      h.root.hidden = !playing;
      if (!playing) return;
      h.name.textContent = playerName(i);
      h.points.textContent = game.points[i];
      h.pips.innerHTML = pips(game.roundWins[i]) + powerBadge(i) + effectBadges(i);
      h.root.classList.toggle('out', game.mode > 2 && !!game.snakes[i] && !game.snakes[i].alive);
    });
    if (game.mode === 2) {
      ui.round.textContent = `Runde ${game.round} · Best of ${C.versus.roundsToWin * 2 - 1}${modeSuffix()}`;
      ui.score.textContent = `${game.roundWins[0]} : ${game.roundWins[1]}`;
      ui.total.innerHTML = `Gesamt: ${totalScoreHtml()}`;
    } else {
      const ids = SLOTS.slice(0, game.mode);
      const colored = (arr) => ids.map((i) => `<span style="color:${playerColor(i)}">${arr[i]}</span>`).join(' : ');
      ui.round.textContent = `Runde ${game.round} · ${C.versus.roundsToWin} Siege gewinnen${modeSuffix()}`;
      ui.score.innerHTML = colored(game.roundWins);
      ui.total.innerHTML = `Matches: ${colored(game.online.wins)}`;
    }
  }

  // ---------- Skins ----------
  /** Prüft die Freischalt-Bedingungen; liefert die neu freigeschalteten Skins. */
  function checkUnlocks() {
    const p = stats.players;
    const value = {
      highscore: highscoreLists.classic.best, // Gold gibt es nur mit Wänden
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
    SLOTS.forEach((i) => document.documentElement.style.setProperty(`--p${i + 1}`, playerColor(i)));
  }

  /** Spieler, die einen fremden Namens-Skin tragen (z. B. nach Namensänderung), bekommen einen freien Skin. */
  function enforceOwnership() {
    LOCAL_IDS.forEach((i) => {
      if (canUse(i, playerSkin(i))) return;
      const ids = [C.players[i].skin, ...SKINS.map((k) => k.id)];
      ids.some((id) => canUse(i, skinById(id)) && skins.select(i, id));
    });
  }

  // Im Menü angezeigter Skin pro Spieler (kann ein gesperrter sein, der nur angesehen wird)
  let pickerView = LOCAL_IDS.map(() => 0);
  const picker = LOCAL_IDS.map((i) => ({
    canvas: $(`skin-preview-p${i + 1}`), label: $(`skin-label-p${i + 1}`),
  }));

  function cycleSkin(i, delta) {
    let idx = pickerView[i];
    for (let n = 0; n < SKINS.length; n++) {
      idx = (idx + delta + SKINS.length) % SKINS.length;
      if (!skins.takenByOther(i, SKINS[idx].id)) break; // Skins der anderen überspringen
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
    $('stats-top10-title').textContent = `Top 10 · Einzelspieler · ${modeLabel()}`;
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
        else if (isKey('wrap', code)) toggleWrap();
        else if (isKey('crazy', code)) toggleCrazy();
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
  onClick('btn-wrap', () => toggleWrap());
  onClick('btn-crazy', () => toggleCrazy());
  onClick('btn-online', () => openLobby());
  onClick('btn-host', () => hostRoom());
  onClick('btn-join', () => joinRoom());
  onClick('btn-online-back', () => leaveLobby());
  onClick('btn-start-online', () => startOnlineMatch());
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
  LOCAL_IDS.map((i) => `p${i + 1}`).forEach((n, i) => {
    $(`skin-prev-${n}`).addEventListener('click', () => cycleSkin(i, -1));
    $(`skin-next-${n}`).addEventListener('click', () => cycleSkin(i, 1));
  });
  onClick('btn-reset-top10', () => openConfirm(
    `Top-10-Bestenliste (${modeLabel()}) wirklich löschen?`, () => hs().reset(), 'btn-reset-top10'));
  onClick('btn-reset-versus', () => openConfirm(
    '1v1-Statistik wirklich zurücksetzen? (Namen bleiben erhalten)', () => stats.reset(), 'btn-reset-versus'));
  onClick('btn-confirm-yes', () => closeConfirm(true));
  onClick('btn-confirm-no', () => closeConfirm(false));
  // Klick auf den abgedunkelten Hintergrund = Abbrechen
  ui.confirm.addEventListener('click', (e) => { if (e.target === ui.confirm) closeConfirm(false); });

  // ---------- Touch (Smartphone) ----------
  // Gewischt wird überall auf dem Bildschirm, auch während der Finger liegen bleibt
  // (weiterwischen = nächste Kurve). Lokal zu zweit steuert die linke Bildschirmhälfte
  // Spieler 1 und die rechte Spieler 2. Dazu ein zuschaltbares Steuerkreuz.
  const TOUCH = { swipePx: 22, padDeadzone: 0.16, storageKey: 'snake_touch' };
  const IN_GAME = ['countdown', 'playing', 'paused', 'roundOver'];
  const DIR_NAMES = ['up', 'down', 'left', 'right'];
  const touchUi = {
    root: $('touch-controls'), pause: $('btn-touch-pause'), menu: $('btn-touch-menu'),
    dpadBtn: $('btn-touch-dpad'), pads: [$('dpad-p1'), $('dpad-p2')],
  };
  let isTouch = matchMedia('(pointer: coarse)').matches;
  let dpadOn = false;
  try { dpadOn = JSON.parse(localStorage.getItem(TOUCH.storageKey))?.dpad === true; } catch { /* egal */ }

  function setTouch(on) {
    isTouch = on;
    document.documentElement.classList.toggle('touch', on);
    renderMenuHint();
  }
  // Erste Berührung schaltet die Touch-Oberfläche ein (z. B. Tablets mit feinem Zeiger)
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !isTouch) setTouch(true); }, true);

  const twoLocal = () => !game.online && game.mode === 2;
  const localSlot = () => (game.online ? game.online.slot : 0);
  const dirFrom = (dx, dy) => (Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));

  function steer(idx, dir) {
    if (game.phase !== 'countdown' && game.phase !== 'playing') return;
    if (isGuest()) net?.send({ t: 'dir', dir });
    else if (!game.snakes[idx]?.queueDirection(dir)) return;
    navigator.vibrate?.(8);
  }

  // Wischen
  const swipes = new Map(); // pointerId -> { x, y, idx, last }
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !IN_GAME.includes(game.phase)) return;
    if (e.target.closest('button, input, .dpad')) return;
    const idx = twoLocal() ? (e.clientX < window.innerWidth / 2 ? 0 : 1) : localSlot();
    swipes.set(e.pointerId, { x: e.clientX, y: e.clientY, idx, last: null });
  });
  window.addEventListener('pointermove', (e) => {
    const sw = swipes.get(e.pointerId);
    if (!sw) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < TOUCH.swipePx) return;
    sw.x = e.clientX;
    sw.y = e.clientY;
    const dir = dirFrom(dx, dy);
    if (dir === sw.last) return; // langer Wisch in eine Richtung = eine Eingabe
    sw.last = dir;
    steer(sw.idx, dir);
  });
  const endSwipe = (e) => swipes.delete(e.pointerId);
  window.addEventListener('pointerup', endSwipe);
  window.addEventListener('pointercancel', endSwipe);

  // Steuerkreuz: Richtung aus der Lage zur Mitte, Daumen darf darauf rollen
  touchUi.pads.forEach((pad, p) => {
    const marks = Object.fromEntries(DIR_NAMES.map((d) => [d, pad.querySelector(`.${d}`)]));
    const active = new Map(); // pointerId -> dir
    const show = () => {
      const on = new Set(active.values());
      for (const d of DIR_NAMES) marks[d].classList.toggle('on', on.has(d));
    };
    const handle = (e) => {
      const r = pad.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      if (Math.hypot(dx, dy) < r.width * TOUCH.padDeadzone) return;
      const dir = dirFrom(dx, dy);
      if (active.get(e.pointerId) === dir) return;
      active.set(e.pointerId, dir);
      show();
      steer(p === 1 ? 1 : (twoLocal() ? 0 : localSlot()), dir);
    };
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { pad.setPointerCapture(e.pointerId); } catch { /* Zeiger schon weg */ }
      active.set(e.pointerId, null);
      handle(e);
    });
    pad.addEventListener('pointermove', (e) => { if (active.has(e.pointerId)) handle(e); });
    const release = (e) => { active.delete(e.pointerId); show(); };
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
  });

  onClick('btn-touch-pause', () => requestPause());
  onClick('btn-touch-menu', () => { if (game.phase === 'paused') leaveToMenu(); });
  onClick('btn-touch-dpad', () => {
    dpadOn = !dpadOn;
    try { localStorage.setItem(TOUCH.storageKey, JSON.stringify({ version: 1, dpad: dpadOn })); } catch { /* voll/gesperrt */ }
    play('select');
  });
  onClick('btn-rematch', () => { if (game.phase === 'matchOver' || game.phase === 'gameOver') requestRematch(); });
  onClick('btn-result-menu', () => { if (game.phase === 'matchOver' || game.phase === 'gameOver') leaveToMenu(); });
  // Online: Zurück-Button im HUD (zweimal klicken, damit niemand aus Versehen geht)
  const leaveBtn = $('btn-online-leave');
  let leaveTimer = 0;
  function resetLeaveBtn() {
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    leaveBtn.textContent = '← Zurück';
    leaveBtn.classList.remove('armed');
  }
  onClick('btn-online-leave', () => {
    if (!game.online) return;
    if (leaveTimer) { resetLeaveBtn(); leaveToMenu(); return; }
    leaveBtn.textContent = isHost() ? 'Für alle beenden?' : 'Wirklich verlassen?';
    leaveBtn.classList.add('armed');
    play('move');
    leaveTimer = setTimeout(resetLeaveBtn, 3000);
  });
  onClick('btn-name-save', () => submitName(ui.nameEntryInput.value));
  onClick('btn-name-skip', () => submitName(null));

  /** Touch-Leiste und Steuerkreuze an Phase und Modus anpassen (läuft jeden Frame, ändert nur bei Bedarf). */
  let touchUiKey = '';
  function updateTouchUi() {
    const show = isTouch && IN_GAME.includes(game.phase);
    const paused = game.phase === 'paused';
    const key = [show, paused, twoLocal(), dpadOn, !!game.online].join();
    if (key === touchUiKey) return;
    touchUiKey = key;
    touchUi.root.hidden = !show;
    document.documentElement.classList.toggle('in-game', show);
    touchUi.root.classList.toggle('single', !twoLocal());
    touchUi.root.classList.toggle('with-pad', dpadOn);
    touchUi.dpadBtn.setAttribute('aria-pressed', String(dpadOn));
    touchUi.pause.textContent = paused ? '▶ Weiter' : '⏸ Pause';
    touchUi.menu.hidden = !paused;
    touchUi.menu.textContent = game.online ? 'Verlassen' : 'Menü';
    if (!show) swipes.clear();
  }

  /** Beschriftung der Ergebnis-Buttons (nur auf Touch-Geräten sichtbar). */
  function setResultButtons(again) {
    $('btn-rematch').textContent = again;
    $('btn-result-menu').textContent = game.online ? 'Spiel verlassen' : 'Menü';
  }

  // ---------- Online (PeerJS, siehe js/net.js) ----------
  // Der Host ist Spieler 1 und rechnet das Spiel wie lokal. Bis zu 3 Gäste (Spieler 2–4)
  // schicken nur Richtungen und zeigen den Zustand an, den der Host nach jedem Tick sendet.
  const PROTOCOL = 5;      // bei inkompatiblen Änderungen am Nachrichtenformat erhöhen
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
  let net = null;  // aktuelle NetSession (Lobby oder laufendes Spiel)
  // Lobby vor dem Start: { role, slot, players: [{ id, name, skin }] } (Index = Slot, 0 = Host)
  let room = null;

  function isHost() { return game.online?.role === 'host'; }
  function isGuest() { return game.online?.role === 'guest'; }

  function setLobbyStatus(text, error = false) {
    ui.onlineStatus.textContent = text;
    ui.onlineStatus.classList.toggle('error', error);
  }

  function openLobby() {
    play('select');
    game.phase = 'lobby';
    room = null;
    ui.roomCode.hidden = true;
    setLobbyStatus('');
    renderLobby();
    showOverlay('online');
    $('btn-host').focus();
  }

  function leaveLobby() {
    closeNet();
    room = null;
    play('back');
    showMenu();
  }

  /** Spielerliste, Start-Button und Raum erstellen / beitreten je nach Lobby-Zustand. */
  function renderLobby() {
    const list = $('lobby-players');
    const inRoom = !!room;
    $('lobby-create').hidden = inRoom;
    $('lobby-join').hidden = inRoom;
    list.hidden = !inRoom;
    const startBtn = $('btn-start-online');
    startBtn.hidden = room?.role !== 'host';
    if (!inRoom) return;
    list.innerHTML = SLOTS.map((i) => {
      const p = room.players[i];
      if (!p) return '<li class="empty">frei</li>';
      const tags = [i === 0 ? 'Host' : '', i === room.slot ? 'Du' : ''].filter(Boolean).join(', ');
      return `<li><span class="dot" style="background:${skinColor(skinById(p.skin))}"></span>` +
        `<b style="color:${skinColor(skinById(p.skin))}">${esc(p.name)}</b>${tags ? ` <small>(${tags})</small>` : ''}</li>`;
    }).join('');
    const n = room.players.length;
    startBtn.disabled = n < 2;
    startBtn.textContent = n < 2 ? 'Spiel starten (ab 2 Spielern)' : `Spiel starten (${n} Spieler)`;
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
        renderLobby();
        setLobbyStatus('Warte auf Mitspieler … Gib ihnen diesen Code.');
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
      onMessage: (m, id) => { if (net === session) onNetMessage(m, id); },
      onPeerLeft: (id) => { if (net === session) peerLeft(id); },
      onError: (type) => { if (net === session) connectionLost(NET_ERRORS[type] || `Verbindungsfehler (${type}).`); },
      onClose: () => { if (net === session) connectionLost('Die Verbindung zum Host ist abgebrochen.'); },
    }, { maxPeers: MAX_PLAYERS - 1 });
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
    room = { role: 'host', slot: 0, players: [{ id: null, name: stats.name(0), skin: skins.selected(0) }] };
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
    room = null;
    if (game.online) {
      game.online = null;
      showMenu();
      showToast(text, '#ff9a9a');
    } else if (game.phase === 'lobby') {
      ui.roomCode.hidden = true;
      renderLobby();
      setLobbyStatus(text, true);
    }
  }

  /**
   * @param {'host'|'guest'} role
   * @param {string[]} names  Name pro Slot
   * @param {string[]} skinIds Skin pro Slot
   * @param {number} slot     eigener Slot (Host 0)
   * @param {(string|null)[]} peers Host: Verbindungs-ID pro Slot
   */
  function startOnline(role, names, skinIds, slot, peers = []) {
    game.online = {
      role, names, skins: skinIds, slot, peers,
      wins: names.map(() => 0), left: names.map(() => false),
      dirty: true, sendAcc: 0, sentPhase: null, sentRound: 0,
    };
    room = null;
    applySkins();
  }

  /** Spiel verlassen: Mitspieler kurz informieren, dann Verbindung schließen. */
  function endOnline() {
    if (!game.online) return;
    const session = net;
    net = null;
    const reason = isHost() ? `Der Host (${playerName(0)}) hat das Spiel beendet.` : `${playerName(game.online.slot)} hat das Spiel verlassen.`;
    session?.send({ t: 'bye', reason });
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

  /** Host: Skin für einen neuen Gast, der noch keinem anderen gehört. */
  function assignSkin(m) {
    const taken = room.players.map((p) => p.skin);
    const ok = (id) => !taken.includes(id) && SKINS.some((k) => k.id === id);
    if (ok(m.skin)) return m.skin;
    if (ok(m.alt) && !skinById(m.alt).owner) return m.alt;
    const free = SKINS.find((k) => !k.unlock && !k.owner && !taken.includes(k.id))
      || SKINS.find((k) => !k.owner && !taken.includes(k.id));
    return free.id;
  }

  /** Host: Gast in die Lobby aufnehmen. */
  function acceptGuest(m, id) {
    if (m.v !== PROTOCOL) {
      net.send({ t: 'bye', reason: 'Ihr habt verschiedene Spielversionen. Bitte alle neu laden.' }, id);
      return;
    }
    if (room.players.some((p) => p.id === id)) return;
    if (room.players.length >= MAX_PLAYERS) {
      net.send({ t: 'bye', reason: 'Der Raum ist schon voll.' }, id);
      return;
    }
    // Gleiche Namen bekommen eine Nummer, sonst weiß niemand, wer wer ist
    const base = String(m.name ?? '').trim().slice(0, 10) || 'Gast';
    let name = base;
    for (let n = 2; room.players.some((p) => p.name.toLowerCase() === name.toLowerCase()); n++) {
      name = `${base.slice(0, 10 - String(n).length - 1).trimEnd()} ${n}`;
    }
    room.players.push({ id, name, skin: assignSkin(m) });
    play('select');
    broadcastLobby();
  }

  /** Host: allen Gästen die aktuelle Spielerliste schicken (jeder erfährt seinen Slot). */
  function broadcastLobby() {
    const players = room.players.map(({ name, skin }) => ({ name, skin }));
    room.players.forEach((p, i) => { if (i > 0) net.send({ t: 'lobby', v: PROTOCOL, players, you: i }, p.id); });
    const n = room.players.length;
    setLobbyStatus(n < MAX_PLAYERS ? `${n} von ${MAX_PLAYERS} Spielern im Raum. Warte auf weitere oder starte.`
      : 'Der Raum ist voll. Du kannst starten.');
    renderLobby();
  }

  /** Host: Match mit allen Spielern in der Lobby starten. */
  function startOnlineMatch() {
    if (room?.role !== 'host' || !net || room.players.length < 2) return;
    net.accepting = false; // ab jetzt keine neuen Gäste
    const names = room.players.map((p) => p.name);
    const skinIds = room.players.map((p) => p.skin);
    const peers = room.players.map((p) => p.id);
    room.players.forEach((p, i) => {
      if (i > 0) net.send({ t: 'welcome', v: PROTOCOL, names, skins: skinIds, you: i, wrap: game.wrap, crazy: game.crazy }, p.id);
    });
    startOnline('host', names, skinIds, 0, peers);
    startMatch(names.length);
  }

  /** Gast: Match beginnt, ab jetzt kommen Zustände vom Host. */
  function joinMatch(m) {
    startOnline('guest', m.names, m.skins, m.you);
    game.wrap = !!m.wrap; // es gilt der Modus des Hosts (eigene Einstellung kommt im Menü zurück)
    game.crazy = !!m.crazy;
    game.bombs = [];
    game.blasts = [];
    const n = m.names.length;
    game.mode = n;
    game.round = 0;
    game.roundWins = Array(n).fill(0);
    game.points = Array(n).fill(0);
    game.matchResult = null;
    game.dirMap = buildDirectionMap(1);
    setMap(mapIdFor(n));
    game.snakes = snakePool.slice(0, n);
    game.snakes.forEach((s, i) => s.reset(game.map.starts[i]));
    game.phase = 'countdown';
    game.timer = C.timing.countdownSteps * C.timing.countdownStepMs;
    showOverlay(null);
    ui.hud.hidden = false;
    updateHud();
  }

  /** Host: Eine Verbindung ist weg (Tab geschlossen, Spiel verlassen, Timeout). */
  function peerLeft(id) {
    if (!game.online) { // noch in der Lobby: aus der Liste nehmen, Slots rücken nach
      if (!room || room.role !== 'host') return;
      const before = room.players.length;
      room.players = room.players.filter((p) => p.id !== id);
      if (room.players.length !== before) { play('back'); broadcastLobby(); }
      return;
    }
    const o = game.online;
    const slot = o.peers.indexOf(id);
    if (slot < 1 || o.left[slot]) return;
    o.left[slot] = true;
    const name = playerName(slot);
    if (o.left.filter((l) => !l).length < 2) { // nur noch der Host übrig
      closeNet();
      connectionLost(`${name} hat das Spiel verlassen. Keine Mitspieler mehr da.`);
      return;
    }
    showToast(`🚪 ${name} hat das Spiel verlassen.`, playerColor(slot));
    const s = game.snakes[slot];
    if (s?.alive) s.forfeit = true; // scheidet beim nächsten Schritt aus
    o.dirty = true;
  }

  function onNetMessage(m, id) {
    if (game.phase === 'lobby' && !game.online) {
      if (m.t === 'bye') {
        if (net?.isHost) return; // Gast geht -> kommt als peerLeft
        closeNet(); room = null; renderLobby(); setLobbyStatus(m.reason, true);
      } else if (net?.isHost) {
        if (m.t === 'hello' && room) acceptGuest(m, id);
      } else if (m.t === 'lobby') {
        if (m.v !== PROTOCOL) return;
        room = { role: 'guest', slot: m.you, players: m.players };
        renderLobby();
        setLobbyStatus(`${m.players.length} von ${MAX_PLAYERS} Spielern im Raum. Warte, bis der Host startet …`);
        play('select');
      } else if (m.t === 'welcome') {
        joinMatch(m);
      }
      return;
    }
    if (!game.online) return;
    if (isHost()) {
      const slot = game.online.peers.indexOf(id);
      if (slot < 1) return;
      switch (m.t) {
        case 'dir':
          if ((game.phase === 'countdown' || game.phase === 'playing') && Snake.DIRS[m.dir]) {
            game.snakes[slot]?.queueDirection(m.dir);
          }
          break;
        case 'pause':
          if (['countdown', 'playing', 'roundOver', 'paused'].includes(game.phase)) togglePause();
          break;
        case 'rematch':
          if (game.phase === 'matchOver') startMatch(game.mode);
          break;
        // 'bye' eines Gastes: Die Verbindung schließt gleich, das meldet peerLeft
      }
    } else {
      switch (m.t) {
        case 'bye': closeNet(); connectionLost(m.reason); break;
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
      foods: game.foods,
      timer: game.timer,
      matchDecided: game.matchDecided,
      roundMessage: game.roundMessage,
      wrap: game.wrap,
      crazy: game.crazy,
      bombs: game.bombs,
      blasts: game.blasts,
      wins: game.online.wins,
      left: game.online.left,
      winner: game.matchResult?.winner ?? null,
      snakes: game.snakes.map((s) => ({
        body: s.body, dir: s.dir, alive: s.alive, eaten: s.eaten,
        streak: s.streak, powered: s.powered, steps: s.steps, boostMs: s.boostMs,
        shieldMs: s.shieldMs, frozenMs: s.frozenMs, blindMs: s.blindMs,
      })),
    };
  }

  function applySnapshot(m) {
    const prev = game.phase;
    Object.assign(game, {
      phase: m.phase, round: m.round, roundWins: m.roundWins, points: m.points, foods: m.foods,
      timer: m.timer, matchDecided: m.matchDecided, roundMessage: m.roundMessage, wrap: !!m.wrap,
      crazy: !!m.crazy, bombs: m.bombs || [], blasts: m.blasts || [],
    });
    game.online.wins = m.wins;
    game.online.left = m.left;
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

  // ---------- Modus ohne Wände ----------
  function toggleWrap() {
    if (game.phase !== 'menu') return;
    game.wrap = !game.wrap;
    saveOptions();
    play('select');
    updateWrapLabel();
  }
  function toggleCrazy() {
    if (game.phase !== 'menu') return;
    game.crazy = !game.crazy;
    saveOptions();
    play('select');
    updateWrapLabel();
  }
  function updateWrapLabel() {
    $('btn-wrap-label').textContent = `Modus: ${game.wrap ? 'Ohne Wände' : 'Klassisch'}`;
    $('btn-wrap').setAttribute('aria-pressed', String(game.wrap));
    $('btn-crazy-label').textContent = `Crazymodus: ${game.crazy ? 'an' : 'aus'}`;
    $('btn-crazy').setAttribute('aria-pressed', String(game.crazy));
  }
  updateWrapLabel();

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
        // Halbtakte: Mit Speedboost zieht eine Schlange bei jedem, sonst bei jedem zweiten
        while (game.acc >= C.timing.tickMs / 2 && game.phase === 'playing') {
          game.acc -= C.timing.tickMs / 2;
          game.half ^= 1;
          step(game.half === 0);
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

  /**
   * Richtung von Feld a zu Nachbarfeld b (-1, 0, 1). Ohne Wände liegen Nachbarn auch
   * an gegenüberliegenden Rändern: Ein Sprung über mehr als ein Feld zeigt in die Gegenrichtung.
   */
  const stepSign = (a, b) => {
    const d = b - a;
    return Math.abs(d) > 1 ? -Math.sign(d) : Math.sign(d);
  };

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
      case 'shuriken': {
        // Wurfstern mit vier Spitzen und Loch in der Mitte, Spitzen abwechselnd gedreht
        const r = CELL * (a.size || 0.26), ri = r * 0.32;
        const rot = mod(k / every, 2) ? Math.PI / 4 : 0;
        g.beginPath();
        for (let n = 0; n < 8; n++) {
          const ang = rot + (n * Math.PI) / 4 - Math.PI / 2;
          const rr = n % 2 ? ri : r;
          g.lineTo(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr);
        }
        g.closePath();
        g.fill();
        if (a.rim) { g.strokeStyle = a.rim; g.lineWidth = 1; g.stroke(); }
        g.fillStyle = segmentColor(skin, i, body.length, phase);
        g.beginPath(); g.arc(cx, cy, r * 0.16, 0, Math.PI * 2); g.fill();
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
    if (game.wrap && game.phase !== 'menu') drawPortalEdge();
  }

  /** Ohne Wände: gestrichelter, langsam wandernder Rand zeigt, dass man durchfahren kann. */
  function drawPortalEdge() {
    const w = COLS * CELL, h = ROWS * CELL;
    ctx.save();
    ctx.strokeStyle = C.colors.portal;
    ctx.lineWidth = 2;
    ctx.setLineDash([CELL * 0.5, CELL * 0.5]);
    ctx.lineDashOffset = -(performance.now() / 60) % CELL;
    ctx.strokeRect(1, 1, w - 2, h - 2);
    ctx.restore();
  }

  function drawFood(f) {
    if (f.item) { drawItem(f); return; }
    const cx = f.x * CELL + CELL / 2, cy = f.y * CELL + CELL / 2;
    const pulse = 1 + Math.sin(performance.now() / (f.boost ? 90 : 180)) * (f.boost ? 0.12 : 0.08);
    ctx.fillStyle = f.boost ? C.colors.boostFoodGlow : C.colors.foodGlow;
    ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.48 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = f.boost ? C.colors.boostFood : C.colors.food;
    ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.32 * pulse, 0, Math.PI * 2); ctx.fill();
    if (f.boost) drawBolt(ctx, cx, cy, CELL * 0.2 * pulse, '#0d2a33'); // Speed-Futter
  }

  function drawBolt(g, cx, cy, u, color) {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(cx + u * 0.3, cy - u * 1.1);
    g.lineTo(cx - u * 0.7, cy + u * 0.15);
    g.lineTo(cx - u * 0.05, cy + u * 0.15);
    g.lineTo(cx - u * 0.3, cy + u * 1.1);
    g.lineTo(cx + u * 0.7, cy - u * 0.15);
    g.lineTo(cx + u * 0.05, cy - u * 0.15);
    g.closePath();
    g.fill();
  }

  // ---------- Crazymodus: Zeichnen ----------
  const ITEM_GLOW = {
    speed: C.colors.boostFoodGlow,
    flash: 'rgba(255, 244, 170, 0.45)',
    bomb: 'rgba(255, 110, 70, 0.4)',
    ice: 'rgba(170, 225, 255, 0.45)',
    shield: 'rgba(125, 255, 178, 0.4)',
  };
  const rrect = (g, x, y, w, h, r) => {
    g.beginPath();
    if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h);
  };
  /** Kleiner Funkelstern (4 Zacken) um (x, y). */
  function sparkle(g, x, y, r, color) {
    g.fillStyle = color;
    g.beginPath();
    for (let n = 0; n < 8; n++) {
      const ang = (n * Math.PI) / 4, rr = n % 2 ? r * 0.3 : r;
      g.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
    }
    g.closePath();
    g.fill();
  }

  /** Bombe mit brennender Zündschnur, Mittelpunkt (0, 0), u = halbe Feldgröße. */
  function bombIcon(g, u, t) {
    g.fillStyle = '#1c1f26';
    g.beginPath(); g.arc(0, u * 0.12, u * 0.56, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#3a3f4c';
    rrect(g, -u * 0.18, -u * 0.58, u * 0.36, u * 0.2, 2); g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.35)';
    g.beginPath(); g.ellipse(-u * 0.2, -u * 0.08, u * 0.14, u * 0.08, -Math.PI / 4, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#c9a46a';
    g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, -u * 0.58); g.quadraticCurveTo(u * 0.1, -u * 0.9, u * 0.42, -u * 0.82); g.stroke();
    const flick = 0.75 + 0.25 * Math.sin(t / 40);
    sparkle(g, u * 0.45, -u * 0.84, u * 0.32 * flick, '#ffb02e');
    sparkle(g, u * 0.45, -u * 0.84, u * 0.16 * flick, '#fff6c8');
  }

  const ITEM_ICONS = {
    speed(g, u) {
      g.fillStyle = C.colors.boostFood;
      g.beginPath(); g.arc(0, 0, u * 0.66, 0, Math.PI * 2); g.fill();
      drawBolt(g, 0, 0, u * 0.42, '#0d2a33');
    },
    flash(g, u, t) {
      // Blendgranate: Dose mit hellem Band, Hebel und Sicherungsring
      g.fillStyle = '#8d9a92';
      rrect(g, -u * 0.38, -u * 0.36, u * 0.76, u * 0.98, u * 0.18); g.fill();
      g.fillStyle = '#eef3f0';
      g.fillRect(-u * 0.38, -u * 0.02, u * 0.76, u * 0.18);
      g.fillStyle = '#566159';
      g.fillRect(-u * 0.22, -u * 0.58, u * 0.44, u * 0.24);
      g.strokeStyle = '#566159';
      g.lineWidth = u * 0.13;
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(u * 0.16, -u * 0.5); g.quadraticCurveTo(u * 0.52, -u * 0.3, u * 0.46, u * 0.3); g.stroke();
      g.strokeStyle = '#ffd84a';
      g.lineWidth = 1.3;
      g.beginPath(); g.arc(-u * 0.36, -u * 0.6, u * 0.17, 0, Math.PI * 2); g.stroke();
      if (Math.sin(t / 130) > 0.3) sparkle(g, -u * 0.55, u * 0.4, u * 0.3, '#ffffff');
    },
    bomb(g, u, t) { bombIcon(g, u, t); },
    ice(g, u) {
      // Eiswürfel mit Schneeflocke
      g.fillStyle = 'rgba(210, 242, 255, 0.95)';
      rrect(g, -u * 0.6, -u * 0.6, u * 1.2, u * 1.2, u * 0.22); g.fill();
      g.fillStyle = 'rgba(255, 255, 255, 0.8)';
      rrect(g, -u * 0.48, -u * 0.5, u * 0.5, u * 0.16, 2); g.fill();
      g.strokeStyle = '#2f8fd0';
      g.lineWidth = 1.4;
      g.lineCap = 'round';
      g.beginPath();
      for (let n = 0; n < 3; n++) {
        const a = (n * Math.PI) / 3 + Math.PI / 2;
        const dx = Math.cos(a) * u * 0.42, dy = Math.sin(a) * u * 0.42;
        g.moveTo(-dx, -dy); g.lineTo(dx, dy);
        for (const k of [1, -1]) { // kleine Äste an beiden Enden
          const ex = dx * k, ey = dy * k, bx = ex * 0.6, by = ey * 0.6;
          const px = -dy * 0.35, py = dx * 0.35;
          g.moveTo(bx + px, by + py); g.lineTo(ex, ey); g.lineTo(bx - px, by - py);
        }
      }
      g.stroke();
    },
    shield(g, u) {
      g.beginPath();
      g.moveTo(0, -u * 0.66);
      g.lineTo(u * 0.54, -u * 0.44);
      g.lineTo(u * 0.5, u * 0.08);
      g.quadraticCurveTo(u * 0.34, u * 0.52, 0, u * 0.72);
      g.quadraticCurveTo(-u * 0.34, u * 0.52, -u * 0.5, u * 0.08);
      g.lineTo(-u * 0.54, -u * 0.44);
      g.closePath();
      g.fillStyle = '#2fbf78';
      g.fill();
      g.strokeStyle = '#d9ffe9';
      g.lineWidth = 1.5;
      g.stroke();
      g.fillStyle = 'rgba(255, 255, 255, 0.85)';
      g.fillRect(-u * 0.07, -u * 0.42, u * 0.14, u * 0.9);
      g.fillRect(-u * 0.32, -u * 0.14, u * 0.64, u * 0.14);
    },
  };

  /** Gegenstand auf dem Spielfeld (Crazymodus). */
  function drawItem(f) {
    const t = performance.now();
    const cx = f.x * CELL + CELL / 2, cy = f.y * CELL + CELL / 2;
    const pulse = 1 + Math.sin(t / 150) * 0.08;
    ctx.save();
    ctx.fillStyle = ITEM_GLOW[f.item] || C.colors.foodGlow;
    ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.56 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.translate(cx, cy);
    ctx.scale(pulse, pulse);
    ITEM_ICONS[f.item]?.(ctx, CELL * 0.5, t);
    ctx.restore();
  }

  /** Felder im Explosionsradius einer Bombe (ohne Wände über den Rand hinweg). */
  function blastCells(b) {
    const R = C.crazy.bombRadius, out = [];
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dy * dy > R * R + 1) continue;
        const c = { x: b.x + dx, y: b.y + dy };
        if (game.wrap) out.push(wrapCell(c));
        else if (!outOfBounds(c)) out.push(c);
      }
    }
    return out;
  }

  /** Abgelegte Bombe: Radius blinkt immer schneller, dazu die Restsekunden. */
  function drawArmedBomb(b) {
    const t = performance.now();
    const frac = Math.max(0, b.ms / C.crazy.bombFuseMs);
    const blink = Math.sin(t / (35 + 120 * frac)) > 0;
    ctx.save();
    ctx.fillStyle = `rgba(255, 70, 50, ${0.07 + (1 - frac) * 0.16 + (blink ? 0.07 : 0)})`;
    for (const c of blastCells(b)) ctx.fillRect(c.x * CELL, c.y * CELL, CELL, CELL);
    ctx.translate(b.x * CELL + CELL / 2, b.y * CELL + CELL / 2);
    const u = CELL * 0.55 * (1 + (blink ? 0.06 : 0) * (1 - frac));
    bombIcon(ctx, u, t);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${CELL * 0.42}px system-ui, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.max(1, Math.ceil(b.ms / 1000))), 0, u * 0.14);
    ctx.restore();
  }

  const blastSeen = new Map(); // Explosion-ID -> lokale Startzeit (Animation läuft auf jedem Gerät selbst)
  function drawBlast(b) {
    const now = performance.now();
    if (!blastSeen.has(b.id)) blastSeen.set(b.id, now);
    const p = (now - blastSeen.get(b.id)) / BLAST_MS;
    if (p >= 1) return;
    const cx = b.x * CELL + CELL / 2, cy = b.y * CELL + CELL / 2;
    const R = (C.crazy.bombRadius + 0.6) * CELL;
    ctx.save();
    const r = R * (0.45 + p * 0.75);
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, `rgba(255, 255, 220, ${1 - p})`);
    grad.addColorStop(0.35, `rgba(255, 180, 60, ${0.95 * (1 - p)})`);
    grad.addColorStop(1, 'rgba(255, 60, 30, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `rgba(255, 225, 160, ${1 - p})`;
    ctx.lineWidth = 1 + 3 * (1 - p);
    ctx.beginPath(); ctx.arc(cx, cy, R * (0.3 + p), 0, Math.PI * 2); ctx.stroke();
    // Abgetrennte Körperteile fliegen weg und verblassen
    b.debris.forEach((d, k) => {
      const dx = d.x - b.x, dy = d.y - b.y, len = Math.hypot(dx, dy) || 1;
      const fly = p * CELL * 1.4;
      const size = CELL * 0.75 * (1 - p * 0.5);
      ctx.save();
      ctx.globalAlpha = 1 - p;
      ctx.translate(d.x * CELL + CELL / 2 + (dx / len) * fly, d.y * CELL + CELL / 2 + (dy / len) * fly);
      ctx.rotate(p * (k % 2 ? 5 : -5));
      ctx.fillStyle = d.color || '#888888';
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.restore();
    });
    ctx.restore();
  }

  /** Schild: grüner Schimmer um den Körper und eine Blase um den Kopf (flackert kurz vor Ende). */
  function drawShield(s) {
    const t = performance.now();
    if (s.shieldMs < 1000 && Math.floor(t / 100) % 2) return;
    ctx.save();
    ctx.fillStyle = 'rgba(125, 255, 178, 0.22)';
    s.body.forEach((c, i) => roundedCell(ctx, c.x, c.y, i === 0 ? -2 : -1, 7));
    const h = s.head, cx = h.x * CELL + CELL / 2, cy = h.y * CELL + CELL / 2;
    ctx.strokeStyle = C.colors.shield;
    ctx.shadowColor = C.colors.shield;
    ctx.shadowBlur = 10;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.9, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
    const a = t / 300;
    ctx.beginPath(); ctx.arc(cx, cy, CELL * 0.9, a, a + 0.7); ctx.stroke();
    ctx.restore();
  }

  /** Eingefroren: Eisschicht über jedem Segment mit Glanzkante. */
  function drawFrozen(s) {
    ctx.save();
    s.body.forEach((c, i) => {
      ctx.fillStyle = 'rgba(200, 238, 255, 0.6)';
      roundedCell(ctx, c.x, c.y, i === 0 ? 0 : 1, 5);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(c.x * CELL + CELL * 0.25, c.y * CELL + CELL * 0.6);
      ctx.lineTo(c.x * CELL + CELL * 0.6, c.y * CELL + CELL * 0.25);
      ctx.stroke();
    });
    const h = s.head;
    sparkle(ctx, h.x * CELL + CELL * 0.85, h.y * CELL + CELL * 0.1, CELL * 0.3, '#ffffff');
    ctx.restore();
  }

  /** Geblendet: Sterne kreisen um den Kopf. */
  function drawDazed(s) {
    const t = performance.now() / 260;
    const h = s.head, cx = h.x * CELL + CELL / 2, cy = h.y * CELL + CELL / 2;
    for (let n = 0; n < 3; n++) {
      const a = t + (n * Math.PI * 2) / 3;
      sparkle(ctx, cx + Math.cos(a) * CELL * 0.7, cy + Math.sin(a) * CELL * 0.35 - CELL * 0.45, CELL * 0.2, '#ffe680');
    }
  }

  /**
   * Blendgranate: Wer geblendet ist, sieht erst nur Weiß, dann wird es langsam wieder klar.
   * Online sieht das nur der Geblendete selbst. Lokal teilen sich alle einen Bildschirm:
   * Dann wird alles weiß, nur wer nicht geblendet ist, sieht seine eigene Schlange.
   */
  function drawFlashOverlay() {
    if (!game.crazy || game.phase !== 'playing') return;
    const ms = game.online ? (game.snakes[game.online.slot]?.blindMs || 0)
      : Math.max(0, ...game.snakes.map((s) => (s.alive ? s.blindMs : 0)));
    if (ms <= 0) return;
    const a = Math.min(1, ms / (C.crazy.flashMs * 0.5));
    ctx.fillStyle = `rgba(255, 255, 248, ${0.97 * a})`;
    ctx.fillRect(0, 0, COLS * CELL, ROWS * CELL);
    if (!game.online) game.snakes.filter((s) => s.alive && s.blindMs <= 0).forEach(drawSnake);
  }

  /**
   * Rassel als Schwanzspitze (skin.rattle): Glieder werden zur Spitze hin schmaler,
   * jedes hat einen Querring, und die ganze Rassel zittert quer zur Laufrichtung.
   * fromEnd = 0 ist das letzte Glied.
   */
  function drawRattleSegment(g, skin, body, i, fromEnd, count, alive) {
    const c = body[i];
    const p = body[i - 1]; // Richtung zum Körper hin
    const ax = stepSign(p.x, c.x), ay = stepSign(p.y, c.y); // zeigt zur Spitze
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

  /**
   * Kobra-Nackenschild (skin.hood) auf dem Segment hinter dem Kopf: breiter als ein Feld,
   * mit Augenflecken und rotem Bogen. Lebende Schlangen spreizen es leicht im Atemtakt.
   */
  function drawHood(g, skin, body, alive) {
    const hd = skin.hood;
    const c = body[1], h = body[0];
    const fx = stepSign(c.x, h.x), fy = stepSign(c.y, h.y); // Richtung zum Kopf
    if (!fx && !fy) return;
    const px = -fy, py = fx; // quer zur Laufrichtung
    const flare = alive ? 1 + Math.sin(performance.now() / 400) * 0.05 : 1;
    const cx = c.x * CELL + CELL / 2 + fx * CELL * 0.1, cy = c.y * CELL + CELL / 2 + fy * CELL * 0.1;
    const across = CELL * 0.85 * flare, along = CELL * 0.5;
    const rot = Math.atan2(py, px);
    g.save();
    g.fillStyle = hd.color;
    g.strokeStyle = hd.rim;
    g.lineWidth = 1.5;
    g.beginPath(); g.ellipse(cx, cy, across, along, rot, 0, Math.PI * 2); g.fill(); g.stroke();
    const [yellow, red, black] = hd.face;
    // roter Bogen unter den Augenflecken, zum Schwanz hin gewölbt
    g.strokeStyle = red;
    g.lineWidth = 2.2;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx + px * across * 0.55, cy + py * across * 0.55);
    g.quadraticCurveTo(cx - fx * CELL * 0.55, cy - fy * CELL * 0.55,
      cx - px * across * 0.55, cy - py * across * 0.55);
    g.stroke();
    // Augenflecken: gelb mit schwarzem Kern
    for (const sign of [-1, 1]) {
      const ex = cx + px * across * 0.55 * sign + fx * CELL * 0.08;
      const ey = cy + py * across * 0.55 * sign + fy * CELL * 0.08;
      g.fillStyle = yellow;
      g.beginPath(); g.ellipse(ex, ey, CELL * 0.14, CELL * 0.1, rot, 0, Math.PI * 2); g.fill();
      g.fillStyle = black;
      g.beginPath(); g.arc(ex, ey, CELL * 0.05, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  /**
   * Ninja-Stirnband (skin.ninja): zwei Bänder hängen vom Knoten am Hinterkopf nach hinten
   * über den Körper und flattern, solange die Schlange lebt. Gezeichnet vor dem Kopf.
   */
  function drawNinjaRibbons(g, skin, body, alive) {
    const n = skin.ninja;
    const h = body[0], c = body[1];
    const bx = stepSign(h.x, c.x), by = stepSign(h.y, c.y); // vom Kopf nach hinten
    if (!bx && !by) return;
    const px = -by, py = bx;
    const t = performance.now();
    const kx = h.x * CELL + CELL / 2 + bx * CELL * 0.42, ky = h.y * CELL + CELL / 2 + by * CELL * 0.42;
    g.save();
    g.lineCap = 'round';
    g.strokeStyle = n.band;
    for (const [sign, len, ph] of [[1, 0.95, 0], [-1, 0.72, 1.7]]) {
      const wave = alive ? Math.sin(t / 110 + ph) : 0.4;
      const ex = kx + bx * CELL * len + px * CELL * (0.18 * sign + 0.12 * wave);
      const ey = ky + by * CELL * len + py * CELL * (0.18 * sign + 0.12 * wave);
      const mx = kx + bx * CELL * len * 0.5 + px * CELL * (0.05 * sign - 0.14 * wave);
      const my = ky + by * CELL * len * 0.5 + py * CELL * (0.05 * sign - 0.14 * wave);
      // zur Spitze hin schmaler: zwei Striche übereinander
      g.lineWidth = CELL * 0.17;
      g.beginPath(); g.moveTo(kx, ky); g.quadraticCurveTo(mx, my, (mx + ex) / 2, (my + ey) / 2); g.stroke();
      g.lineWidth = CELL * 0.11;
      g.beginPath(); g.moveTo(kx, ky); g.quadraticCurveTo(mx, my, ex, ey); g.stroke();
      // schräg abgeschnittenes Ende
      g.fillStyle = n.knot;
      g.beginPath(); g.arc(ex, ey, CELL * 0.055, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  /** Ninja-Kopf: Stirnband mit Knoten, Augenschlitz in der Maske, schmale Augen mit Brauen. */
  function drawNinjaHead(g, skin, h, d, alive) {
    const n = skin.ninja;
    const s = CELL - 2; // Kopf wie roundedCell mit inset 1
    g.save();
    g.translate(h.x * CELL + CELL / 2, h.y * CELL + CELL / 2);
    g.rotate(Math.atan2(d.y, d.x)); // ab hier: x = nach vorn, y = quer
    const rect = (x, y, w, hgt, r) => {
      g.beginPath();
      if (g.roundRect) g.roundRect(x, y, w, hgt, r); else g.rect(x, y, w, hgt);
      g.fill();
    };
    // Stoff-Falten der Maske am Hinterkopf
    g.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    g.lineWidth = 1;
    g.beginPath();
    for (const y of [-0.2, 0, 0.2]) { g.moveTo(-s * 0.48, y * CELL); g.lineTo(-s * 0.3, y * CELL * 0.8); }
    g.stroke();
    // Stirnband quer über den Kopf, mit Knoten am Hinterkopf
    g.fillStyle = n.band;
    rect(-CELL * 0.2, -s / 2, CELL * 0.17, s, 2);
    g.fillStyle = 'rgba(255, 255, 255, 0.18)'; // Glanzkante
    rect(-CELL * 0.2, -s / 2, CELL * 0.05, s, 1);
    g.fillStyle = n.knot;
    g.beginPath(); g.ellipse(-s / 2 + 1, 0, CELL * 0.1, CELL * 0.13, 0, 0, Math.PI * 2); g.fill();
    // Augenschlitz
    const slitX = CELL * 0.02, slitW = CELL * 0.27;
    g.fillStyle = n.skin;
    rect(slitX, -s * 0.42, slitW, s * 0.84, CELL * 0.1);
    // Augen: schmal, Pupille schaut nach vorn; blinzeln ab und zu
    const blink = alive && performance.now() % 3200 < 110;
    for (const sign of [-1, 1]) {
      const ey = sign * CELL * 0.2, ex = slitX + slitW * 0.55;
      if (blink) {
        g.strokeStyle = n.pupil; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(ex - CELL * 0.09, ey); g.lineTo(ex + CELL * 0.09, ey); g.stroke();
        continue;
      }
      g.fillStyle = skin.eye;
      g.beginPath(); g.ellipse(ex, ey, CELL * 0.1, CELL * 0.065, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = n.pupil;
      g.beginPath(); g.arc(ex + CELL * 0.035, ey, CELL * 0.04, 0, Math.PI * 2); g.fill();
      // Braue: schräg, zur Mitte hin nach vorn gezogen (grimmiger Blick)
      g.strokeStyle = n.brow; g.lineWidth = 1.6; g.lineCap = 'round';
      g.beginPath();
      g.moveTo(ex - CELL * 0.1, ey + sign * CELL * 0.11);
      g.lineTo(ex + CELL * 0.08, ey + sign * CELL * 0.01);
      g.stroke();
    }
    g.restore();
  }

  // ---------- Skins mit eigener Zeichnung (skin.style) ----------

  /**
   * Lage von Segment i: Mittelpunkt, Richtung nach vorn (f, zum Vorgänger bzw. Blickrichtung),
   * nach hinten (b, zum Nachfolger) und Achse a von hinten nach vorn (in Kurven diagonal).
   */
  function segFrame(body, i, d) {
    const c = body[i];
    let fx = d.x, fy = d.y;
    if (i > 0) {
      const sx = stepSign(c.x, body[i - 1].x), sy = stepSign(c.y, body[i - 1].y);
      if (sx || sy) { fx = sx; fy = sy; }
    }
    let bx = -fx, by = -fy;
    if (i < body.length - 1) {
      const nx = stepSign(c.x, body[i + 1].x), ny = stepSign(c.y, body[i + 1].y);
      if ((nx || ny) && !(nx === fx && ny === fy)) { bx = nx; by = ny; }
    }
    let ax = fx - bx, ay = fy - by;
    const l = Math.hypot(ax, ay) || 1;
    ax /= l; ay /= l;
    return {
      cx: c.x * CELL + CELL / 2, cy: c.y * CELL + CELL / 2,
      fx, fy, bx, by, ax, ay, px: -ay, py: ax, corner: fx !== -bx || fy !== -by,
      // Punkt: kf Felder nach vorn, kb nach hinten, kp quer
      at(kf, kb = 0, kp = 0) {
        return [this.cx + (fx * kf + bx * kb + this.px * kp) * CELL, this.cy + (fy * kf + by * kb + this.py * kp) * CELL];
      },
    };
  }

  /** Pseudo-Zufall 0..1, fest pro Zahl (z. B. Wagentyp pro Position im Zug). */
  const hash01 = (n) => (Math.imul(n + 0x9e37, 0x85ebca6b) >>> 8) % 1000 / 1000;

  const line = (g, [x1, y1], [x2, y2]) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
  const disc = (g, [x, y], r) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };

  /** Pfad durch ein Segment: hintere Kante -> Mitte -> vordere Kante (kb/kf = Länge der Hälften). */
  function segPath(g, fr, kb = 0.5, kf = 0.5) {
    g.beginPath();
    g.moveTo(...fr.at(0, kb));
    g.lineTo(fr.cx, fr.cy);
    g.lineTo(...fr.at(kf));
  }

  /** Regenwurm: rosa Schlauch mit Ringen, hellem Gürtel (Clitellum), zum Schwanz hin dünner, pulsiert. */
  function paintWorm(g, body, d, skin, alive) {
    const w = skin.worm, len = body.length, t = performance.now();
    const frames = body.map((_, i) => segFrame(body, i, d));
    const width = (i) => {
      const taper = Math.min(1, (len - i) / 3.5);
      const pulse = alive ? 1 + 0.07 * Math.sin(t / 140 - i * 0.9) : 1;
      return CELL * (i === 0 ? 0.52 : 0.6 * (0.55 + 0.45 * taper)) * pulse;
    };
    const saddle = (i) => len >= 6 && (i === 3 || i === 4);
    const ends = (i) => [i === len - 1 ? 0.22 : 0.5, i === 0 ? 0.2 : 0.5];
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const outline of [true, false]) {
      for (let i = len - 1; i >= 0; i--) {
        const extra = saddle(i) ? 2 : 0;
        g.strokeStyle = outline ? w.rim : saddle(i) ? w.saddle : w.body;
        g.lineWidth = width(i) + extra + (outline ? 2.5 : 0);
        segPath(g, frames[i], ...ends(i));
        g.stroke();
      }
    }
    // Ringe quer zur Achse
    g.strokeStyle = w.ring;
    g.lineWidth = 1;
    g.lineCap = 'butt';
    frames.forEach((fr, i) => {
      if (i === 0) return;
      const r = width(i) * 0.45;
      for (const k of fr.corner ? [0] : [-0.25, 0.25]) {
        const mx = fr.cx + fr.ax * k * CELL, my = fr.cy + fr.ay * k * CELL;
        line(g, [mx - fr.px * r, my - fr.py * r], [mx + fr.px * r, my + fr.py * r]);
      }
    });
    // feuchter Glanz entlang des Rückens
    g.strokeStyle = 'rgba(255, 225, 230, 0.35)';
    g.lineCap = 'round';
    frames.forEach((fr, i) => {
      const off = width(i) * 0.2;
      g.lineWidth = width(i) * 0.18;
      g.save();
      g.translate(fr.px * off, fr.py * off);
      segPath(g, fr, ...ends(i).map((k) => k * 0.8));
      g.stroke();
      g.restore();
    });
    // dunklere Kopfspitze
    g.fillStyle = w.tip;
    disc(g, frames[0].at(0.2), CELL * 0.11);
  }

  /** Ein krabbelnder Mensch von oben: Kopf nach vorn (am Hintern des Vordermanns), Hintern nach hinten. */
  function drawHuman(g, fr, i, skin, alive, lead) {
    const h = skin.human, u = CELL;
    const pick = (list, salt) => list[Math.floor(hash01(i * 7 + salt) * list.length)];
    const tone = pick(h.tones, 1), hair = pick(h.hair, 2), shirt = pick(h.shirts, 3), pants = pick(h.pants, 4);
    const swing = alive ? Math.sin(performance.now() / 110 + i * 1.4) * 0.08 : 0;
    const add = ([x, y], kf, kb, kp) => [x + (fr.fx * kf + fr.bx * kb + fr.px * kp) * u, y + (fr.fy * kf + fr.by * kb + fr.py * kp) * u];
    g.lineCap = 'round';
    // Beine: Oberschenkel nach außen-hinten, Unterschenkel liegt flach nach hinten
    g.strokeStyle = pants;
    g.lineWidth = u * 0.11;
    for (const s of [-1, 1]) {
      const hip = fr.at(0, 0.24, 0.08 * s);
      const knee = add(hip, 0, 0.1 - swing * s, 0.24 * s);
      const foot = add(knee, 0, 0.14, -0.04 * s);
      g.beginPath(); g.moveTo(...hip); g.lineTo(...knee); g.lineTo(...foot); g.stroke();
    }
    // Arme: nach vorn-außen, abwechselnd vor und zurück
    g.strokeStyle = tone;
    g.lineWidth = u * 0.085;
    for (const s of [-1, 1]) {
      const sh = fr.at(0.13, 0, 0.13 * s);
      const elbow = add(sh, 0.04 + swing * s, 0, 0.14 * s);
      const hand = add(elbow, 0.12 + swing * s, 0, 0.02 * s);
      g.beginPath(); g.moveTo(...sh); g.lineTo(...elbow); g.lineTo(...hand); g.stroke();
    }
    const rotA = Math.atan2(fr.ay, fr.ax), rotB = Math.atan2(fr.by, fr.bx);
    // Hintern
    g.fillStyle = pants;
    g.beginPath(); g.ellipse(...fr.at(0, 0.3), u * 0.14, u * 0.17, rotB, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    g.lineWidth = 1;
    line(g, fr.at(0, 0.2), fr.at(0, 0.44));
    // Oberkörper
    g.fillStyle = shirt;
    g.beginPath(); g.ellipse(...fr.at(0.05), u * 0.21, u * 0.17, rotA, 0, Math.PI * 2); g.fill();
    // Kopf mit Haaren am Hinterkopf
    const head = fr.at(0.38);
    g.fillStyle = tone;
    disc(g, head, u * 0.12);
    const rotF = Math.atan2(fr.fy, fr.fx);
    g.fillStyle = hair;
    g.beginPath(); g.arc(...head, u * 0.12, rotF + Math.PI * 0.55, rotF + Math.PI * 1.45); g.closePath(); g.fill();
    if (lead) {
      g.fillStyle = skin.eye;
      for (const s of [-1, 1]) disc(g, add(head, 0.06, 0, 0.055 * s), u * 0.025);
    }
  }

  /** Menschenkette: von hinten nach vorn zeichnen, damit der Hintern über dem Kopf des Hintermanns liegt. */
  function paintCentipede(g, body, d, skin, alive) {
    for (let i = body.length - 1; i >= 0; i--) drawHuman(g, segFrame(body, i, d), i, skin, alive, i === 0);
  }

  /** Wagen im lokalen Rahmen (x = nach vorn), Mittelpunkt 0/0. */
  function drawWagon(g, kind, L, W, i) {
    const u = CELL;
    switch (kind) {
      case 'passenger': {
        const colors = ['#2e6b4f', '#8e2f2f', '#2d4f8e'];
        g.fillStyle = colors[Math.floor((i - 1) / 3) % colors.length];
        rrect(g, -L / 2, -W / 2, L, W, 3); g.fill();
        g.fillStyle = '#f6e7a1'; // Fenster an beiden Seiten
        for (const s of [-1, 1]) for (const x of [-0.24, 0, 0.24]) g.fillRect(x * u - u * 0.06, s * (W / 2 - u * 0.06) - u * 0.035, u * 0.12, u * 0.07);
        g.fillStyle = '#b8bcc4'; // Dach
        rrect(g, -L / 2 + 2, -W * 0.24, L - 4, W * 0.48, 2); g.fill();
        g.fillStyle = 'rgba(0, 0, 0, 0.25)';
        g.fillRect(-u * 0.05, -W * 0.08, u * 0.1, W * 0.16); // Lüfter
        break;
      }
      case 'box': {
        g.fillStyle = '#8a4b2a';
        rrect(g, -L / 2, -W / 2, L, W, 2); g.fill();
        g.strokeStyle = 'rgba(0, 0, 0, 0.3)'; g.lineWidth = 1;
        for (let x = -L / 2 + u * 0.13; x < L / 2 - 1; x += u * 0.13) line(g, [x, -W / 2 + 1], [x, W / 2 - 1]);
        g.fillStyle = '#5a2f1a';
        g.fillRect(-L / 2 + 1, -u * 0.04, L - 2, u * 0.08); // Laufsteg
        break;
      }
      case 'coal': {
        g.fillStyle = '#4a4f57';
        rrect(g, -L / 2, -W / 2, L, W, 2); g.fill();
        g.fillStyle = '#1b1d21';
        g.fillRect(-L / 2 + 2, -W / 2 + 2, L - 4, W - 4);
        for (const [x, y, r] of [[-0.2, -0.08, 0.1], [0.02, 0.07, 0.11], [0.2, -0.06, 0.1], [-0.12, 0.12, 0.07], [0.12, 0.13, 0.06]]) {
          g.fillStyle = '#34373e'; disc(g, [x * u, y * u], r * u);
          g.fillStyle = 'rgba(255, 255, 255, 0.18)'; disc(g, [x * u - r * u * 0.3, y * u - r * u * 0.3], r * u * 0.3);
        }
        break;
      }
      case 'tank': {
        g.fillStyle = '#c9ced6';
        rrect(g, -L / 2, -W * 0.42, L, W * 0.84, W * 0.42); g.fill();
        g.fillStyle = 'rgba(255, 255, 255, 0.45)';
        g.fillRect(-L / 2 + 3, -W * 0.25, L - 6, W * 0.12); // Glanz
        g.strokeStyle = '#8b929c'; g.lineWidth = 1;
        for (const x of [-0.25, 0.25]) line(g, [x * u, -W * 0.42], [x * u, W * 0.42]);
        g.fillStyle = '#8b929c'; disc(g, [0, 0], u * 0.09);
        break;
      }
      case 'container': {
        g.fillStyle = '#3a3f47';
        rrect(g, -L / 2, -W / 2, L, W, 2); g.fill();
        g.fillStyle = hash01(i * 13) < 0.5 ? '#d9772b' : '#2f7fc1';
        g.fillRect(-L / 2 + 2, -W / 2 + 1, L - 4, W - 2);
        g.strokeStyle = 'rgba(0, 0, 0, 0.25)'; g.lineWidth = 1;
        for (const y of [-0.15, 0, 0.15]) line(g, [-L / 2 + 3, y * u], [L / 2 - 3, y * u]);
        break;
      }
    }
  }

  /** Lokomotive von oben: Kessel mit Schornstein vorn, Führerhaus hinten, roter Schienenräumer. */
  function drawLoco(g, fr, alive) {
    const u = CELL;
    g.save();
    g.translate(fr.cx, fr.cy);
    g.rotate(Math.atan2(fr.fy, fr.fx));
    g.fillStyle = '#b8322a'; // Schienenräumer
    g.beginPath(); g.moveTo(u * 0.38, -u * 0.32); g.lineTo(u * 0.52, 0); g.lineTo(u * 0.38, u * 0.32); g.closePath(); g.fill();
    g.fillStyle = '#22262e'; // Fahrgestell
    rrect(g, -u * 0.47, -u * 0.35, u * 0.88, u * 0.7, 3); g.fill();
    g.fillStyle = '#2b3a52'; // Kessel
    rrect(g, -u * 0.14, -u * 0.25, u * 0.56, u * 0.5, u * 0.12); g.fill();
    g.strokeStyle = '#c9a24a'; g.lineWidth = 1.2;
    for (const x of [0, 0.18]) line(g, [x * u, -u * 0.25], [x * u, u * 0.25]);
    g.fillStyle = '#c9a24a'; disc(g, [u * 0.09, 0], u * 0.065); // Dampfdom
    g.fillStyle = '#444'; disc(g, [u * 0.3, 0], u * 0.11); // Schornstein
    g.fillStyle = '#0d0d0f'; disc(g, [u * 0.3, 0], u * 0.07);
    g.fillStyle = alive ? '#ffe680' : '#7a7050'; disc(g, [u * 0.42, 0], u * 0.05); // Lampe
    g.fillStyle = '#b8322a'; // Führerhaus-Dach
    rrect(g, -u * 0.47, -u * 0.34, u * 0.32, u * 0.68, 2); g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.2)';
    g.fillRect(-u * 0.45, -u * 0.32, u * 0.28, u * 0.08);
    g.restore();
  }

  /** Zug: Lok vorn, dahinter Personen- und Güterwagen (in Gruppen gemischt), mit Kupplungen und Dampf. */
  function paintTrain(g, body, d, skin, alive) {
    const u = CELL;
    for (let i = body.length - 1; i >= 1; i--) {
      const fr = segFrame(body, i, d);
      g.strokeStyle = '#7a828f'; g.lineWidth = 2.5; g.lineCap = 'butt';
      line(g, fr.at(0.3), fr.at(0.5));
      if (i < body.length - 1) line(g, fr.at(0, 0.3), fr.at(0, 0.5));
      const freight = ['box', 'coal', 'tank', 'container'];
      const kind = hash01(Math.floor((i - 1) / 3)) < 0.45 ? 'passenger' : freight[Math.floor(hash01(i * 31) * freight.length)];
      g.save();
      g.translate(fr.cx, fr.cy);
      g.rotate(Math.atan2(fr.fy, fr.fx)); // in Kurven: kurzer Wagen in Fahrtrichtung
      drawWagon(g, kind, u * (fr.corner ? 0.64 : 0.8), u * 0.64, i);
      g.restore();
    }
    const fr = segFrame(body, 0, d);
    if (body.length > 1) {
      g.strokeStyle = '#7a828f'; g.lineWidth = 2.5;
      line(g, fr.at(0, 0.4), fr.at(0, 0.5));
    }
    drawLoco(g, fr, alive);
    if (!alive) return;
    // Dampfwölkchen ziehen vom Schornstein nach hinten
    const t = performance.now();
    for (let k = 0; k < 3; k++) {
      const p = (t / 700 + k / 3) % 1;
      const [x, y] = fr.at(0.3 - p * 0.9, 0, Math.sin(t / 300 + k * 2) * 0.1 * p);
      g.fillStyle = `rgba(215, 220, 228, ${0.55 * (1 - p)})`;
      disc(g, [x, y], u * (0.08 + 0.14 * p));
    }
  }

  /**
   * Maßband: Kopf = Rolle (zeigt die Länge im Fenster), jedes Segment eine Einheit mit Zahl.
   * Gezählt wird vom Haken am Schwanzende aus: Wächst die Schlange, kommt vorn an der Rolle
   * die nächste Zahl heraus.
   */
  function paintTape(g, body, d, skin, alive) {
    const u = CELL, len = body.length, wTape = u * 0.56;
    const frames = body.map((_, i) => segFrame(body, i, d));
    const ends = (i) => [i === len - 1 ? 0.3 : 0.5, 0.5];
    g.lineCap = 'butt';
    g.lineJoin = 'miter';
    for (const [color, extra] of [['#7a5a10', 2], ['#f2c94c', 0]]) {
      g.strokeStyle = color;
      g.lineWidth = wTape + extra;
      for (let i = len - 1; i >= 1; i--) { segPath(g, frames[i], ...ends(i)); g.stroke(); }
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let i = len - 1; i >= 1; i--) {
      const fr = frames[i], n = len - 1 - i + 1; // Einheit 1 am Haken
      g.strokeStyle = '#1a1a1a';
      // großer Strich an der vorderen Kante (Ende der Einheit)
      g.lineWidth = 1.2;
      const [ex, ey] = fr.at(0.5), hw = wTape / 2;
      const fpx = -fr.fy, fpy = fr.fx;
      line(g, [ex - fpx * hw, ey - fpy * hw], [ex + fpx * hw, ey + fpy * hw]);
      // kleine Striche bei 1/4 und 3/4 von einer Seite
      g.lineWidth = 1;
      for (const [k, dx, dy] of [[0.25, fr.fx, fr.fy], [-0.25, -fr.bx, -fr.by]]) {
        if (k < 0 && i === len - 1) continue;
        const mx = fr.cx + (k > 0 ? fr.fx : fr.bx) * Math.abs(k) * u, my = fr.cy + (k > 0 ? fr.fy : fr.by) * Math.abs(k) * u;
        const qx = -dy, qy = dx;
        line(g, [mx - qx * hw, my - qy * hw], [mx - qx * hw * 0.4, my - qy * hw * 0.4]);
      }
      const digits = String(n).length;
      g.fillStyle = n % 10 === 0 ? '#c0281e' : '#1a1a1a';
      g.font = `700 ${Math.round(u * (digits > 2 ? 0.3 : 0.38))}px system-ui, "Segoe UI", sans-serif`;
      g.fillText(String(n), fr.cx, fr.cy + 0.5);
    }
    // Haken am Schwanzende
    if (len > 1) {
      const fr = frames[len - 1];
      const [hx, hy] = fr.at(0, 0.32);
      const qx = -fr.by, qy = fr.bx, hl = u * 0.4;
      g.lineCap = 'round';
      g.strokeStyle = '#6b7280'; g.lineWidth = u * 0.17;
      line(g, [hx - qx * hl, hy - qy * hl], [hx + qx * hl, hy + qy * hl]);
      g.strokeStyle = '#c3c9d2'; g.lineWidth = u * 0.1;
      line(g, [hx - qx * hl, hy - qy * hl], [hx + qx * hl, hy + qy * hl]);
      g.fillStyle = '#6b7280'; disc(g, fr.at(0, 0.18), u * 0.04); // Niete
    }
    // Rolle mit Fenster, das die Länge zeigt
    const fr = frames[0];
    g.fillStyle = '#2e3440';
    roundedCell(g, body[0].x, body[0].y, 1, 6);
    g.fillStyle = skin.head;
    disc(g, [fr.cx, fr.cy], u * 0.4);
    g.save(); // Feststellknopf vorn
    g.translate(...fr.at(0.42));
    g.rotate(Math.atan2(fr.fy, fr.fx));
    g.fillStyle = '#d8344a';
    rrect(g, -u * 0.06, -u * 0.15, u * 0.12, u * 0.3, 2); g.fill();
    g.restore();
    g.fillStyle = '#1d232c';
    disc(g, [fr.cx, fr.cy], u * 0.27);
    g.fillStyle = alive ? '#ffe680' : '#9aa6b8';
    const digits = String(len).length;
    g.font = `700 ${Math.round(u * (digits > 2 ? 0.26 : 0.34))}px system-ui, "Segoe UI", sans-serif`;
    g.fillText(String(len), fr.cx, fr.cy + 0.5);
  }

  const STYLE_PAINTERS = { worm: paintWorm, centipede: paintCentipede, train: paintTrain, tape: paintTape };

  /** Zeichnet eine Schlange in einen beliebigen Kontext (Spielfeld oder Menü-Vorschau). */
  function paintSnake(g, body, d, skin, alive, phase = 0) {
    g.save();
    if (!alive) g.globalAlpha = 0.4;
    if (skin.style) {
      STYLE_PAINTERS[skin.style](g, body, d, skin, alive);
      g.restore();
      return;
    }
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
      if (i === 1 && skin.hood) drawHood(g, skin, body, alive);
      if (i === 1 && skin.ninja) drawNinjaRibbons(g, skin, body, alive);
    }
    const h = body[0];
    if (skin.viper) {
      drawViperHead(g, skin, h, d, alive);
    } else if (skin.ninja) {
      drawNinjaHead(g, skin, h, d, alive);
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

  /** Bläulicher Schein, solange der Speedboost läuft (flackert kurz vor dem Ende). */
  function drawBoostGlow(s) {
    if (s.boostMs < 600 && Math.floor(performance.now() / 100) % 2) return;
    ctx.save();
    ctx.fillStyle = C.colors.boostFoodGlow;
    ctx.shadowColor = C.colors.boostFood;
    ctx.shadowBlur = 10;
    s.body.forEach((c, i) => roundedCell(ctx, c.x, c.y, i === 0 ? -2 : 0, 7));
    ctx.restore();
  }

  function drawSnake(s) {
    if (s.eaten) return; // vom Gegner gefressen
    if (s.powered && s.alive) drawPowerGlow(s);
    if (s.boostMs > 0 && s.alive) drawBoostGlow(s);
    if (s.shieldMs > 0 && s.alive) drawShield(s);
    paintSnake(ctx, s.body, s.dir, s.skin, s.alive, s.steps);
    if (s.alive && s.frozenMs > 0) drawFrozen(s);
    if (s.alive && s.blindMs > 0) drawDazed(s);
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
    const k = ROWS / C.maps.normal.rows; // große Map: Schrift mitwachsen lassen
    size *= k;
    ctx.fillStyle = 'rgba(8, 11, 17, 0.6)';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.font = `700 ${size}px system-ui, "Segoe UI", sans-serif`;
    ctx.fillText(main, w / 2, h / 2 - (sub ? 14 * k : 0));
    if (sub) {
      ctx.fillStyle = '#9aa6b8';
      ctx.font = `500 ${17 * k}px system-ui, "Segoe UI", sans-serif`;
      ctx.fillText(sub, w / 2, h / 2 + size / 2 + 8 * k);
    }
  }

  function drawPhaseText(phase) {
    if (phase === 'countdown') {
      const n = Math.max(1, Math.ceil(game.timer / C.timing.countdownStepMs));
      let sub = game.mode >= 2 ? `Runde ${game.round}` : 'Mach dich bereit';
      if (game.online) sub += ` · Deine Schlange startet ${game.map.starts[game.online.slot].where}`;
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
    game.bombs.forEach(drawArmedBomb);
    game.foods.forEach(drawFood);
    game.snakes.forEach(drawSnake);
    game.blasts.forEach(drawBlast);
    drawFlashOverlay();
    if (game.phase === 'menu') drawPreviews(); // Regenbogen läuft auch in der Vorschau

    if (game.phase === 'paused') {
      const back = game.online ? 'Spiel verlassen' : 'Menü';
      const sub = isTouch ? `▶ Weiter oder ${back} unten`
        : `${keyLabel(C.keys.system.pause[0])} = weiter · ${keyLabel(C.keys.system.back[0])} = ${back}`;
      centerText('Pause', sub, '#ffffff', 48);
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
    updateTouchUi();
    render();
    requestAnimationFrame(frame);
  }

  // ---------- Menü-Inhalt aus der Konfiguration ----------
  function renderKeys(el, binding) {
    el.innerHTML = ['up', 'left', 'down', 'right']
      .map((d) => `<kbd class="${d}">${keyLabel(binding[d][0])}</kbd>`).join('');
  }
  PLAYER_KEYS.forEach((binding, i) => renderKeys($(`keys-p${i + 1}`), binding));
  function renderMenuHint() {
    const s = C.keys.system;
    const controls = isTouch
      ? 'Wischen zum Lenken (zu zweit steuert jede Bildschirmhälfte eine Schlange), Steuerkreuz im Spiel zuschaltbar' +
        ' &nbsp;·&nbsp; Namen antippen zum Ändern<br>'
      : `${kbd(s.online)} Online &nbsp;·&nbsp; ${kbd(s.pause)} Pause &nbsp;·&nbsp; ${kbd(s.back)} Menü &nbsp;·&nbsp; ${kbd(s.fullscreen)} Vollbild &nbsp;·&nbsp; ${kbd(s.mute)} Ton` +
        ' &nbsp;·&nbsp; Namen anklicken zum Ändern<br>';
    ui.menuHint.innerHTML = controls +
      `Best of ${C.versus.roundsToWin * 2 - 1}: Wer zuerst ${C.versus.roundsToWin} Runden gewinnt, holt das Match.<br>` +
      `⚡ ${C.versus.devourStreak} Futter in Folge (ohne dass ein anderer eins frisst): Du darfst andere fressen.<br>` +
      'Kopf an Kopf frisst die längere Schlange die kürzere. ' +
      `Blaues Futter mit Blitz macht dich ${C.boost.durationMs / 1000} Sekunden doppelt so schnell.<br>` +
      `${isTouch ? '' : `${kbd(s.wrap)} `}Modus „Ohne Wände“: Am Rand kommst du auf der anderen Seite wieder heraus.<br>` +
      `${isTouch ? '' : `${kbd(s.crazy)} `}Crazymodus: ${Math.round(C.crazy.itemChance * 100)} % des Futters sind Gegenstände – ⚡ Speed, ` +
      '💥 Blendgranate, 💣 Bombe (trennt Körperteile ab), ❄️ Eis (friert die anderen ein), 🛡️ Schild.<br>' +
      'Online mit 2–4 Spielern, ab 3 auf der doppelt so großen Map: Wer als Letzter übrig ist, gewinnt die Runde.' +
      (C.singlePlayer.allowArrowKeys && !isTouch ? '<br>Im Einzelspieler gehen WASD und Pfeiltasten.' : '');
  }
  setTouch(isTouch);

  setMap('normal');
  new ResizeObserver(() => { setupCanvas(); setupPreviews(); }).observe(canvas);
  setupPreviews();
  showMenu();
  requestAnimationFrame(frame);

  // Für Tests in der Konsole
  window.__snakeGame = { game, step, startMatch, showMenu, highscoreLists, stats, skins, checkUnlocks };
})();
