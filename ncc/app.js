'use strict';
/* Nomi Cose Città by Ebriel
   Chi crea la partita (sulla TV/PC o dal proprio telefono) fa da "centrale": estrae le lettere, tiene il tempo,
   raccoglie le risposte e conta i punti. I telefoni si collegano direttamente a lui (WebRTC tramite PeerJS) con un
   codice di 4 caratteri. La centrale manda a tutti lo STATO della partita ogni volta che cambia; i telefoni lo
   disegnano e mandano le proprie risposte (in bozza mentre si scrive, così niente va perso se il telefono cade).
   Le risposte degli altri restano nascoste finché il turno non si chiude: poi le vedono tutti e le controllano.
   Se chi organizza esce dalla pagina la partita va in pausa per tutti e riprende al suo ritorno; se la pagina viene
   ricaricata, la partita si ripristina con lo stesso codice e gli stessi punti.

   Indice: 1 configurazione · 2 utilità · 3 lettere e parole · 4 vista · 5 ORGANIZZATORE · 6 GIOCATORE · 7 avvio

   Organizzatore → giocatore: welcome, st (stato), hb, hold, resume, chat, who, same, full, closed
   Giocatore → organizzatore: join, ans (risposte), act (STOP), vote, done, ready, chat, pong, sync, leave */

/* ================================================================ 1. configurazione */
const QS = new URLSearchParams(location.search);
const SPEED = QS.has('fast') ? 0.12 : 1; // solo per i test automatici: tempi accorciati
const ms = (x) => Math.max(40, Math.round(x * SPEED));
const PREFIX = 'nomicose-ebriel-v1-';
const MAX_PLAYERS = 12;
const READY_S = 5;
const LETTER_MS = ms(3800);    // estrazione della lettera
const STOP_MS = ms(10000);     // dopo lo STOP restano 10 secondi
const COLLECT_MS = ms(6000);   // al massimo, per far arrivare le ultime risposte (finisce appena sono arrivate tutte)
const REVIEW_MS = ms(75000);   // controllo delle risposte (finisce prima se tutti hanno finito)
const SCORE_MS = ms(15000);    // punteggi del turno, poi lettera successiva
const HB_MS = 2000;
const RESEND_MS = 1500;
const ABSENT_MS = 12000;       // giocatore muto da 12 s: non lo aspetto
const QUIET_MS = 6000;
const STALE_MS = 30000;
const WAIT_MS = 8000;
const LOST_MS = 5000;
const NET_MAX_MS = 60000;
const FIND_MS = 90000;      // primo ingresso: cerco la partita fino a 90 s (chi l'ha creata può essere uscito un attimo dalla pagina)
const KEEP_MS = 30 * 60000;
const KEY = { name: 'nc_name', pid: 'nc_pid', host: 'nc_host', join: 'nc_join', opts: 'nc_opts', draft: 'nc_draft' };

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
  get() { try { return sessionStorage.getItem('nc_tab') || ''; } catch (e) { return ''; } },
  set(v) { try { sessionStorage.setItem('nc_tab', v); } catch (e) { /* ignorato */ } },
  del() { try { sessionStorage.removeItem('nc_tab'); } catch (e) { /* ignorato */ } }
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
function clean(s, max) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max); }
function cleanName(s) { return clean(s, 14); }
function randId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
function baseUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
function validCode(c) { return typeof c === 'string' && /^[A-Z0-9]{4}$/.test(c); }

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
function sfx(k, o) { if (typeof Suoni !== 'undefined') Suoni.play(k, o); }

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

/* ================================================================ 3. lettere, categorie e controllo delle parole */
const LETTERS = 'ABCDEFGHILMNOPQRSTUVZ'; // alfabeto italiano
const HARD = 'HQZ';
const CATS_ALL = ['Nomi', 'Cose', 'Città', 'Animali', 'Frutta e verdura', 'Mestieri', 'Cognomi', 'Nazioni', 'Fiori e piante', 'Cibi e piatti',
  'Personaggi famosi', 'Film', 'Cantanti e gruppi', 'Marche', 'Sport', 'Colori', 'Parti del corpo', 'Oggetti di casa', 'Calciatori',
  'Fiumi, laghi e monti', 'Serie TV e cartoni', 'Attori e attrici', 'Verbi', 'Aggettivi', 'Mezzi di trasporto', 'Strumenti musicali'];
