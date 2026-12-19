'use strict';
/* La Ruota di Rino
   Chi crea la partita (di solito sulla TV o sul PC) fa da "centrale": tiene le frasi, la ruota, i turni e i montepremi.
   I telefoni si collegano direttamente a lui (WebRTC tramite PeerJS) con un codice di 4 caratteri.
   La centrale manda a tutti lo STATO completo della partita (piccolo: tabellone mascherato, giocatori, turno, ruota)
   ogni volta che cambia; i telefoni disegnano solo quello che ricevono e mandano le proprie mosse. Chi rientra dopo
   una caduta riceve lo stato e riparte da lì. La frase intera resta solo sulla centrale finché non viene indovinata.
   Se chi organizza esce dalla pagina la partita va in pausa per tutti e riprende al suo ritorno; se la pagina viene
   ricaricata, la partita si ripristina con lo stesso codice e gli stessi montepremi.

   Indice: 1 configurazione · 2 utilità · 3 frasi e tabellone · 4 ruota · 5 vista · 6 ORGANIZZATORE · 7 GIOCATORE · 8 avvio

   Organizzatore → giocatore: welcome, st (stato), hb, hold, resume, who, full, closed
   Giocatore → organizzatore: join, act (mossa), ready, sync, leave */

/* ================================================================ 1. configurazione */
const QS = new URLSearchParams(location.search);
const SPEED = QS.has('fast') ? 0.12 : 1; // solo per i test automatici: tempi accorciati
const ms = (x) => Math.max(40, Math.round(x * SPEED));
const PREFIX = 'ruotarino-v1-';
const MAX_PLAYERS = 12;
const VOWELS = 'AEIOU';
const CONSONANTS = 'BCDFGHJKLMNPQRSTVWXYZ';
const VOWEL_COST = 500;
const MIN_WIN = 1000;          // chi risolve una manche classica incassa almeno questo
const SORPRESA = [500, 1000, 1500, 2500, 5000];
const RAPIDA_PRIZE = [2000, 3000];
const TRI_PRIZE = 1000;        // Triplete: 1.000 a frase...
const TRI_BONUS = 2000;        // ...e 5.000 in tutto se le indovina tutte e tre la stessa persona
const TRI_REND_MS = ms(6000);  // pausa tra una frase e l'altra del Triplete
const READY_S = 5;
const INTRO_MS = ms(3500);     // cartello "Manche N" all'inizio di ogni manche
const TURN_MS = ms(30000);     // tempo per scegliere: gira, vocale o soluzione
const CONS_MS = ms(20000);     // tempo per chiamare la consonante
const VOW_MS = ms(15000);
const SOLVE_MS = ms(50000);    // scrivere la soluzione dal telefono richiede tempo
const JOLLY_MS = ms(12000);
const AFTER_SPIN = ms(450);    // pausa dopo che la ruota si è fermata
const REND_MS = ms(10000);     // risultati della manche
const RAP_STEP = ms(1500);     // Rapida: una lettera ogni 1,5 s
const RAP_SOLVE = ms(20000);
const RAP_END = ms(9000);      // Rapida: resta una sola lettera nascosta, poi nessuno vince
const TILE_MS = 380;           // le lettere si girano una dopo l'altra
const HB_MS = 2000;
const RESEND_MS = 1500;
const ABSENT_MS = 12000;       // giocatore muto da 12 s: non lo aspetto
const TURN_DROP_MS = ms(12000);// chi ha il turno è scollegato da 12 s: tocca al prossimo
const QUIET_MS = 6000;
const STALE_MS = 30000;
const WAIT_MS = 8000;
const LOST_MS = 5000;
const NET_MAX_MS = 60000;
const FIND_MS = 90000;      // primo ingresso: cerco la partita fino a 90 s (chi l'ha creata può essere uscito un attimo dalla pagina)
const KEEP_MS = 30 * 60000;
const KEY = { name: 'rr_name', pid: 'rr_pid', host: 'rr_host', join: 'rr_join', seen: 'rr_seen', opts: 'rr_opts' };

// solo per i test: ?srv=host:porta usa un server di presentazione diverso da quello pubblico
const SRV = (() => {
  const v = QS.get('srv');
  if (!v) return null;
  const [host, port] = v.split(':');
  return { host, port: +port || 9000, path: '/', secure: false };
})();
// server per attraversare router e reti mobili: STUN per scoprire l'indirizzo pubblico, TURN di PeerJS come relè
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }];
const PONTE_MS = 3000; // collegamento diretto non ancora aperto dopo 3 s: provo anche il ponte
function peerOpts() { return Object.assign({ debug: 1 }, SRV ? SRV : { config: { iceServers: ICE, sdpSemantics: 'unified-plan' } }); }
function retrySignal(peer) {
  if (!peer || peer.destroyed || !peer.disconnected) return;
  if (peer.lastRetry && Date.now() - peer.lastRetry < 4000) return;
  peer.lastRetry = Date.now();
  try { peer.reconnect(); } catch (e) { /* riproverò al prossimo giro */ }
}

/* ================================================================ 2. utilità */
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* memoria piena o navigazione privata */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignorato */ } }
};
const tabMark = {
  get() { try { return sessionStorage.getItem('rr_tab') || ''; } catch (e) { return ''; } },
  set(v) { try { sessionStorage.setItem('rr_tab', v); } catch (e) { /* ignorato */ } },
  del() { try { sessionStorage.removeItem('rr_tab'); } catch (e) { /* ignorato */ } }
};
class Timers {
  constructor() { this.m = new Map(); }
  once(k, t, fn) { this.clear(k); this.m.set(k, setTimeout(() => { this.m.delete(k); fn(); }, t)); }
  every(k, t, fn) { this.clear(k); this.m.set(k, setInterval(fn, t)); }
  has(k) { return this.m.has(k); }
  clear(...ks) { ks.forEach((k) => { if (this.m.has(k)) { clearTimeout(this.m.get(k)); clearInterval(this.m.get(k)); this.m.delete(k); } }); }
  clearAll() { this.clear(...this.m.keys()); }
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
function rnd(n) { return Math.floor(Math.random() * n); }
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function clean(s, max) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max); }
function cleanName(s) { return clean(s, 14); }
function randId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
function money(n) { return Math.round(n).toLocaleString('it-IT') + ' €'; }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
function baseUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
function validCode(c) { return typeof c === 'string' && /^[A-Z0-9]{4}$/.test(c); }
function mod(a, n) { return ((a % n) + n) % n; }

const ui = new Timers();
function toast(msg, t) {
  const e = $('#toast');
  e.textContent = msg; e.classList.remove('hidden');
  ui.once('toast', t || 2600, () => e.classList.add('hidden'));
}
function show(name) {
  $$('.screen').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
  $('#snd').classList.toggle('hidden', name === 'game'); // in partita il pulsante è nella barra in alto
  if (name !== 'game') window.scrollTo(0, 0);
}
function onScreen(name) { return $('#s-' + name).classList.contains('on'); }
function setHold(cfg) {
  const h = $('#hold');
  if (!cfg) { h.classList.add('hidden'); return; }
  $('#hold-t').textContent = cfg.t;
  $('#hold-p').textContent = cfg.p;
  $('#hold-go').classList.toggle('hidden', !cfg.go);
  $('#hold-exit').classList.toggle('hidden', !cfg.exit);
  h.classList.toggle('banner', !!cfg.banner);
  h.classList.remove('hidden');
}

/* --- suoni (sintetizzati: niente file da scaricare) --- */
// suoni: libreria comune dei giochi (lib/suoni.js), sintetizzati al momento
const SFX_NAME = { bank: 'bankrupt', win: 'fanfare', info: 'turn' };
function sfx(k, n) {
  if (typeof Suoni === 'undefined') return;
  if (k === 'ding') Suoni.play('ding', { n, gap: TILE_MS / 1000 }); // un rintocco per ogni lettera che si gira
  else Suoni.play(SFX_NAME[k] || k, n);
  if (k === 'win') Suoni.play('applause', { dur: 2.4 });
}

let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (e) { /* non supportato */ }
}
function letSleep() { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }

const loading = {};
function loadScript(src, ready, done) {
  if (ready()) { done(true); return; }
  if (loading[src]) { loading[src].push(done); return; }
  loading[src] = [done];
  const s = document.createElement('script');
  s.src = src; s.async = false;
  const finish = (ok) => { const cbs = loading[src] || []; delete loading[src]; if (!ok) s.remove(); cbs.forEach((f) => f(ok)); };
  s.onload = () => finish(ready());
  s.onerror = () => finish(false);
  document.head.appendChild(s);
}

/* ================================================================ 3. frasi e tabellone */
function base(ch) { return ch.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase(); }
function isLetter(ch) { return /^[A-Z]$/.test(base(ch)); }
// tabellone visto dai giocatori: le lettere nascoste diventano "_", spazi e punteggiatura restano visibili
function mask(text, shown) { return Array.from(text).map((ch, i) => (isLetter(ch) && !shown(base(ch), i) ? '_' : ch)).join(''); }
function maskLetters(text, used) { return mask(text, (b) => used.includes(b)); }
function maskPos(text, pos) { const set = new Set(pos); return mask(text, (b, i) => set.has(i)); }
function hidden(text, used) { return Array.from(text).filter((ch) => isLetter(ch) && !used.includes(base(ch))).map(base); }
function letterPos(text) { return Array.from(text).map((ch, i) => (isLetter(ch) ? i : -1)).filter((i) => i >= 0); }
function plain(s) { return base(String(s || '')).replace(/[^A-Z0-9]/g, ''); }
function lev(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}
// soluzione giusta: si ignorano accenti, spazi e punteggiatura; nelle frasi lunghe si perdona un errore di battitura
function solved(guess, text) {
  const g = plain(guess); const t = plain(text);
  if (!g) return false;
  return g === t || (t.length >= 10 && Math.abs(g.length - t.length) <= 1 && lev(g, t) <= 1);
}
function fid(text) { let h = 2166136261; const s = plain(text); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

/* Tabellone 4 righe: 12, 14, 14, 12 caselle. Le parole vanno a capo intere; la frase viene centrata. */
const ROWS = [12, 14, 14, 12];
function layout(text) {
  const words = []; let pos = 0;
  text.split(' ').forEach((w) => { if (w) words.push({ w, at: pos }); pos += w.length + 1; });
  const wrap = (start) => {
    const lines = [];
    for (const wd of words) {
      const last = lines[lines.length - 1];
      if (last && last.len + 1 + wd.w.length <= ROWS[start + lines.length - 1]) { last.words.push(wd); last.len += 1 + wd.w.length; continue; }
      const r = start + lines.length;
      if (r > 3 || wd.w.length > ROWS[r]) return null;
      lines.push({ words: [wd], len: wd.w.length });
    }
    return lines;
  };
  let start = 1; let lines = wrap(1);
  if (!lines) { start = 0; lines = wrap(0); }
  if (!lines) return null;
  const cells = []; // [riga, colonna, indice nel testo]
  lines.forEach((ln, k) => {
    const r = start + k; const width = ROWS[r];
    let c = (14 - width) / 2 + Math.floor((width - ln.len) / 2);
    ln.words.forEach((wd, j) => {
      if (j) c++;
      for (let i = 0; i < wd.w.length; i++) cells.push([r, c + i, wd.at + i]);
      c += wd.w.length;
    });
  });
  return cells;
}
function fitsBoard(text) { const l = layout(text); return !!l && l.length === text.replace(/ /g, '').length; }

/* ================================================================ 4. ruota */
// 24 spicchi in senso orario partendo dall'alto. k: val, bank (Bancarotta), pass, jolly, radd (Raddoppio), sorp (Sorpresa)
const SLOTS = [
  { k: 'val', v: 500 }, { k: 'val', v: 300 }, { k: 'bank' }, { k: 'val', v: 700 }, { k: 'val', v: 400 }, { k: 'pass' },
  { k: 'val', v: 600 }, { k: 'val', v: 300 }, { k: 'radd', alt: 800 }, { k: 'val', v: 500 }, { k: 'val', v: 900 }, { k: 'jolly' },
  { k: 'val', v: 400 }, { k: 'val', v: 1000 }, { k: 'bank' }, { k: 'val', v: 300 }, { k: 'val', v: 600 }, { k: 'sorp', alt: 1500 },
  { k: 'val', v: 500 }, { k: 'val', v: 800 }, { k: 'val', v: 400 }, { k: 'val', v: 2000 }, { k: 'val', v: 700 }, { k: 'val', v: 500 }
];
const SLOT_COLORS = ['#e8484d', '#2f7be5', '#f29b1f', '#2db36b', '#9b59d0', '#18b5c9'];
function slotAt(i, special) {
  const s = SLOTS[i];
  if (!special && s.alt) return { k: 'val', v: s.alt };
  return s;
}
function slotLabel(s) {
  return s.k === 'val' ? String(s.v) : { bank: 'BANCAROTTA', pass: 'PASSA', jolly: 'JOLLY', radd: 'RADDOPPIO', sorp: 'SORPRESA' }[s.k];
}
const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, text) {
  const e = document.createElementNS(SVGNS, tag);
  Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
  if (text !== undefined) e.textContent = text;
  return e;
}
function drawWheel(g, special, r, labels, mult) {
  g.textContent = '';
  const n = SLOTS.length; const step = 360 / n; const k = mult || 1;
  for (let i = 0; i < n; i++) {
    const s = slotAt(i, special);
    const a0 = (i * step - 90) * Math.PI / 180; const a1 = ((i + 1) * step - 90) * Math.PI / 180;
    const fill = s.k === 'bank' ? '#141414' : s.k === 'pass' ? '#f4f4f4' : s.k === 'jolly' ? '#7b2ff2' : s.k === 'radd' ? '#ffc93c' : s.k === 'sorp' ? '#ff4fa3' : SLOT_COLORS[i % SLOT_COLORS.length];
    g.appendChild(svg('path', { d: `M0,0 L${(r * Math.cos(a0)).toFixed(2)},${(r * Math.sin(a0)).toFixed(2)} A${r},${r} 0 0 1 ${(r * Math.cos(a1)).toFixed(2)},${(r * Math.sin(a1)).toFixed(2)} Z`, fill, stroke: '#ffffff55', 'stroke-width': '0.7', class: 'slice' }));
    if (!labels) continue;
    const t = svg('text', { class: 'slott' + (s.k !== 'val' ? ' sp' : '') + (s.k === 'pass' || s.k === 'radd' ? ' dark' : ''), transform: `rotate(${i * step + step / 2}) translate(0,${-r + 7}) rotate(90)`, x: 0, y: 0 });
    const lab = s.k === 'val' ? String(s.v * k) : slotLabel(s);
    t.textContent = lab;
    t.setAttribute('font-size', s.k === 'val' ? (lab.length > 3 ? 8.4 : 10.5) : 6.2);
    g.appendChild(t);
  }
  // perni di metallo sul bordo, tra uno spicchio e l'altro: sono loro a far scattare la linguetta
  for (let i = 0; i < n; i++) {
    const a = (i * step - 90) * Math.PI / 180;
    g.appendChild(svg('circle', { cx: ((r - 2.6) * Math.cos(a)).toFixed(2), cy: ((r - 2.6) * Math.sin(a)).toFixed(2), r: labels ? 1.9 : 1.6, class: 'peg' }));
  }
}
function drawBulbs(g, r, n) {
  g.textContent = '';
  for (let i = 0; i < n; i++) {
    const a = (i * 360 / n - 90) * Math.PI / 180;
    g.appendChild(svg('circle', { cx: (r * Math.cos(a)).toFixed(2), cy: (r * Math.sin(a)).toFixed(2), r: 2.5, class: 'bulb b' + (i % 2) }));
  }
}
/* Animazione: tutti i dispositivi ricevono gli stessi angoli di partenza e arrivo e la stessa durata,
   quindi la ruota si ferma ovunque sullo stesso spicchio. */
