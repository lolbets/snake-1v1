/*
 * Online-Verbindung per PeerJS (WebRTC, Peer-to-Peer).
 * Der Host ist Spieler 1 und rechnet das Spiel. Bis zu 3 Gäste verbinden sich mit ihm
 * (Stern: Gäste reden nur mit dem Host). Gäste schicken nur ihre Tasten und bekommen
 * nach jedem Tick den Spielzustand zurück.
 * Zum Finden der Mitspieler nutzt PeerJS seinen öffentlichen Vermittlungsserver
 * (0.peerjs.com); die Spieldaten laufen danach direkt zwischen den Browsern.
 */
(() => {
  'use strict';

  const PREFIX = 'snake1v1-';                        // Peer-ID = Präfix + Raum-Code
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ohne 0/O und 1/I (verwechselbar)
  const CODE_LEN = 4;
  const PING_MS = 1000;
  const TIMEOUT_MS = 6000; // so lange ohne Nachricht = Verbindung tot (Tab geschlossen o. Ä.)
  const HOST_ID = 'host';  // so heißt die Verbindung zum Host beim Gast

  const randomCode = () =>
    Array.from({ length: CODE_LEN }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
  const normalizeCode = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');

  /**
   * Host: Verbindungen zu bis zu maxPeers Gästen. Gast: eine Verbindung zum Host.
   * handlers: onHosting(code), onOpen(id), onMessage(msg, id), onPeerLeft(id) (nur Host),
   *           onError(type), onClose(reason)
   * onError/onClose kommen höchstens einmal, danach ist die Sitzung beendet.
   * Beim Gast endet die Sitzung, sobald die Verbindung zum Host weg ist.
   */
  class NetSession {
    constructor(handlers, { maxPeers = 1 } = {}) {
      this.h = handlers;
      this.maxPeers = maxPeers;
      this.peer = null;
      this.conns = new Map(); // id -> { conn, open, lastRecv }
      this.code = null;
      this.closed = false;
      this.accepting = true;  // Host: false, sobald das Spiel läuft (keine neuen Gäste)
      this.pingTimer = null;
    }

    static get available() {
      return typeof window.Peer === 'function';
    }

    get isHost() { return this.code !== null; }

    host() {
      this.code = randomCode();
      const peer = new window.Peer(PREFIX + this.code);
      this.peer = peer;
      peer.on('open', () => this.h.onHosting?.(this.code));
      peer.on('connection', (conn) => {
        if (!this.accepting || this.conns.size >= this.maxPeers) {
          const reason = this.accepting ? 'Der Raum ist schon voll.' : 'Das Spiel in diesem Raum läuft schon.';
          conn.on('open', () => { conn.send({ t: 'bye', reason }); setTimeout(() => conn.close(), 300); });
          return;
        }
        this.attach(conn, conn.peer);
      });
      peer.on('error', (err) => {
        if (err.type === 'unavailable-id' && !this.closed) { // Code zufällig vergeben -> neuer Code
          peer.destroy();
          this.host();
          return;
        }
        this.fail(err.type, true);
      });
    }

    join(code) {
      const peer = new window.Peer();
      this.peer = peer;
      peer.on('open', () => {
        this.attach(peer.connect(PREFIX + normalizeCode(code), { reliable: true, serialization: 'json' }), HOST_ID);
      });
      peer.on('error', (err) => this.fail(err.type, true));
    }

    attach(conn, id) {
      const entry = { conn, open: false, lastRecv: performance.now() };
      this.conns.set(id, entry);
      conn.on('open', () => {
        entry.open = true;
        entry.lastRecv = performance.now();
        this.startPing();
        this.h.onOpen?.(id);
      });
      conn.on('data', (msg) => {
        entry.lastRecv = performance.now();
        if (msg && msg.t !== 'ping') this.h.onMessage?.(msg, id);
      });
      conn.on('close', () => this.drop(id));
      conn.on('error', () => this.drop(id));
    }

    startPing() {
      if (this.pingTimer) return;
      this.pingTimer = setInterval(() => {
        const now = performance.now();
        for (const [id, e] of this.conns) {
          if (!e.open) continue;
          e.conn.send({ t: 'ping' });
          if (now - e.lastRecv > TIMEOUT_MS) this.drop(id);
        }
      }, PING_MS);
    }

    /** Eine Verbindung ist weg: Host macht ohne diesen Gast weiter, Gast ist raus. */
    drop(id) {
      if (this.closed) return;
      const e = this.conns.get(id);
      if (!e) return;
      this.conns.delete(id);
      try { e.conn.close(); } catch { /* egal */ }
      if (this.isHost) this.h.onPeerLeft?.(id);
      else this.fail('closed');
    }

    /** An einen Mitspieler (id) oder ohne id an alle senden. */
    send(msg, id) {
      if (this.closed) return;
      if (id !== undefined) {
        const e = this.conns.get(id);
        if (e?.open) e.conn.send(msg);
        return;
      }
      for (const e of this.conns.values()) if (e.open) e.conn.send(msg);
    }

    fail(type, isError = false) {
      if (this.closed) return;
      this.close();
      if (isError) this.h.onError?.(type);
      else this.h.onClose?.(type);
    }

    /** Beendet die Sitzung ohne Rückmeldung (z. B. Spieler verlässt das Spiel selbst). */
    close() {
      if (this.closed) return;
      this.closed = true;
      clearInterval(this.pingTimer);
      for (const e of this.conns.values()) { try { e.conn.close(); } catch { /* egal */ } }
      this.conns.clear();
      try { this.peer?.destroy(); } catch { /* egal */ }
    }
  }

  window.Net = { NetSession, normalizeCode, CODE_LEN, HOST_ID };
})();