const CATS_DEFAULT = ['Nomi', 'Cose', 'Città', 'Animali', 'Frutta e verdura', 'Mestieri'];
const CATS_MIN = 3; const CATS_MAX = 10;
const ARTICLES = ['il', 'lo', 'la', 'i', 'gli', 'le', 'l', 'un', 'uno', 'una'];
function base(ch) { return ch.normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function norm(s) { return base(String(s || '')).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
// per riconoscere le parole uguali: "il Leone", "leone" e "Leóne" contano come la stessa
function wordKey(s) { const w = norm(s).split(' ').filter(Boolean); if (w.length > 1 && ARTICLES.includes(w[0])) w.shift(); return w.join(''); }
// la parola deve iniziare con la lettera; un articolo davanti è ammesso ("la Spezia", "l'Aquila")
// per fiumi, laghi e monti conta il nome: "Lago d'Iseo" vale per la I, "Monte Bianco" per la B (e anche per la M)
function startsOk(text, letter, cat) {
  const w = norm(text).split(' ').filter(Boolean);
  if (!w.length) return false;
  const l = letter.toLowerCase();
  if (w[0][0] === l) return true;
  if (ARTICLES.includes(w[0]) && w.length > 1 && w[1][0] === l) return true;
  if (cat === 'Fiumi, laghi e monti') { let i = 0; while (i < w.length - 1 && GEO_PRE.includes(w[i])) i++; return w[i][0] === l; }
  return false;
}
// controllo automatico: '' = valida, altrimenti il motivo
function autoCheck(text, letter, cat) {
  const n = norm(text);
  if (!n) return 'vuota';
  if (!startsOk(text, letter, cat)) return 'lettera';
  if (n.replace(/ /g, '').length < 2) return 'corta';
  return '';
}
const WHY = { vuota: 'vuota', lettera: 'non inizia con', corta: 'troppo corta', inventata: 'non sembra una parola', dubbia: 'non trovata' };
const HARD_WHY = ['vuota', 'lettera', 'corta', 'inventata']; // non si possono salvare con i voti
function cleanAns(s) { return clean(s, 40); }

/* --- controllo automatico delle parole (lo fa solo chi organizza, che carica dizionario ed elenchi) ---
   Ogni risposta viene cercata nell'elenco della sua categoria (comuni e città, nomi, animali, frutta e verdura...)
   o nel dizionario per le categorie libere (Cose, Aggettivi, Verbi, categorie inventate).
   Trovata: vale, gli altri possono bocciarla. Non trovata: non vale, a meno che gli altri non la salvino.
   Senza senso ("Iiii", "Krtz"): non vale mai. */
const CAT_LIST = { 'Nomi': 'nomi', 'Città': 'citta', 'Animali': 'animali', 'Frutta e verdura': 'frutta', 'Mestieri': 'mestieri',
  'Cognomi': 'cognomi', 'Nazioni': 'nazioni', 'Fiori e piante': 'piante', 'Cibi e piatti': 'cibi', 'Personaggi famosi': 'personaggi',
  'Film': 'film', 'Cantanti e gruppi': 'cantanti', 'Marche': 'marche', 'Sport': 'sport', 'Colori': 'colori', 'Parti del corpo': 'corpo',
  'Oggetti di casa': 'casa', 'Calciatori': 'calciatori', 'Fiumi, laghi e monti': 'geografia', 'Serie TV e cartoni': 'serie',
  'Attori e attrici': 'attori', 'Mezzi di trasporto': 'trasporti', 'Strumenti musicali': 'strumenti' };
const STOPW = ['di', 'da', 'a', 'in', 'con', 'su', 'per', 'tra', 'fra', 'e', 'o', 'd', 'del', 'dello', 'della', 'dei', 'degli', 'delle',
  'al', 'allo', 'alla', 'ai', 'agli', 'alle', 'dal', 'dalla', 'dai', 'nel', 'nella', 'nei', 'sul', 'sulla', 'the', 'of', 'and'].concat(ARTICLES);
const GEO_PRE = ['d', 'lago', 'laghi', 'fiume', 'fiumi', 'monte', 'monti', 'mar', 'mare', 'vulcano', 'massiccio', 'catena', 'isola', 'citta', 'comune', 'di', 'del', 'della', 'dei', 'degli', 'delle', 'dello'];
function dictReady() { return typeof PAROLE === 'string' && typeof CATEGORIE === 'object' && !!CATEGORIE; }
function loadDict(done) {
  let n = 0; const fin = () => { if (++n === 2 && done) done(dictReady()); };
  loadScript('categorie.js', () => typeof CATEGORIE === 'object', fin);
  loadScript('parole.js', () => typeof PAROLE === 'string', fin);
}
// ricerca binaria in un elenco ordinato "\nparola\nparola\n" (niente copie in memoria: il dizionario è grande)
function inList(str, k) {
  if (!str || !k) return false;
  let lo = 0; let hi = str.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const s = str.lastIndexOf('\n', mid); const e = str.indexOf('\n', s + 1);
    const w = str.slice(s + 1, e);
    if (w === k) return true;
    if (w < k) lo = e; else hi = s;
  }
  return false;
}
function plurals(t) {
  const r = [];
  if (/chi$/.test(t)) r.push(t.slice(0, -3) + 'co');
  if (/ghi$/.test(t)) r.push(t.slice(0, -3) + 'go');
  if (/che$/.test(t)) r.push(t.slice(0, -3) + 'ca');
  if (/ghe$/.test(t)) r.push(t.slice(0, -3) + 'ga');
  if (/[cg]i$/.test(t)) r.push(t.slice(0, -1) + 'io');
  if (/i$/.test(t)) { const b = t.slice(0, -1); r.push(b + 'o', b + 'e', b + 'a'); }
  if (/e$/.test(t)) r.push(t.slice(0, -1) + 'a');
  return r;
}
// tutti i modi di leggere una risposta: con e senza articolo, al singolare, senza "lago di" / "monte"...
function answerKeys(text, geo) {
  const out = new Set();
  const add = (w) => {
    if (!w.length) return;
    out.add(w.join(''));
    plurals(w[w.length - 1]).forEach((p) => out.add(w.slice(0, -1).join('') + p));
    if (w.length > 1) plurals(w[0]).forEach((p) => out.add(p + w.slice(1).join('')));
  };
  let w = norm(text).split(' ').filter(Boolean);
  add(w);
  if (w.length > 1 && ARTICLES.includes(w[0])) { w = w.slice(1); add(w); }
  if (geo) { while (w.length > 1 && GEO_PRE.includes(w[0])) w = w.slice(1); add(w); }
  return Array.from(out);
}
const FUZZ = {};
function lev1(a, b) { // distanza di modifica al massimo 1 (un errore di battitura)
  if (a === b) return true;
  const la = a.length; const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0; while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
function fuzzyIn(name, k) {
  if (k.length < 6) return false;
  if (!FUZZ[name]) FUZZ[name] = CATEGORIE[name].split('\n').filter(Boolean);
  return FUZZ[name].some((x) => x[0] === k[0] && lev1(x, k));
}
function inDict(k) { return inList(PAROLE, k) || plurals(k).some((p) => inList(PAROLE, p)); }
function recognized(cat, text) {
  const list = CAT_LIST[cat];
  const keys = answerKeys(text, list === 'geografia' || list === 'citta');
  if (list) {
    const str = CATEGORIE[list];
    if (keys.some((k) => inList(str, k))) return true;
    return keys.slice(0, 2).some((k) => fuzzyIn(list, k));
  }
  const words = norm(text).split(' ').filter(Boolean);
  if (cat === 'Verbi') {
    const k = words.join('');
    if (/(are|ere|ire|rre)$/.test(k) && inList(PAROLE, k)) return true;
    return /(arsi|ersi|irsi)$/.test(k) && inList(PAROLE, k.slice(0, -2) + 'e'); // "lavarsi" → "lavare"
  }
  // Cose, Aggettivi e categorie inventate: ogni parola importante deve esistere (o la risposta è in un elenco)
  if (Object.keys(CATEGORIE).some((n) => keys.some((k) => inList(CATEGORIE[n], k)))) return true;
  const main = words.filter((x) => !STOPW.includes(x));
  return main.length > 0 && main.every((x) => inDict(x));
}
function nonsense(text) {
  const words = norm(text).split(' ').filter(Boolean); const k = words.join('');
  return /([a-z])\1\1/.test(k) || words.some((x) => x.length >= 3 && !/[aeiouy]/.test(x)) || /[aeiou]{5,}/.test(k) ||
    /[^aeiouy0-9]{4,}/.test(k) || (k.length >= 5 && /^([a-z]{1,3})\1+[a-z]?$/.test(k));
}
// controllo completo di una risposta (solo da chi organizza): '' = vale
function checkAnswer(text, letter, cat) {
  const why = autoCheck(text, letter, cat);
  if (why || !dictReady()) return why;
  try { if (recognized(cat, text)) return ''; } catch (e) { return ''; }
  return nonsense(text) ? 'inventata' : 'dubbia';
}

/* ================================================================ 4. vista (uguale per organizzatore e giocatori) */
let V = { s: null, me: null, tv: false, host: false, msgId: '', tf: 0, formKey: '', rollKey: '', rollT: 0, finalSent: '', rvKey: '', rv: {} };
function viewReset() { clearInterval(V.rollT); V = Object.assign(V, { s: null, msgId: '', formKey: '', rollKey: '', finalSent: '', rvKey: '', rv: {} }); }
function meIn(s) { return s.players.find((p) => p.id === V.me) || null; }
function nameOf(s, id) { const p = s.players.find((x) => x.id === id); return p ? p.name : '?'; }
function pts(n) { return n + (n === 1 ? ' punto' : ' punti'); }

function render(s) {
  const prev = V.s; V.s = s;
  try { soundFor(prev, s); } catch (e) { /* i suoni non devono mai bloccare il gioco */ }
  if (s.phase === 'lobby') { renderLobbyState(s); return; }
  if (s.phase === 'end') { renderEnd(s); return; }
  if (!onScreen('game')) show('game');
  $('#g-round').textContent = 'Turno ' + (s.ri + 1) + ' di ' + s.nRounds;
  $('#g-letter').textContent = s.phase === 'letter' ? '?' : s.letter;
  renderMsg(s);
  renderTimer(s);
  const me = meIn(s);
  const view = s.phase === 'letter' ? 'v-letter' : ['write', 'stop', 'collect'].includes(s.phase) ? (me ? 'v-write' : 'v-board') : s.phase === 'review' ? 'v-review' : 'v-score';
  ['v-letter', 'v-write', 'v-board', 'v-review', 'v-score'].forEach((id) => $('#' + id).classList.toggle('hidden', id !== view));
  if (view === 'v-letter') renderLetter(s);
  else if (view === 'v-write') renderWrite(s);
  else if (view === 'v-board') renderBoard(s);
  else if (view === 'v-review') renderReview(s, me);
  else renderScore(s, me, prev);
  // tocca scrivere: la chat si chiude da sola così non copre le caselle
  if (prev && prev.phase !== s.phase && (s.phase === 'write' || s.phase === 'review') && CH.open) chatOpen(false);
  if (prev && prev.phase === 'letter' && s.phase === 'write' && me && !V.tv) { try { if (navigator.vibrate) navigator.vibrate(80); } catch (e) { /* non supportato */ } }
}
function renderMsg(s) {
  const m = s.msg || { t: '' };
  const box = $('#g-msg');
  box.textContent = m.t; box.className = 'msg ' + (m.k || '');
  if (m.id && m.id !== V.msgId) {
    const first = !V.msgId; V.msgId = m.id;
    if (first) return;
    if (m.x) splash(m.x, m.who && m.who !== V.me ? nameOf(s, m.who) : '');
    if (m.x === 'stop') { sfx('stop'); try { if (!V.tv && navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) { /* non supportato */ } }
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
    bar.classList.toggle('warn', left < 10000 * SPEED + 1);
    const sec = Math.ceil(left / 1000 / SPEED);
    const sb = $('#w-stopbar b');
    if (sb) sb.textContent = sec;
    // ultimi 10 secondi (e i 10 secondi dopo lo STOP): un bip al secondo, più acuto negli ultimi 3
    if ((s.phase === 'write' || s.phase === 'stop') && sec >= 1 && sec <= 10 && ambient(s)) {
      const k = s.game + ':' + s.ri + ':' + s.phase + ':' + sec;
      if (V.cdKey !== k && left > 0) { V.cdKey = k; sfx('countdown', { n: sec }); }
    }
    if (left > 0) V.tf = requestAnimationFrame(tick);
  };
  tick();
}
// suoni legati ai cambi di fase: ogni dispositivo (TV o telefono) suona per conto suo, guardando lo stato che riceve
// I suoni "d'ambiente" (fasi, conti alla rovescia, estrazione, finale) li fa lo schermo grande o, senza TV, chi organizza:
// così in una stanza con tanti telefoni non suonano tutti insieme. I telefoni suonano per le cose loro.
function ambient(s) { return V.tv || (V.host && !s.tvHost); }
function soundFor(prev, s) {
  if (!prev || (prev.game !== s.game && s.phase !== 'lobby' && prev.phase !== 'lobby')) return; // primo stato dopo un rientro: niente raffiche
  const amb = ambient(s);
  if (s.phase === 'lobby') {
    if (!V.host) return;
    const on = (x) => (x ? x.players.filter((p) => p.on).length : 0);
    const rd = (x) => (x ? x.players.filter((p) => p.on && p.ready).length : 0);
    if (prev.phase === 'lobby' && on(s) > on(prev)) sfx('join');
    else if (prev.phase === 'lobby' && rd(s) > rd(prev)) sfx('ready');
    if (s.cd && s.cd !== prev.cd) sfx('countdown', { n: s.cd });
    return;
  }
  if (s.phase === prev.phase && s.ri === prev.ri) return;
  const me = meIn(s);
  switch (s.phase) {
    case 'letter': if (amb) sfx('whoosh'); break;
    case 'write': if (amb) sfx('go'); break;
    case 'collect': if (amb && (prev.phase === 'write' || prev.phase === 'stop')) sfx('buzzer'); break;
    case 'review': if (amb) sfx('whoosh'); else if (me) sfx('pop'); break;
    case 'score': {
      if (amb) sfx('reveal');
      const mine = me && s.pts && s.pts[V.me] ? Object.values(s.pts[V.me]).reduce((a, b) => a + b, 0) : 0;
      const best = Math.max(0, ...s.players.map((p) => p.rt || 0));
      if (mine) ui.once('scoresnd', amb ? 800 : 0, () => sfx(mine === best ? 'turn' : 'coins', { n: Math.round(mine / 10) }));
      else if (amb && best) ui.once('scoresnd', 800, () => sfx('score', { n: 8 }));
      break;
    }
    default: break;
  }
}
const SPLASH = { stop: 'STOP!', tempo: 'TEMPO!' };
function splash(x, sub) {
  const e = $('#splash');
  e.textContent = ''; e.append(el('b', null, SPLASH[x] || x)); if (sub) e.append(el('small', null, sub));
  e.className = 'splash ' + x;
  void e.offsetWidth; e.classList.add('go');
  ui.once('splash', 1700, () => { e.className = 'splash hidden'; });
}

/* --- estrazione della lettera: le lettere scorrono veloci e si fermano su quella del turno --- */
function renderLetter(s) {
  $('#lt-k').textContent = 'Turno ' + (s.ri + 1) + ' di ' + s.nRounds;
  $('#lt-c').textContent = (s.rnd ? 'Categorie di questo turno: ' : '') + s.cats.join(' · ');
  const key = s.game + ':' + s.ri;
  if (V.rollKey === key) return;
  V.rollKey = key;
  clearInterval(V.rollT);
  const box = $('#lt-l'); box.classList.remove('done'); box.textContent = '?';
  const until = performance.now() + Math.max(0, ms(3800) - 900 - (s.ago || 0));
  const pool = LETTERS.split('');
  V.rollT = setInterval(() => {
    if (performance.now() >= until) { clearInterval(V.rollT); box.textContent = s.letter; box.classList.add('done'); if (ambient(s)) sfx('letter'); return; }
    box.textContent = pool[rnd(pool.length)];
    if (ambient(s)) sfx('roll');
  }, 90);
}

/* --- scrittura: le caselle si costruiscono una volta per turno e non vengono ridisegnate mentre si scrive --- */
function draftLoad(s) { const d = store.get(KEY.draft, null); return d && d.g === s.game && d.r === s.ri && d.a ? d.a : {}; }
function myAnswers() { const a = {}; $$('#w-form input').forEach((i) => { a[i.dataset.cat] = cleanAns(i.value); }); return a; }
function renderWrite(s) {
  const key = s.game + ':' + s.ri;
  const form = $('#w-form');
  if (V.formKey !== key) {
    V.formKey = key; V.finalSent = '';
    form.textContent = '';
    const saved = draftLoad(s);
    s.cats.forEach((c, i) => {
      const row = el('label', 'arow');
      const top = el('span', 'acat', c);
      const inp = el('input'); inp.dataset.cat = c; inp.maxLength = 40; inp.autocomplete = 'off'; inp.spellcheck = false;
      inp.setAttribute('autocapitalize', 'words'); inp.enterKeyHint = i < s.cats.length - 1 ? 'next' : 'done';
      inp.placeholder = s.letter + '…'; inp.value = saved[c] || '';
      inp.addEventListener('input', onAnswerInput);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const nx = form.querySelectorAll('input')[i + 1]; if (nx) nx.focus(); else inp.blur(); } });
      row.append(top, inp, el('i', 'aok'));
      form.appendChild(row);
    });
    checkInputs(s);
    if (!V.tv) setTimeout(() => { const f = form.querySelector('input'); if (f && s.phase === 'write' && !f.value) try { f.focus(); } catch (e) { /* ignorato */ } }, 120);
    sendDraft(false);
  }
  const closed = s.phase === 'collect';
  form.querySelectorAll('input').forEach((i) => { i.disabled = closed; });
  const sb = $('#w-stopbar');
  if (s.phase === 'stop') { sb.classList.remove('hidden'); sb.textContent = ''; sb.append(el('span', null, (s.stopBy === V.me ? 'Hai detto STOP!' : nameOf(s, s.stopBy) + ' ha detto STOP!') + ' Restano '), el('b', null, '10'), el('span', null, ' secondi')); }
  else if (closed) { sb.classList.remove('hidden'); sb.textContent = 'Tempo finito: raccolgo le risposte…'; }
  else sb.classList.add('hidden');
  if (closed && V.finalSent !== key) { V.finalSent = key; sendDraft(true); }
  const stop = $('#b-stop');
  stop.classList.toggle('hidden', s.phase !== 'write');
  $('#b-stop-h').textContent = s.phase === 'write' ? progressText(s) : '';
  checkInputs(s);
  if (P && P.pend && pendAlive(P.pend, s)) { stop.disabled = true; stop.textContent = 'Un attimo…'; } else stop.textContent = 'STOP!';
}
function progressText(s) {
  const others = s.players.filter((p) => p.id !== V.me && p.on);
  if (!others.length) return '';
  return others.map((p) => p.name + ' ' + (s.prog[p.id] || 0) + '/' + s.cats.length).join(' · ');
}
function checkInputs(s) {
  let all = true;
  $$('#w-form input').forEach((i) => {
    const why = autoCheck(i.value, s.letter, i.dataset.cat);
    const row = i.parentNode;
    row.classList.toggle('ok', !why); row.classList.toggle('ko', !!why && why !== 'vuota');
    row.querySelector('.aok').textContent = !why ? '✓' : why === 'vuota' ? '' : '✗';
    if (why) all = false;
  });
  $('#b-stop').disabled = !all || s.phase !== 'write';
  return all;
}
function onAnswerInput(e) {
  const s = V.s; if (!s) return;
  const row = e && e.target && e.target.parentNode; const was = row && row.classList.contains('ok');
  checkInputs(s);
  if (row && !was && row.classList.contains('ok')) sfx('blip');
  store.set(KEY.draft, { g: s.game, r: s.ri, a: myAnswers() });
  if (H) sendDraft(false); else ui.once('draft', 450, () => sendDraft(false));
}
// manda le mie risposte a chi organizza (bozza durante la scrittura, definitiva alla fine)
function sendDraft(fin) {
  const s = V.s; if (!s || !['write', 'stop', 'collect'].includes(s.phase) || !meIn(s)) return;
  const m = { r: s.ri, g: s.game, a: myAnswers(), fin: !!fin };
  if (H) { const me = H.players.get('host'); setTimeout(() => { if (H) hostAns(me, m); }, 0); return; } // mai dentro a un disegno in corso
  if (P && connOpen()) { try { P.conn.send({ t: 'ans', m }); } catch (e) { /* riprovo alla prossima modifica o alla fine */ } }
}
$('#b-stop').addEventListener('click', () => { const s = V.s; if (!s || !checkInputs(s)) return; doAct('stop', { r: s.ri, ans: myAnswers() }); });

