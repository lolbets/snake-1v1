/*
 * Speicherlogik: Bestenliste (Einzelspieler) und 1v1-Statistik in localStorage.
 * Jeder Datensatz wird als JSON mit Versionsnummer gespeichert. Ist localStorage
 * leer, beschädigt oder nicht verfügbar, wird mit Standardwerten gestartet.
 */
(() => {
  'use strict';

  /** Allgemeiner Speicher für einen localStorage-Schlüssel mit Version. */
  class VersionedStore {
    /**
     * @param {string} key
     * @param {number} version     aktuelle Formatversion
     * @param {() => object} createDefault
     * @param {(raw: object) => object|null} normalize  prüft/repariert geladene Daten; null = unbrauchbar
     * @param {Record<number, (old: object) => object>} migrations  alte Version -> nächste Version
     */
    constructor({ key, version, createDefault, normalize, migrations = {} }) {
      this.key = key;
      this.version = version;
      this.createDefault = createDefault;
      this.normalize = normalize;
      this.migrations = migrations;
    }

    load() {
      try {
        const raw = localStorage.getItem(this.key);
        if (!raw) return this.createDefault();
        let data = JSON.parse(raw);
        if (!data || typeof data !== 'object') return this.createDefault();
        // Ältere Formate Schritt für Schritt hochziehen
        while (typeof data.version === 'number' && data.version < this.version && this.migrations[data.version]) {
          data = { ...this.migrations[data.version](data), version: data.version + 1 };
        }
        if (data.version !== this.version) return this.createDefault();
        return this.normalize(data) ?? this.createDefault();
      } catch {
        return this.createDefault();
      }
    }

    save(data) {
      try {
        localStorage.setItem(this.key, JSON.stringify({ ...data, version: this.version }));
        return true;
      } catch {
        return false; // voll, gesperrt (privater Modus) o. Ä. – Spiel läuft weiter
      }
    }

    reset() {
      try { localStorage.removeItem(this.key); } catch { /* egal */ }
      return this.createDefault();
    }
  }

  // ---------- Hilfen ----------
  const toInt = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);

  function cleanName(name, fallback, maxLength) {
    const s = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
    return s || fallback;
  }

  function formatDate(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
  }

  // ---------- Bestenliste (Einzelspieler) ----------
  class Highscores {
    static MAX_ENTRIES = 10;
    static NAME_MAX = 10;
    static ANONYMOUS = 'Anonym';
    static LEGACY_KEY = 'snake1v1.highscore'; // alter Einzelwert aus der ersten Version

    /** @param {{key?: string, legacy?: boolean}} opts  eigene Liste je Spielmodus (z. B. ohne Wände) */
    constructor({ key = 'snake_highscores', legacy = true } = {}) {
      this.store = new VersionedStore({
        key,
        version: 1,
        createDefault: () => ({ lastName: '', entries: [] }),
        normalize: (d) => {
          if (!Array.isArray(d.entries)) return null;
          const entries = d.entries
            .filter((e) => e && typeof e === 'object')
            .map((e) => ({
              name: cleanName(e.name, Highscores.ANONYMOUS, Highscores.NAME_MAX),
              score: toInt(e.score),
              date: typeof e.date === 'string' ? e.date : formatDate(new Date(toInt(e.ts) || Date.now())),
              ts: toInt(e.ts),
            }))
            .filter((e) => e.score > 0);
          return {
            lastName: cleanName(d.lastName, '', Highscores.NAME_MAX),
            entries: Highscores.sort(entries).slice(0, Highscores.MAX_ENTRIES),
          };
        },
      });
      this.data = this.store.load();
      if (legacy) this.importLegacy();
    }

    /** Punkte absteigend, bei Gleichstand der ältere Eintrag zuerst. */
    static sort(entries) {
      return entries.sort((a, b) => b.score - a.score || a.ts - b.ts);
    }

    importLegacy() {
      try {
        const old = toInt(localStorage.getItem(Highscores.LEGACY_KEY));
        localStorage.removeItem(Highscores.LEGACY_KEY);
        if (old > 0 && this.data.entries.length === 0) this.add(Highscores.ANONYMOUS, old, { rememberName: false });
      } catch { /* egal */ }
    }

    get entries() { return this.data.entries; }
    get best() { return this.data.entries[0]?.score ?? 0; }
    get lastName() { return this.data.lastName; }

    /** Kommt dieser Score in die Top 10? (Gleichstand mit Platz 10 reicht nicht: der ältere bleibt.) */
    qualifies(score) {
      if (score <= 0) return false;
      const list = this.data.entries;
      return list.length < Highscores.MAX_ENTRIES || score > list[list.length - 1].score;
    }

    /** Eintrag hinzufügen. Liefert den Platz (1–10) oder 0, wenn er nicht in die Liste kommt. */
    add(name, score, { rememberName = true } = {}) {
      if (!this.qualifies(score)) return 0;
      const entry = {
        name: cleanName(name, Highscores.ANONYMOUS, Highscores.NAME_MAX),
        score: toInt(score),
        date: formatDate(),
        ts: Date.now(),
      };
      const entries = Highscores.sort([...this.data.entries, entry]).slice(0, Highscores.MAX_ENTRIES);
      this.data.entries = entries;
      if (rememberName) this.data.lastName = entry.name;
      this.store.save(this.data);
      return entries.indexOf(entry) + 1;
    }

    reset() {
      const lastName = this.data.lastName;
      this.data = this.store.reset();
      this.data.lastName = lastName; // zuletzt genutzten Namen behalten
      if (lastName) this.store.save(this.data);
    }
  }

  // ---------- 1v1-Statistik ----------
  class VersusStats {
    static NAME_MAX = 10;

    /** @param {string[]} defaultNames */
    constructor(defaultNames) {
      this.defaultNames = defaultNames;
      const emptyPlayer = () => ({
        matchesWon: 0, roundsWon: 0, currentStreak: 0, bestStreak: 0, longestSnake: 0,
      });
      this.store = new VersionedStore({
        key: 'snake_1v1_stats',
        version: 1,
        createDefault: () => ({
          names: [...defaultNames],
          players: [emptyPlayer(), emptyPlayer()],
          draws: 0,
        }),
        normalize: (d) => {
          if (!Array.isArray(d.players)) return null;
          const names = Array.isArray(d.names) ? d.names : [];
          return {
            names: defaultNames.map((def, i) => cleanName(names[i], def, VersusStats.NAME_MAX)),
            players: [0, 1].map((i) => {
              const p = d.players[i] || {};
              return {
                matchesWon: toInt(p.matchesWon),
                roundsWon: toInt(p.roundsWon),
                currentStreak: toInt(p.currentStreak),
                bestStreak: toInt(p.bestStreak),
                longestSnake: toInt(p.longestSnake),
              };
            }),
            draws: toInt(d.draws),
          };
        },
      });
      this.data = this.store.load();
    }

    get names() { return this.data.names; }
    get players() { return this.data.players; }
    get draws() { return this.data.draws; }

    name(i) { return this.data.names[i]; }

    setName(i, name) {
      this.data.names[i] = cleanName(name, this.defaultNames[i], VersusStats.NAME_MAX);
      this.store.save(this.data);
      return this.data.names[i];
    }

    /** Kopie der Rekordwerte, um nach dem Match neue Rekorde zu erkennen. */
    snapshot() {
      return this.data.players.map((p) => ({ bestStreak: p.bestStreak, longestSnake: p.longestSnake }));
    }

    /** @param {number|null} winner  0, 1 oder null (Unentschieden) @param {number[]} lengths */
    recordRound(winner, lengths) {
      if (winner === null) this.data.draws++;
      else this.data.players[winner].roundsWon++;
      lengths.forEach((len, i) => {
        const p = this.data.players[i];
        p.longestSnake = Math.max(p.longestSnake, len);
      });
      this.store.save(this.data);
    }

    /** Liefert die aktuelle Siegesserie des Gewinners. */
    recordMatch(winner) {
      const w = this.data.players[winner];
      const l = this.data.players[1 - winner];
      w.matchesWon++;
      w.currentStreak++;
      w.bestStreak = Math.max(w.bestStreak, w.currentStreak);
      l.currentStreak = 0;
      this.store.save(this.data);
      return w.currentStreak;
    }

    /** Setzt die Zahlen zurück, die Namen bleiben. */
    reset() {
      const names = [...this.data.names];
      this.data = this.store.reset();
      this.data.names = names;
      this.store.save(this.data);
    }
  }

  // ---------- Skins ----------
  class SkinStore {
    /**
     * @param {string[]} validIds    alle Skin-IDs aus der Konfiguration
     * @param {string[]} defaults    Standard-Skin pro Spieler
     * @param {string[]} freeIds     von Anfang an freigeschaltete Skins
     */
    constructor(validIds, defaults, freeIds) {
      this.validIds = validIds;
      this.defaults = defaults;
      this.freeIds = freeIds;
      const valid = (id) => validIds.includes(id);
      this.store = new VersionedStore({
        key: 'snake_skins',
        version: 1,
        createDefault: () => ({ selected: [...defaults], unlocked: [] }),
        normalize: (d) => {
          const sel = Array.isArray(d.selected) ? d.selected : [];
          const unlocked = Array.isArray(d.unlocked) ? [...new Set(d.unlocked.filter(valid))] : [];
          const selected = defaults.map((def, i) => (valid(sel[i]) ? sel[i] : def));
          return { selected, unlocked };
        },
      });
      this.data = this.store.load();
      // Gesperrte Auswahl (z. B. manipulierte Daten) -> Standard
      this.data.selected = this.data.selected.map((id, i) => (this.isUnlocked(id) ? id : defaults[i]));
      // Jeder Spieler braucht einen eigenen Skin (z. B. ältere Daten mit nur 2 Spielern)
      this.data.selected.forEach((id, i) => {
        const taken = this.data.selected.slice(0, i);
        if (!taken.includes(id)) return;
        this.data.selected[i] = [defaults[i], ...defaults, ...freeIds].find((x) => !taken.includes(x)) ?? id;
      });
    }

    isUnlocked(id) { return this.freeIds.includes(id) || this.data.unlocked.includes(id); }
    selected(i) { return this.data.selected[i]; }

    /** Ist der Skin schon bei einem anderen Spieler? */
    takenByOther(i, id) {
      return this.data.selected.some((x, j) => j !== i && x === id);
    }

    /** Nur freigeschaltete Skins, und nie derselbe wie bei einem anderen Spieler. */
    select(i, id) {
      if (!this.validIds.includes(id) || !this.isUnlocked(id) || this.takenByOther(i, id)) return false;
      this.data.selected[i] = id;
      this.store.save(this.data);
      return true;
    }

    /** Schaltet die übergebenen IDs frei. Liefert die IDs, die neu dazugekommen sind. */
    unlock(ids) {
      const fresh = ids.filter((id) => this.validIds.includes(id) && !this.isUnlocked(id));
      if (fresh.length) {
        this.data.unlocked.push(...fresh);
        this.store.save(this.data);
      }
      return fresh;
    }
  }

  window.GameStorage = { VersionedStore, Highscores, VersusStats, SkinStore, formatDate };
})();
