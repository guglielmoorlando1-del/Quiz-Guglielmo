'use strict';
/* Canale: secondo servizio di collegamento, indipendente da PeerJS.
   I giochi trovano chi ha creato la sala tramite il servizio gratuito di PeerJS. Quando quel servizio non funziona
   (la sala risulta "non trovata" anche se è aperta) i messaggi passano da un broker MQTT pubblico (EMQX o HiveMQ),
   raggiunto via WebSocket sicuro. Chi organizza ascolta su più broker; chi entra li prova tutti e usa il primo che risponde.
   Un collegamento si usa come quelli di PeerJS: open, peer, send(), close(), on('open'|'data'|'close'). */
// eslint-disable-next-line no-redeclare, no-unused-vars
var Canale = (() => {
  const ROOT = 'giochi-ebriel/v1/';
  const QS = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
  const BROKERS = QS.get('mq') ? QS.get('mq').split(',') : ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const HELLO_MS = 1500;
  const FIRST_DATA_MS = 8000;
  const KEEPALIVE_S = 20;
  const OK = typeof WebSocket !== 'undefined' && typeof TextEncoder !== 'undefined' && typeof TextDecoder !== 'undefined';
  const te = OK ? new TextEncoder() : null; const td = OK ? new TextDecoder() : null;
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  /* ---------- client MQTT 3.1.1 minimo (QoS 0) su WebSocket ---------- */
  function varLen(n) { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0); return out; }
  function str(s) { const b = te.encode(s); return [b.length >> 8, b.length & 255, ...b]; }
  function packet(type, flags, body) { return new Uint8Array([(type << 4) | flags, ...varLen(body.length), ...body]); }

  class Mqtt {
    constructor(url) {
      this.url = url; this.ok = false; this.subs = new Map(); this.onUp = []; this.onDown = []; this.mid = 1; this.dead = false;
      this.buf = new Uint8Array(0); this.connect();
    }
    connect() {
      if (this.dead) return;
      let ws;
      try { ws = new WebSocket(this.url, ['mqtt']); } catch (e) { this.later(); return; }
      ws.binaryType = 'arraybuffer'; this.ws = ws;
      ws.onopen = () => ws.send(packet(1, 0, [...str('MQTT'), 4, 2, 0, KEEPALIVE_S, ...str('eb' + rid())]));
      ws.onmessage = (e) => this.read(new Uint8Array(e.data));
      ws.onclose = () => { if (this.ws !== ws) return; const was = this.ok; this.ok = false; clearInterval(this.ping); if (was) this.onDown.forEach((f) => f()); this.later(); };
      ws.onerror = () => { try { ws.close(); } catch (e) { /* già chiuso */ } };
    }
    later() { if (!this.dead) setTimeout(() => this.connect(), 3000); }
    read(chunk) {
      const all = new Uint8Array(this.buf.length + chunk.length); all.set(this.buf); all.set(chunk, this.buf.length);
      let i = 0;
      while (i < all.length) {
        let len = 0; let mul = 1; let j = i + 1; let b;
        do { if (j >= all.length) { this.buf = all.slice(i); return; } b = all[j++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
        if (j + len > all.length) { this.buf = all.slice(i); return; }
        this.handle(all[i] >> 4, all.subarray(j, j + len));
        i = j + len;
      }
      this.buf = new Uint8Array(0);
    }
    handle(type, body) {
      if (type === 2) { // CONNACK
        if (body[1] !== 0) { try { this.ws.close(); } catch (e) { /* */ } return; }
        this.ok = true;
        clearInterval(this.ping); this.ping = setInterval(() => this.raw(packet(12, 0, [])), KEEPALIVE_S * 500);
        this.subs.forEach((fn, topic) => this.sendSub(topic));
        this.onUp.forEach((f) => f());
      } else if (type === 3) { // PUBLISH (QoS 0)
        const tl = (body[0] << 8) | body[1];
        const topic = td.decode(body.subarray(2, 2 + tl));
        const fn = this.subs.get(topic);
        if (fn) { try { fn(JSON.parse(td.decode(body.subarray(2 + tl)))); } catch (e) { /* messaggio non valido */ } }
      }
    }
    raw(p) { try { if (this.ws && this.ws.readyState === 1) { this.ws.send(p); return true; } } catch (e) { /* */ } return false; }
    sendSub(topic) { const id = this.mid++ & 0xffff || 1; this.raw(packet(8, 2, [id >> 8, id & 255, ...str(topic), 0])); }
    sub(topic, fn) { this.subs.set(topic, fn); if (this.ok) this.sendSub(topic); }
    unsub(topic) {
      if (!this.subs.delete(topic) || !this.ok) return;
      const id = this.mid++ & 0xffff || 1; this.raw(packet(10, 2, [id >> 8, id & 255, ...str(topic)]));
    }
    pub(topic, obj) { return this.ok && this.raw(packet(3, 0, [...str(topic), ...te.encode(JSON.stringify(obj))])); }
    close() { this.dead = true; clearInterval(this.ping); try { this.raw(packet(14, 0, [])); this.ws.close(); } catch (e) { /* */ } }
  }

  const clients = new Map();
  function client(url) { let c = clients.get(url); if (!c || c.dead) { c = new Mqtt(url); clients.set(url, c); } return c; }

  /* ---------- collegamenti ---------- */
  class Conn {
    constructor(mq, me, remote, cid, metadata) {
      this._mq = mq; this._me = me; this.peer = remote; this.cid = cid; this.connectionId = 'canale-' + cid;
      this.metadata = metadata || null; this.open = false; this.relay = true; this.canale = true; this.reliable = true;
      this.serialization = 'json'; this._h = {}; this._closed = false;
    }
    on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return this; }
    off(ev, fn) { if (this._h[ev]) this._h[ev] = this._h[ev].filter((f) => f !== fn); return this; }
    _emit(ev, a) { (this._h[ev] || []).slice().forEach((f) => { try { f(a); } catch (e) { console.warn(e); } }); }
    _out(o) { return !!this._mq && this._mq.pub(ROOT + this.peer, Object.assign({ c: this.cid, s: this._me }, o)); }
    send(d) { if (this.open) this._out({ k: 'd', d }); }
    close() { if (this._closed) return; this._out({ k: 'bye' }); this._end(); }
    _end() { if (this._closed) return; this._closed = true; this.open = false; if (this._done) this._done(); this._emit('close'); }
  }

  let host = null; // { id, onConn, conns: Map, mqs: [] }
  function stopHost() {
    if (!host) return;
    host.conns.forEach((c) => c._end());
    host.mqs.forEach((m) => m.unsub(ROOT + host.id));
    host = null;
  }

  return {
    available: OK,
    // chi organizza: ascolta i giocatori su tutti i broker (si può richiamare: con lo stesso id non fa niente)
    listen(id, onConn) {
      if (host && host.id === id) { host.onConn = onConn; return; }
      stopHost();
      const h = { id, onConn, conns: new Map(), mqs: BROKERS.map(client) };
      host = h;
      h.mqs.forEach((mq) => {
        // broker perso: i collegamenti passati da lì si chiudono e i giocatori rientrano da capo
        mq.onDown.push(() => { if (host === h) h.conns.forEach((c) => { if (c._mq === mq) c._end(); }); });
        mq.sub(ROOT + id, (m) => {
          if (host !== h || !m || !m.c || !m.s) return;
          const key = m.s + '|' + m.c; const c = h.conns.get(key);
          if (m.k === 'hi') {
            if (!c) {
              const conn = new Conn(mq, id, m.s, m.c, m.m);
              conn._done = () => h.conns.delete(key);
              h.conns.set(key, conn); conn.open = true;
              h.onConn(conn);
              setTimeout(() => { if (conn.open) conn._emit('open'); }, 0);
            }
            mq.pub(ROOT + m.s, { k: 'ok', c: m.c, s: id });
          } else if (m.k === 'd') {
            if (c && c.open) c._emit('data', m.d); else if (!c) mq.pub(ROOT + m.s, { k: 'bye', c: m.c, s: id });
          } else if (m.k === 'bye' && c) c._end();
        });
      });
    },
    stop: stopHost,
    // almeno un broker collegato (chi organizza può mostrare il codice anche se PeerJS non risponde)
    ready() { return BROKERS.some((u) => { const c = clients.get(u); return !!(c && c.ok); }); },
    // chi entra: prova tutti i broker; vince il primo che risponde, gli altri tentativi si chiudono
    connect(dst, metadata) {
      const me = 'p' + rid(); const cid = rid();
      const mqs = BROKERS.map(client);
      const conn = new Conn(null, me, dst, cid, metadata);
      const downs = [];
      const finish = () => { mqs.forEach((mq, i) => { mq.unsub(ROOT + me); mq.onDown = mq.onDown.filter((f) => f !== downs[i]); }); clearTimeout(timer); };
      conn._done = finish;
      let timer = null;
      mqs.forEach((mq) => {
        downs.push(() => { if (conn._mq === mq && conn.open) conn._end(); });
        mq.onDown.push(downs[downs.length - 1]);
        mq.sub(ROOT + me, (m) => {
          if (!m || m.c !== cid || conn._closed) return;
          if (m.k === 'ok') {
            if (conn.open) return;
            conn._mq = mq; conn.open = true; conn._emit('open');
            // la prima risposta deve arrivare presto, altrimenti riprovo da capo
            setTimeout(() => { if (conn.open && !conn.gotData) conn.close(); }, FIRST_DATA_MS);
          // i dati possono arrivare da un broker diverso da quello scelto (chi organizza risponde da quello dove ha ricevuto il primo saluto)
          } else if (m.k === 'd' && conn.open) { conn.gotData = true; conn._emit('data', m.d); } else if (m.k === 'bye') conn._end();
        });
      });
      const hello = () => {
        if (conn.open || conn._closed) return;
        mqs.forEach((mq) => mq.pub(ROOT + dst, { k: 'hi', c: cid, s: me, m: metadata || null }));
        timer = setTimeout(hello, HELLO_MS);
      };
      // aspetto un attimo che i broker siano collegati (la prima volta servono qualche centinaio di ms)
      setTimeout(hello, mqs.some((m) => m.ok) ? 0 : 400);
      return conn;
    },
  };
})();