/* --- tabellone per la TV mentre si scrive --- */
function renderBoard(s) {
  $('#tv-l').textContent = s.letter;
  const box = $('#tv-prog'); box.textContent = '';
  s.players.forEach((p) => {
    const n = s.prog[p.id] || 0;
    const d = el('div', 'pg' + (p.on ? '' : ' off') + (s.stopBy === p.id ? ' stopper' : ''));
    const bar = el('div', 'pgbar'); const fill = el('i'); fill.style.width = (100 * n / s.cats.length) + '%'; bar.appendChild(fill);
    d.append(el('span', 'pgn', p.name), bar, el('span', 'pgc', n + '/' + s.cats.length));
    box.appendChild(d);
  });
}

/* --- controllo delle risposte: si vede tutto e si bocciano le parole sbagliate --- */
// una parola non vale se la boccia più della metà di chi può votarla: gli altri giocatori del turno ancora collegati
// (più chi l'ha già votata e poi è uscito, così il suo voto non pesa più di quello degli altri)
function judge(s, pid, cat) {
  const txt = (s.ans[pid] || {})[cat] || '';
  const why = s.auto[pid] ? s.auto[pid][cat] : autoCheck(txt, s.letter, cat);
  const list = (s.votes[pid] || {})[cat] || [];
  const live = new Set(s.players.filter((p) => p.on).map((p) => p.id));
  const voters = Object.keys(s.ans).filter((id) => id !== pid && (live.has(id) || list.includes(id))).length;
  const pass = voters > 0 && list.length * 2 > voters;
  if (why === 'dubbia') return { txt, why, votes: list.length, voters, save: true, bad: !pass }; // non trovata: vale solo se la salvano
  return { txt, why, votes: list.length, voters, save: false, bad: !!why || pass };
}
function roundKey(s) { return s.game + ':' + s.ri; }
const vk = (pid, cat) => JSON.stringify([pid, cat]);
function renderReview(s, me) {
  const box = $('#rv-list');
  const canVote = !!me && !!s.ans[V.me];
  const done = s.done.includes(V.me) || (!!P && P.doneR === roundKey(s));
  const expect = Object.keys(s.ans).filter((id) => s.players.some((p) => p.id === id && p.on)).length;
  $('#rv-h').textContent = (canVote ? (done ? 'Aspetto gli altri (' + s.done.length + ' su ' + expect + ')…' : 'Tocca ✗ per bocciare una parola sbagliata, ✓ per salvare una parola giusta che il dizionario non conosce. Decide la maggioranza.') : 'I giocatori controllano le risposte…') +
    (s.dict === false ? ' (Controllo automatico non disponibile: decidono solo i voti.)' : '');
  const ids = Object.keys(s.ans);
  // la tabella si costruisce una volta per turno; poi si aggiornano solo voti e segni, così un tocco non va mai perso
  const key = roundKey(s) + '|' + ids.join(',') + '|' + (canVote ? 1 : 0) + '|' + s.cats.join(',');
  if (V.rvKey !== key) {
    V.rvKey = key; V.rv = {};
    box.textContent = '';
    s.cats.forEach((cat) => {
      const card = el('div', 'rvcard'); card.appendChild(el('h3', null, cat));
      ids.forEach((pid) => {
        const j = judge(s, pid, cat);
        const row = el('div', 'rvrow' + (pid === V.me ? ' me' : ''));
        const tag = el('span', 'rvtag');
        row.append(el('span', 'rvn', nameOf(s, pid)), el('span', 'rvt', j.txt || '—'), tag);
        const r = { row, tag, btn: null, cnt: null };
        if (canVote && pid !== V.me && (!j.why || j.save)) {
          const b = el('button', 'vote'); b.type = 'button'; b.setAttribute('aria-label', (j.save ? 'Salva ' : 'Boccia ') + j.txt);
          b.addEventListener('click', () => { const cur = V.s; if (cur && cur.phase === 'review') castVote(pid, cat, !myVote(cur, pid, cat)); });
          row.appendChild(b); r.btn = b;
        } else { r.cnt = el('span', 'vcount'); row.appendChild(r.cnt); }
        V.rv[vk(pid, cat)] = r;
        card.appendChild(row);
      });
      box.appendChild(card);
    });
  }
  s.cats.forEach((cat) => {
    const keys = {};
    ids.forEach((pid) => { const j = judge(s, pid, cat); if (!j.bad) keys[wordKey(j.txt)] = (keys[wordKey(j.txt)] || 0) + 1; });
    ids.forEach((pid) => {
      const r = V.rv[vk(pid, cat)]; if (!r) return;
      const j = judge(s, pid, cat);
      r.row.classList.toggle('bad', j.bad); r.row.classList.toggle('unk', !!j.save);
      r.tag.textContent = j.why === 'dubbia' ? (j.bad ? 'non trovata' : 'salvata') : j.why ? (j.why === 'lettera' ? 'non inizia con ' + s.letter : WHY[j.why]) : keys[wordKey(j.txt)] > 1 ? 'uguale ad altri' : '';
      if (r.btn) {
        const mine = myVote(s, pid, cat);
        r.btn.className = 'vote' + (j.save ? ' save' : '') + (mine ? ' on' : '');
        r.btn.textContent = (j.save ? '✓' : '✗') + (j.votes ? ' ' + j.votes : '');
        r.btn.setAttribute('aria-pressed', mine ? 'true' : 'false');
        r.btn.disabled = done;
      } else r.cnt.textContent = j.votes ? (j.save ? '✓ ' : '✗ ') + j.votes : '';
    });
  });
  const b = $('#b-done');
  b.classList.toggle('hidden', !canVote);
  b.disabled = done; b.textContent = done ? 'Fatto ✓' : 'Ho finito di controllare';
}
// i miei voti di questo turno (anche quelli non ancora confermati da chi organizza)
function myVotes(s) { return P && P.votes && P.votes.k === roundKey(s) ? P.votes.m : {}; }
function myVote(s, pid, cat) {
  const m = myVotes(s);
  if (m[vk(pid, cat)] !== undefined) return m[vk(pid, cat)];
  return ((s.votes[pid] || {})[cat] || []).includes(V.me);
}
function castVote(pid, cat, on) {
  const s = V.s; if (!s) return;
  const m = { g: s.game, r: s.ri, pid, cat, on };
  sfx(on ? (judge(s, pid, cat).save ? 'save' : 'vote') : 'click');
  if (H) { hostVote(H.players.get('host'), m); return; }
  if (!P) return;
  if (!P.votes || P.votes.k !== roundKey(s)) P.votes = { k: roundKey(s), m: {} };
  P.votes.m[vk(pid, cat)] = on;
  try { if (connOpen()) P.conn.send({ t: 'vote', m }); } catch (e) { /* lo rimando */ }
  renderReview(s, meIn(s));
}
$('#b-done').addEventListener('click', () => {
  const s = V.s; if (!s || s.phase !== 'review') return;
  sfx('click');
  if (H) { hostDone(H.players.get('host'), { g: s.game, r: s.ri }); return; }
  if (!P) return;
  P.doneR = roundKey(s);
  try { if (connOpen()) P.conn.send({ t: 'done', m: { g: s.game, r: s.ri } }); } catch (e) { /* lo rimando */ }
  renderReview(s, meIn(s));
});
// il telefono rimanda risposte finali, voti e "fatto" che lo stato non mostra ancora (messaggi persi per strada)
function reconcile(s) {
  if (!P || !connOpen() || Date.now() - (P.recAt || 0) < 1500) return;
  if (s.phase === 'collect' && meIn(s) && !s.fin.includes(V.me)) { P.recAt = Date.now(); sendDraft(true); return; }
  if (s.phase !== 'review') return;
  P.recAt = Date.now();
  const mine = myVotes(s);
  Object.keys(mine).forEach((k) => {
    const [pid, cat] = JSON.parse(k);
    const has = ((s.votes[pid] || {})[cat] || []).includes(V.me);
    if (has !== mine[k]) { try { P.conn.send({ t: 'vote', m: { g: s.game, r: s.ri, pid, cat, on: mine[k] } }); } catch (e) { /* riprovo */ } }
  });
  if (P.doneR === roundKey(s) && !s.done.includes(V.me)) { try { P.conn.send({ t: 'done', m: { g: s.game, r: s.ri } }); } catch (e) { /* riprovo */ } }
}

