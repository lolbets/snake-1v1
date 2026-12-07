/*
 * Soundeffekte, komplett per Web Audio API synthetisiert (keine Audiodateien nötig).
 * Browser erlauben Audio erst nach einer Nutzeraktion: Der AudioContext wird beim
 * ersten Tastendruck / Klick gestartet. Stumm-Schaltung wird in localStorage gemerkt.
 */
const Sound = (() => {
  const STORAGE_KEY = 'snake_sound';
  const MASTER_VOLUME = 0.35;

  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;
  try { muted = JSON.parse(localStorage.getItem(STORAGE_KEY))?.muted === true; } catch { /* egal */ }

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_VOLUME;
    master.connect(ctx.destination);
    // 1 s weißes Rauschen für Crash-Geräusche
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return ctx;
  }

  // Erste Nutzeraktion schaltet Audio frei
  const unlock = () => ensureContext();
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('pointerdown', unlock, true);

  const ready = () => !muted && ensureContext() && ctx.state === 'running';

  /**
   * Ein Ton mit kurzer Hüllkurve.
   * @param {number} freq  Startfrequenz in Hz
   * @param {object} o  { dur, type, vol, to (Zielfrequenz), delay, attack }
   */
  function tone(freq, { dur = 0.12, type = 'square', vol = 0.5, to = null, delay = 0, attack = 0.005 } = {}) {
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  function noise({ dur = 0.3, vol = 0.6, from = 3000, to = 200, delay = 0 } = {}) {
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  /** Tonfolge: notes = [[freq, dauer], ...] */
  function melody(notes, { type = 'square', vol = 0.35, gap = 0 } = {}) {
    let d = 0;
    for (const [f, dur] of notes) {
      if (f) tone(f, { dur: dur * 0.95, type, vol, delay: d });
      d += dur + gap;
    }
  }

  // Noten (Hz)
  const N = {
    C4: 261.6, E4: 329.6, G4: 392.0, A4: 440.0,
    C5: 523.3, D5: 587.3, E5: 659.3, F5: 698.5, G5: 784.0, A5: 880.0, B5: 987.8,
    C6: 1046.5, E6: 1318.5, G6: 1568.0,
  };

  const sfx = {
    /** Futter gefressen. Jeder Spieler (0–3) klingt leicht anders, length hebt die Tonhöhe. */
    eat(player = 0, length = 3) {
      const base = ([520, 660, 590, 740][player] ?? 520) * Math.min(1.6, 1 + (length - 3) * 0.015);
      tone(base, { dur: 0.07, type: 'square', vol: 0.3, to: base * 1.5 });
      tone(base * 1.5, { dur: 0.06, type: 'triangle', vol: 0.25, delay: 0.05 });
    },
    crash() {
      noise({ dur: 0.35, vol: 0.55, from: 2500, to: 150 });
      tone(180, { dur: 0.3, type: 'sawtooth', vol: 0.3, to: 50 });
    },
    countdown() { tone(N.A4, { dur: 0.12, type: 'square', vol: 0.3 }); },
    go() { tone(N.A5, { dur: 0.25, type: 'square', vol: 0.35 }); },
    roundWin() {
      melody([[N.C5, 0.09], [N.E5, 0.09], [N.G5, 0.18]], { vol: 0.3 });
    },
    draw() {
      melody([[N.E5, 0.12], [N.C5, 0.2]], { type: 'triangle', vol: 0.4 });
    },
    matchWin() {
      melody([
        [N.C5, 0.1], [N.E5, 0.1], [N.G5, 0.1], [N.C6, 0.22], [0, 0.06],
        [N.G5, 0.1], [N.C6, 0.4],
      ], { vol: 0.3 });
      melody([
        [N.C4, 0.3], [N.G4, 0.28], [0, 0.06], [N.E4, 0.1], [N.C5, 0.4],
      ], { type: 'triangle', vol: 0.35 });
    },
    gameOver() {
      melody([[N.G4, 0.18], [N.E4, 0.18], [N.C4, 0.4]], { type: 'triangle', vol: 0.45 });
    },
    boardFull() { this.matchWin(); },
    record() {
      melody([[N.E6, 0.06], [N.G6, 0.06], [N.E6, 0.06], [N.G6, 0.14]], { type: 'square', vol: 0.2 });
    },
    unlock() {
      melody([[N.G5, 0.08], [N.B5, 0.08], [N.D5 * 2, 0.08], [N.G6, 0.3]], { type: 'triangle', vol: 0.4, gap: 0.02 });
    },
    /** Fresser-Fähigkeit bekommen */
    power() {
      melody([[N.C5, 0.06], [N.G5, 0.06], [N.C6, 0.06], [N.G6, 0.16]], { type: 'sawtooth', vol: 0.22 });
    },
    /** Gegner gefressen */
    devour() {
      tone(140, { dur: 0.35, type: 'sawtooth', vol: 0.4, to: 520 });
      noise({ dur: 0.25, vol: 0.35, from: 1200, to: 300, delay: 0.05 });
      melody([[0, 0.18], [N.G5, 0.08], [N.C6, 0.2]], { vol: 0.28 });
    },
    // Crazymodus
    itemSpeed() { tone(400, { dur: 0.22, type: 'sawtooth', vol: 0.22, to: 1400 }); },
    itemShield() {
      melody([[N.C5, 0.07], [N.E5, 0.07], [N.G5, 0.07], [N.C6, 0.2]], { type: 'triangle', vol: 0.35 });
    },
    itemBomb() {
      tone(N.A5, { dur: 0.05, vol: 0.2 });
      tone(N.A5, { dur: 0.05, vol: 0.2, delay: 0.12 });
      noise({ dur: 0.4, vol: 0.18, from: 6000, to: 3000, delay: 0.05 }); // Zündschnur zischt
    },
    itemFlash() {
      noise({ dur: 0.15, vol: 0.7, from: 9000, to: 4000 });
      tone(3200, { dur: 0.9, type: 'sine', vol: 0.12, attack: 0.01 }); // Piepen im Ohr
    },
    itemIce() {
      melody([[N.G6, 0.05], [N.E6, 0.05], [N.C6, 0.05], [N.G5, 0.12]], { type: 'triangle', vol: 0.3 });
      noise({ dur: 0.2, vol: 0.2, from: 8000, to: 5000 });
    },
    explosion() {
      noise({ dur: 0.7, vol: 0.8, from: 1800, to: 60 });
      tone(120, { dur: 0.5, type: 'sawtooth', vol: 0.4, to: 30 });
    },
    pause() { tone(N.E5, { dur: 0.08, vol: 0.25 }); tone(N.C5, { dur: 0.1, vol: 0.25, delay: 0.08 }); },
    resume() { tone(N.C5, { dur: 0.08, vol: 0.25 }); tone(N.E5, { dur: 0.1, vol: 0.25, delay: 0.08 }); },
    move() { tone(880, { dur: 0.035, type: 'square', vol: 0.12 }); },
    select() { tone(N.C5, { dur: 0.05, vol: 0.2 }); tone(N.G5, { dur: 0.08, vol: 0.2, delay: 0.05 }); },
    back() { tone(N.G4, { dur: 0.05, vol: 0.2 }); tone(N.C4, { dur: 0.08, vol: 0.2, delay: 0.05 }); },
  };

  /** Sound abspielen, z. B. Sound.play('eat', 0, 5). Fehler im Audio dürfen das Spiel nie stören. */
  function play(name, ...args) {
    if (!sfx[name] || !ready()) return;
    try { sfx[name](...args); } catch { /* ignorieren */ }
  }

  function setMuted(value) {
    muted = !!value;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, muted })); } catch { /* voll/gesperrt */ }
    if (master) master.gain.setValueAtTime(muted ? 0 : MASTER_VOLUME, ctx.currentTime);
    if (!muted) play('select');
  }

  return {
    play,
    get muted() { return muted; },
    setMuted,
    toggle() { setMuted(!muted); return muted; },
  };
})();

window.Sound = Sound;
