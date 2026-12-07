/*
 * Wiederverwendbare Schlangen-Logik für Einzel- und Mehrspieler-Modus.
 * Die Schlange kennt weder Spielfeld noch Gegner: Sie plant ihren nächsten
 * Schritt (planMove), das Spiel prüft danach für alle Schlangen gleichzeitig
 * die Kollisionen und übernimmt erst dann den Schritt (commit).
 */
class Snake {
  static DIRS = Object.freeze({
    up: Object.freeze({ x: 0, y: -1 }),
    down: Object.freeze({ x: 0, y: 1 }),
    left: Object.freeze({ x: -1, y: 0 }),
    right: Object.freeze({ x: 1, y: 0 }),
  });

  /**
   * @param {object} opts
   * @param {string} opts.name
   * @param {{head:string, body:string, eye:string}} opts.colors
   * @param {{x:number, y:number, dir:string, length:number}} opts.start
   * @param {number} opts.bufferSize  max. gepufferte Richtungswechsel
   */
  constructor({ name, colors, start, bufferSize = 2 }) {
    this.name = name;
    this.colors = colors;
    this.start = start;
    this.bufferSize = bufferSize;
    this.reset();
  }

  reset(start = this.start) {
    const d = Snake.DIRS[start.dir];
    this.body = Array.from({ length: start.length }, (_, i) => ({
      x: start.x - d.x * i,
      y: start.y - d.y * i,
    }));
    this.dir = d;
    this.queue = [];
    this.next = null;
    this.alive = true;
    this.eaten = false; // vom Gegner gefressen -> wird nicht mehr gezeichnet
    this.forfeit = false; // online: Spieler hat das Spiel verlassen -> scheidet beim nächsten Schritt aus
    this.streak = 0;    // Futter in Folge, ohne dass der Gegner eines gefressen hat
    this.powered = false; // Fresser-Fähigkeit aktiv
    this.boostMs = 0;   // verbleibende Zeit des Speedboosts (doppelt so schnell)
    // Crazymodus
    this.shieldMs = 0;  // Schild: unverwundbar, fährt durch Schlangen und Wände
    this.frozenMs = 0;  // eingefroren: bewegt sich nicht
    this.blindMs = 0;   // geblendet (Blendgranate)
    this.steps = 0; // Anzahl Schritte: verankert das Skin-Muster am Spielfeld
  }

  get head() {
    return this.body[0];
  }

  /**
   * Richtungswunsch in den Puffer legen. Verglichen wird mit dem zuletzt
   * gepufferten Wunsch (bzw. der aktuellen Richtung), damit auch zwei schnelle
   * Tastendrücke innerhalb eines Ticks keine 180°-Wende ergeben.
   */
  queueDirection(dirName) {
    const d = Snake.DIRS[dirName];
    if (!d || this.queue.length >= this.bufferSize) return false;
    const ref = this.queue.length ? this.queue[this.queue.length - 1] : this.dir;
    const same = d === ref;
    const opposite = d.x === -ref.x && d.y === -ref.y;
    if (same || opposite) return false;
    this.queue.push(d);
    return true;
  }

  clearInput() {
    this.queue.length = 0;
  }

  /** Nächste Kopfposition berechnen (noch nicht übernehmen). */
  planMove() {
    if (this.queue.length) this.dir = this.queue.shift();
    this.next = { x: this.head.x + this.dir.x, y: this.head.y + this.dir.y };
    return this.next;
  }

  /** Körper, wie er nach dem geplanten Schritt aussähe. */
  bodyAfterMove(grows) {
    const b = [this.next, ...this.body];
    if (!grows) b.pop(); // Schwanz rückt nach -> dieses Feld wird frei
    return b;
  }

  commit(grows) {
    this.body = this.bodyAfterMove(grows);
    this.next = null;
    this.steps++;
  }

  occupies(cell) {
    return this.body.some((c) => c.x === cell.x && c.y === cell.y);
  }
}

window.Snake = Snake;