/* --- punteggi del turno --- */
function renderScore(s, me, prev) {
  $('#sc-t').textContent = 'Lettera ' + s.letter + ': punteggi';
  const mine = $('#sc-mine'); mine.textContent = '';
  if (me && s.pts && s.pts[V.me]) {
    s.cats.forEach((cat) => {
      const p = s.pts[V.me][cat] || 0; const txt = (s.ans[V.me] || {})[cat] || '—';
      const row = el('div', 'scrow p' + p);
      const t = el('span', 'sct', txt);
      if (!p && txt !== '—') { const j = judge(s, V.me, cat); t.appendChild(el('small', null, j.why === 'dubbia' ? 'non trovata nel dizionario' : j.why ? (j.why === 'lettera' ? 'non inizia con ' + s.letter : WHY[j.why]) : 'bocciata')); }
      row.append(el('span', 'scc', cat), t, el('b', null, '+' + p));
      mine.appendChild(row);
    });
  }
  const list = $('#sc-list'); list.textContent = '';
  const sorted = s.players.slice().sort((a, b) => b.total - a.total); const pos = places(sorted, (p) => p.total);
  sorted.forEach((p, i) => {
    const row = el('div', 'rrow' + (p.id === V.me ? ' me' : ''));
    row.append(el('span', null, pos[i] + '. ' + p.name), el('span', 'rt', p.rt ? '+' + p.rt : ''), el('b', null, pts(p.total)));
    list.appendChild(row);
  });
  const last = s.ri + 1 >= s.nRounds;
  const nb = $('#b-next');
  nb.classList.toggle('hidden', !V.host); nb.textContent = last ? 'Classifica finale' : 'Prossima lettera';
  if (!prev || prev.phase !== 'score') { const best = Math.max(0, ...s.players.map((p) => p.rt || 0)); if (best && me && me.rt === best) confetti(); }
}
$('#b-next').addEventListener('click', () => { if (H && H.S.phase === 'score' && !H.hold) nextRound(); });

