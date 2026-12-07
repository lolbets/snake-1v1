/*
 * Online-Verbindung per PeerJS (WebRTC, Peer-to-Peer).
 * Der Host ist Spieler 1 und rechnet das Spiel. Der Gast schickt nur seine Tasten
 * und bekommt nach jedem Tick den Spielzustand zurück.
 * Zum Finden des Mitspielers nutzt PeerJS seinen öffentlichen Vermittlungsserver
 * (0.peerjs.com); die Spieldaten laufen danach direkt zwischen den Browsern.
 */
(() => {
  'use strict';

  const PREFIX = 'snake1v1-';                        // Peer-ID = Präfix + Raum-Code
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ohne 0/O und 1/I (verwechselbar)
  const CODE_LEN = 4;
  const PING_MS = 1000;
  const TIMEOUT_MS = 6000; // so lange ohne Nachricht = Verbindung tot (Tab geschlossen o. Ä.)

  const randomCode = () =>
    Array.from({ length: CODE_LEN }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
  const normalizeCode = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');

  /**
   * Eine Verbindung zu genau einem Mitspieler.
   * handlers: onHosting(code), onOpen(), onMessage(msg), onError(type), onClose(reason)
   * onError/onClose kommen höchstens einmal, danach ist die Sitzung beendet.
   */
  class NetSession {
    constructor(handlers) {
      this.h = handlers;
      this.peer = null;
      this.conn = null;
      this.code = null;
      this.closed = false;
      this.lastRecv = 0;
      this.pingTimer = null;
    }

    static get available() {
      return typeof window.Peer === 'function';
    }

    host() {
      this.code = randomCode();
      const peer = new window.Peer(PREFIX + this.code);
      this.peer = peer;
      peer.on('open', () => this.h.onHosting?.(this.code));
      peer.on('connection', (conn) => {
        if (this.conn) { // Raum ist schon voll
          conn.on('open', () => { conn.send({ t: 'bye', reason: 'Der Raum ist schon voll.' }); setTimeout(() => conn.close(), 300); });
          return;
        }
        this.attach(conn);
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
        this.attach(peer.connect(PREFIX + normalizeCode(code), { reliable: true, serialization: 'json' }));
      });
      peer.on('error', (err) => this.fail(err.type, true));
    }

    attach(conn) {
      this.conn = conn;
      conn.on('open', () => {
        this.lastRecv = performance.now();
        this.pingTimer = setInterval(() => {
          this.send({ t: 'ping' });
          if (performance.now() - this.lastRecv > TIMEOUT_MS) this.fail('timeout');
        }, PING_MS);
        this.h.onOpen?.();
      });
      conn.on('data', (msg) => {
        this.lastRecv = performance.now();
        if (msg && msg.t !== 'ping') this.h.onMessage?.(msg);
      });
      conn.on('close', () => this.fail('closed'));
      conn.on('error', () => this.fail('closed'));
    }

    send(msg) {
      if (!this.closed && this.conn?.open) this.conn.send(msg);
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
      try { this.conn?.close(); } catch { /* egal */ }
      try { this.peer?.destroy(); } catch { /* egal */ }
    }
  }

  window.Net = { NetSession, normalizeCode, CODE_LEN };
})();