const W = { id: '', from: 0, to: 0, dur: 0, t0: 0, frame: 0, angle: 0, lastSlot: -1, sound: false };
function wheelAngle(a) {
  W.angle = a;
  $('#wrot').style.transform = 'rotate(' + a.toFixed(2) + 'deg)'; // livello a parte: la scheda video lo ruota senza ridisegnare il resto
  // linguetta: un perno appena passato la spinge di lato, poi torna al centro
  const ph = mod(a, 15); const moving = wheelSpinning();
  const defl = moving && ph < 6 ? 26 * (1 - ph / 6) : 0;
  $('#flap').setAttribute('transform', `rotate(${(-defl).toFixed(1)} 0 -118)`);
  if (W.sound) {
    const slot = Math.floor(mod(-a, 360) / 15);
    if (slot !== W.lastSlot) { if (W.lastSlot >= 0) sfx('tick'); W.lastSlot = slot; }
  }
}
function ease(t) { return 1 - Math.pow(1 - t, 3.2); }
function spinWheel(sp, sound) {
  if (!sp || sp.id === W.id) return;
  cancelAnimationFrame(W.frame);
  Object.assign(W, { id: sp.id, from: sp.from, to: sp.to, dur: sp.dur, t0: performance.now() - (sp.ago || 0), sound, lastSlot: -1 });
  const frame = () => {
    const t = Math.min(1, (performance.now() - W.t0) / W.dur);
    wheelAngle(W.from + (W.to - W.from) * ease(t));
    if (t < 1) W.frame = requestAnimationFrame(frame);
    else if (V.s && V.s.phase !== 'spin') $('#s-game').classList.remove('spinning'); // ruota ferma: torna il tabellone
  };
  if (performance.now() - W.t0 >= W.dur) wheelAngle(W.to); else frame();
}
function wheelSpinning() { return W.id && performance.now() - W.t0 < W.dur; }

/* ================================================================ 5. vista (uguale per organizzatore e giocatori) */
let V = { s: null, me: null, tv: false, host: false, board: '', cells: null, cellEls: null, ri: -1, msgId: '', tf: 0, special: null, wheelRound: -1 };
function viewReset() { V = Object.assign(V, { s: null, board: '', cells: null, cellEls: null, ri: -1, msgId: '', special: null }); }
function meIn(s) { return s.players.find((p) => p.id === V.me) || null; }
function nameOf(s, id) { const p = s.players.find((x) => x.id === id); return p ? p.name : '?'; }

function render(s) {
  const prev = V.s; V.s = s;
  try { soundFor(prev, s); } catch (e) { /* i suoni non devono mai bloccare il gioco */ }
  if (s.phase === 'lobby') { renderLobbyState(s); return; }
  if (s.phase === 'end') { renderEnd(s); return; }
  if (!onScreen('game')) show('game');
  const wk = (s.special ? 1 : 0) + ':' + (s.mult || 1);
  if (V.special !== wk) { V.special = wk; drawWheel($('#wheel-rot'), s.special, 100, true, s.mult || 1); wheelAngle(s.wheel.a); }
  $('#s-game').classList.toggle('double', (s.mult || 1) > 1);
  $('#s-game').classList.toggle('fast', s.round.kind !== 'classica'); // Rapida e Triplete: niente ruota, tabellone più grande
  renderHeader(s);
  renderBoard(s, prev);
  renderPlayers(s);
  renderMsg(s);
  renderTimer(s);
  const mySpin = s.turn === V.me || V.tv;
  if (s.wheel.sp) spinWheel(s.wheel.sp, mySpin && s.phase === 'spin'); else if (!wheelSpinning()) wheelAngle(s.wheel.a);
  $('#s-game').classList.toggle('spinning', s.phase === 'spin' || (s.phase === 'cons' && wheelSpinning()));
  renderControls(s);
  renderOverlays(s);
  // tocca a me (turno nuovo o prenotazione accettata): il telefono vibra e la chat si chiude, così vedo i pulsanti
  const gotTurn = V.me && s.turn === V.me && ['turn', 'jolly'].includes(s.phase) && (!prev || prev.turn !== V.me);
  const gotBook = V.me && s.phase === 'rsolve' && s.rap.booked === V.me && (!prev || prev.phase !== 'rsolve');
  if ((gotTurn || gotBook) && !V.tv) {
    if (CH.open) chatOpen(false);
    try { if (navigator.vibrate) navigator.vibrate(120); } catch (e) { /* non supportato */ }
    if (gotTurn) sfx('info');
  }
}
// suoni legati ai cambi di fase. Quelli "d'ambiente" li fa lo schermo grande (o, senza TV, chi organizza);
// i telefoni suonano per le cose loro: il proprio turno, le proprie lettere, la propria prenotazione
function soundFor(prev, s) {
  if (!prev) return;
  const amb = V.tv || (V.host && !s.tvHost);
  if (s.phase === 'lobby') {
    if (!V.host || prev.phase !== 'lobby') return;
    const on = (x) => x.players.filter((p) => p.on).length; const rd = (x) => x.players.filter((p) => p.on && p.ready).length;
    if (on(s) > on(prev)) sfx('join'); else if (rd(s) > rd(prev)) sfx('ready');
    if (s.cd && s.cd !== prev.cd) sfx('countdown', { n: s.cd });
    return;
  }
  const mine = V.me && s.turn === V.me;
  if (s.phase === 'spin' && prev.phase !== 'spin' && (amb || mine)) sfx('spin');
  if (s.round && (!prev.round || prev.ri !== s.ri || (prev.round.sub || 0) !== (s.round.sub || 0)) && amb) sfx('go'); // manche nuova
  if (s.rend && !prev.rend && amb) sfx('reveal');
}
function renderHeader(s) {
  const r = s.round;
  $('#g-round').textContent = r.kind === 'rapida' ? 'Rapida' : r.kind === 'triplete' ? 'Triplete ' + r.sub + '/3' : 'Manche ' + r.n + ' di ' + s.classics + ((s.mult || 1) > 1 ? ' · valori ×2' : '');
  $('#g-cat').textContent = r.kind === 'triplete' ? 'Tema: ' + r.cat : r.cat;
  const used = $('#g-used');
  if (used.dataset.k === r.used + r.kind) return;
  used.dataset.k = r.used + r.kind; used.textContent = '';
  Array.from(VOWELS + CONSONANTS).sort().forEach((l) => {
    const b = el('i', r.used.includes(l) ? 'u' : '', l);
    if (VOWELS.includes(l)) b.classList.add('v');
    used.appendChild(b);
  });
  used.classList.toggle('hidden', r.kind !== 'classica');
}
function renderBoard(s, prev) {
  const board = $('#board');
  const text = s.round.board;
  if (V.ri !== s.ri || !V.cells || V.board.length !== text.length) {
    V.ri = s.ri; V.cells = layout(text) || []; V.board = text.replace(/[^ ]/g, '_');
    board.textContent = '';
    V.cellEls = {};
    const grid = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 14; c++) {
      const d = el('div', 'tile' + ((r === 0 || r === 3) && (c === 0 || c === 13) ? ' corner' : ''));
      board.appendChild(d); grid.push(d);
    }
    V.cells.forEach(([r, c, i]) => { const d = grid[r * 14 + c]; d.classList.add('slot'); V.cellEls[i] = d; });
  }
  // lettere appena scoperte: si girano una dopo l'altra
  let k = 0;
  const nFresh = prev && prev.ri === s.ri ? Array.from(text).filter((ch, i) => isLetter(ch) && V.board[i] === '_').length : 0;
  const step = nFresh > 6 ? 110 : TILE_MS;
  Array.from(text).forEach((ch, i) => {
    const d = V.cellEls[i]; if (!d) return;
    const was = V.board[i];
    if (ch === '_') { d.textContent = ''; d.classList.remove('on', 'flip', 'lit'); d.classList.add('slot'); return; }
    if (!isLetter(ch)) { d.textContent = ch; d.classList.add('on', 'punct'); return; }
    if (was === ch && d.classList.contains('on')) return;
    const fresh = prev && prev.ri === s.ri && was === '_';
    d.textContent = ch;
    if (fresh) {
      d.classList.add('lit'); d.classList.remove('on');
      const delay = k++ * step;
      d.style.animationDelay = delay + 'ms';
      setTimeout(() => { d.classList.add('on', 'flip'); d.classList.remove('lit'); }, delay);
      setTimeout(() => d.classList.remove('flip'), delay + 600);
    } else { d.classList.add('on'); d.classList.remove('lit'); }
  });
  V.board = text;
}
const AV_COLORS = ['#e8484d', '#2f7be5', '#f29b1f', '#2db36b', '#9b59d0', '#18b5c9', '#ff4fa3', '#c9a227', '#5a6ff0', '#e0632b', '#1fa58f', '#b0479b'];
function avColor(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; }
// cifre che salgono o scendono a scatti, come su un tabellone luminoso
function countTo(node, to) {
  const from = +(node.dataset.v || 0);
  node.dataset.v = to;
  if (from === to || document.hidden) { node.textContent = money(to); return; }
  const t0 = performance.now(); const dur = 700;
  const step = () => {
    if (+node.dataset.v !== to) return;
    const t = Math.min(1, (performance.now() - t0) / dur);
    node.textContent = money(from + (to - from) * (1 - Math.pow(1 - t, 3)));
    if (t < 1) requestAnimationFrame(step); else node.classList.toggle('up', to > from);
  };
  node.classList.remove('up'); step();
}
function renderPlayers(s) {
  const box = $('#g-players');
  const ids = s.players.map((p) => p.id).join(',');
  if (box.dataset.ids !== ids || !box.nodes) { box.dataset.ids = ids; box.textContent = ''; box.nodes = new Map(); }
  s.players.forEach((p) => {
    let d = box.nodes.get(p.id);
    if (!d) {
      d = el('div', 'pl'); box.nodes.set(p.id, d);
      const av = el('div', 'av', (p.name || '?').slice(0, 1).toUpperCase()); av.style.background = avColor(p.id);
      const info = el('div', 'pi');
      const pm = el('div', 'pm'); pm.append(el('span', 'pbl', 'Manche'), el('span', 'pb'));
      info.append(el('div', 'pn'), pm, el('div', 'pt'));
      d.append(av, info); box.appendChild(d);
    }
    d.className = 'pl' + (p.id === s.turn || (s.rap && s.rap.booked === p.id) ? ' turn' : '') + (p.on ? '' : ' off') + (p.id === V.me ? ' me' : '')
      + (s.rap && s.rap.out.includes(p.id) ? ' out' : '');
    const pn = d.querySelector('.pn'); pn.textContent = p.name;
    if (p.jolly) pn.appendChild(el('span', 'jl', '★'.repeat(p.jolly)));
    countTo(d.querySelector('.pb'), p.bank);
    const pt = d.querySelector('.pt'); pt.textContent = ''; pt.append(el('span', 'ptl', 'Totale'), el('span', 'ptv', money(p.total)));
  });
}
const SPLASH = { tri: 'TRIPLETE!', bank: 'BANCAROTTA!', pass: 'PASSA!', jolly: 'JOLLY!', radd: 'RADDOPPIO!', sorp: 'SORPRESA!', vocali: 'SOLO VOCALI!', win: 'RISOLTO!', book: 'PRENOTATO!' };
function splash(x, sub) {
  const e = $('#splash');
  e.textContent = ''; e.append(el('b', null, SPLASH[x] || x)); if (sub) e.append(el('small', null, sub));
  e.className = 'splash ' + x;
  void e.offsetWidth; e.classList.add('go');
  ui.once('splash', 1700, () => { e.className = 'splash hidden'; });
}
function renderMsg(s) {
  const m = s.msg || { t: '' };
  const box = $('#g-msg');
  box.textContent = m.t; box.className = 'msg ' + (m.k || '');
  if (s.phase === 'turn' && s.turn && m.who && m.who !== s.turn) box.appendChild(el('small', null, 'Ora tocca a ' + (s.turn === V.me ? 'te' : nameOf(s, s.turn))));
  if (m.id && m.id !== V.msgId) {
    const first = !V.msgId; V.msgId = m.id;
    if (first) return;
    if (m.x && m.x !== 'win' && (V.tv || m.who === V.me || m.x === 'vocali' || m.x === 'tri')) splash(m.x, m.who && m.who !== V.me ? nameOf(s, m.who) : '');
    if (m.x === 'win' || m.x === 'bank') { const f = $('.boardframe'); f.classList.remove('party', 'alarm'); void f.offsetWidth; f.classList.add(m.x === 'win' ? 'party' : 'alarm'); ui.once('party', 3200, () => f.classList.remove('party', 'alarm')); }
    if (V.tv || m.who === V.me || m.k === 'win') {
      if (m.k === 'ok') sfx('ding', m.n); else if (m.k === 'ko') sfx('ko'); else if (m.k === 'bank') sfx('bank');
      else if (m.k === 'win') sfx('win'); else if (m.k === 'jolly') sfx('jolly'); else if (m.k === 'book') sfx('book');
    }
  }
}
function renderTimer(s) {
  const bar = $('#g-timer'); const fill = bar.querySelector('i');
  cancelAnimationFrame(V.tf);
  if (!s.timer || s.hold) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  const end = performance.now() + s.timer.left; const dur = s.timer.dur;
  const tick = () => {
    const left = Math.max(0, end - performance.now());
    fill.style.width = (100 * left / dur) + '%';
    bar.classList.toggle('warn', left < 5000 * SPEED + 1);
    const sec = Math.ceil(left / 1000 / SPEED);
    if (sec >= 1 && sec <= 5 && left > 0 && (V.tv || (V.me && s.turn === V.me) || (s.rap && s.rap.booked === V.me))) {
      const k = s.op + ':' + s.phase + ':' + sec;
      if (V.cdKey !== k) { V.cdKey = k; sfx('countdown', { n: sec }); }
    }
    if (left > 0) V.tf = requestAnimationFrame(tick);
  };
  tick();
}
function panel(id) { ['k-wait', 'k-main', 'k-keys', 'k-solve', 'k-jolly', 'k-book'].forEach((k) => $('#' + k).classList.toggle('hidden', k !== id)); $('#s-game').classList.toggle('bigctl', id === 'k-keys' || id === 'k-solve'); }
function waitText(t) { panel('k-wait'); $('#k-wait').textContent = t; }
function renderControls(s) {
  const me = meIn(s);
  const ctl = $('#ctl');
  ctl.classList.toggle('hidden', V.tv && !me);
  const busy = pendingFor(s);
  const mine = me && s.turn === V.me;
  const r = s.round;
  if (s.phase === 'rend') { waitText(s.rend && s.rend.more ? 'Arriva la frase successiva…' : 'Prossima manche tra poco…'); return; }
  if (!me) { panel('k-wait'); $('#k-wait').textContent = ''; ctl.classList.add('hidden'); return; }
  if (busy) { waitText('Un attimo…'); return; }
  switch (s.phase) {
    case 'intro': waitText(r.kind === 'rapida' ? 'Preparati: nella Rapida vince chi prenota per primo!' : r.kind === 'triplete' ? 'Preparati: tre frasi, vince chi prenota per primo!' : 'Si comincia…'); break;
    case 'turn':
      if (!mine) { waitText('Tocca a ' + nameOf(s, s.turn)); break; }
      panel('k-main');
      $('#b-spin').disabled = !s.consLeft;
      $('#b-spin').textContent = s.consLeft ? 'Gira la ruota' : 'Restano solo vocali';
      $('#b-vowel').disabled = (me.bank < VOWEL_COST && s.consLeft) || !s.vowLeft;
      $('#b-vowel').querySelector('small').textContent = !s.vowLeft ? 'finite' : me.bank < VOWEL_COST ? (s.consLeft ? 'servono 500' : 'restano solo vocali') : '500';
      break;
    case 'spin': waitText(mine ? 'La ruota gira…' : nameOf(s, s.turn) + ' ha girato la ruota…'); break;
    case 'cons':
      if (!mine) { waitText(nameOf(s, s.turn) + ' sceglie una consonante'); break; }
      renderKeys(s, CONSONANTS, s.slot && s.slot.k === 'val' ? 'Scegli una consonante: ' + money(s.slot.v) + ' per lettera'
        : s.slot && s.slot.k === 'radd' ? 'Raddoppio! Scegli una consonante' : 'Sorpresa! Scegli una consonante');
      break;
    case 'vow':
      if (!mine) { waitText(nameOf(s, s.turn) + ' compra una vocale'); break; }
      renderKeys(s, VOWELS, me.bank >= VOWEL_COST ? 'Scegli la vocale (costa 500)' : 'Scegli la vocale');
      break;
    case 'solve':
      if (!mine) { waitText(nameOf(s, s.turn) + ' prova a risolvere…'); break; }
      openSolve(s);
      break;
    case 'jolly':
      if (!mine) { waitText(nameOf(s, s.turn) + ' decide se usare il Jolly'); break; }
      panel('k-jolly');
      break;
    case 'rapida':
      if (s.rap.out.includes(V.me)) { waitText(r.kind === 'triplete' ? 'Hai sbagliato questa frase: aspetta la prossima' : 'Hai già sbagliato questa Rapida: aspetta la prossima manche'); break; }
      panel('k-book');
      break;
    case 'rsolve':
      if (s.rap.booked !== V.me) { waitText(nameOf(s, s.rap.booked) + ' ha prenotato e prova a risolvere…'); break; }
      openSolve(s);
      break;
    default: waitText('');
  }
}
function renderKeys(s, set, title) {
  panel('k-keys');
  $('#k-keys-t').textContent = title;
  const box = $('#keys');
  if (box.dataset.set !== set) {
    box.dataset.set = set; box.textContent = '';
    Array.from(set).forEach((l) => {
      const b = el('button', 'key', l); b.type = 'button'; b.dataset.l = l;
      b.addEventListener('click', () => doAct('letter', { l }));
      box.appendChild(b);
    });
  }
  box.classList.toggle('vow', set === VOWELS);
  box.querySelectorAll('button').forEach((b) => { b.disabled = s.round.used.includes(b.dataset.l); });
}
function openSolve(s) {
  const wasOpen = !$('#k-solve').classList.contains('hidden');
  panel('k-solve');
  const key = s.phase + s.ri + ':' + s.op;
  if (!wasOpen || $('#solve-in').dataset.k !== key) {
    const inp = $('#solve-in'); inp.dataset.k = key;
    if (!wasOpen) inp.value = '';
    $('#b-solve-no').classList.toggle('hidden', s.phase === 'rsolve');
    setTimeout(() => { try { inp.focus(); } catch (e) { /* ignorato */ } }, 60);
  }
}
function renderOverlays(s) {
  const intro = $('#intro');
  if (s.phase === 'intro') {
    const k = s.round.kind;
    $('#intro-k').textContent = k === 'rapida' ? 'Rapida · in palio ' + money(s.round.prize) : k === 'triplete' ? 'Triplete · 3 frasi, 1.000 € l\'una · 5.000 € se le prendi tutte'
      : (s.mult || 1) > 1 ? 'Ultima manche · valori doppi!' : 'Manche ' + s.round.n + ' di ' + s.classics;
    $('#intro-t').textContent = k === 'rapida' ? 'Prenota per primo!' : k === 'triplete' ? 'Triplete!' : (s.turn ? 'Comincia ' + nameOf(s, s.turn) : 'Si gira!');
    $('#intro-c').textContent = (k === 'triplete' ? 'Tema: ' : 'Categoria: ') + s.round.cat + (s.round.hard ? ' · frase difficile' : '');
    intro.classList.remove('hidden');
  } else intro.classList.add('hidden');
  const rend = $('#rend');
  if (s.phase === 'rend' && s.rend) {
    const R = s.rend;
    const key = s.game + ':' + s.ri + ':' + (s.round.sub || 0) + ':' + (R.winner || '');
    const fresh = rend.dataset.k !== key; rend.dataset.k = key;
    if (fresh) {
    const tri = s.round.kind === 'triplete' ? 'Frase ' + s.round.sub + ' di 3: ' : '';
    $('#rend-t').textContent = R.bonus ? 'TRIPLETE! ' + (R.winner === V.me ? 'Le hai prese tutte e tre!' : nameOf(s, R.winner) + ' le prende tutte e tre!')
      : tri + (R.winner ? (R.winner === V.me ? 'hai indovinato!' : nameOf(s, R.winner) + ' ha indovinato!') : 'nessuno ha indovinato');
    if (!tri && !R.bonus) $('#rend-t').textContent = $('#rend-t').textContent.charAt(0).toUpperCase() + $('#rend-t').textContent.slice(1);
    const rp = $('#rend-p'); rp.textContent = '';
    R.phrase.split(' ').forEach((w) => { const wd = el('span', 'rw'); Array.from(w).forEach((c, i) => { const t = el('i', null, c); t.style.animationDelay = (i * 40) + 'ms'; wd.appendChild(t); }); rp.appendChild(wd); });
    const list = $('#rend-list'); list.textContent = '';
    if (R.winner) {
      const row = el('div', 'rrow win'); const g = el('b'); row.append(el('span', null, '🏆 ' + nameOf(s, R.winner)), g); list.appendChild(row);
      g.dataset.v = 0; countTo(g, R.gain);
    }
    const sorted = s.players.slice().sort((a, b) => b.total - a.total); const pos = places(sorted, (p) => p.total);
    sorted.forEach((p, i) => {
      const row = el('div', 'rrow' + (p.id === V.me ? ' me' : ''));
      row.append(el('span', null, pos[i] + '. ' + p.name), el('b', null, money(p.total)));
      list.appendChild(row);
    });
    }
    const last = s.ri + 1 >= s.nRounds && !R.more;
    $('#rend-h').textContent = R.more ? 'Arriva la frase successiva…' : last ? 'Ultima manche conclusa: arriva la classifica finale' : 'Prossima manche tra poco…';
    $('#rend-next').classList.toggle('hidden', !V.host);
    $('#rend-next').textContent = R.more ? 'Prossima frase' : last ? 'Classifica finale' : 'Prossima manche';
    if (fresh || rend.classList.contains('hidden')) { rend.classList.remove('hidden'); if (fresh && R.winner && (R.winner === V.me || V.tv)) confetti(); }
  } else { rend.classList.add('hidden'); rend.dataset.k = ''; }
}
function confetti() {
  const box = el('div', 'confetti');
  const colors = ['#e8484d', '#2f7be5', '#f29b1f', '#2db36b', '#ffc93c', '#ffffff'];
  for (let i = 0; i < 70; i++) {
    const c = el('i');
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDuration = (2.2 + Math.random() * 2.2) + 's';
    c.style.animationDelay = (Math.random() * 0.8) + 's';
    box.appendChild(c);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 5500);
}
function setReadyLabel(btn, ready) {
  btn.classList.toggle('on', ready); btn.setAttribute('aria-pressed', ready ? 'true' : 'false');
  btn.textContent = ready ? 'Pronto ✓' : 'Sono pronto';
  if (ready) btn.appendChild(el('small', null, 'tocca per annullare'));
}
function renderLobbyState(s) {
  if (V.host) { renderLobby(s); if (!onScreen('lobby')) show('lobby'); return; }
  if (!onScreen('wait')) show('wait');
  const me = meIn(s);
  $('#w-hello').textContent = 'Ciao ' + (me ? me.name : '') + '!';
  setReadyLabel($('#w-ready'), !!(me && me.ready));
  const info = $('#w-readyinfo');
  const on = s.players.filter((p) => p.on);
  if (s.cd) { info.textContent = 'Tutti pronti! Si parte tra ' + s.cd + '…'; info.className = 'readyinfo go'; } else { info.textContent = on.filter((p) => p.ready).length + ' su ' + on.length + ' pronti'; info.className = 'readyinfo'; }
  fillPlist($('#w-list'), s);
}
function fillPlist(box, s) {
  box.textContent = '';
  s.players.forEach((p) => {
    const c = el('span', 'pchip' + (p.on ? '' : ' off'));
    c.appendChild(el('span', null, p.name + (p.id === V.me ? ' (tu)' : '')));
    if (p.ready) c.appendChild(el('span', 'ok', '✓'));
    box.appendChild(c);
  });
}
// posizioni con i pari merito (1, 1, 3, ...) e nomi in elenco ("Anna, Luca e Sara")
function places(list, val) { return list.map((x) => 1 + list.filter((y) => val(y) > val(x)).length); }
function names(list) { const n = list.map((p) => p.name); return n.length > 3 ? n.length + ' giocatori' : n.length > 1 ? n.slice(0, -1).join(', ') + ' e ' + n[n.length - 1] : n.join(''); }
function renderEnd(s) {
  setHold(null);
  if (!onScreen('end')) {
    show('end');
    const rank = s.end.rank;
    const pos = places(rank, (p) => p.total); // pari merito: stessa posizione
    const top = rank.filter((p, i) => pos[i] === 1);
    const pod = $('#e-podium'); pod.textContent = '';
    [1, 0, 2].forEach((i) => {
      const p = rank[i]; if (!p) return;
      const d = el('div', 'pod p' + Math.min(3, pos[i]) + (p.id === V.me ? ' me' : ''));
      d.append(el('div', 'pname', p.name), el('div', 'pval', money(p.total)), el('div', 'pbar', String(pos[i])));
      pod.appendChild(d);
    });
    const list = $('#e-list'); list.textContent = '';
    rank.slice(3).forEach((p, i) => { const r = el('div', 'rrow' + (p.id === V.me ? ' me' : '')); r.append(el('span', null, pos[i + 3] + '. ' + p.name), el('b', null, money(p.total))); list.appendChild(r); });
    const iWin = top.some((p) => p.id === V.me);
    $('#e-title').textContent = !rank.length ? 'Partita finita'
      : top.length > 1 ? (iWin ? 'Pareggio! Primi a pari merito' : 'Pareggio tra ' + names(top) + '!')
        : iWin ? 'Hai vinto!' : 'Ha vinto ' + top[0].name + '!';
    const winner = rank.length && (V.tv || iWin);
    if (V.tv || V.host || winner) {
      sfx('drumroll', { dur: 1.1 });
      ui.once('endsnd', 1250, () => { if (winner) confetti(); sfx('fanfare'); Suoni.play('applause', { dur: 3 }); });
    }
  }
  $('#e-again').classList.toggle('hidden', !V.host);
  $('#e-wait').classList.toggle('hidden', V.host);
}