function confetti() {
  const box = el('div', 'confetti');
  const colors = ['#3ddc97', '#ffcf5c', '#ff6b6b', '#4dabf7', '#b197fc', '#ffffff'];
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
  const cats = (s.rnd ? 'Categorie: 10 a caso, diverse a ogni turno' : 'Categorie: ' + s.cats.join(', ')) + ' · ' + plural(s.nRounds, 'turno', 'turni');
  if (V.host) { $('#l-cats').textContent = cats; renderLobby(s); if (!onScreen('lobby')) show('lobby'); return; }
  if (!onScreen('wait')) show('wait');
  const me = meIn(s);
  $('#w-hello').textContent = 'Ciao ' + (me ? me.name : '') + '!';
  $('#w-cats').textContent = cats;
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
      d.append(el('div', 'pname', p.name), el('div', 'pval', pts(p.total)), el('div', 'pbar', String(pos[i])));
      pod.appendChild(d);
    });
    const list = $('#e-list'); list.textContent = '';
    rank.slice(3).forEach((p, i) => { const r = el('div', 'rrow' + (p.id === V.me ? ' me' : '')); r.append(el('span', null, pos[i + 3] + '. ' + p.name), el('b', null, pts(p.total))); list.appendChild(r); });
    const iWin = top.some((p) => p.id === V.me);
    $('#e-title').textContent = !rank.length ? 'Partita finita'
      : top.length > 1 ? (iWin ? 'Pareggio! Primi a pari merito' : 'Pareggio tra ' + names(top) + '!')
        : iWin ? 'Hai vinto!' : 'Ha vinto ' + top[0].name + '!';
    const winner = rank.length && (V.tv || iWin);
    if (ambient(s)) { sfx('drumroll', { dur: 1.1 }); ui.once('endsnd', 1250, () => { if (winner) confetti(); sfx('fanfare'); sfx('applause', { dur: 3 }); }); }
    else if (winner) { confetti(); sfx('fanfare'); }
  }
  $('#e-again').classList.toggle('hidden', !V.host);
  $('#e-wait').classList.toggle('hidden', V.host);
}

/* --- mosse che passano dal meccanismo "rimanda finché non è presa" (STOP) --- */
function doAct(a, extra) {
  const s = V.s; if (!s) return;
  const m = Object.assign({ a, op: s.op }, extra || {});
  if (V.host) hostAct(H.players.get('host'), m);
  else if (P) playerAct(m);
}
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

/* ================================================================ 5. ORGANIZZATORE */
let H = null;

