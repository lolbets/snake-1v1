/*
 * Zentrale Konfiguration: Spielfeld, Tempo, Farben und Tastenbelegung.
 * Tasten werden als KeyboardEvent.code angegeben (physische Taste, unabhängig
 * vom Tastaturlayout). Pro Aktion sind mehrere Tasten erlaubt.
 */
window.CONFIG = {
  grid: {
    cellSize: 22,  // Pixel pro Feld (wird per CSS skaliert)
  },

  /*
   * Spielfelder. Ungerade Maße + Startpositionen mit gleichem Abstand zur Mitte
   * => faire Wege zum ersten Futter (liegt exakt in der Mitte).
   * starts: Startposition pro Spieler (Index = Spieler), food: so viele Futter liegen gleichzeitig.
   */
  maps: {
    normal: {
      cols: 31, rows: 21, food: 1,
      starts: [
        { x: 6, y: 7, dir: 'right', length: 3, where: 'links' },
        { x: 24, y: 13, dir: 'left', length: 3, where: 'rechts' },
      ],
    },
    // doppelte Breite und Höhe für 3 und 4 Spieler (online)
    large: {
      cols: 61, rows: 41, food: 3,
      starts: [
        // Windrad: jede Schlange hat ihre eigene Bahn, alle 28 Felder von der Mitte entfernt
        { x: 14, y: 8, dir: 'right', length: 3, where: 'oben links' },
        { x: 46, y: 32, dir: 'left', length: 3, where: 'unten rechts' },
        { x: 46, y: 8, dir: 'down', length: 3, where: 'oben rechts' },
        { x: 14, y: 32, dir: 'up', length: 3, where: 'unten links' },
      ],
    },
  },
  // Welche Map bei wie vielen Spielern (3 und 4 gibt es nur online)
  mapForPlayers: { 1: 'normal', 2: 'normal', 3: 'large', 4: 'large' },

  timing: {
    tickMs: 110,           // Zeit pro Spielschritt
    countdownSteps: 3,     // 3-2-1
    countdownStepMs: 800,
    roundResultMs: 2200,   // wie lange "Spieler X gewinnt die Runde!" sichtbar ist
  },

  // Maximale Anzahl gepufferter Richtungswechsel pro Spieler (einer wird pro Tick verbraucht)
  inputBufferSize: 2,

  keys: {
    player1: {
      up: ['KeyW'],
      down: ['KeyS'],
      left: ['KeyA'],
      right: ['KeyD'],
    },
    player2: {
      up: ['ArrowUp'],
      down: ['ArrowDown'],
      left: ['ArrowLeft'],
      right: ['ArrowRight'],
    },
    system: {
      onePlayer: ['Digit1', 'Numpad1'],
      twoPlayer: ['Digit2', 'Numpad2'],
      stats: ['Digit3', 'Numpad3'],  // Bestenliste & Statistik
      online: ['Digit4', 'Numpad4'], // Online mit 2–4 Spielern (PeerJS)
      wrap: ['Digit5', 'Numpad5'],   // Modus umschalten: Klassisch / Ohne Wände
      crazy: ['Digit6', 'Numpad6'],  // Crazymodus an/aus (Gegenstände statt Futter)
      pause: ['KeyP'],
      confirm: ['Space'],   // neues Match / neues Spiel
      back: ['Escape'],     // zurück zum Menü
      fullscreen: ['KeyF'], // Vollbild an/aus
      mute: ['KeyM'],       // Ton an/aus
    },
    // Menüs: Auswahl bewegen (Enter bestätigt, Esc geht zurück)
    menuPrev: ['ArrowUp', 'ArrowLeft'],
    menuNext: ['ArrowDown', 'ArrowRight'],
    // Diese Tasten scrollen sonst die Seite
    preventDefault: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'],
  },

  singlePlayer: {
    allowArrowKeys: true, // im Einzelspieler steuern WASD und Pfeiltasten dieselbe Schlange
    start: { x: 6, y: 10, dir: 'right', length: 3 },
  },

  versus: {
    roundsToWin: 3,          // Best-of-5
    firstFoodCentered: true, // erstes Futter jeder Runde exakt in der Mitte (fair)
    // Fresser-Fähigkeit: Wer so viele Futter in Folge frisst, ohne dass der Gegner dazwischen
    // eines bekommt, darf in den Gegner hineinfahren und ihn fressen (gewinnt die Runde).
    // Die Fähigkeit bleibt, bis der Gegner wieder ein Futter frisst.
    // Bei 3–4 Spielern verliert man die Fähigkeit, sobald irgendein anderer ein Futter frisst.
    devourStreak: 3,
  },

  // Speed-Futter: Ein Teil des Futters macht die Schlange kurz doppelt so schnell
  boost: {
    chance: 0.2,      // Anteil des Futters, das einen Speedboost gibt
    durationMs: 3000, // so lange hält der Boost
  },

  /*
   * Crazymodus: Neben normalem Futter liegen Gegenstände mit Spezialfähigkeit auf dem Feld.
   * Sie zählen wie Futter (Punkt + ein Feld länger) und lösen zusätzlich ihren Effekt aus.
   * itemChance: Anteil der Gegenstände, der Rest ist normales Futter.
   * weight: wie oft der Gegenstand im Vergleich zu den anderen erscheint.
   * Im Einzelspieler gibt es keine Gegner: Dort erscheinen nur die Gegenstände aus solo.
   */
  crazy: {
    itemChance: 0.2,
    items: {
      speed:  { weight: 1, name: 'Speed' },        // doppelt so schnell
      flash:  { weight: 1, name: 'Blendgranate' }, // alle anderen sehen kurz nichts
      bomb:   { weight: 1, name: 'Bombe' },        // wird abgelegt und explodiert nach fuseMs
      ice:    { weight: 1, name: 'Eis' },          // alle anderen frieren ein
      shield: { weight: 1, name: 'Schild' },       // unverwundbar, fährt durch alles hindurch
    },
    solo: ['speed', 'bomb', 'shield'],
    speedMs: 3000,
    flashMs: 3000,   // so lange sind die anderen geblendet (erste Hälfte komplett weiß)
    bombFuseMs: 3000,
    bombRadius: 2,   // Felder; Körperteile im Radius werden abgetrennt, Kopf im Radius = raus
    iceMs: 2000,
    shieldMs: 5000,
  },

  players: [
    {
      name: 'Spieler 1',
      skin: 'mint',   // Standard-Skin
      colors: { head: '#7cf29a', body: '#2fa552', eye: '#0b2a14' },
    },
    {
      name: 'Spieler 2',
      skin: 'ocean',
      colors: { head: '#8cc2ff', body: '#2f6fd8', eye: '#0a1d3d' },
    },

  ],

  /*
   * Skins: body ist eine Liste von Farben, die Segment für Segment durchlaufen wird
   * (eine Farbe = einfarbig, [a, a, b] = Bänder). body: 'rainbow' = Farbverlauf.
   * Das Muster ist am Spielfeld verankert: Ein Feld behält seine Farbe, solange die
   * Schlange darüberläuft (kein Flackern). Benachbarte Körperfarben deshalb nur
   * leicht unterschiedlich wählen; Kontrast gehört in die kleinen Akzente.
   * accent: kleines Detail auf den Körpersegmenten (nicht auf dem Kopf)
   *   type:  dot (Punkt) | diamond (Raute) | bar (Querstreifen) | shine (Glanzpunkt)
   *   color: Farbe oder Liste von Farben (wechseln von Akzent zu Akzent)
   *   every: nur auf jedem n-ten Segment (Standard 1)
   *   size:  Größe relativ zur Feldgröße (optional), rim: Randfarbe (nur diamond)
   * unlock: { type, min, text } -> erst freigeschaltet, wenn der Wert erreicht ist.
   *   type: highscore (Einzelspieler-Bestwert), streak (längste 1v1-Siegesserie),
   *         longestSnake (längste Schlange im 1v1), matches (1v1-Matches insgesamt)
   * Freigeschaltete Skins bleiben es, auch wenn Bestenliste/Statistik zurückgesetzt werden.
   * owner: 'Name' -> nur wählbar, wenn der Spielername so lautet (Groß-/Kleinschreibung egal).
   * tail: Farben der letzten Segmente (z. B. Rassel), vom Schwanzende aus gezählt.
   * viper: Kopf mit Schlitzpupillen, Kopfzeichnung und züngelnder Zunge.
   * hood: Kobra-Nackenschild hinter dem Kopf (color, rim, face = [gelb, rot, schwarz] Muster).
   * rattle: die tail-Segmente werden als zitternde Rassel gezeichnet (ring = Farbe der Querringe).
   * ui: Spielerfarbe für HUD, Namen und Lobby (Standard: head), z. B. wenn der Kopf sehr dunkel ist.
   * ninja: Kopf mit Maske (Augenschlitz in skin-Farbe, schmale Augen mit Brauen), Stirnband
   *        (band) mit Knoten (knot) und zwei im Wind flatternden Bändern.
   *        accent type shuriken: Wurfstern mit Loch in der Mitte (Akzent-Typ für alle Skins).
   * style: die ganze Schlange wird eigen gezeichnet (accent, tail usw. gelten dann nicht):
   *   worm (Regenwurm), centipede (Menschenkette), train (Lok + Wagen), tape (Maßband mit Zahlen).
   */
  skins: [
    { id: 'mint',    name: 'Minze',      head: '#7cf29a', body: ['#2fa552', '#2fa552', '#34ad58', '#34ad58'], eye: '#0b2a14',
      accent: { type: 'dot', color: '#5fd37f', every: 2, size: 0.11 } },
    { id: 'ocean',   name: 'Ozean',      head: '#8cc2ff', body: ['#2f6fd8', '#2f6fd8', '#3577df', '#3577df'], eye: '#0a1d3d',
      accent: { type: 'shine', color: 'rgba(200, 228, 255, 0.55)' } },
    { id: 'lava',    name: 'Lava',       head: '#ffb36b', body: ['#e0532f', '#d84b2a'], eye: '#3a1206',
      accent: { type: 'dot', color: ['#ffb36b', '#ff8a4a'], every: 3, size: 0.14 } },
    { id: 'violet',  name: 'Violett',    head: '#d9b0ff', body: ['#8a4fd8', '#9358df'], eye: '#22103d',
      accent: { type: 'diamond', color: '#b987f5', every: 2, size: 0.2 } },
    { id: 'coral',   name: 'Koralle',    head: '#ff8a7a', body: ['#e0473d'], eye: '#2a0806',
      accent: { type: 'bar', color: ['#f2d84a', '#2e2e3a'], every: 2, size: 0.16 } },
    { id: 'tiger',   name: 'Tiger',      head: '#ffc266', body: ['#f0922e', '#ec8c2a'], eye: '#2a1a10',
      accent: { type: 'bar', color: '#3a2414', every: 2, size: 0.18 },
      unlock: { type: 'longestSnake', min: 20, text: 'Schlange mit Länge 20 im 1v1' } },
    { id: 'night',   name: 'Nacht',      head: '#c8d0ff', body: ['#3a4166', '#3e466d'], eye: '#11142a',
      accent: { type: 'dot', color: ['#e6eaff', '#aab4ff'], every: 3, size: 0.07 },
      unlock: { type: 'matches', min: 10, text: '10 gespielte 1v1-Matches' } },
    { id: 'gold',    name: 'Gold',       head: '#ffe58a', body: ['#e6b422', '#dfac1f'], eye: '#3a2a00',
      accent: { type: 'shine', color: 'rgba(255, 246, 200, 0.75)' },
      unlock: { type: 'highscore', min: 30, text: '30 Punkte im Einzelspieler' } },
    { id: 'rainbow', name: 'Regenbogen', head: '#ffffff', body: 'rainbow', eye: '#222222',
      accent: { type: 'shine', color: 'rgba(255, 255, 255, 0.45)' },
      unlock: { type: 'streak', min: 3, text: 'Siegesserie von 3 im 1v1' } },
    { id: 'rattlesnake', name: 'Klapperschlange', head: '#c9a46a', body: ['#8a6a3f', '#836439'],
      tail: ['#e6d3a3', '#d6be8a', '#cdb27a', '#c4a86e'], eye: '#1a0f05',
      accent: { type: 'diamond', color: '#4a3219', rim: '#d8c08a', every: 2, size: 0.27 },
      viper: { iris: '#e8c547', mark: '#4a3219', tongue: '#d83a4a' }, // Kopf-Akzente
      rattle: { ring: '#8a6f45' },                                     // zitternde Rassel
      owner: 'Luki' },
    { id: 'cobra', name: 'Purpurkobra', head: '#a77ad6', body: ['#7b4fb0', '#7b4fb0', '#8056b6', '#8056b6'],
      tail: ['#e8c74a', '#d9b43c'], eye: '#1a0b26',
      accent: { type: 'bar', color: '#e8c74a', every: 3, size: 0.14 },
      viper: { iris: '#f2d54a', mark: '#4a2a6e', tongue: '#d83a4a' },
      hood: { color: '#8a5cc2', rim: '#4a2a6e', face: ['#f2d54a', '#d8344a', '#1a0b26'] }, // Nackenschild
    },
    { id: 'ninja', name: 'Ninja', head: '#3a3f4e', body: ['#353a48', '#353a48', '#3a3f4e', '#3a3f4e'],
      eye: '#f2f2f2', ui: '#e8424f',
      accent: { type: 'shuriken', color: ['#c3cad6', '#9aa3b2'], rim: '#4a5160', every: 3, size: 0.27 },
      ninja: { band: '#d8344a', knot: '#a8202f', skin: '#e3bf94', pupil: '#14161c', brow: '#14161c' },
    },
    // style: eigene Zeichnung der ganzen Schlange (body = Farbe für Trümmer bei Explosionen)
    { id: 'worm', name: 'Regenwurm', style: 'worm', head: '#e0959b', body: ['#d27d85'], eye: '#5a2a30',
      worm: { body: '#d27d85', rim: '#8e4a52', ring: 'rgba(110, 40, 50, 0.45)', saddle: '#e79a7c', tip: '#b85f68' } },
    { id: 'centipede', name: 'Human Centipede', style: 'centipede', head: '#f1c9a5', body: ['#4f7cc4'], eye: '#2a1c12',
      human: {
        tones: ['#f1c9a5', '#d9a477', '#a8714a', '#e8b88f', '#7a4e30'],
        hair: ['#2a1c12', '#5a3a1e', '#1a1a1a', '#c99a4a', '#8a3a1e'],
        shirts: ['#4f7cc4', '#c45a4f', '#d9b24a', '#5fa86b', '#9b6bc4', '#e0e4ea'],
        pants: ['#4a6a9a', '#7a5a3a', '#6b7280', '#5a7a5a'],
      } },
    { id: 'train', name: 'Zug', style: 'train', head: '#c0392b', body: ['#8a4b2a'], eye: '#111111' },
    { id: 'tape', name: 'Maßband', style: 'tape', head: '#f2b705', body: ['#f2c94c'], eye: '#222222' },
  ],

  colors: {
    boardA: '#141a24',
    boardB: '#171e29',
    food: '#ff5d5d',
    foodGlow: 'rgba(255, 93, 93, 0.35)',
    boostFood: '#5de0ff',
    boostFoodGlow: 'rgba(93, 224, 255, 0.4)',
    portal: 'rgba(120, 200, 255, 0.55)', // Rand im Modus ohne Wände
    shield: '#7dffb2',
    ice: '#bfeaff',
  },
};