/* --- chat: in sala d'attesa e durante la partita ---
   Chi organizza tiene gli ultimi 60 messaggi e li manda a tutti; chi entra o rientra li riceve insieme al benvenuto.
   Sulla TV i messaggi compaiono come fumetti; sul telefono c'è la finestra della chat (con il numero dei non letti). */
const CHAT_MAX = 60;
const EMOJI_ONLY = /^(\p{Extended_Pictographic}|\uFE0F|\u200D|\s){1,8}$/u;
function cleanChat(s) { return clean(s, 200); }
function sanitizeMsg(m) {
  if (!m || typeof m !== 'object') return null;
  const text = cleanChat(m.text); if (!text) return null;
  return { id: String(m.id || '').slice(0, 40), name: cleanName(m.name) || '?', ts: +m.ts || Date.now(), text };
}
const CH = { list: [], unread: 0, open: false };
function chatReset(list) { CH.list = (list || []).map(sanitizeMsg).filter(Boolean).slice(-CHAT_MAX); CH.unread = 0; renderChats(true); }
function chatAdd(m, quiet) {
  m = sanitizeMsg(m); if (!m) return;
  CH.list.push(m); if (CH.list.length > CHAT_MAX) CH.list.shift();
  renderChats(false);
  if (quiet || m.id === V.me) return;
  if (onScreen('game')) {
    if (!CH.open) { CH.unread++; renderBadge(); bubble(m); }
  } else sfx('pop');
}
function renderChats(full) { ['l-chat', 'w-chat', 'g-chat'].forEach((id) => renderChatLog($('#' + id + ' .chatlog'), full)); }
// aggiunge solo i messaggi nuovi; ridisegna tutto solo se la lista è ripartita da capo
function renderChatLog(log, full) {
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const head = CH.list.length ? CH.list[0].ts + CH.list[0].id : '';
  if (full || +(log.dataset.count || 0) > CH.list.length || (log.dataset.first || '') !== head) { log.textContent = ''; log.dataset.count = '0'; }
  log.dataset.first = head;
  if (!CH.list.length) { log.textContent = ''; log.appendChild(el('p', 'empty', 'Nessun messaggio. Saluta gli altri!')); log.dataset.count = '0'; return; }
  const empty = log.querySelector('.empty'); if (empty) empty.remove();
  for (let i = +(log.dataset.count || 0); i < CH.list.length; i++) {
    const m = CH.list[i];
    const d = el('div', 'cmsg' + (m.id === V.me ? ' me' : '') + (EMOJI_ONLY.test(m.text) ? ' emoji' : ''));
    d.append(el('b', null, m.name), document.createTextNode(m.text));
    log.appendChild(d);
  }
  log.dataset.count = String(CH.list.length);
  if (atBottom || CH.list[CH.list.length - 1].id === V.me) log.scrollTop = log.scrollHeight;
}
function renderBadge() { const b = $('#g-chatn'); b.textContent = CH.unread > 9 ? '9+' : String(CH.unread); b.classList.toggle('hidden', !CH.unread); }
// fumetto che compare per qualche secondo (sempre sulla TV, sul telefono quando la chat è chiusa)
function bubble(m) {
  const box = $('#bubbles');
  const d = el('div', 'bub' + (EMOJI_ONLY.test(m.text) ? ' emoji' : ''));
  d.append(el('b', null, m.name), document.createTextNode(' ' + m.text));
  box.appendChild(d);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => d.classList.add('out'), 4200);
  setTimeout(() => d.remove(), 4800);
}
function chatOpen(open) {
  CH.open = open;
  $('#g-chatbox').classList.toggle('hidden', !open);
  if (open) { CH.unread = 0; renderBadge(); const log = $('#g-chat .chatlog'); log.scrollTop = log.scrollHeight; }
}
function sendChat(text) {
  const t = cleanChat(text); if (!t) return false;
  if (H) { if (!H.players.has('host')) return false; hostChat('host', t); return true; }
  if (P && connOpen()) { try { P.conn.send({ t: 'chat', text: t }); } catch (e) { return false; } return true; }
  toast('Non sei collegato, riprova tra un attimo'); return false;
}
['l-chat', 'w-chat', 'g-chat'].forEach((id) => {
  const root = $('#' + id); const form = root.querySelector('.chatin'); const inp = form.querySelector('input');
  form.addEventListener('submit', (e) => { e.preventDefault(); if (sendChat(inp.value)) inp.value = ''; });
  root.querySelectorAll('.quick button').forEach((b) => b.addEventListener('click', () => sendChat(b.textContent)));
});
$('#g-chatbtn').addEventListener('click', () => chatOpen(!CH.open));
$('#g-chatclose').addEventListener('click', () => chatOpen(false));