/* --- modulo "Nuova partita" --- */
let CATS_PICK = [];
let CATS_MINE = [];
function prepareCreate() {
  const o = store.get(KEY.opts, {});
  setSeg('c-screen', o.dev === devType() && o.screen ? o.screen : (devType() === 'phone' ? 'play' : 'tv'));
  setSeg('c-rounds', String(o.rounds || 5)); setSeg('c-time', String(o.time || 120)); setSeg('c-hard', o.hard ? '1' : '0'); setSeg('c-mode', o.random ? 'random' : 'pick');
  CATS_MINE = Array.isArray(o.mine) ? o.mine.map((c) => clean(c, 22)).filter(Boolean).slice(0, 12) : [];
  CATS_PICK = Array.isArray(o.cats) ? o.cats.filter((c) => CATS_ALL.includes(c) || CATS_MINE.includes(c)) : [];
  if (CATS_PICK.length < CATS_MIN) CATS_PICK = CATS_DEFAULT.slice();
  $('#c-name').value = store.get(KEY.name, '');
  renderCatChips();
  updateScreenHint();
  updateCatMode();
}
function updateCatMode() {
  const rnd = segValue('c-mode') === 'random';
  $('#c-pickwrap').classList.toggle('hidden', rnd); $('#c-randhint').classList.toggle('hidden', !rnd);
}
$('#c-mode').addEventListener('change', updateCatMode);
function renderCatChips() {
  const box = $('#c-cats'); box.textContent = '';
  CATS_ALL.concat(CATS_MINE).forEach((c) => {
    const b = el('button', 'chip' + (CATS_MINE.includes(c) ? ' mine' : ''), c); b.type = 'button';
    pressed(b, CATS_PICK.includes(c));
    b.addEventListener('click', () => {
      const i = CATS_PICK.indexOf(c);
      if (i >= 0) { if (CATS_PICK.length <= CATS_MIN) { toast('Servono almeno ' + CATS_MIN + ' categorie'); return; } CATS_PICK.splice(i, 1); }
      else { if (CATS_PICK.length >= CATS_MAX) { toast('Al massimo ' + CATS_MAX + ' categorie'); return; } CATS_PICK.push(c); }
      renderCatChips();
    });
    box.appendChild(b);
  });
  $('#c-catn').textContent = '(' + CATS_PICK.length + ' scelte, da ' + CATS_MIN + ' a ' + CATS_MAX + ')';
}
function addMyCat() {
  const c = clean($('#c-newcat').value, 22);
  if (!c || !norm(c) || /^(__proto__|constructor|prototype)$/i.test(c)) { $('#c-newcat').value = ''; return; }
  const ex = CATS_ALL.concat(CATS_MINE).find((x) => norm(x) === norm(c));
  if (ex) { if (!CATS_PICK.includes(ex) && CATS_PICK.length < CATS_MAX) CATS_PICK.push(ex); }
  else {
    if (CATS_PICK.length >= CATS_MAX) { toast('Al massimo ' + CATS_MAX + ' categorie: togline una prima'); return; }
    CATS_MINE.push(c); if (CATS_MINE.length > 12) CATS_MINE.shift();
    CATS_PICK.push(c);
  }
  $('#c-newcat').value = '';
  renderCatChips();
}
$('#c-addcat').addEventListener('click', addMyCat);
$('#c-newcat').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addMyCat(); } });
// telefono o tablet in mano (schermo touch e piccolo) oppure PC/TV
function devType() { try { return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820 ? 'phone' : 'big'; } catch (e) { return 'big'; } }
function updateScreenHint() {
  const tv = segValue('c-screen') === 'tv';
  if (tv && devType() === 'phone') { $('#c-namewrap').classList.add('hidden'); $('#c-screenhint').textContent = 'Attenzione: questo telefono farà solo da schermo (ad esempio collegato o duplicato sulla TV) e non potrai giocarci. Se vuoi giocare anche tu, scegli «Gioco anch\'io da qui».'; return; }
  $('#c-namewrap').classList.toggle('hidden', tv);
  $('#c-screenhint').textContent = tv ? 'Qui si vedono lettera, avanzamento e risposte in grande; si scrive dai telefoni.' : 'Giochi da questo dispositivo insieme agli altri.';
}
$('#c-screen').addEventListener('change', updateScreenHint);
$('#c-open').addEventListener('click', () => {
  const tv = segValue('c-screen') === 'tv';
  const name = cleanName($('#c-name').value);
  if (!tv && !name) { toast('Scrivi il tuo nome'); return; }
  const settings = { tv, rounds: +segValue('c-rounds') || 5, time: +segValue('c-time') || 120, hard: segValue('c-hard') === '1', random: segValue('c-mode') === 'random', cats: CATS_PICK.slice(0, CATS_MAX), hostName: name };
  store.set(KEY.opts, { dev: devType(), screen: tv ? 'tv' : 'play', rounds: settings.rounds, time: settings.time, hard: settings.hard ? 1 : 0, random: settings.random ? 1 : 0, cats: settings.cats, mine: CATS_MINE });
  if (name) store.set(KEY.name, name);
  openRoom(settings);
});

function newState(settings) {
  return { v: 0, op: 0, game: '', phase: 'lobby', ri: -1, nRounds: settings.rounds, rnd: !!settings.random, cats: settings.random ? randomCats([]) : settings.cats.slice(), letter: '', stopBy: null,
    prog: {}, fin: [], ans: {}, auto: {}, votes: {}, done: [], dict: true, pts: null, msg: null, end: null, cd: 0, tvHost: !!settings.tv };
}
function newHost(settings) {
  return { settings, code: null, peer: null, peerOpenAt: 0, keepCode: false, players: new Map(), S: newState(settings),
    ans: {}, used: [], phaseAt: 0, chat: [], tm: null, hold: null, readyLeft: 0, t: new Timers() };
}
function openRoom(settings) {
  if (typeof Peer === 'undefined') { toast('Collegamento non disponibile: controlla la connessione e ricarica la pagina', 5000); return; }
  if (P) leaveGame(true);
  H = newHost(settings);
  loadDict();
  if (!settings.tv) H.players.set('host', newPlayer('host', settings.hostName, null, true));
  hostScreens();
  push();
  startPeer();
  startHostTimers();
  saveHost(true);
}

