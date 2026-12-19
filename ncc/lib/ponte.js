'use strict';
/* Ponte: collegamento di riserva per i giochi di casa.
   Di solito telefoni e TV si parlano direttamente (WebRTC). A volte il collegamento diretto non riesce: reti mobili,
   Wi-Fi diversi, router che bloccano le connessioni in entrata. In quel caso i messaggi passano dal servizio di
   collegamento PeerJS, lo stesso che i dispositivi usano già per trovarsi: è un po' più lento del diretto ma funziona
   ovunque i due dispositivi riescano a raggiungere quel servizio.
   I messaggi viaggiano come "CANDIDATE" (l'unico tipo che il servizio inoltra senza interpretarlo) con un
   connectionId riconoscibile; PeerJS li ignora e il ponte li consegna al gioco.
   Un collegamento di riserva si usa come quelli di PeerJS: open, peer, send(), close(), on('open'|'data'|'close'). */
// eslint-disable-next-line no-redeclare, no-unused-vars
var Ponte = (() => { // var: si può caricare più volte nella stessa pagina (test)
  const TAG = 'ponte-v1';
  const HELLO_MS = 1500;
  const SILENT_MS = 4000;
  const FIRST_DATA_MS = 8000;
  const HOOKS = new WeakMap();
  const key = (remote, cid) => remote + '|' + cid;

  function raw(peer, dst, payload) {
    const s = peer && peer.socket;
    if (!s || peer.destroyed || peer.disconnected) return false;
    try { s.send({ type: 'CANDIDATE', dst, payload: Object.assign({ connectionId: TAG }, payload) }); return true; } catch (e) { return false; }
  }

  class RelayConn {
    constructor(peer, remote, cid, metadata) {
      this._peer = peer; this.peer = remote; this.cid = cid; this.connectionId = TAG + '-' + cid;
      this.metadata = metadata || null; this.open = false; this.relay = true; this.reliable = true; this.serialization = 'json';
      this._h = {}; this._closed = false; this.lastIn = Date.now();
    }
    on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return this; }
    off(ev, fn) { if (this._h[ev]) this._h[ev] = this._h[ev].filter((f) => f !== fn); return this; }
    _emit(ev, a) { (this._h[ev] || []).slice().forEach((f) => { try { f(a); } catch (e) { console.warn(e); } }); }
    send(d) { if (this.open) raw(this._peer, this.peer, { k: 'd', c: this.cid, d }); }
    close() {
      if (this._closed) return;
      raw(this._peer, this.peer, { k: 'bye', c: this.cid });
      this._end();
    }
    _end() {
      if (this._closed) return;
      this._closed = true; this.open = false;
      const h = HOOKS.get(this._peer); if (h) h.conns.delete(key(this.peer, this.cid));
      this._emit('close');
    }
  }

  function hook(peer) {
    let h = HOOKS.get(peer);
    if (h) return h;
    h = { conns: new Map(), onConn: null, eco: null };
    HOOKS.set(peer, h);
    // servizio perso (rete caduta, pagina in pausa a lungo): i collegamenti di riserva si chiudono come quelli diretti,
    // così chi gioca rientra da capo e riceve di nuovo tutto (stato, chat)
    const endAll = () => { Array.from(h.conns.values()).forEach((c) => c._end()); };
    try { peer.on('disconnected', endAll); peer.on('close', endAll); } catch (e) { /* facoltativo */ }
    peer.socket.on('message', (msg) => {
      // il servizio non è riuscito a consegnare (l'altro non è più collegato): chiudo, così il gioco si ricollega subito
      // (solo se da quel dispositivo non arriva più niente: l'avviso può riferirsi a un messaggio vecchio, mandato prima di un rientro)
      if (msg && msg.type === 'EXPIRE' && msg.src) {
        Array.from(h.conns.values()).forEach((c) => { if (c.peer === msg.src && c.open && Date.now() - c.lastIn > SILENT_MS) c._end(); });
        return;
      }
      const p = msg && msg.payload;
      if (!msg || msg.type !== 'CANDIDATE' || !p || p.connectionId !== TAG) return;
      try { if (peer._lostMessages) peer._lostMessages.delete(TAG); } catch (e) { /* solo pulizia */ }
      const src = msg.src; const c = h.conns.get(key(src, p.c));
      if (c) c.lastIn = Date.now();
      switch (p.k) {
        case 'd': // dati
          if (c && c.open) { c.gotData = true; c._emit('data', p.d); }
          else if (!c) raw(peer, src, { k: 'bye', c: p.c }); // collegamento che non conosco più (pagina ricaricata): l'altro si ricollega
          break;
        case 'hi': { // chi gioca chiede il collegamento (arriva a chi organizza)
          if (!h.onConn) break;
          if (!c) {
            const conn = new RelayConn(peer, src, p.c, p.m);
            h.conns.set(key(src, p.c), conn);
            conn.open = true;
            h.onConn(conn);
            setTimeout(() => { if (conn.open) conn._emit('open'); }, 0);
          }
          raw(peer, src, { k: 'ok', c: p.c });
          break;
        }
        case 'ok': // collegamento accettato
          if (c && !c.open && !c._closed) {
            c.open = true; c._emit('open');
            // la risposta di benvenuto deve arrivare presto: se il primo messaggio si è perso (chi organizza si stava
            // ricollegando al servizio) chiudo e il gioco si ricollega da capo, invece di restare in attesa
            setTimeout(() => { if (c.open && !c.gotData) c.close(); }, FIRST_DATA_MS);
          }
          break;
        case 'bye':
          if (c) c._end();
          break;
        case 'eco': // il mio stesso messaggio tornato indietro: il servizio mi conosce ancora
          if (src === peer.id && h.eco && p.n === h.eco.n) { const e = h.eco; h.eco = null; clearTimeout(e.t); e.cb(true); }
          break;
        default: break;
      }
    });
    return h;
  }

  return {
    // chi organizza: accetta i collegamenti di riserva e li passa allo stesso gestore di quelli diretti
    listen(peer, onConn) { try { hook(peer).onConn = onConn; return true; } catch (e) { return false; } },
    // chi organizza: controlla che il servizio lo conosca ancora mandando un messaggio a se stesso.
    // Su telefono il collegamento al servizio può restare "mezzo morto" (aperto per il telefono, chiuso per il servizio):
    // la sala sembra pronta ma nessuno la trova. cb(true) = tutto bene, cb(false) = non conosciuto, cb(null) = non verificabile ora
    check(peer, ms, cb) {
      let h; try { h = hook(peer); } catch (e) { cb(null); return; }
      if (h.eco) { cb(null); return; }
      const n = Math.random().toString(36).slice(2, 10);
      if (!raw(peer, peer.id, { k: 'eco', n })) { cb(null); return; }
      h.eco = { n, cb, t: setTimeout(() => { if (h.eco && h.eco.n === n) { h.eco = null; cb(false); } }, ms) };
    },
    // chi gioca: chiede un collegamento di riserva verso dst; la richiesta si ripete finché non arriva la risposta
    connect(peer, dst, metadata) {
      let h; try { h = hook(peer); } catch (e) { return null; }
      const cid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      const conn = new RelayConn(peer, dst, cid, metadata);
      h.conns.set(key(dst, cid), conn);
      const hello = () => {
        if (conn.open || conn._closed) return;
        raw(peer, dst, { k: 'hi', c: cid, m: metadata || null });
        setTimeout(hello, HELLO_MS);
      };
      hello();
      return conn;
    }
  };
})();