/* --- mosse dal pannello: valgono per l'organizzatore che gioca e per i giocatori --- */
function pendingFor(s) { return !V.host && P && P.pend && pendAlive(P.pend, s); }
function doAct(a, extra) {
  const s = V.s; if (!s) return;
  const m = Object.assign({ a, op: s.op, k: s.rap ? s.rap.k : 0 }, extra || {});
  if (V.host) hostAct(H.players.get('host'), m);
  else if (P) playerAct(m);
}
$('#b-spin').addEventListener('click', () => doAct('spin'));
$('#b-vowel').addEventListener('click', () => doAct('vowel'));
$('#b-solve').addEventListener('click', () => doAct('solve'));
$('#b-solve-no').addEventListener('click', () => doAct('cancel'));
$('#b-solve-send').addEventListener('click', sendSolve);
$('#solve-in').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendSolve(); } });
function sendSolve() {
  const t = clean($('#solve-in').value, 80);
  if (!plain(t)) { toast('Scrivi la frase'); return; }
  doAct('text', { text: t });
  $('#solve-in').blur();
}
$('#b-jolly-yes').addEventListener('click', () => doAct('jolly', { use: true }));
$('#b-jolly-no').addEventListener('click', () => doAct('jolly', { use: false }));
$('#b-book').addEventListener('click', () => doAct('book'));
$('#rend-next').addEventListener('click', () => { if (H && H.S.phase === 'rend' && !H.hold) advance(); });
// da tastiera (PC dell'organizzatore che gioca): lettere e barra spaziatrice per prenotare
document.addEventListener('keydown', (e) => {
  if (!V.s || !onScreen('game') || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
  const l = e.key.length === 1 ? e.key.toUpperCase() : '';
  if (!$('#k-keys').classList.contains('hidden') && l) {
    const b = $('#keys').querySelector('button[data-l="' + l + '"]'); if (b && !b.disabled) b.click();
  } else if (!$('#k-book').classList.contains('hidden') && e.key === ' ') { e.preventDefault(); $('#b-book').click(); }
});
$('#g-quit').addEventListener('click', () => {
  if (H) { if (confirm('Chiudere la partita per tutti?')) closeRoom(); }
  else if (P) { if (confirm('Uscire dalla partita?')) leaveGame(); }
  else show('home');
});
$('#e-home').addEventListener('click', () => {
  if (H) { if (confirm('Chiudere la sala?')) closeRoom(); return; }
  if (P) leaveGame(true);
  document.body.classList.remove('tv'); show('home');
});
$('#hold-go').addEventListener('click', () => { if (H && H.hold) { if (H.hold.reason === 'net') H.soloOk = true; resumeGame(); } });
$('#hold-exit').addEventListener('click', () => { if (P && confirm('Uscire dalla partita?')) leaveGame(); });

/* --- navigazione e moduli --- */
function segValue(id) { const b = $('#' + id + ' button.on'); return b ? b.dataset.v : null; }
function pressed(b, on) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
function setSeg(id, v) { $$('#' + id + ' button').forEach((b) => pressed(b, b.dataset.v === v)); }
$$('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  seg.querySelectorAll('button').forEach((x) => pressed(x, x === b));
  seg.dispatchEvent(new Event('change'));
}));
function go(name) {
  if (name === 'create') prepareCreate();
  if (name === 'join') prepareJoin();
  show(name);
}
$$('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));

/* ================================================================ 6. ORGANIZZATORE */
let H = null;
const FRASI_OK = () => typeof FRASI !== 'undefined' && Array.isArray(FRASI);
const HARD_OK = () => typeof FRASI_DIFFICILI !== 'undefined' && Array.isArray(FRASI_DIFFICILI);
function phraseCount() {
  if (!FRASI_OK()) return;
  $('#fcount').textContent = FRASI.length.toLocaleString('it-IT') + ' frasi da indovinare' + (HARD_OK() ? ' (più ' + FRASI_DIFFICILI.length + ' difficili)' : '') + (typeof TRIPLETE !== 'undefined' ? ' e ' + TRIPLETE.length + ' Triplete' : '');
}
// le frasi difficili arrivano da un file a parte: se non si caricano si gioca con quelle normali
function loadPhrases(done) { loadScript('frasi.js', FRASI_OK, (ok) => { phraseCount(); if (!ok) { if (done) done(false); return; } loadScript('frasi_difficili.js', HARD_OK, () => { phraseCount(); if (done) done(true); }); }); }

function prepareCreate() {
  const o = store.get(KEY.opts, {});
  setSeg('c-screen', o.dev === devType() && o.screen ? o.screen : (devType() === 'phone' ? 'play' : 'tv')); setSeg('c-rounds', String(o.rounds || 4)); setSeg('c-rapida', o.rapida === 0 ? '0' : '1'); setSeg('c-special', o.special === 0 ? '0' : '1'); setSeg('c-triplete', o.triplete === 0 ? '0' : '1');
  setSeg('c-frasi', ['norm', 'mix', 'diff'].includes(o.frasi) ? o.frasi : 'mix');
  $('#c-name').value = store.get(KEY.name, '');
  updateScreenHint();
  loadPhrases();
}
// telefono o tablet in mano (schermo touch e piccolo) oppure PC/TV
function devType() { try { return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820 ? 'phone' : 'big'; } catch (e) { return 'big'; } }
function updateScreenHint() {
  const tv = segValue('c-screen') === 'tv';
  if (tv && devType() === 'phone') { $('#c-namewrap').classList.add('hidden'); $('#c-screenhint').textContent = 'Attenzione: questo telefono farà solo da schermo (ad esempio collegato o duplicato sulla TV) e non potrai giocarci. Se vuoi giocare anche tu, scegli «Gioco anch\'io da qui».'; return; }
  $('#c-namewrap').classList.toggle('hidden', tv);
  $('#c-screenhint').textContent = tv ? 'Qui si vedono tabellone e ruota in grande; si gioca dai telefoni.' : 'Giochi da questo dispositivo insieme agli altri: tabellone e ruota si vedono su ogni telefono.';
}
$('#c-screen').addEventListener('change', updateScreenHint);
$('#c-open').addEventListener('click', () => {
  const tv = segValue('c-screen') === 'tv';
  const name = cleanName($('#c-name').value);
  if (!tv && !name) { toast('Scrivi il tuo nome'); return; }
  if (!FRASI_OK()) { toast('Un attimo: sto caricando le frasi…'); loadPhrases((ok) => { if (!ok) toast('Non riesco a caricare le frasi: controlla la connessione', 4000); }); return; }
  const settings = { tv, rounds: +segValue('c-rounds'), rapida: segValue('c-rapida') === '1', special: segValue('c-special') === '1', triplete: segValue('c-triplete') === '1', frasi: segValue('c-frasi') || 'mix', hostName: name };
  store.set(KEY.opts, { dev: devType(), screen: tv ? 'tv' : 'play', rounds: settings.rounds, rapida: settings.rapida ? 1 : 0, special: settings.special ? 1 : 0, triplete: settings.triplete ? 1 : 0, frasi: settings.frasi });
  if (name) store.set(KEY.name, name);
  openRoom(settings);
});

function newState(settings) {
  return { v: 0, op: 0, game: '', phase: 'lobby', ri: -1, nRounds: 0, classics: settings.rounds, special: settings.special,
    round: null, turn: null, slot: null, mult: 1, wheel: { a: 0, sp: null }, msg: null, rap: null, rend: null, end: null, cd: 0, tvHost: !!settings.tv };
}
function newHost(settings) {
  return { settings, code: null, peer: null, peerOpenAt: 0, keepCode: false, players: new Map(), S: newState(settings),
    secret: '', list: [], rpos: [], tri: null, chat: [], starter: null, spinIdx: 0, tm: null, hold: null, readyLeft: 0, t: new Timers() };
}
function openRoom(settings) {
  if (typeof Peer === 'undefined') { toast('Collegamento non disponibile: controlla la connessione e ricarica la pagina', 5000); return; }
  if (P) leaveGame(true);
  H = newHost(settings);
  if (!settings.tv) H.players.set('host', newPlayer('host', settings.hostName, null, true));
  hostScreens();
  push();
  startPeer();
  startHostTimers();
  saveHost(true);
}
function hostScreens() {
  viewReset();
  V.me = H.settings.tv ? null : 'host'; V.tv = H.settings.tv; V.host = true;
  document.body.classList.toggle('tv', H.settings.tv);
  document.body.classList.toggle('nochat', H.settings.tv); // la TV mostra i messaggi ma non scrive
  chatReset(H.chat); chatOpen(false);
  $('#l-site').textContent = baseUrl().replace(/^https?:\/\//, '');
  $('#l-code').textContent = H.code || '····';
  $('#l-qr').textContent = '';
  $('#l-status').textContent = 'Collegamento in corso…';
  $('#h-resume').classList.add('hidden');
}
function startHostTimers() { H.t.every('beat', HB_MS, hostBeat); H.t.every('sig', SIG_EVERY_MS, sigCheck); keepAwake(); }
const SIG_EVERY_MS = 15000; const SIG_WAIT_MS = 6000;
// controllo periodico: il servizio di collegamento mi conosce ancora? Se no (collegamento mezzo morto dopo una pausa
// del telefono) mi ricollego con lo stesso codice, altrimenti chi prova a entrare vedrebbe "Partita non trovata"
function sigCheck() {
  const peer = H && H.peer;
  if (!peer || peer.destroyed || peer.disconnected || !peer.open || typeof Ponte === 'undefined' || !Ponte.check) return;
  if (document.visibilityState === 'hidden') return;
  Ponte.check(peer, SIG_WAIT_MS, (ok) => {
    if (ok !== false || !H || H.peer !== peer || peer.destroyed || peer.disconnected) return;
    if (H.S.phase === 'lobby') $('#l-status').textContent = 'Riapro la sala ' + H.code + '…';
    try { peer.disconnect(); } catch (e) { /* ignorato */ }
  });
}

function newPlayer(id, name, conn, isHost) {
  return { id, name, conn, connected: !!(conn || isHost), isHost: !!isHost, bank: 0, total: 0, jolly: 0, ready: false,
    lastSeen: Date.now(), lastSync: 0, wasLive: true, lostAt: 0, left: false };
}
function startPeer(code) {
  if (H.peer && !H.peer.destroyed) { try { H.peer.destroy(); } catch (e) { /* ignorato */ } }
  if (code) H.code = code;
  else { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; H.code = Array.from({ length: 4 }, () => A[rnd(A.length)]).join(''); }
  tabMark.set('host:' + H.code);
  const peer = new Peer(PREFIX + H.code, peerOpts());
  H.peer = peer;
  peer.on('open', () => {
    if (!H || H.peer !== peer) return;
    H.peerOpenAt = Date.now();
    $('#l-code').textContent = H.code;
    $('#l-status').textContent = 'Pronto. Aspetto i giocatori… Se esci per mandare il codice, torna subito qui: finché questa pagina non è aperta gli altri non ti trovano.';
    showQr(H.code);
    if (H.hold) holdTick();
    saveHost(true);
  });
  peer.on('connection', setupHostConn);
  if (typeof Ponte !== 'undefined') Ponte.listen(peer, setupHostConn); // collegamenti di riserva
  if (typeof Canale !== 'undefined' && Canale.available) Canale.listen(PREFIX + H.code, setupHostConn); // secondo servizio, indipendente da PeerJS
  // se PeerJS non risponde ma il secondo servizio sì, la sala è comunque pronta: mostro codice e QR
  H.t.once('canale-ready', 5000, function readyViaCanale() {
    if (!H || H.peer !== peer || peer.open || typeof Canale === 'undefined' || !Canale.ready || !Canale.ready()) { if (H && H.peer === peer && !peer.open) H.t.once('canale-ready', 3000, readyViaCanale); return; }
    $('#l-code').textContent = H.code;
    $('#l-status').textContent = 'Pronto. Aspetto i giocatori… Se esci per mandare il codice, torna subito qui: finché questa pagina non è aperta gli altri non ti trovano.';
    showQr(H.code);
    saveHost(true);
  });
  peer.on('disconnected', () => { setTimeout(() => { if (H && H.peer === peer) retrySignal(peer); }, 1500); });
  peer.on('error', (err) => {
    if (!H || H.peer !== peer) return;
    if (err.type === 'unavailable-id' && !peer.open) {
      try { peer.destroy(); } catch (e) { /* ignorato */ }
      if (!H.keepCode && !H.peerOpenAt && H.S.phase === 'lobby' && !Array.from(H.players.values()).some((p) => !p.isHost)) { startPeer(); return; } // il codice è già stato mostrato (e magari mandato agli altri): non lo cambio mai
      $('#l-status').textContent = 'Riapro la sala ' + H.code + '…';
      setTimeout(() => { if (H && H.peer === peer) startPeer(H.code); }, 2500);
      return;
    }
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
      $('#l-status').textContent = 'Collegamento al servizio instabile: chi è già dentro continua a giocare. Riprovo…';
      setTimeout(() => { if (H && H.peer === peer) retrySignal(peer); }, 2000);
    }
  });
}
function showQr(code) {
  if ($('#l-qr').firstChild) return;
  loadScript('lib/qrcode.min.js', () => typeof qrcode !== 'undefined', (ok) => {
    if (!ok || !H || H.code !== code || $('#l-qr').firstChild) return;
    try {
      const qr = qrcode(0, 'M'); qr.addData(baseUrl() + '?p=' + code); qr.make();
      $('#l-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); // SVG generato dalla libreria
    } catch (e) { /* QR facoltativo */ }
  });
}
function setupHostConn(conn) {
  conn.on('data', (msg) => { try { onHostMsg(conn, msg); } catch (e) { console.warn(e); } });
  conn.on('close', () => {
    if (!H) return;
    H.players.forEach((p) => { if (p.conn === conn) { p.connected = false; if (!p.left) p.lostAt = Date.now(); } });
    afterPlayersChange();
  });
}
function isLive(p) { return p.isHost || (p.connected && Date.now() - p.lastSeen < ABSENT_MS); }
function order() { return Array.from(H.players.values()).filter((p) => !p.left || H.S.phase !== 'lobby'); }
function sendTo(p, msg) { if (p.conn && p.conn.open) { try { p.conn.send(msg); } catch (e) { /* canale in chiusura */ } } }
function broadcast(msg) { H.players.forEach((p) => { if (!p.isHost) sendTo(p, msg); }); }

/* --- stato pubblico --- */
function pub() {
  const S = H.S; const now = Date.now();
  const r = S.round;
  const out = Object.assign({}, S, {
    hold: H.hold ? H.hold.reason : 0,
    players: Array.from(H.players.values()).filter((p) => !(S.phase === 'lobby' && p.left)).map((p) => ({ id: p.id, name: p.name, on: isLive(p), bank: p.bank, total: p.total, jolly: p.jolly, ready: p.ready })),
    timer: H.tm && H.tm.show ? { dur: H.tm.dur, left: H.hold ? H.tm.left : Math.max(0, H.tm.end - now) } : null,
    wheel: { a: S.wheel.a, sp: S.wheel.sp ? Object.assign({}, S.wheel.sp, { ago: now - S.wheel.sp.at }) : null }
  });
  if (r && r.kind === 'classica' && H.secret) {
    const hid = hidden(H.secret, r.used);
    out.consLeft = hid.some((l) => CONSONANTS.includes(l));
    out.vowLeft = hid.some((l) => VOWELS.includes(l));
  }
  return out;
}
// ogni cambiamento dello stato va a tutti; "bump" segna un cambio di fase (le mosse arrivate prima non valgono più)
function push(bump) {
  if (!H) return;
  if (bump) H.S.op++;
  H.S.v++;
  const s = pub();
  broadcast({ t: 'st', s });
  render(s);
  saveHost(true); // subito: se la pagina si chiude di colpo, la copia salvata è già quella giusta
}
function sendState(p) { if (H && !p.isHost) sendTo(p, { t: 'st', s: pub() }); }
function say(t, k, who, n, x) { H.S.msg = { id: randId(), t, k: k || 'info', who: who || null, n: n || 0, x: x || '' }; }
function setPhase(ph) { H.S.phase = ph; H.S.op++; }

/* --- timer unico della partita: alla scadenza decide la fase in cui ci si trova --- */
function startTimer(t, showIt) {
  H.tm = { dur: t, end: Date.now() + t, left: t, show: !!showIt };
  if (H.hold) return; // in pausa: partirà alla ripresa
  H.t.once('tm', t, onTimer);
}
function stopTimer() { H.t.clear('tm'); H.tm = null; }
function pauseTimer() { if (H.tm && H.t.has('tm')) { H.tm.left = Math.max(0, H.tm.end - Date.now()); H.t.clear('tm'); } }
function resumeTimer() { if (H.tm) { H.tm.end = Date.now() + H.tm.left; H.t.once('tm', H.tm.left, onTimer); } }
function onTimer() {
  if (!H) return;
  H.tm = null;
  const S = H.S;
  switch (S.phase) {
    case 'intro': beginRound(); break;
    case 'spin': land(H.spinIdx); break;
    case 'turn': case 'cons': case 'vow': case 'solve': say(pname(S.turn) + ': tempo scaduto!', 'ko', S.turn); loseTurn('time'); break;
    case 'jolly': passTurn(); break;
    case 'rapida': if (rapHidden() > 1) rapStep(); else noWinner(); break;
    case 'rsolve': rapWrong(S.rap.booked, true); break;
    case 'rend': advance(); break;
    default: break;
  }
}

/* --- inizio partita --- */
function startGame() {
  if (!H || H.S.phase !== 'lobby') return;
  if (!FRASI_OK()) { loadPhrases((ok) => { if (ok) startGame(); else toast('Non riesco a caricare le frasi', 4000); }); return; }
  const st = H.settings;
  if (st.frasi !== 'norm' && !HARD_OK() && !H.hardTried) { H.hardTried = true; loadPhrases(() => startGame()); return; }
  const seq = [];
  for (let i = 1; i <= st.rounds; i++) seq.push({ kind: 'classica', n: i });
  if (st.rapida) {
    seq.unshift({ kind: 'rapida', n: 0 });
    if (st.rounds >= 3) seq.splice(seq.length - Math.ceil(st.rounds / 2), 0, { kind: 'rapida', n: 0 });
  }
  if (st.triplete) seq.splice(seq.length - 1, 0, { kind: 'triplete', n: 0 }); // come in TV: prima dell'ultima manche
  const picks = pickPhrases(seq, st.frasi || 'norm', st.rounds);
  if (!picks) { toast('Non ci sono abbastanza frasi', 4000); return; }
  let rap = 0;
  H.list = seq.map((r, i) => Object.assign(r, picks[i], r.kind === 'rapida' ? { prize: RAPIDA_PRIZE[Math.min(rap++, RAPIDA_PRIZE.length - 1)] } : {}));
  H.t.clear('ready'); H.readyLeft = 0;
  H.players.forEach((p, id) => { if (p.left) H.players.delete(id); });
  H.players.forEach((p) => { p.bank = 0; p.total = 0; p.jolly = 0; p.ready = false; });
  Object.assign(H.S, newState(st), { v: H.S.v, op: H.S.op + 1, game: randId(), nRounds: H.list.length });
  H.starter = null;
  nextRound();
}
function seenMap() { return store.get(KEY.seen, {}); }
// prima le frasi mai uscite su questo dispositivo, poi quelle uscite da più tempo; categorie il più possibile varie
// frasi: 'norm' solo normali, 'diff' solo difficili, 'mix' si parte con le normali e nella seconda metà arrivano le difficili
function hardSlot(r, mode, rounds, rapIdx) {
  if (mode === 'diff') return true;
  if (mode !== 'mix') return false;
  if (r.kind === 'classica') return r.n > Math.floor(rounds / 2);
  return r.kind === 'rapida' && rapIdx > 0;
}
function pickPhrases(seq, mode, rounds) {
  const seen = seenMap();
  const pool = (list, hard) => {
    const p = shuffle(list.map((f) => ({ cat: f[0], text: f[1], id: fid(f[1]), hard })).filter((f) => fitsBoard(f.text)));
    p.sort((a, b) => (seen[a.id] || 0) - (seen[b.id] || 0));
    return p;
  };
  const easy = pool(FRASI, false); const hardList = HARD_OK() ? pool(FRASI_DIFFICILI, true) : [];
  let rapIdx = 0;
  const tris = shuffle((typeof TRIPLETE !== 'undefined' ? TRIPLETE : []).filter((t) => Array.isArray(t[1]) && t[1].length === 3 && t[1].every(fitsBoard))
    .map((t) => ({ cat: t[0], texts: t[1], text: t[1][0], id: fid(t[0] + t[1].join('')) })));
  tris.sort((a, b) => (seen[a.id] || 0) - (seen[b.id] || 0));
  const used = new Set(); const cats = [];
  const out = seq.map((r) => {
    if (r.kind === 'triplete') { const t = tris.find((x) => !used.has(x.id)); if (t) used.add(t.id); return t || null; }
    const ok = (f) => !used.has(f.id) && (r.kind !== 'rapida' || letterPos(f.text).length >= 12) && (r.kind === 'rapida' || letterPos(f.text).length >= 9);
    const hard = hardSlot(r, mode, rounds, r.kind === 'rapida' ? rapIdx++ : 0);
    const find = (list) => list.find((x) => ok(x) && !cats.slice(-2).includes(x.cat)) || list.find(ok);
    const f = hard ? find(hardList) || find(easy) : find(easy) || find(hardList);
    if (!f) return null;
    used.add(f.id); cats.push(f.cat);
    return f;
  });
  if (out.some((f) => !f)) return null;
  const now = Date.now(); out.forEach((f, i) => { seen[f.id] = now + i; });
  const keys = Object.keys(seen); if (keys.length > 3000) keys.sort((a, b) => seen[a] - seen[b]).slice(0, keys.length - 3000).forEach((k) => delete seen[k]);
  store.set(KEY.seen, seen);
  return out;
}
function nextRound() {
  if (!H) return;
  stopTimer();
  const S = H.S;
  S.ri++;
  if (S.ri >= H.list.length) { endGame(); return; }
  const r = H.list[S.ri];
  H.secret = r.text; H.rpos = [];
  H.tri = r.kind === 'triplete' ? { i: 0, wins: [] } : null;
  S.round = { kind: r.kind, n: r.n, cat: r.cat, hard: !!r.hard, board: maskLetters(r.text, ''), used: '', prize: r.kind === 'triplete' ? TRI_PRIZE : r.prize || 0, sub: r.kind === 'triplete' ? 1 : 0 };
  S.mult = r.kind === 'classica' && r.n === S.classics && S.classics >= 3 ? 2 : 1; // ultima manche: valori doppi
  H.players.forEach((p) => { p.bank = 0; });
  S.slot = null; S.rend = null; S.rap = null; S.msg = null;
  S.turn = r.kind === 'classica' ? firstPlayer(r.n) : null;
  setPhase('intro');
  startTimer(INTRO_MS, false);
  push();
}
function firstPlayer(n) {
  const live = order().filter(isLive);
  if (H.starter && live.some((p) => p.id === H.starter)) return H.starter;
  const list = live.length ? live : order();
  return list.length ? list[(n - 1) % list.length].id : null;
}
function beginRound() {
  const S = H.S;
  if (S.round.kind === 'rapida' || S.round.kind === 'triplete') {
    S.rap = { booked: null, out: [], k: 1 };
    setPhase('rapida');
    say(S.round.kind === 'triplete' ? 'Triplete sul tema «' + S.round.cat + '»: frase 1 di 3. Prenota quando hai capito!' : 'Rapida: le lettere si scoprono da sole. Prenota quando hai capito!', 'info');
    startTimer(RAP_STEP, false);
    push();
  } else {
    const p = H.players.get(S.turn);
    const id = p && isLive(p) ? S.turn : firstPlayer(S.round.n); // chi doveva iniziare è uscito durante il cartello
    setTurn(id, 'Tocca a ' + pname(id));
  }
}

/* --- manche classica --- */
function mult() { return H.S.mult || 1; }
function pname(id) { const p = H.players.get(id); return p ? p.name : '?'; }
function cur() { return H.players.get(H.S.turn) || null; }
function setTurn(id, text) {
  const S = H.S;
  S.turn = id; S.slot = null;
  if (text) say(text, 'info', id);
  setPhase('turn');
  startTimer(TURN_MS, true);
  push();
}
function hostAct(p, m) {
  if (!H || !p || !m || typeof m !== 'object' || H.hold) return;
  const S = H.S;
  if (m.a === 'book') { if (S.phase === 'rapida' && m.k === S.rap.k && !S.rap.out.includes(p.id)) book(p); return; }
  if (m.a === 'text' && S.phase === 'rsolve') { if (S.rap.booked === p.id && m.op === S.op) rapText(p, m.text); return; }
  if (m.op !== S.op || S.turn !== p.id) { sendState(p); return; } // mossa vecchia o non è il suo turno: lo riallineo
  const r = S.round;
  switch (S.phase) {
    case 'turn':
      if (m.a === 'spin') { if (hidden(H.secret, r.used).some((l) => CONSONANTS.includes(l))) spin(); }
      else if (m.a === 'vowel') {
        const hid = hidden(H.secret, r.used);
        // restano solo vocali: si possono comprare anche senza 500 in cassa (altrimenti la manche potrebbe non finire mai)
        if ((p.bank >= VOWEL_COST || !hid.some((l) => CONSONANTS.includes(l))) && hid.some((l) => VOWELS.includes(l))) { setPhase('vow'); startTimer(VOW_MS, true); push(); }
      } else if (m.a === 'solve') { setPhase('solve'); startTimer(SOLVE_MS, true); say(p.name + ' prova a risolvere…', 'info', p.id); push(); }
      break;
    case 'cons': if (m.a === 'letter') callLetter(p, String(m.l || ''), false); break;
    case 'vow': if (m.a === 'letter') callLetter(p, String(m.l || ''), true); break;
    case 'solve':
      if (m.a === 'cancel') setTurn(p.id, p.name + ' ci ripensa');
      else if (m.a === 'text') trySolve(p, String(m.text || ''));
      break;
    case 'jolly':
      if (m.a === 'jolly') {
        if (m.use && p.jolly > 0) { p.jolly--; say(p.name + ' usa il Jolly e tiene il turno!', 'jolly', p.id); setTurn(p.id); } else passTurn();
      }
      break;
    default: break;
  }
}
function spin() {
  const S = H.S;
  const idx = rnd(SLOTS.length);
  const jitter = Math.random() * 10 - 5;
  const from = S.wheel.a;
  const target = mod(-(idx * 15 + 7.5 + jitter), 360);
  const to = from + (3 + rnd(3)) * 360 + mod(target - from, 360);
  const dur = ms(4300 + rnd(1400));
  H.spinIdx = idx;
  S.wheel = { a: mod(to, 360), sp: { id: randId(), from, to, dur, at: Date.now() } };
  S.slot = null;
  say(pname(S.turn) + ' gira la ruota…', 'info', S.turn);
  setPhase('spin');
  startTimer(dur + AFTER_SPIN, false);
  push();
}
function land(idx) {
  const S = H.S; const p = cur();
  if (!p) { passTurn(); return; }
  const s = slotAt(idx, S.special);
  S.slot = { i: idx, k: s.k, v: (s.v || 0) * mult() };
  switch (s.k) {
    case 'val': say(p.name + ': ' + money(s.v * mult()) + '! Scegli una consonante', 'info', p.id); break;
    case 'radd': say(p.name + ': Raddoppio! Se la consonante c\'è, il montepremi raddoppia', 'jolly', p.id, 0, 'radd'); break;
    case 'sorp': say(p.name + ': Sorpresa! Il valore della lettera si scopre dopo', 'jolly', p.id, 0, 'sorp'); break;
    case 'bank': p.bank = 0; p.total = 0; say('Bancarotta! ' + p.name + ' perde tutto: la manche e il totale', 'bank', p.id, 0, 'bank'); loseTurn('bank'); return; // la regola di casa: si azzera anche quanto vinto prima
    case 'pass': say('Passa! ' + p.name + ' perde il turno', 'ko', p.id, 0, 'pass'); loseTurn('pass'); return;
    case 'jolly': p.jolly = Math.min(2, p.jolly + 1); say(p.name + ' vince un Jolly! Gira ancora', 'jolly', p.id, 0, 'jolly'); setTurn(p.id); return;
    default: break;
  }
  setPhase('cons');
  startTimer(CONS_MS, true);
  push();
}
function callLetter(p, l, vowel) {
  const S = H.S; const r = S.round;
  l = base(l).slice(0, 1);
  if (!(vowel ? VOWELS : CONSONANTS).includes(l) || !l || r.used.includes(l)) return;
  const n = hidden(H.secret, r.used).filter((x) => x === l).length;
  r.used += l;
  r.board = maskLetters(H.secret, r.used);
  if (vowel) p.bank = Math.max(0, p.bank - VOWEL_COST);
  if (!n) { say('Nessuna ' + l + '. ' + p.name + ' perde il turno', 'ko', p.id); loseTurn('miss'); return; }
  let gain = 0; let extra = '';
  if (!vowel) {
    const s = S.slot || { k: 'val', v: 0 };
    if (s.k === 'val') gain = s.v * n;
    else if (s.k === 'sorp') { const v = SORPRESA[rnd(SORPRESA.length)] * mult(); gain = v * n; extra = ' (Sorpresa: ' + money(v) + ' a lettera)'; }
    else if (s.k === 'radd') { gain = Math.max(p.bank, 500 * mult() * n); extra = ' (Raddoppio!)'; }
    p.bank += gain;
  }
  const left = hidden(H.secret, r.used);
  const onlyVow = left.length && !left.some((x) => CONSONANTS.includes(x)) && hidden(H.secret, r.used.slice(0, -1)).some((x) => CONSONANTS.includes(x));
  say((n === 1 ? 'C\'è una ' : 'Ci sono ' + n + ' ') + l + '!' + (gain ? ' +' + money(gain) + extra : '') + (onlyVow ? ' · Restano solo vocali!' : ''), 'ok', p.id, n, onlyVow ? 'vocali' : '');
  if (!left.length) { roundWin(p); return; }
  setTurn(p.id);
}
function trySolve(p, text) {
  if (solved(text, H.secret)) { roundWin(p); return; }
  say(p.name + ' ha detto «' + clean(text, 60) + '»: sbagliato!', 'ko', p.id);
  loseTurn('wrong');
}
function loseTurn(why) {
  const p = cur();
  if (p && why !== 'time' && p.jolly > 0 && isLive(p)) {
    setPhase('jolly');
    startTimer(JOLLY_MS, true);
    push();
    return;
  }
  passTurn();
}
function passTurn() {
  const list = order();
  const i = list.findIndex((p) => p.id === H.S.turn);
  let next = null;
  for (let k = 1; k <= list.length; k++) { const p = list[(i + k + list.length) % list.length]; if (isLive(p)) { next = p; break; } }
  if (!next) next = cur() || list[0];
  if (next) setTurn(next.id); // il messaggio dell'errore resta visibile; il turno nuovo si vede nella fila dei giocatori
}
function roundWin(p) {
  const S = H.S; const r = S.round;
  let gain; let bonus = false;
  if (r.kind === 'rapida') { gain = r.prize; H.starter = p.id; }
  else if (r.kind === 'triplete') {
    gain = TRI_PRIZE; H.tri.wins.push(p.id);
    bonus = H.tri.i === 2 && H.tri.wins.length === 3 && H.tri.wins.every((id) => id === p.id);
    if (bonus) gain += TRI_BONUS;
  } else { gain = Math.max(p.bank, MIN_WIN); H.starter = null; }
  p.total += gain;
  H.players.forEach((x) => { x.bank = 0; });
  r.board = H.secret;
  const more = r.kind === 'triplete' && H.tri.i < 2;
  S.rend = { winner: p.id, gain, phrase: H.secret, more, bonus };
  S.turn = null; if (S.rap) S.rap.booked = null;
  if (bonus) say('TRIPLETE! ' + p.name + ' indovina tutte e tre le frasi: ' + money(TRI_PRIZE * 3 + TRI_BONUS) + ' in tutto!', 'win', p.id, 0, 'tri');
  else say(p.name + ' ha indovinato! +' + money(gain), 'win', p.id, 0, 'win');
  setPhase('rend');
  startTimer(more ? TRI_REND_MS : REND_MS, false);
  push();
}
function noWinner() {
  const S = H.S;
  S.round.board = H.secret;
  const more = S.round.kind === 'triplete' && H.tri.i < 2;
  if (S.round.kind === 'triplete') H.tri.wins.push(null);
  S.rend = { winner: null, gain: 0, phrase: H.secret, more };
  S.turn = null; if (S.rap) S.rap.booked = null;
  if (S.round.kind !== 'triplete') H.starter = null;
  say('Nessuno ha indovinato', 'ko');
  setPhase('rend');
  startTimer(more ? TRI_REND_MS : REND_MS, false);
  push();
}
// dopo i risultati: prossima frase del Triplete oppure prossima manche
function advance() { if (H.S.rend && H.S.rend.more) nextSub(); else nextRound(); }
function nextSub() {
  const S = H.S; const r = H.list[S.ri];
  stopTimer();
  H.tri.i++;
  H.secret = r.texts[H.tri.i]; H.rpos = [];
  S.round.board = maskLetters(H.secret, ''); S.round.sub = H.tri.i + 1;
  S.rend = null;
  S.rap = { booked: null, out: [], k: (S.rap ? S.rap.k : 0) + 1 };
  say('Triplete: frase ' + S.round.sub + ' di 3 sul tema «' + S.round.cat + '»', 'info');
  setPhase('rapida');
  startTimer(RAP_STEP, false);
  push();
}

/* --- Rapida --- */
function rapHidden() { return letterPos(H.secret).filter((i) => !H.rpos.includes(i)).length; }
function rapStep() {
  const S = H.S;
  if (S.phase !== 'rapida') return;
  const hid = letterPos(H.secret).filter((i) => !H.rpos.includes(i));
  if (hid.length > 1) { H.rpos.push(hid[rnd(hid.length)]); S.round.board = maskPos(H.secret, H.rpos); }
  if (rapHidden() > 1) startTimer(RAP_STEP, false); else startTimer(RAP_END, true);
  push();
}
function book(p) {
  const S = H.S;
  S.rap.booked = p.id;
  say(p.name + ' ha prenotato!', 'book', p.id, 0, 'book');
  setPhase('rsolve');
  startTimer(RAP_SOLVE, true);
  push();
}
function rapText(p, text) {
  if (solved(text, H.secret)) { roundWin(p); return; }
  say(p.name + ' ha detto «' + clean(text, 60) + '»: sbagliato!', 'ko', p.id);
  rapWrong(p.id, false);
}
function rapWrong(id, timeout) {
  const S = H.S; const p = H.players.get(id);
  if (timeout && p) say(p.name + ': tempo scaduto!', 'ko', id);
  if (!S.rap.out.includes(id)) S.rap.out.push(id);
  S.rap.booked = null; S.rap.k++;
  const still = order().filter((x) => isLive(x) && !S.rap.out.includes(x.id));
  if (!still.length) { noWinner(); return; }
  setPhase('rapida');
  if (rapHidden() > 1) startTimer(RAP_STEP, false); else startTimer(RAP_END, true);
  push();
}

function endGame() {
  const S = H.S;
  stopTimer();
  S.turn = null;
  S.end = { rank: Array.from(H.players.values()).map((p) => ({ id: p.id, name: p.name, total: p.total })).sort((a, b) => b.total - a.total) };
  setPhase('end');
  push();
}
$('#e-again').addEventListener('click', () => {
  if (!H || H.S.phase !== 'end') return;
  H.players.forEach((p, id) => { if (!p.isHost && !isLive(p)) H.players.delete(id); });
  H.players.forEach((p) => { p.ready = false; p.bank = 0; p.total = 0; p.jolly = 0; });
  Object.assign(H.S, newState(H.settings), { v: H.S.v, op: H.S.op + 1 });
  stopTimer();
  push();
});

/* --- messaggi dai giocatori --- */
function onHostMsg(conn, msg) {
  if (!H || !msg || typeof msg !== 'object') return;
  if (msg.t === 'join') { hostJoin(conn, msg); return; }
  const p = Array.from(H.players.values()).find((x) => x.conn === conn);
  if (!p) { try { conn.send({ t: 'who' }); } catch (e) { /* canale in chiusura */ } return; }
  p.lastSeen = Date.now();
  heardFrom(p);
  if (!p.connected) { p.connected = true; afterPlayersChange(); }
  switch (msg.t) {
    case 'pong': if ((msg.v !== H.S.v || msg.g !== H.S.game) && Date.now() - p.lastSync > 1200) { p.lastSync = Date.now(); sendState(p); } break;
    case 'sync': if (Date.now() - p.lastSync > 700) { p.lastSync = Date.now(); sendState(p); } break;
    case 'act': hostAct(p, msg.m); break;
    case 'ready': if (H.S.phase === 'lobby') { p.ready = !!msg.v; afterPlayersChange(); } break;
    case 'chat': hostChat(p.id, msg.text); break;
    case 'leave':
      if (H.S.phase === 'lobby' || H.S.phase === 'end') H.players.delete(p.id); else { p.connected = false; p.left = true; p.lostAt = 0; }
      afterPlayersChange();
      break;
    default: break;
  }
}
function hostJoin(conn, msg) {
  const id = String(msg.id || '').slice(0, 40) || randId();
  // stesso telefono (o PC) di chi ha creato la sala, da un'altra scheda: la sala finirebbe in secondo piano e si bloccherebbe
  if (id === myPid()) { try { conn.send({ t: 'same', tv: !!H.settings.tv }); } catch (e) { /* ignorato */ } setTimeout(() => { try { conn.close(); } catch (e) { /* già chiusa */ } }, 800); return; }
  let p = H.players.get(id);
  const isNew = !p;
  if (p) {
    if (p.isHost) return;
    if (p.conn && p.conn !== conn) { try { p.conn.close(); } catch (e) { /* già chiusa */ } }
    Object.assign(p, { conn, connected: true, left: false, lastSeen: Date.now(), wasLive: true });
    heardFrom(p);
  } else {
    if (H.players.size >= MAX_PLAYERS) { try { conn.send({ t: 'full' }); } catch (e) { /* ignorato */ } setTimeout(() => conn.close(), 500); return; }
    let name = cleanName(msg.name) || 'Giocatore';
    const taken = new Set(Array.from(H.players.values()).map((x) => x.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) { let k = 2; while (taken.has((name.slice(0, 11) + ' ' + k).toLowerCase())) k++; name = name.slice(0, 11) + ' ' + k; }
    p = newPlayer(id, name, conn, false);
    H.players.set(id, p);
    H.keepCode = true;
  }
  sendTo(p, { t: 'welcome', id: p.id, name: p.name, hold: H.hold ? H.hold.reason : 0, chat: H.chat });
  if (isNew && H.S.phase === 'lobby') toast(p.name + ' è nella sala');
  afterPlayersChange(true);
  if (H.hold) holdTick();
  saveHost(true);
}
function hostChat(fromId, text) {
  if (!H) return;
  const t = cleanChat(text); if (!t) return;
  const p = H.players.get(fromId); if (!p) return;
  const now = Date.now(); if (now - (p.lastChat || 0) < 700) return; // niente raffiche
  p.lastChat = now;
  const m = { id: fromId, name: p.name, text: t, ts: now };
  H.chat.push(m); if (H.chat.length > CHAT_MAX) H.chat.shift();
  broadcast({ t: 'chat', m });
  chatAdd(m);
  saveHost();
}
function afterPlayersChange() {
  if (!H) return;
  if (H.S.phase === 'lobby') checkAllReady();
  push();
}
function heardFrom(p) {
  if (p.isHost) return;
  H.soloOk = false;
  if (H.hold && H.hold.reason === 'net' && !H.hold.backAt && H.hold.wait.includes(p.id)) H.hold.backAt = Date.now();
}
function hostBeat() {
  if (!H) return;
  if (!H.peer || H.peer.destroyed) startPeer(H.code); else retrySignal(H.peer);
  broadcast({ t: 'hb', v: H.S.v, hold: H.hold ? H.hold.reason : 0, ts: Date.now() });
  let changed = false;
  H.players.forEach((p) => { const l = isLive(p); if (l !== p.wasLive) { p.wasLive = l; changed = true; } });
  checkNetLost();
  checkEmpty();
  checkAbsentTurn();
  if (changed) afterPlayersChange(); else saveHost(true);
}
// chi ha il turno (o ha prenotato) è scollegato da troppo: si va avanti senza di lui
function checkAbsentTurn() {
  const S = H.S;
  if (H.hold) return;
  const id = S.phase === 'rsolve' ? S.rap.booked : ['turn', 'cons', 'vow', 'solve', 'jolly'].includes(S.phase) ? S.turn : null;
  const p = id && H.players.get(id);
  if (!p || p.isHost || isLive(p)) return;
  const gone = Date.now() - Math.max(p.lastSeen, p.lostAt || 0);
  if (!p.left && gone < TURN_DROP_MS) return;
  say(p.name + ' non risponde: si va avanti', 'ko', p.id);
  if (S.phase === 'rsolve') rapWrong(p.id, false); else passTurn();
}
// nessun giocatore collegato (sono usciti tutti): la partita aspetta invece di far girare i turni a vuoto
function anyLive() { return Array.from(H.players.values()).some((p) => isLive(p)); }
function checkEmpty() {
  if (H.hold || ['lobby', 'end'].includes(H.S.phase) || anyLive()) return;
  holdGame('empty', []);
  H.t.every('hold', 500, holdTick);
  holdTick();
}
function checkNetLost() {
  const now = Date.now(); const frozen = now - (H.lastBeat || now) > HB_MS * 2; H.lastBeat = now;
  if (frozen || H.hold || H.soloOk || ['lobby', 'end'].includes(H.S.phase)) return;
  const remote = Array.from(H.players.values()).filter((p) => !p.isHost && !p.left);
  const recent = remote.filter((p) => now - p.lastSeen < 30000);
  if (!recent.length || remote.some((p) => p.connected && now - p.lastSeen < LOST_MS)) return;
  holdGame('net', recent.map((p) => p.id));
  H.t.every('hold', 300, holdTick);
  holdTick();
}

/* --- sala d'attesa --- */
function checkAllReady() {
  if (!H || H.S.phase !== 'lobby') return;
  const act = Array.from(H.players.values()).filter(isLive);
  const ok = !H.hold && document.visibilityState !== 'hidden' && act.length >= (H.settings.tv ? 1 : 2) && act.every((p) => p.ready);
  if (ok && !H.readyLeft) { H.readyLeft = READY_S; readyTick(); } else if (!ok && H.readyLeft) { H.t.clear('ready'); H.readyLeft = 0; H.S.cd = 0; }
}
function readyTick() {
  if (!H || H.S.phase !== 'lobby' || !H.readyLeft) return;
  H.S.cd = H.readyLeft;
  push();
  H.t.once('ready', 1000, () => { if (!H || !H.readyLeft) return; H.readyLeft--; if (H.readyLeft) readyTick(); else { H.S.cd = 0; startGame(); } });
}
function renderLobby(s) {
  const list = $('#l-list'); fillPlist(list, s);
  const active = s.players.filter((p) => p.on).length;
  $('#l-count').textContent = active ? plural(active, 'giocatore', 'giocatori') : 'Nessun giocatore';
  $('#l-start').disabled = active < 1;
  const info = $('#l-ready');
  if (s.cd) { info.textContent = 'Tutti pronti! Si parte tra ' + s.cd + '…'; info.className = 'readyinfo go'; } else { info.textContent = active ? s.players.filter((p) => p.on && p.ready).length + ' su ' + active + ' pronti' : 'Entrate dal telefono con il codice o il QR'; info.className = 'readyinfo'; }
  const me = H.players.get('host');
  $('#l-me-ready').classList.toggle('hidden', !me);
  if (me) setReadyLabel($('#l-me-ready'), me.ready);
}
$('#l-me-ready').addEventListener('click', () => { const me = H && H.players.get('host'); if (me && H.S.phase === 'lobby') { me.ready = !me.ready; afterPlayersChange(); } });
$('#l-start').addEventListener('click', () => { if (H && H.S.phase === 'lobby' && !H.hold) startGame(); });
$('#l-share').addEventListener('click', async () => {
  if (!H || !H.code) return;
  const url = baseUrl() + '?p=' + H.code;
  const text = 'Gioca con me a La Ruota di Rino! Codice ' + H.code;
  try { if (navigator.share) { await navigator.share({ title: 'La Ruota di Rino', text, url }); return; } } catch (e) { return; }
  try { await navigator.clipboard.writeText(text + ' ' + url); toast('Link copiato'); } catch (e) { toast(url, 6000); }
});
$('#l-full').addEventListener('click', () => { const d = document.documentElement; if (d.requestFullscreen) d.requestFullscreen().catch(() => {}); });
$('#l-close').addEventListener('click', () => { if (confirm('Chiudere la sala? I giocatori verranno scollegati.')) closeRoom(); });
function closeRoom() {
  if (!H) return;
  broadcast({ t: 'closed' });
  H.t.clearAll();
  const peer = H.peer; H = null;
  store.del(KEY.host); tabMark.del();
  setTimeout(() => { try { if (peer) peer.destroy(); } catch (e) { /* ignorato */ } if (typeof Canale !== 'undefined' && !H) Canale.stop(); }, 300);
  setHold(null); letSleep(); viewReset(); chatReset([]); chatOpen(false);
  document.body.classList.remove('tv', 'nochat');
  show('home');
}

/* --- pausa: organizzatore uscito dalla pagina, rete caduta, partita ripristinata --- */
function holdGame(reason, wait) {
  if (!H.hold) {
    H.hold = { since: Date.now(), reason, backAt: 0, wait: wait || Array.from(H.players.values()).filter((p) => !p.isHost && isLive(p)).map((p) => p.id) };
    pauseTimer();
    if (H.readyLeft) { H.t.clear('ready'); H.readyLeft = 0; H.S.cd = 0; }
  } else { H.hold.reason = reason; H.hold.backAt = 0; }
  broadcast({ t: 'hold', r: reason });
  saveHost(true);
}
function hostAway() {
  if (!H || H.S.phase === 'end') return;
  // in sala d'attesa non c'è niente da fermare: i giocatori restano dentro e chattano; non si parte finché non torna
  if (H.S.phase === 'lobby') { checkAllReady(); return; }
  if (!H.hold || H.hold.reason !== 'away') holdGame('away');
  H.t.clear('hold');
}
function hostBack() {
  if (H && document.visibilityState === 'visible') setTimeout(sigCheck, 1500); // dopo una pausa il collegamento al servizio può essere mezzo morto
  if (H && !H.hold && H.S.phase === 'lobby' && document.visibilityState === 'visible') { if (!H.peer || H.peer.destroyed) startPeer(H.code); else retrySignal(H.peer); keepAwake(); checkAllReady(); return; }
  if (!H || !H.hold || H.hold.reason !== 'away' || document.visibilityState !== 'visible') return;
  H.hold.reason = 'back'; H.hold.backAt = Date.now();
  if (!H.peer || H.peer.destroyed) startPeer(H.code); else retrySignal(H.peer);
  broadcast({ t: 'hb', v: H.S.v, hold: 'back', ts: Date.now() });
  keepAwake();
  H.t.every('hold', 300, holdTick);
  holdTick();
}
function playerBack(id) {
  const p = H.players.get(id);
  const since = H.hold.reason === 'net' ? H.hold.since + 1 : H.hold.backAt;
  return !p || p.left || (p.connected && !!p.conn && p.conn.open && p.lastSeen >= since);
}
function holdTick() {
  if (!H || !H.hold || H.hold.reason === 'away') return;
  if (H.hold.reason === 'empty') {
    if (anyLive() || ['lobby', 'end'].includes(H.S.phase)) { resumeGame(); return; }
    setHold({ t: 'Nessun giocatore collegato', p: 'La partita riprende appena qualcuno rientra con il codice ' + H.code + '.', go: false });
    return;
  }
  const inGame = !['lobby', 'end'].includes(H.S.phase);
  const restore = H.hold.reason === 'restore'; const net = H.hold.reason === 'net';
  const from = restore ? (H.peerOpenAt >= H.hold.backAt ? H.peerOpenAt : 0) : H.hold.backAt;
  const back = H.hold.wait.filter(playerBack).length;
  if (net && !from && Date.now() - H.hold.since > NET_MAX_MS) { H.soloOk = true; resumeGame(); return; }
  if (!inGame || back === H.hold.wait.length || (from && Date.now() - from > WAIT_MS)) { resumeGame(); return; }
  const status = 'Riprendo appena tutti sono di nuovo collegati (' + back + ' su ' + H.hold.wait.length + ')…';
  setHold({ t: restore ? 'Partita ripristinata' : net ? 'In attesa dei giocatori' : 'Bentornato!',
    p: restore && !from ? 'Riapro la sala ' + H.code + '…' : net ? 'Nessun giocatore risponde (rete instabile o telefoni bloccati). ' + status : status, go: true });
}
function resumeGame() {
  if (!H || !H.hold) return;
  H.hold.wait.forEach((id) => { const p = H.players.get(id); if (p && !p.connected) p.lostAt = Date.now(); });
  H.hold = null;
  H.t.clear('hold');
  setHold(null);
  broadcast({ t: 'resume' });
  const S = H.S;
  if (S.phase === 'spin') { stopTimer(); land(H.spinIdx); return; } // le ruote dei telefoni si sono già fermate
  if (H.tm) { if (S.phase === 'intro' || S.phase === 'rapida') H.tm.left = Math.max(H.tm.left, ms(1500)); resumeTimer(); }
  else if (S.phase === 'rapida') startTimer(RAP_STEP, false);
  if (S.phase === 'lobby') checkAllReady();
  push();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (H || P)) keepAwake();
  if (H) { if (document.visibilityState === 'hidden') hostAway(); else hostBack(); }
});
window.addEventListener('pagehide', () => { if (H) hostAway(); });
document.addEventListener('freeze', () => { if (H) hostAway(); });
document.addEventListener('resume', () => { if (H) hostBack(); });
window.addEventListener('pageshow', (e) => { if (H && e.persisted) hostBack(); });

/* --- copia della partita sul dispositivo dell'organizzatore --- */
function snapshot() {
  if (H.tm && H.t.has('tm')) H.tm.left = Math.max(0, H.tm.end - Date.now());
  return { v: 1, at: Date.now(), code: H.code, settings: H.settings, S: H.S, secret: H.secret, list: H.list, rpos: H.rpos, tri: H.tri, starter: H.starter, spinIdx: H.spinIdx, chat: H.chat,
    tm: H.tm ? { dur: H.tm.dur, left: H.tm.left, show: H.tm.show } : null,
    players: Array.from(H.players.values()).map((p) => ({ id: p.id, name: p.name, isHost: p.isHost, bank: p.bank, total: p.total, jolly: p.jolly, left: p.left,
      on: !p.isHost && (H.hold ? H.hold.wait.includes(p.id) : isLive(p)) })) };
}
function saveHost(now) {
  if (!H || !H.code) return;
  if (!now) { if (!H.t.has('save')) H.t.once('save', 400, () => saveHost(true)); return; }
  H.t.clear('save');
  store.set(KEY.host, snapshot());
}
function validSnapshot(s) {
  return !!(s && s.v === 1 && validCode(s.code) && s.settings && s.S && Array.isArray(s.players) && Date.now() - (+s.at || 0) < KEEP_MS);
}
function restoreHost(s) {
  if (typeof Peer === 'undefined' || !validSnapshot(s)) return false;
  if (P) leaveGame(true);
  H = newHost(s.settings);
  Object.assign(H, { code: s.code, keepCode: true, secret: String(s.secret || ''), list: Array.isArray(s.list) ? s.list : [], rpos: Array.isArray(s.rpos) ? s.rpos : [],
    tri: s.tri && Array.isArray(s.tri.wins) ? s.tri : null, starter: s.starter || null, spinIdx: +s.spinIdx || 0,
    chat: Array.isArray(s.chat) ? s.chat.map(sanitizeMsg).filter(Boolean).slice(-60) : [] });
  if (H.S.round && H.S.round.kind === 'triplete' && !H.tri) H.tri = { i: Math.max(0, (H.S.round.sub || 1) - 1), wins: [] };
  H.S = Object.assign(newState(s.settings), s.S);
  if (!['lobby', 'end'].includes(H.S.phase) && (!H.S.round || !H.secret)) Object.assign(H.S, newState(s.settings), { phase: 'lobby' });
  s.players.forEach((x) => {
    if (!x || typeof x.id !== 'string') return;
    H.players.set(x.id, Object.assign(newPlayer(x.id, cleanName(x.name) || 'Giocatore', null, !!x.isHost),
      { connected: !!x.isHost, bank: +x.bank || 0, total: +x.total || 0, jolly: +x.jolly || 0, left: !!x.left, lastSeen: x.isHost ? Date.now() : 0, wasLive: !!x.isHost }));
  });
  hostScreens();
  if (!['lobby', 'end'].includes(H.S.phase)) {
    H.hold = { since: Date.now(), reason: 'restore', backAt: Date.now(), wait: s.players.filter((x) => x && x.on).map((x) => x.id) };
    if (s.tm) H.tm = { dur: +s.tm.dur || 1000, left: +s.tm.left || 0, end: 0, show: !!s.tm.show };
    H.t.every('hold', 300, holdTick);
  }
  push();
  if (H.hold) holdTick();
  startPeer(s.code);
  startHostTimers();
  saveHost(true);
  return true;
}
function offerResume() {
  ui.clear('offer');
  const s = store.get(KEY.host, null);
  if (!validSnapshot(s)) { if (s) store.del(KEY.host); $('#h-resume').classList.add('hidden'); return; }
  if (H) return;
  const age = Date.now() - s.at;
  if (age < HB_MS * 2.5) { ui.once('offer', HB_MS * 2.5 - age + 200, offerResume); return; }
  $('#h-rcode').textContent = s.code;
  $('#h-resume').classList.remove('hidden');
}
$('#h-rgo').addEventListener('click', () => {
  $('#h-resume').classList.add('hidden');
  if (!restoreHost(store.get(KEY.host, null))) { store.del(KEY.host); toast('Non è più possibile riprendere quella partita'); }
});
$('#h-rno').addEventListener('click', () => { store.del(KEY.host); $('#h-resume').classList.add('hidden'); });

/* ================================================================ 7. GIOCATORE */
let P = null;
let lastPlayed = ''; // codice dell'ultima partita in cui questo telefono è entrato davvero
function myPid() { let id = store.get(KEY.pid, null); if (!id) { id = randId(); store.set(KEY.pid, id); } return id; }
function prepareJoin() {
  $('#j-name').value = store.get(KEY.name, ''); $('#j-status').textContent = ''; $('#j-go').disabled = false;
  if ($('#j-code').value && $('#j-code').value === lastPlayed) $('#j-code').value = ''; // il codice della partita appena finita non serve più
  const sj = store.get(KEY.join, null);
  if (!$('#j-code').value && sj && Date.now() - (+sj.at || 0) < KEEP_MS && validCode(sj.code)) $('#j-code').value = sj.code;
}
$('#j-code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('#j-go').addEventListener('click', () => {
  const code = $('#j-code').value.trim().toUpperCase();
  const name = cleanName($('#j-name').value);
  if (code.length !== 4) { $('#j-status').textContent = 'Il codice ha 4 caratteri'; return; }
  if (!name) { $('#j-status').textContent = 'Scrivi il tuo nome'; return; }
  store.set(KEY.name, name);
  joinGame(code, name);
});
function joinGame(code, name, again) {
  if (typeof Peer === 'undefined') { $('#j-status').textContent = 'Collegamento non disponibile: controlla la connessione e ricarica la pagina.'; return; }
  if (P) leaveGame(true);
  if (H) return;
  P = { code, name, id: myPid(), peer: null, conn: null, connected: false, connecting: false, ever: !!again,
    findUntil: Date.now() + FIND_MS, retries: 0, reconnectAt: 0, left: false, lastMsg: Date.now(), hostHold: 0, s: null, pend: null, savedAt: 0, t: new Timers() };
  viewReset(); V.me = P.id; V.tv = false; V.host = false;
  document.body.classList.remove('tv', 'nochat');
  chatReset([]); chatOpen(false);
  tabMark.set('player:' + code);
  rememberJoin();
  $('#j-status').textContent = 'Mi collego…';
  $('#j-go').disabled = true;
  if (again) { $('#w-hello').textContent = 'Rientro nella partita ' + code + '…'; $('#w-list').textContent = ''; show('wait'); }
  P.t.every('watch', HB_MS, watchdog);
  P.t.every('hold', 1000, updatePlayerHold);
  P.t.every('resend', 700, resendAct);
  connectPlayer();
  keepAwake();
}
function rememberJoin() { if (P) { P.savedAt = Date.now(); store.set(KEY.join, { code: P.code, name: P.name, at: P.savedAt }); } }
function connectPlayer() {
  if (!P || P.left) return;
  P.t.clear('retry');
  P.connecting = true;
  P.conn = null;
  if (P.dialing) { P.dialing.attempts.forEach((c) => { try { c.close(); } catch (e) { /* ignorato */ } }); P.dialing = null; }
  const D = startDial();
  if (P.peer && !P.peer.destroyed && P.peer.open && !P.noReuse) { dial(D, P.peer); return; }
  P.noReuse = false;
  try { if (P.peer) P.peer.destroy(); } catch (e) { /* ignorato */ }
  let peer = null;
  try { peer = new Peer(peerOpts()); } catch (e) { peer = null; }
  P.peer = peer;
  if (!peer) { canaleWaiting(D); return; } // resta il secondo servizio (Canale)
  P.t.once('signal', 20000, () => {
    if (P && P.peer === peer && P.connecting && !P.conn && !canaleWaiting(D)) failOrRetry('Non riesco a raggiungere il servizio di collegamento: prova a cambiare rete (Wi-Fi/dati) o a disattivare VPN e blocchi.');
  });
  peer.on('open', () => { if (!P || P.peer !== peer) return; P.t.clear('signal'); if (P.connecting && !P.conn && P.dialing === D && !D.done) dial(D, peer); });
  peer.on('disconnected', () => { setTimeout(() => { if (P && P.peer === peer && !P.left) retrySignal(peer); }, 1000); });
  peer.on('error', (err) => {
    if (!P || P.peer !== peer) return;
    if (connOpen()) return;
    // il servizio PeerJS non trova la sala: se il secondo servizio sta ancora provando, aspetto lui
    if (canaleWaiting(D)) return;
    P.t.clear('signal');
    failOrRetry(err.type === 'peer-unavailable'
      ? 'Partita non trovata: controlla il codice e che la sala sia aperta sul dispositivo di chi l\'ha creata.'
      : ['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type) ? 'Non riesco a raggiungere il servizio di collegamento: controlla la connessione e riprova.' : undefined);
  });
}
// il secondo servizio (Canale) parte dopo qualche secondo, così quando il collegamento diretto funziona resta lui;
// parte subito se PeerJS non trova la sala o non risponde, o se l'ultima volta è servito proprio il Canale
const CANALE_MS = 3000;
function canaleWaiting(D) {
  if (!D || D.done || !P || P.dialing !== D) return false;
  if (!D.canale) D.canaleStart();
  return !!(D.canale && !D.canale._closed);
}
// un tentativo di collegamento: più strade in parallelo (diretto, ponte su PeerJS, Canale su MQTT); vince la prima che si apre
function startDial() {
  const D = { attempts: [], done: false, canale: null };
  P.dialing = D;
  D.canaleStart = () => {
    if (D.canale || D.done || !P || P.dialing !== D || typeof Canale === 'undefined' || !Canale.available) return;
    D.canale = Canale.connect(PREFIX + P.code); attachDial(D, D.canale);
  };
  if (P.viaCanale) D.canaleStart(); else P.t.once('canale', CANALE_MS, D.canaleStart);
  // primo ingresso: le reti lente possono metterci un po'; un rientro bloccato invece lo riprovo presto da capo
  P.t.once('dial', P.ever ? 12000 : 25000, () => {
    if (D.done || !P || P.dialing !== D) return;
    P.dialing = null; P.noReuse = true; P.relay = false; P.viaCanale = false;
    D.attempts.forEach((c) => { try { c.close(); } catch (e) { /* ignorato */ } });
    failOrRetry('Partita trovata, ma non riesco a parlare con il dispositivo di chi l\'ha creata: controlla che lì la pagina del gioco sia aperta e lo schermo acceso, poi riprova.');
  });
  return D;
}
function attachDial(D, conn) {
  if (!conn) return;
  const quiet = (c) => { try { c.close(); } catch (e) { /* ignorato */ } };
  D.attempts.push(conn);
  conn.on('open', () => {
    if (D.done || !P || P.dialing !== D) { if (!P || P.conn !== conn) quiet(conn); return; }
    D.done = true; P.dialing = null;
    D.attempts.forEach((c) => { if (c !== conn) quiet(c); });
    P.conn = conn; P.relay = !!conn.relay && !conn.canale; P.viaCanale = !!conn.canale;
    P.t.clear('dial'); P.t.clear('ponte'); P.t.clear('signal'); P.t.clear('canale');
    // rientro dopo un lungo silenzio: l'avviso "mi ricollego" resta finché non arriva lo stato aggiornato
    const quietFor = P.ever ? Math.min(Date.now() - P.lastMsg, QUIET_MS + 1) : 0;
    Object.assign(P, { connected: true, connecting: false, ever: true, retries: 0, lastMsg: Date.now() - quietFor });
    updatePlayerHold();
    conn.send({ t: 'join', id: P.id, name: P.name });
  });
  conn.on('data', (m) => { if (P && P.conn === conn) { try { onPlayerMsg(m); } catch (e) { console.warn(e); } } });
  conn.on('close', () => { if (P && P.conn === conn) { P.t.clear('dial'); P.connected = false; failOrRetry(); } });
}
// prima provo il collegamento diretto; se dopo qualche secondo non si è aperto provo anche il ponte (passa dal servizio
// di collegamento: funziona anche quando reti e router bloccano il diretto). Vince il primo che si apre.
function dial(D, peer) {
  const viaPonte = () => { if (!D.done && P && P.dialing === D && typeof Ponte !== 'undefined') attachDial(D, Ponte.connect(peer, PREFIX + P.code)); };
  if (P.relay && typeof Ponte !== 'undefined') { viaPonte(); return; } // l'ultima volta è servito il ponte: lo uso subito
  const conn = peer.connect(PREFIX + P.code, { reliable: true, serialization: 'json' });
  if (!conn) { if (!canaleWaiting(D)) { P.dialing = null; P.noReuse = true; failOrRetry(); } return; } // il servizio è caduto proprio adesso
  attachDial(D, conn);
  P.t.once('ponte', PONTE_MS, viaPonte);
}
function failOrRetry(msg) {
  if (!P || P.left) return;
  P.connecting = false;
  if (!P.ever) {
    if (Date.now() < P.findUntil) {
      $('#j-status').textContent = 'Cerco la partita ' + P.code + '… Controlla che sia il codice che vedi adesso sul telefono di chi l\'ha creata. Se è uscito un attimo dalla pagina, entri appena ci torna.';
      P.noReuse = !(P.peer && P.peer.open && !P.peer.destroyed); // il collegamento al servizio va bene: lo riuso (niente nuove registrazioni a raffica)
      P.t.once('retry', 2000, connectPlayer);
      return;
    }
    $('#j-status').textContent = msg || 'Collegamento non riuscito. Riprova.';
    $('#j-go').disabled = false;
    leaveGame(true);
    return;
  }
  if (P.t.has('retry')) return;
  P.retries++;
  if ((P.retries === 1 || P.retries % 5 === 0) && $('#hold').classList.contains('hidden')) toast('Connessione persa, mi ricollego…');
  P.t.once('retry', P.retries < 3 ? 800 : P.retries < 20 ? 2500 : 5000, connectPlayer);
}
function connOpen() { return !!(P && P.conn && P.conn.open); }
function forceReconnect() {
  if (!P || P.left || !P.ever) return;
  if (Date.now() - P.reconnectAt < 8000) return;
  P.reconnectAt = Date.now();
  P.connected = false;
  const old = P.conn; P.conn = null;
  try { if (old) old.close(); } catch (e) { /* già chiusa */ }
  connectPlayer();
}
function askSync() { if (connOpen()) { try { P.conn.send({ t: 'sync' }); } catch (e) { /* ignorato */ } } }
// risposta a ogni battito: l'organizzatore sa che ci sono e, se il mio stato è vecchio, me lo rimanda
function pong() { if (connOpen()) { try { P.conn.send({ t: 'pong', v: P.s ? P.s.v : -1, g: P.s ? P.s.game : '' }); } catch (e) { /* ignorato */ } } }
function watchdog() {
  if (!P || !P.ever || P.left) return;
  const quiet = Date.now() - P.lastMsg;
  if (!connOpen()) { if (!P.t.has('retry') && !P.connecting && quiet > 3000) forceReconnect(); return; }
  if (quiet > STALE_MS) { forceReconnect(); return; }
  if (quiet > 5000) askSync();
  if (Date.now() - P.savedAt > 10000) rememberJoin();
  retrySignal(P.peer);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !P || !P.ever || P.left) return;
  if (connOpen()) askSync(); else if (!P.connecting) forceReconnect();
});
/* mossa in viaggio: resta in memoria e viene rimandata finché lo stato non dice che è stata presa (o che non vale più) */
function pendAlive(pd, s) {
  if (!s) return false;
  if (pd.m.a === 'book') return s.phase === 'rapida' && s.rap && s.rap.k === pd.m.k && !s.rap.out.includes(V.me);
  return s.op === pd.m.op && Date.now() - pd.at < 20000;
}
function playerAct(m) {
  if (P.pend && pendAlive(P.pend, P.s)) return; // doppio tocco
  P.pend = { m, at: Date.now(), sent: 0 };
  sendPend();
  if (P.s) renderControls(P.s);
}
function sendPend() {
  if (!P || !P.pend || !connOpen()) return;
  P.pend.sent = Date.now();
  try { P.conn.send({ t: 'act', m: P.pend.m }); } catch (e) { /* riprovo */ }
}
function resendAct() {
  if (!P || !P.pend) return;
  if (!pendAlive(P.pend, P.s)) { P.pend = null; if (P.s) renderControls(P.s); return; }
  if (Date.now() - P.pend.sent > RESEND_MS) sendPend();
}
const HOLD_TEXT = {
  away: ['Partita in pausa', 'Chi ha creato la partita è uscito un attimo dalla pagina: si riprende appena torna.'],
  lobby: ['Sala in pausa', 'Chi ha creato la partita è uscito un attimo: si parte quando torna.'],
  back: ['Si riparte…', 'Chi ha creato la partita è tornato: aspettiamo un attimo che tutti siano di nuovo collegati.'],
  restore: ['Si riparte…', 'La partita è stata riaperta: aspettiamo un attimo che tutti siano di nuovo collegati.'],
  net: ['Si riparte…', 'Si erano scollegati tutti: si riprende appena tutti sono di nuovo collegati.'],
  empty: ['Si riparte…', 'Eri rimasto l\'unico: si riprende tra un attimo.'],
  lost: ['Collegamento in pausa', 'Non sento chi ha creato la partita: mi ricollego da solo. Se ha chiuso la pagina, si riprende appena la riapre.']
};
function updatePlayerHold() {
  if (!P || P.left || !P.ever) { if (!H) setHold(null); return; }
  const quiet = Date.now() - P.lastMsg;
  const lost = quiet > QUIET_MS || (!connOpen() && quiet > 2500);
  const r = lost ? 'lost' : P.hostHold || null; // se l'organizzatore tace, lo dico (anche se prima aveva messo in pausa)
  if (!r || onScreen('end')) { setHold(null); return; }
  const inGame = onScreen('game');
  const text = HOLD_TEXT[r === 'away' && onScreen('wait') ? 'lobby' : r] || HOLD_TEXT.away;
  setHold({ t: text[0], p: text[1], exit: inGame, banner: !inGame });
}
function setHostHold(r) {
  if (!P) return;
  const was = P.hostHold;
  P.hostHold = r || 0;
  if (was && !P.hostHold) askSync();
  if (was !== P.hostHold && P.s && onScreen('game')) renderTimer(Object.assign({}, P.s, { hold: P.hostHold }));
  updatePlayerHold();
}
function leaveGame(silent) {
  if (!P) return;
  P.left = true;
  P.t.clearAll();
  try { if (connOpen()) P.conn.send({ t: 'leave' }); } catch (e) { /* ignorato */ }
  if (P.ever) lastPlayed = P.code;
  if (P.dialing) { P.dialing.attempts.forEach((c) => { try { c.close(); } catch (e) { /* ignorato */ } }); P.dialing = null; }
  const peer = P.peer; P = null;
  store.del(KEY.join); tabMark.del();
  setTimeout(() => { try { if (peer) peer.destroy(); } catch (e) { /* ignorato */ } }, 300);
  setHold(null); letSleep(); viewReset(); chatReset([]); chatOpen(false);
  $('#j-go').disabled = false;
  if (!silent) show('home');
}
$('#w-leave').addEventListener('click', () => { if (confirm('Uscire dalla partita?')) leaveGame(); });
$('#w-ready').addEventListener('click', () => {
  if (!P || !P.s || P.s.phase !== 'lobby' || !connOpen()) return;
  const me = meIn(P.s);
  P.conn.send({ t: 'ready', v: !(me && me.ready) });
});
function onPlayerMsg(m) {
  if (!P || !m || typeof m !== 'object') return;
  P.lastMsg = Date.now();
  switch (m.t) {
    case 'hb': setHostHold(m.hold); pong(); break;
    case 'hold': setHostHold(m.r || 'away'); break;
    case 'resume': setHostHold(0); break;
    case 'who': if (connOpen()) P.conn.send({ t: 'join', id: P.id, name: P.name }); break;
    case 'same':
      leaveGame(true); show('join');
      $('#j-status').textContent = m.tv
        ? 'Questa sala è aperta come TV in un\'altra scheda di questo stesso dispositivo: se entri anche da qui, la sala resta in secondo piano e si blocca. Per giocare da questo telefono chiudi l\'altra scheda e crea la partita scegliendo «Gioco anch\'io da qui».'
        : 'Hai creato tu questa partita in un\'altra scheda di questo dispositivo: torna a quella scheda per giocare.';
      break;
    case 'full': leaveGame(true); show('join'); $('#j-status').textContent = 'La partita è al completo (' + MAX_PLAYERS + ' giocatori).'; break;
    case 'welcome':
      P.id = m.id; P.name = m.name; V.me = m.id;
      if (Array.isArray(m.chat)) chatReset(m.chat);
      $('#j-go').disabled = false;
      setHostHold(m.hold);
      rememberJoin();
      break;
    case 'st': {
      if (!m.s || typeof m.s !== 'object') break;
      if (P.s && m.s.game === P.s.game && m.s.v < P.s.v) break; // arrivato in ritardo
      P.s = m.s;
      if (P.pend && !pendAlive(P.pend, m.s)) P.pend = null;
      setHostHold(m.s.hold);
      render(m.s);
      break;
    }
    case 'chat': chatAdd(m.m); break;
    case 'closed': toast('La partita è stata chiusa', 4000); leaveGame(); break;
    default: break;
  }
}