// categorie casuali: 10 tra tutte quelle disponibili, nell'ordine dell'elenco; mai lo stesso gruppo del turno prima
const RANDOM_N = 10;
function randomCats(prev) {
  for (let t = 0; t < 5; t++) {
    const pool = CATS_ALL.slice();
    for (let i = pool.length - 1; i > 0; i--) { const j = rnd(i + 1); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const pick = pool.slice(0, RANDOM_N).sort((a, b) => CATS_ALL.indexOf(a) - CATS_ALL.indexOf(b));
    if (pick.join() !== (prev || []).join()) return pick;
  }
  return CATS_ALL.slice(0, RANDOM_N);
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
  return { id, name, conn, connected: !!(conn || isHost), isHost: !!isHost, total: 0, rt: 0, ready: false,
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
function sendTo(p, msg) { if (p.conn && p.conn.open) { try { p.conn.send(msg); } catch (e) { /* canale in chiusura */ } } }
function broadcast(msg) { H.players.forEach((p) => { if (!p.isHost) sendTo(p, msg); }); }

/* --- stato pubblico --- */
function pub() {
  const S = H.S; const now = Date.now();
  return Object.assign({}, S, {
    hold: H.hold ? H.hold.reason : 0,
    players: Array.from(H.players.values()).filter((p) => !(S.phase === 'lobby' && p.left)).map((p) => ({ id: p.id, name: p.name, on: isLive(p), total: p.total, rt: p.rt, ready: p.ready })),
    timer: H.tm && H.tm.show ? { dur: H.tm.dur, left: H.hold ? H.tm.left : Math.max(0, H.tm.end - now) } : null,
    ago: S.phase === 'letter' ? now - H.phaseAt : 0
  });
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
function say(t, k, who, x) { H.S.msg = { id: randId(), t, k: k || 'info', who: who || null, x: x || '' }; }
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
  switch (H.S.phase) {
    case 'letter': beginWrite(); break;
    case 'write': say('Tempo scaduto!', 'ko', null, 'tempo'); collect(); break;
    case 'stop': collect(); break;
    case 'collect': toReview(); break;
    case 'review': toScore(); break;
    case 'score': nextRound(); break;
    default: break;
  }
}

/* --- svolgimento: lettera → scrittura → (STOP) → raccolta → controllo → punteggi --- */
function startGame() {
  if (!H || H.S.phase !== 'lobby') return;
  const st = H.settings;
  H.t.clear('ready'); H.readyLeft = 0;
  H.players.forEach((p, id) => { if (p.left) H.players.delete(id); });
  H.players.forEach((p) => { p.total = 0; p.rt = 0; p.ready = false; });
  Object.assign(H.S, newState(st), { v: H.S.v, op: H.S.op + 1, game: randId() });
  H.used = []; H.ans = {};
  nextRound();
}
function pickLetter() {
  const pool = LETTERS.split('').filter((l) => H.settings.hard || !HARD.includes(l));
  let free = pool.filter((l) => !H.used.includes(l));
  if (!free.length) { H.used = []; free = pool; }
  const l = free[rnd(free.length)];
  H.used.push(l);
  return l;
}
function nextRound() {
  const S = H.S;
  stopTimer();
  if (S.ri + 1 >= S.nRounds) { endGame(); return; }
  S.ri++;
  Object.assign(S, { letter: pickLetter(), stopBy: null, prog: {}, fin: [], ans: {}, auto: {}, votes: {}, done: [], pts: null });
  if (H.settings.random) S.cats = randomCats(S.cats); // categorie nuove a ogni turno
  H.ans = {};
  H.players.forEach((p) => { p.rt = 0; });
  store.del(KEY.draft);
  say('Estraggo la lettera…', 'info');
  setPhase('letter'); H.phaseAt = Date.now();
  startTimer(LETTER_MS, false);
  push();
}
function beginWrite() {
  const S = H.S;
  say('Lettera ' + S.letter + ': scrivete!', 'ok');
  setPhase('write');
  startTimer(H.settings.time * 1000 * SPEED, true);
  push();
}
function liveIds() { return Array.from(H.players.values()).filter((p) => !p.left && isLive(p)).map((p) => p.id); }
// risposte (bozza o definitive) di un giocatore: tengo sempre l'ultima versione
function hostAns(p, m) {
  const S = H.S;
  if (!p || !m || typeof m !== 'object' || m.g !== S.game || m.r !== S.ri || !['write', 'stop', 'collect'].includes(S.phase)) return;
  H.ans[p.id] = cleanAnswers(m.a); // il canale è ordinato: l'ultimo messaggio arrivato è sempre il più recente
  const n = S.cats.filter((c) => !autoCheck(H.ans[p.id][c], S.letter, c)).length;
  let changed = false;
  if (S.prog[p.id] !== n) { S.prog[p.id] = n; changed = true; }
  if (m.fin && !S.fin.includes(p.id)) { S.fin.push(p.id); changed = true; }
  if (S.phase === 'collect' && liveIds().every((id) => S.fin.includes(id))) { toReview(); return; }
  if (changed) push(); else saveHost();
}
function cleanAnswers(a) {
  const out = {};
  H.S.cats.forEach((c) => { out[c] = a && typeof a === 'object' ? cleanAns(a[c]) : ''; });
  return out;
}
function hostAct(p, m) {
  const S = H.S;
  if (!p || !m || H.hold || m.op !== S.op) return;
  if (m.a === 'stop' && S.phase === 'write') {
    if (m.ans) H.ans[p.id] = cleanAnswers(m.ans);
    const a = H.ans[p.id];
    if (!a || S.cats.some((c) => autoCheck(a[c], S.letter, c))) return; // può dire STOP solo chi ha scritto tutto
    S.prog[p.id] = S.cats.length;
    S.stopBy = p.id;
    say(p.name + ' ha detto STOP!', 'ko', p.id, 'stop');
    setPhase('stop');
    startTimer(STOP_MS, true);
    push();
  }
}
function collect() {
  const S = H.S;
  if (!['write', 'stop'].includes(S.phase)) return;
  setPhase('collect');
  if (S.msg && !S.msg.x) say('Raccolgo le risposte…', 'info');
  startTimer(COLLECT_MS, false);
  if (H.players.has('host') && !S.fin.includes('host')) S.fin.push('host'); // le mie le ho già tutte
  if (liveIds().every((id) => S.fin.includes(id))) { toReview(); return; }
  push();
}
function toReview() {
  const S = H.S;
  if (S.phase !== 'collect') return;
  // dizionario non ancora caricato (pagina appena riaperta, rete lenta): lo aspetto fino a 10 secondi
  if (!dictReady() && (H.dictTry || 0) < 20) {
    if (!H.dictTry) loadDict();
    H.dictTry = (H.dictTry || 0) + 1;
    stopTimer(); startTimer(500, false); // alla scadenza si riprova da qui
    return;
  }
  H.dictTry = 0;
  stopTimer();
  S.ans = {}; S.auto = {}; S.votes = {}; S.done = []; S.dict = dictReady();
  H.players.forEach((p) => {
    if (p.left && !H.ans[p.id]) return;
    const a = H.ans[p.id] || cleanAnswers({});
    S.ans[p.id] = a;
    S.auto[p.id] = {};
    S.cats.forEach((c) => { S.auto[p.id][c] = checkAnswer(a[c], S.letter, c); });
  });
  // da controllare servono almeno due persone con qualche parola valida
  const writers = Object.keys(S.ans).filter((id) => S.cats.some((c) => !S.auto[id][c] || S.auto[id][c] === 'dubbia'));
  if (Object.keys(S.ans).length < 2 || !writers.length) { setPhase('review'); toScore(); return; }
  say('Controllate le risposte degli altri', 'info');
  setPhase('review');
  startTimer(REVIEW_MS, true);
  push();
}
function voters() { return Object.keys(H.S.ans).filter((id) => { const p = H.players.get(id); return p && !p.left && isLive(p); }); }
function hostVote(p, m) {
  const S = H.S;
  if (!p || !m || H.hold || S.phase !== 'review' || m.r !== S.ri || (m.g && m.g !== S.game) || !S.ans[p.id] || S.done.includes(p.id)) return;
  const pid = String(m.pid || ''); const cat = String(m.cat || '');
  if (pid === p.id || !S.ans[pid] || !S.cats.includes(cat) || HARD_WHY.includes(S.auto[pid][cat])) return;
  S.votes[pid] = S.votes[pid] || {};
  const list = S.votes[pid][cat] || [];
  const has = list.includes(p.id);
  if (!!m.on === has) return;
  S.votes[pid][cat] = m.on ? list.concat(p.id) : list.filter((x) => x !== p.id);
  push();
}
function hostDone(p, m) {
  const S = H.S;
  if (!p || !m || S.phase !== 'review' || m.r !== S.ri || (m.g && m.g !== S.game) || !S.ans[p.id] || S.done.includes(p.id)) return;
  S.done.push(p.id);
  checkReviewDone();
}
function checkReviewDone() {
  const S = H.S;
  if (S.phase !== 'review' || H.hold) return;
  const v = voters();
  if (v.length && v.every((id) => S.done.includes(id))) { toScore(); return; }
  push();
}
// 10 punti per una parola valida, 5 se l'ha scritta anche qualcun altro, 20 se nessun altro ha scritto una parola valida in quella categoria
function scoreRound(s) {
  const out = {}; const ids = Object.keys(s.ans);
  ids.forEach((id) => { out[id] = {}; });
  s.cats.forEach((c) => {
    const ok = ids.filter((id) => !judge(s, id, c).bad);
    const count = {};
    ok.forEach((id) => { const k = wordKey(s.ans[id][c]); count[k] = (count[k] || 0) + 1; });
    ids.forEach((id) => {
      if (!ok.includes(id)) { out[id][c] = 0; return; }
      out[id][c] = count[wordKey(s.ans[id][c])] > 1 ? 5 : ok.length === 1 && ids.length > 1 ? 20 : 10;
    });
  });
  return out;
}
function toScore() {
  const S = H.S;
  if (S.phase !== 'review') return;
  stopTimer();
  const s = pub();
  S.pts = scoreRound(s);
  H.players.forEach((p) => {
    const row = S.pts[p.id];
    p.rt = row ? Object.keys(row).reduce((t, c) => t + row[c], 0) : 0;
    p.total += p.rt;
  });
  const all = Array.from(H.players.values()).filter((p) => !p.left || p.rt);
  const bestPts = Math.max(0, ...all.map((p) => p.rt));
  const best = all.filter((p) => bestPts && p.rt === bestPts);
  say(!best.length ? 'Nessun punto in questo turno' : best.length > 1 ? 'Turno pari: ' + names(best) + ' (+' + bestPts + ')' : 'Turno a ' + best[0].name + ' (+' + bestPts + ')',
    best.length ? 'win' : 'info', best.length === 1 ? best[0].id : null);
  setPhase('score');
  startTimer(SCORE_MS, true);
  push();
}
function endGame() {
  const S = H.S;
  stopTimer();
  S.end = { rank: Array.from(H.players.values()).map((p) => ({ id: p.id, name: p.name, total: p.total })).sort((a, b) => b.total - a.total) };
  setPhase('end');
  push();
}
$('#e-again').addEventListener('click', () => {
  if (!H || H.S.phase !== 'end') return;
  H.players.forEach((p, id) => { if (!p.isHost && !isLive(p)) H.players.delete(id); });
  H.players.forEach((p) => { p.ready = false; p.total = 0; p.rt = 0; });
  Object.assign(H.S, newState(H.settings), { v: H.S.v, op: H.S.op + 1 });
  stopTimer();
  push();
});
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
    case 'ans': hostAns(p, msg.m); break;
    case 'vote': hostVote(p, msg.m); break;
    case 'done': hostDone(p, msg.m); break;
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
  if (changed) { afterPlayersChange(); checkWaiting(); } else saveHost(true);
}
// qualcuno si è scollegato mentre lo aspettavamo (risposte finali o controllo): non lo aspetto più
function checkWaiting() {
  const S = H.S;
  if (H.hold) return;
  if (S.phase === 'collect' && liveIds().every((id) => S.fin.includes(id))) toReview();
  else if (S.phase === 'review') { const v = voters(); if (v.length && v.every((id) => S.done.includes(id))) toScore(); }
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
  const text = 'Giochiamo a Nomi Cose Città! Codice ' + H.code;
  try { if (navigator.share) { await navigator.share({ title: 'Nomi Cose Città by Ebriel', text, url }); return; } } catch (e) { return; }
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
  if (H.tm) {
    if (S.phase === 'letter') { H.tm.left = Math.max(H.tm.left, ms(1500)); H.phaseAt = Date.now() - (LETTER_MS - H.tm.left); }
    if (S.phase === 'stop' || S.phase === 'collect') H.tm.left = Math.max(H.tm.left, ms(3000)); // il tempo per chi rientra
    resumeTimer();
  } else if (!['lobby', 'end'].includes(S.phase)) startTimer(ms(3000), false); // non deve mai restare ferma
  if (S.phase === 'lobby') checkAllReady();
  push();
  checkWaiting();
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
  return { v: 1, at: Date.now(), code: H.code, settings: H.settings, S: H.S, ans: H.ans, used: H.used, chat: H.chat,
    tm: H.tm ? { dur: H.tm.dur, left: H.tm.left, show: H.tm.show } : null,
    players: Array.from(H.players.values()).map((p) => ({ id: p.id, name: p.name, isHost: p.isHost, total: p.total, rt: p.rt, left: p.left,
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
  Object.assign(H, { code: s.code, keepCode: true, ans: s.ans && typeof s.ans === 'object' ? s.ans : {}, used: Array.isArray(s.used) ? s.used : [],
    chat: Array.isArray(s.chat) ? s.chat.map(sanitizeMsg).filter(Boolean).slice(-CHAT_MAX) : [] });
  H.S = Object.assign(newState(s.settings), s.S);
  if (!['lobby', 'end'].includes(H.S.phase) && (!H.S.letter || !Array.isArray(H.S.cats) || !H.S.cats.length)) Object.assign(H.S, newState(s.settings), { phase: 'lobby' });
  H.phaseAt = Date.now() - LETTER_MS;
  s.players.forEach((x) => {
    if (!x || typeof x.id !== 'string') return;
    H.players.set(x.id, Object.assign(newPlayer(x.id, cleanName(x.name) || 'Giocatore', null, !!x.isHost),
      { connected: !!x.isHost, total: +x.total || 0, rt: +x.rt || 0, left: !!x.left, lastSeen: x.isHost ? Date.now() : 0, wasLive: !!x.isHost }));
  });
  hostScreens();
  loadDict();
  if (!['lobby', 'end'].includes(H.S.phase)) {
    H.hold = { since: Date.now(), reason: 'restore', backAt: Date.now(), wait: s.players.filter((x) => x && x.on).map((x) => x.id) };
    if (s.tm) H.tm = { dur: +s.tm.dur || 1000, left: +s.tm.left || 0, end: 0, show: !!s.tm.show };
    if (H.S.phase === 'letter' && H.tm) H.phaseAt = Date.now() - Math.max(0, LETTER_MS - H.tm.left);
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

/* ================================================================ 6. GIOCATORE */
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
  return s.op === pd.m.op && Date.now() - pd.at < 20000;
}
function playerAct(m) {
  if (P.pend && pendAlive(P.pend, P.s)) return; // doppio tocco
  P.pend = { m, at: Date.now(), sent: 0 };
  sendPend();
  if (P.s) renderWrite(P.s);
}
function sendPend() {
  if (!P || !P.pend || !connOpen()) return;
  P.pend.sent = Date.now();
  try { P.conn.send({ t: 'act', m: P.pend.m }); } catch (e) { /* riprovo */ }
}
function resendAct() {
  if (!P) return;
  if (P.s) reconcile(P.s);
  if (!P.pend) return;
  if (!pendAlive(P.pend, P.s)) { P.pend = null; if (P.s && ['write', 'stop', 'collect'].includes(P.s.phase) && meIn(P.s)) renderWrite(P.s); return; }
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
      setTimeout(() => sendDraft(false), 150); // quello che avevo scritto mentre ero scollegato
      break;
    case 'st': {
      if (!m.s || typeof m.s !== 'object') break;
      if (P.s && m.s.game === P.s.game && m.s.v < P.s.v) break; // arrivato in ritardo
      P.s = m.s;
      if (P.pend && !pendAlive(P.pend, m.s)) P.pend = null;
      setHostHold(m.s.hold);
      render(m.s);
      reconcile(m.s);
      break;
    }
    case 'chat': chatAdd(m.m); break;
    case 'closed': toast('La partita è stata chiusa', 4000); leaveGame(); break;
    default: break;
  }
}


/* ================================================================ 7. avvio */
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
  const code = QS.get('p');
  const mark = tabMark.get();
  const hs = store.get(KEY.host, null);
  const sj = store.get(KEY.join, null);
  if (code) {
    $('#j-code').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    go('join');
    history.replaceState(null, '', location.pathname + (SRV ? '?srv=' + SRV.host + ':' + SRV.port + (QS.has('fast') ? '&fast' : '') + (QS.has('test') ? '&test' : '') : ''));
  } else if (validSnapshot(hs) && mark === 'host:' + hs.code && restoreHost(hs)) {
    /* partita ripristinata */
  } else if (sj && mark === 'player:' + sj.code && Date.now() - (+sj.at || 0) < KEEP_MS && validCode(sj.code) && cleanName(sj.name)) {
    joinGame(sj.code, cleanName(sj.name), true);
  } else {
    show('home');
    offerResume();
    checkUpdate();
  }
  window.addEventListener('beforeunload', (e) => { if (H && !['lobby', 'end'].includes(H.S.phase)) { e.preventDefault(); e.returnValue = ''; } });
  if (QS.has('test')) window.__nc = { get H() { return H; }, get P() { return P; }, get V() { return V; }, autoCheck, startsOk, scoreRound, judge, wordKey, checkAnswer, dictReady };
})();