/* ================================================================ 8. avvio */
/* aggiornamento automatico: se il sito è stato aggiornato e non sei in partita, ricarico la pagina
   (una sola volta per versione, così una cache lenta non crea ricariche a catena) */
const APP_VER = '202612191545';
function checkUpdate() {
  if (H || P || QS.has('test') || !window.fetch) return;
  fetch('versione.txt?t=' + Date.now(), { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then((v) => {
    v = (v || '').trim();
    if (!/^\d{12}$/.test(v) || v <= APP_VER || H || P) return;
    try { if (sessionStorage.getItem('agg_tentato') === v) return; sessionStorage.setItem('agg_tentato', v); } catch (e) { return; }
    location.replace(location.pathname + '?v=' + v);
  }).catch(() => { /* senza rete si resta sulla versione attuale */ });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });

(function init() {
  if (typeof Suoni !== 'undefined') { Suoni.button($('#snd')); Suoni.button($('#g-snd')); } else { $('#snd').classList.add('hidden'); $('#g-snd').classList.add('hidden'); }
  drawWheel($('#logo-wheel'), true, 46, false);
  drawWheel($('#wheel-rot'), true, 100, true, 1); V.special = '1:1';
  drawBulbs($('#bulbs'), 106, 24); drawBulbs($('#logo-bulbs'), 49, 16);
  const code = QS.get('p');
  const mark = tabMark.get();
  const hs = store.get(KEY.host, null);
  const sj = store.get(KEY.join, null);
  if (code) {
    $('#j-code').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    go('join');
    history.replaceState(null, '', location.pathname + (SRV ? '?srv=' + SRV.host + ':' + SRV.port + (QS.has('fast') ? '&fast' : '') : ''));
  } else if (validSnapshot(hs) && mark === 'host:' + hs.code && restoreHost(hs)) {
    loadPhrases();
  } else if (sj && mark === 'player:' + sj.code && Date.now() - (+sj.at || 0) < KEEP_MS && validCode(sj.code) && cleanName(sj.name)) {
    joinGame(sj.code, cleanName(sj.name), true);
  } else {
    show('home');
    offerResume();
    checkUpdate();
    loadPhrases();
  }
  window.addEventListener('beforeunload', (e) => { if (H && !['lobby', 'end'].includes(H.S.phase)) { e.preventDefault(); e.returnValue = ''; } });
  if (QS.has('test')) window.__rr = { get H() { return H; }, get P() { return P; }, get V() { return V; }, layout, solved, fitsBoard };
})();
