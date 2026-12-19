'use strict';
/* Quiz by Ebriel
   Chi crea la partita fa da "centrale": tiene domande, tempi e punteggi. Gli altri telefoni si collegano
   direttamente a lui (WebRTC tramite PeerJS) con un codice di 4 caratteri; il servizio pubblico di PeerJS
   serve solo a "presentare" i telefoni.
   Se chi organizza esce dalla pagina (cambia app, blocca il telefono, ricarica, chiude la scheda) la sala
   NON si chiude: la partita va in pausa per tutti e riprende al suo ritorno, con gli stessi punteggi.
   Lo stesso se spariscono tutti i giocatori insieme (rete di chi organizza caduta). Una risposta data in tempo vale
   anche se arriva in ritardo: viaggia con la richiesta di rientro e, a risultati già usciti, li aggiorna per tutti.

   Indice: 1 configurazione · 2 utilità · 3 domande e punti · 4 moduli · 5 gruppi · 6 chat · 7 vista di gioco
           8 ORGANIZZATORE · 9 GIOCATORE · 10 allenamento · 11 classifiche · 12 avvio

   Messaggi organizzatore → giocatore: welcome, who, full, lobby, countdown, chat, start, intro, q, ack,
     reveal, end, tolobby, hb, hold, resume, closed
   Messaggi giocatore → organizzatore: join, pong, sync, answer, chat, team, ready, leave */

/* ================================================================ 1. configurazione */
const PREFIX = 'sfidaquiz-v1-';
const LETTERS = ['A', 'B', 'C', 'D'];
const TEAM_COLORS = ['#e8484d', '#2f7be5', '#f29b1f', '#2db36b'];
const TEAM_NAMES = ['Rossi', 'Blu', 'Arancioni', 'Verdi'];
const MAX_PLAYERS = 30;
const READY_S = 5;          // conto alla rovescia quando tutti sono pronti
const INTRO_MS = 2000;      // schermata "Domanda N" tra una domanda e l'altra
const REVEAL_MS = 7000;     // risultati di una domanda prima di passare da soli alla successiva
const GRACE_MS = 900;       // tolleranza di rete dopo lo scadere del tempo
const ALL_IN_MS = 500;      // tutti hanno risposto: risultati dopo mezzo secondo
const HB_MS = 2000;         // battito dell'organizzatore verso tutti
const RESEND_MS = 1500;     // risposta non confermata: la rimando
const ACK_WAIT_MS = 2500;   // risposta senza conferma e canale già chiuso: mi ricollego subito, senza aspettare il controllo periodico
const ABSENT_MS = 12000;    // giocatore muto da 12 s: non lo aspetto più (torna appena si rifà vivo)
const DROP_MS = 6000;       // collegamento caduto durante una domanda: lo aspetto ancora 6 s prima di chiuderla
const QUIET_MS = 6000;      // il giocatore non sente l'organizzatore da 6 s: mostra l'avviso
const STALE_MS = 30000;     // canale aperto ma muto da 30 s: lo considero morto e mi ricollego
const WAIT_MS = 8000;       // al ritorno dell'organizzatore aspetto al massimo 8 s chi si sta ricollegando
const LOST_MS = 5000;       // nessun giocatore si fa sentire da 5 s: è caduta la rete di chi organizza, metto in pausa
const NET_MAX_MS = 60000;   // ...ma se dopo un minuto non è rientrato nessuno, la partita riparte comunque
const FIND_MS = 90000;      // primo ingresso: cerco la partita fino a 90 s (chi l'ha creata può essere uscito un attimo dalla pagina)
const KEEP_MS = 30 * 60000; // una partita lasciata aperta si può riprendere per 30 minuti
const KEY = { groups: 'sq_groups', train: 'sq_train', trainUsed: 'sq_train_used', name: 'sq_name', cats: 'sq_cats',
  level: 'sq_level', pid: 'sq_pid', host: 'sq_host', join: 'sq_join', seen: 'sq_seen', seenN: 'sq_seen_n', seenV: 'sq_seen_v' };

// solo per i test: ?srv=host:porta usa un server di presentazione diverso da quello pubblico
const SRV = (() => {
  const v = new URLSearchParams(location.search).get('srv');
  if (!v) return null;
  const [host, port] = v.split(':');
  return { host, port: +port || 9000, path: '/', secure: false };
})();
// server per attraversare router e reti mobili: STUN per scoprire l'indirizzo pubblico, TURN di PeerJS come relè
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }];
const PONTE_MS = 3000; // collegamento diretto non ancora aperto dopo 3 s: provo anche il ponte
function peerOpts() { return Object.assign({ debug: 1 }, SRV ? SRV : { config: { iceServers: ICE, sdpSemantics: 'unified-plan' } }); }
// ricollega al servizio di presentazione solo se serve davvero (altrimenti PeerJS segnala un errore)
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
// segno legato alla scheda (sopravvive al ricaricamento, non alla chiusura): "host:CODICE" o "player:CODICE"
const tabMark = {
  get() { try { return sessionStorage.getItem('sq_tab') || ''; } catch (e) { return ''; } },
  set(v) { try { sessionStorage.setItem('sq_tab', v); } catch (e) { /* ignorato */ } },
  del() { try { sessionStorage.removeItem('sq_tab'); sessionStorage.removeItem('sq_mine'); } catch (e) { /* ignorato */ } }
};
// ultima risposta data da questa scheda: se la pagina si ricarica subito dopo il tocco, non va persa
const tabAnswer = {
  get() { try { return JSON.parse(sessionStorage.getItem('sq_mine') || 'null'); } catch (e) { return null; } },
  set(v) { try { if (v) sessionStorage.setItem('sq_mine', JSON.stringify(v)); else sessionStorage.removeItem('sq_mine'); } catch (e) { /* ignorato */ } }
};
// timer con un nome: rimpiazzarne uno o spegnerli tutti è sicuro (niente timer doppi o dimenticati)
class Timers {
  constructor() { this.m = new Map(); }
  once(k, ms, fn) { this.clear(k); this.m.set(k, setTimeout(() => { this.m.delete(k); fn(); }, ms)); }
  every(k, ms, fn) { this.clear(k); this.m.set(k, setInterval(fn, ms)); }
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
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function clean(s, max) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max); }
function cleanName(s) { return clean(s, 16); }
function cleanGroup(s) { return clean(s, 24); }
function cleanChat(s) { return clean(s, 200); }
function randId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
function fmt(n) { return Math.round(n).toLocaleString('it-IT'); }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
function baseUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
function validCode(c) { return typeof c === 'string' && /^[A-Z0-9]{4}$/.test(c); }

const ui = new Timers(); // timer dell'interfaccia (avvisi, schermate di passaggio)
function toast(msg, ms) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  ui.once('toast', ms || 2600, () => t.classList.add('hidden'));
}
function show(name) {
  $$('.screen').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
  $('#snd').classList.toggle('hidden', name === 'game'); // in partita il pulsante è in alto accanto all'uscita
  window.scrollTo(0, 0);
  if (name === 'home' && !ALL) loadBank(); // si riprova da solo quando serve davvero
  if (name === 'game') fitGame();
}
function onScreen(name) { return $('#s-' + name).classList.contains('on'); }

// suoni: libreria comune dei giochi (lib/suoni.js), sintetizzati al momento
function sfx(k, o) { if (typeof Suoni !== 'undefined') Suoni.play(k, o); }
function beep(kind) { sfx(kind === 'ok' ? 'ok' : kind === 'ko' ? 'ko' : 'blip'); }
// schermo sempre acceso durante la partita (e solo durante: finita la partita il telefono torna a spegnersi da solo)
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

/* ================================================================ 3. domande e punti */
/* file caricati solo quando servono: chi entra in una partita non scarica né le domande né il generatore di QR.
   done(ok) viene chiamata a file pronto (ok = true) o non raggiungibile (ok = false: si potrà riprovare). */
const loading = {};
function loadScript(src, ready, done) {
  if (ready()) { done(true); return; }
  if (loading[src]) { loading[src].push(done); return; }
  loading[src] = [done];
  const s = document.createElement('script');
  s.src = src; s.async = false; // eseguiti nell'ordine in cui li chiedo
  const finish = (ok) => { const cbs = loading[src] || []; delete loading[src]; if (!ok) s.remove(); cbs.forEach((f) => f(ok)); };
  s.onload = () => finish(ready());
  s.onerror = () => finish(false);
  document.head.appendChild(s);
}
// archivio completo: prima le facili (domande.js), poi le difficili (domande_difficili.js)
let ALL = null;
let QID = [];
function loadBank(done) {
  if (ALL) { if (done) done(true); return; }
  let left = 2; let good = true;
  const step = (ok) => {
    good = good && ok;
    if (--left) return;
    if (good && !ALL) {
      ALL = DOMANDE.concat(DOMANDE_DIFFICILI);
      QID = ALL.map(qid);
      $('#qcount').textContent = fmt(ALL.length) + ' domande in ' + Object.keys(CATEGORIE).length + ' categorie';
    }
    if (done) done(!!ALL);
  };
  loadScript('domande.js', () => typeof DOMANDE !== 'undefined', step);
  loadScript('domande_difficili.js', () => typeof DOMANDE_DIFFICILI !== 'undefined', step);
}
function bankError() { toast('Non riesco a caricare le domande: controlla la connessione e riprova', 4500); }
function levelOk(i, level) { return level === 'misto' || (i < DOMANDE.length ? 'facile' : 'difficile') === level; }
function catInfo(c) { return typeof CATEGORIE !== 'undefined' && CATEGORIE[c] ? CATEGORIE[c] : null; }
function catName(c) { const k = catInfo(c); return k ? k.nome : c; }
function catLabel(c) { const k = catInfo(c); return (k ? k.icona + ' ' : '') + catName(c); }
// identificativo stabile di una domanda (non cambia se l'archivio si allunga o si riordina)
function qid(d) {
  const s = (d[1] + '|' + d[2]).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
function buildQuestion(i) {
  const d = ALL[i];
  const opts = shuffle([d[2], d[3], d[4], d[5]]);
  return { id: QID[i], cat: d[0], catName: catName(d[0]), catLabel: catLabel(d[0]), text: d[1], opts, correct: opts.indexOf(d[2]) };
}
/* Domande già uscite su QUESTO dispositivo (partite di tutti i gruppi e allenamento): per ognuna ricordo "quando"
   (un contatore che cresce). Si scelgono prima le domande mai viste, poi quelle uscite da più tempo. */
function seenMap() { return store.get(KEY.seen, {}); }
function markSeen(id) {
  const s = seenMap(); const n = store.get(KEY.seenN, 0) + 1;
  s[id] = n; store.set(KEY.seen, s); store.set(KEY.seenN, n);
}
function pickQuestions(n, cats, level) {
  const seen = seenMap();
  const pool = [];
  ALL.forEach((d, i) => { if (cats.includes(d[0]) && levelOk(i, level)) pool.push(i); });
  shuffle(pool).sort((a, b) => (seen[QID[a]] || 0) - (seen[QID[b]] || 0)); // ordinamento stabile: a parità resta il caso
  return pool.slice(0, n).map(buildQuestion);
}
/* una volta sola: lo storico delle versioni precedenti (posizioni nell'archivio, per gruppo e per l'allenamento) diventa
   lo storico unico, poi i dati vecchi si buttano. Il file di conversione si scarica solo se c'è davvero qualcosa da convertire. */
function migrateSeen() {
  const g = groups(); const train = store.get(KEY.trainUsed, null);
  const has = (l) => Array.isArray(l) && l.length > 0;
  const finish = () => {
    const cur = groups(); // riletti adesso: nel frattempo può essersi salvata una partita
    Object.values(cur).forEach((x) => { if (x) delete x.used; });
    saveGroups(cur); store.del(KEY.trainUsed); store.set(KEY.seenV, 1);
  };
  const legacy = train !== null || Object.values(g).some((x) => x && 'used' in x);
  if (store.get(KEY.seenV, 0) >= 1) { if (legacy) finish(); return; }
  if (!has(train) && !Object.values(g).some((x) => x && has(x.used))) { finish(); return; }
  loadScript('domande_storico.js', () => typeof DOMANDE_STORICO !== 'undefined', (ok) => {
    if (!ok) return; // senza rete: riprovo alla prossima apertura
    const seen = seenMap(); let n = store.get(KEY.seenN, 0);
    const add = (list) => (Array.isArray(list) ? list : []).forEach((i) => { const id = Number.isInteger(i) ? DOMANDE_STORICO[i] : null; if (id && !seen[id]) seen[id] = ++n; });
    Object.values(g).sort((a, b) => (a.last || 0) - (b.last || 0)).forEach((x) => add(x && x.used));
    add(train);
    store.set(KEY.seen, seen); store.set(KEY.seenN, n);
    finish();
  });
}
// 500 punti per la risposta esatta + fino a 500 di bonus velocità
function points(ms, dur) {
  const f = Math.max(0, Math.min(1, 1 - ms / dur));
  return Math.round((500 + 500 * f) / 10) * 10;
}

/* ================================================================ 4. moduli */
function segValue(id) { const b = $('#' + id + ' button.on'); return b ? b.dataset.v : null; }
// pulsanti di scelta: "on" per la grafica, aria-pressed per chi usa la sintesi vocale
function pressed(b, on) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
function setSeg(id, v) { $$('#' + id + ' button').forEach((b) => pressed(b, b.dataset.v === v)); }
$$('.seg').forEach((seg) => {
  seg.querySelectorAll('button').forEach((x) => { x.type = 'button'; pressed(x, x.classList.contains('on')); });
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    seg.querySelectorAll('button').forEach((x) => pressed(x, x === b));
    seg.dispatchEvent(new Event('change'));
  });
});
function selectedCats(box) { return Array.from(box.querySelectorAll('button.on')).map((b) => b.dataset.v); }
function renderCats(box, level) {
  const saved = box.querySelector('button') ? selectedCats(box) : store.get(KEY.cats, null);
  if (!ALL) {
    if (!box.querySelector('button')) { box.textContent = ''; box.appendChild(el('p', 'hint', 'Carico le domande…')); }
    loadBank((ok) => { if (ok) renderCats(box, segValue(box.id === 'c-cats' ? 'c-level' : 't-level')); else bankError(); });
    return;
  }
  box.textContent = '';
  Object.keys(CATEGORIE).forEach((c) => {
    let n = 0; ALL.forEach((d, i) => { if (d[0] === c && levelOk(i, level)) n++; });
    const b = el('button', null, CATEGORIE[c].icona + ' ' + CATEGORIE[c].nome + ' (' + n + ')');
    b.type = 'button'; b.dataset.v = c; pressed(b, !saved || saved.includes(c));
    b.addEventListener('click', () => pressed(b, !b.classList.contains('on')));
    box.appendChild(b);
  });
}
$$('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
function go(name) {
  if (P && !P.ever) leaveGame(true); // si torna indietro mentre si cercava la partita: annullo
  if (name === 'create') prepareCreate();
  if (name === 'train') prepareTrain();
  if (name === 'ranks') renderRanks();
  if (name === 'join') prepareJoin();
  show(name);
}

/* ================================================================ 5. gruppi (classifiche su questo dispositivo) */
function groups() { return store.get(KEY.groups, {}); }
function saveGroups(g) { store.set(KEY.groups, g); }
function fillGroupSelect(sel, withNew) {
  const g = groups(); const names = Object.keys(g).sort((a, b) => (g[b].last || 0) - (g[a].last || 0));
  sel.textContent = '';
  names.forEach((n) => { const o = el('option', null, n); o.value = n; sel.appendChild(o); });
  if (withNew) { const o = el('option', null, '+ Nuovo gruppo…'); o.value = '__new'; sel.appendChild(o); }
  if (!names.length && withNew) sel.value = '__new';
  return names;
}

/* ================================================================ 6. chat della sala d'attesa (testo ed emoji) */
const EMOJI_ONLY = /^(\p{Extended_Pictographic}|️|‍|\s){1,8}$/u;
function sanitizeMsg(m) {
  if (!m || typeof m !== 'object') return null;
  const text = cleanChat(m.text);
  if (!text) return null;
  return { id: String(m.id || '').slice(0, 40), name: cleanName(m.name) || '?', ts: +m.ts || Date.now(), text };
}
// aggiunge solo i messaggi nuovi; ridisegna tutto solo se l'inizio della lista è cambiato
function renderChat(rootId, list, myId, full) {
  const log = $('#' + rootId + ' .chatlog');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const head = list.length ? list[0].ts + list[0].id : '';
  if (full || +(log.dataset.count || 0) > list.length || (log.dataset.first || '') !== head) { log.textContent = ''; log.dataset.count = '0'; }
  log.dataset.first = head;
  if (!list.length) { log.textContent = ''; log.appendChild(el('p', 'empty', 'Nessun messaggio. Rompi il ghiaccio!')); return; }
  const empty = log.querySelector('.empty'); if (empty) empty.remove();
  for (let i = +(log.dataset.count || 0); i < list.length; i++) {
    const m = list[i];
    const d = el('div', 'msg' + (m.id === myId ? ' me' : '') + (EMOJI_ONLY.test(m.text) ? ' emoji' : ''));
    d.append(el('b', null, m.name), document.createTextNode(m.text));
    log.appendChild(d);
  }
  log.dataset.count = String(list.length);
  if (atBottom || list[list.length - 1].id === myId) log.scrollTop = log.scrollHeight;
}
function setupChat(rootId, send) {
  const root = $('#' + rootId);
  const form = root.querySelector('.chatin'); const inp = form.querySelector('input');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = cleanChat(inp.value);
    if (t && send(t) !== false) inp.value = '';
  });
  root.querySelectorAll('.quick button').forEach((b) => b.addEventListener('click', () => send(b.textContent)));
}

/* ================================================================ 7. vista di gioco (comune a organizzatore, giocatore e allenamento) */
const hostCtl = $('#g-hostctl'); // pulsanti Avanti/Pausa: vengono spostati dentro il riquadro dei risultati
let cdFrame = 0;     // animazione del tempo
let optLocked = false;
function showIntro(n, total, cat) {
  stopCountdown();
  $('#g-reveal').classList.add('hidden');
  const nEl = $('#g-in-n'); nEl.textContent = String(n + 1);
  nEl.appendChild(el('small', null, ' / ' + total));
  $('#g-in-cat').textContent = cat || '';
  ['#g-in-bar', '#g-in-n', '#g-in-cat'].forEach((x) => { const e = $(x); e.style.animation = 'none'; void e.offsetWidth; e.style.animation = ''; });
  $('#g-in-bar').style.animationDuration = INTRO_MS + 'ms';
  $('#g-intro').classList.remove('hidden');
  if (H) sfx('whoosh'); // i suoni "d'ambiente" li fa solo lo schermo di chi organizza
  ui.once('intro', INTRO_MS + 1500, hideIntro); // sicurezza se la domanda tarda ad arrivare
  show('game');
}
function hideIntro() { ui.clear('intro'); $('#g-intro').classList.add('hidden'); }
function introShown() { return !$('#g-intro').classList.contains('hidden'); }
function questionShown() { return onScreen('game') && !introShown() && $('#g-reveal').classList.contains('hidden') && $('#g-opts').children.length === 4; }
/* q: { n, total, cat, text, opts, picked }; mode: 'tv' (solo schermo grande), 'play' (testo + pulsanti), 'pad' (solo pulsanti A-D)
   timing: { left: () => ms rimasti, dur } */
function renderQuestion(q, mode, timing, onPick) {
  hideIntro();
  $('#g-reveal').classList.add('hidden');
  const fb = $('#g-feedback'); fb.textContent = ''; fb.className = 'feedback';
  $('#g-num').textContent = 'Domanda ' + (q.n + 1) + '/' + q.total;
  $('#g-cat').textContent = q.cat || '';
  const pad = mode === 'pad';
  $('#g-q').textContent = pad ? '' : q.text;
  $('#g-q').classList.toggle('hidden', pad);
  $('#g-tvnote').classList.toggle('hidden', !pad);
  const box = $('#g-opts'); box.textContent = ''; box.classList.toggle('pad', pad);
  ['#g-q', '#g-opts'].forEach((s) => { const e = $(s); e.classList.remove('enter'); void e.offsetWidth; e.classList.add('enter'); });
  optLocked = false;
  for (let i = 0; i < 4; i++) {
    const b = el('button', 'opt k' + i);
    b.type = 'button';
    b.append(el('span', 'k', LETTERS[i]), el('span', 't', q.opts ? q.opts[i] : ''));
    if (mode === 'tv') b.disabled = true;
    else b.addEventListener('click', () => { if (!optLocked && onPick(i) !== false) { markPicked(i); sfx('click'); } }); // onPick → false: tocco rifiutato
    box.appendChild(b);
  }
  if (Number.isInteger(q.picked)) markPicked(q.picked);
  $('#g-answered').classList.toggle('hidden', !H);
  startCountdown(timing.left, timing.dur, () => lockOptions('Tempo scaduto'));
  fitGame();
}
// telefoni piccoli e domande lunghe: se domanda e risposte non stanno nello schermo, rimpicciolisco un po' il testo
function fitGame() {
  const g = $('#s-game');
  g.classList.remove('fit1', 'fit2');
  const over = () => document.documentElement.scrollHeight > window.innerHeight + 1;
  if (!g.classList.contains('on')) return;
  if (over()) { g.classList.add('fit1'); if (over()) g.classList.add('fit2'); }
}
let fitFrame = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(() => { if (onScreen('game')) fitGame(); }); });
function markPicked(i) {
  optLocked = true;
  $$('#g-opts .opt').forEach((o, j) => { o.classList.toggle('picked', j === i); o.classList.toggle('dim', j !== i); });
  $('#g-feedback').textContent = 'Risposta data!';
}
// la domanda riparte (pausa finita, partita ripristinata): se non avevo ancora risposto i pulsanti tornano attivi
function unlockOptions() {
  if (!questionShown() || $('#g-opts .picked')) return;
  optLocked = false;
  $$('#g-opts .opt').forEach((o) => o.classList.remove('dim'));
  $('#g-feedback').textContent = '';
}
function lockOptions(text) {
  if (optLocked || !questionShown()) return;
  optLocked = true;
  $$('#g-opts .opt').forEach((o) => o.classList.add('dim'));
  if (!$('#g-opts .opt[disabled]')) $('#g-feedback').textContent = text;
}
// left(): millisecondi rimasti, calcolati a ogni fotogramma (in pausa restano fermi)
function startCountdown(left, dur, onZero) {
  cancelAnimationFrame(cdFrame);
  const timer = $('#g-timer'); const bar = $('#g-bar'); const secs = $('#g-secs');
  timer.classList.remove('warn');
  if (!dur) { timer.classList.add('hidden'); return; }
  timer.classList.remove('hidden');
  let lastS = -1; let fired = false;
  const step = () => {
    const rem = Math.max(0, Math.min(dur, left()));
    bar.style.transform = 'scaleX(' + (rem / dur) + ')';
    const s = Math.ceil(rem / 1000);
    if (s !== lastS) {
      if (H && lastS !== null && s <= 5 && s > 0 && rem > 0) sfx('countdown', { n: s }); // ultimi 5 secondi
      if (H && lastS !== null && lastS > 0 && s === 0) sfx('buzzer');
      secs.textContent = s; lastS = s; timer.classList.toggle('warn', s <= 5 && rem > 0);
    }
    if (rem <= 0) { if (!fired && onZero) { fired = true; onZero(); } return; }
    cdFrame = requestAnimationFrame(step);
  };
  step();
}
function stopCountdown() { cancelAnimationFrame(cdFrame); $('#g-timer').classList.remove('warn'); }
// avviso "in pausa": a tutto schermo durante la partita, come striscia in alto altrove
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
$('#hold-go').addEventListener('click', () => { if (H && H.hold) { if (H.hold.reason === 'net') H.soloOk = true; resumeGame(); } });
$('#hold-exit').addEventListener('click', () => { if (P && confirm('Uscire dalla partita?')) leaveGame(); });
function showReveal(msg, myId, withControls) {
  stopCountdown();
  const mine = myId ? msg.results[myId] : null;
  $$('#g-opts .opt').forEach((o, i) => {
    o.classList.remove('dim', 'picked');
    o.classList.toggle('right', i === msg.correct);
    o.classList.toggle('wrong', i !== msg.correct);
    if (mine && mine.c === i && i !== msg.correct) o.classList.add('picked');
  });
  const box = $('#g-reveal'); box.textContent = '';
  if (H && !msg.again && showReveal.played !== msg) { showReveal.played = msg; sfx('letter'); }
  if (mine) {
    const text = mine.ok ? 'Esatto! +' + fmt(mine.pts) : mine.c === null ? 'Tempo scaduto' : 'Sbagliato';
    box.appendChild(el('div', 'feedback big-fb ' + (mine.ok ? 'ok' : 'ko'), text));
    if (!msg.again) beep(mine.ok ? 'ok' : 'ko');
  }
  $('#g-feedback').textContent = '';
  box.appendChild(el('h3', null, 'Esatta: ' + LETTERS[msg.correct] + ' – ' + msg.correctText));
  if (msg.teams) box.appendChild(teamBars(msg.teams, false));
  const list = el('div', 'rlist');
  const limit = document.body.classList.contains('tv') ? 12 : 8;
  const myPos = myId ? msg.ranking.findIndex((r) => r.id === myId) : -1;
  msg.ranking.slice(0, limit).forEach((r, i) => list.appendChild(rankRow(r, i, msg, myId)));
  if (myPos >= limit) list.appendChild(rankRow(msg.ranking[myPos], myPos, msg, myId));
  box.appendChild(list);
  if (myPos >= 0) $('#g-score').textContent = fmt(msg.ranking[myPos].score) + ' pt · ' + (myPos + 1) + '°';
  if (withControls) box.appendChild(hostCtl);
  hostCtl.classList.toggle('hidden', !withControls);
  box.classList.remove('hidden');
}
function teamBars(teams, crown) {
  const tw = el('div', 'teamres');
  teams.forEach((t, i) => {
    const r = el('div', 'tres'); r.style.background = t.color;
    r.append(el('span', null, (crown && i === 0 ? '🏆 ' : '') + t.name), el('span', null, fmt(t.avg) + ' pt medi'));
    tw.appendChild(r);
  });
  return tw;
}
// posizione con i pari merito: stessi punti e stesse risposte giuste = stessa posizione (1, 1, 3...)
function placeOf(list, r) { return 1 + list.filter((y) => y.score > r.score || (y.score === r.score && y.correct > r.correct)).length; }
function namesOf(list) { const n = list.map((p) => p.name); return n.length > 3 ? n.length + ' giocatori' : n.length > 1 ? n.slice(0, -1).join(', ') + ' e ' + n[n.length - 1] : n.join(''); }
function rankRow(r, i, msg, myId) {
  const row = el('div', 'rrow' + (r.id === myId ? ' me' : ''));
  const nm = el('span');
  if (msg.teams && TEAM_COLORS[r.team]) { const d = el('span', 'tdot'); d.style.background = TEAM_COLORS[r.team]; nm.appendChild(d); }
  nm.appendChild(document.createTextNode(r.name));
  const res = msg.results && msg.results[r.id];
  row.append(el('span', 'pos', String(placeOf(msg.ranking, r))), nm,
    el('span', 'delta' + (res && res.pts ? '' : ' zero'), res ? (res.pts ? '+' + fmt(res.pts) : '0') : ''),
    el('span', 'pts', fmt(r.score)));
  return row;
}
function showEnd(msg, myId, savedText, canRematch) {
  stopCountdown(); hideIntro(); setHold(null);
  const r = msg.ranking;
  const pod = $('#e-podium'); pod.textContent = '';
  [1, 0, 2].forEach((i) => {
    if (!r[i]) return;
    const d = el('div', 'pod p' + (i + 1));
    d.className = 'pod p' + Math.min(3, placeOf(r, r[i]));
    d.append(el('div', 'nm', r[i].name), el('div', 'blk', String(placeOf(r, r[i]))), el('div', 'sc', fmt(r[i].score) + ' pt'));
    pod.appendChild(d);
  });
  const tbox = $('#e-teams'); tbox.textContent = '';
  if (msg.teams) tbox.appendChild(teamBars(msg.teams, true));
  const list = $('#e-list'); list.textContent = '';
  r.forEach((x) => {
    const row = el('div', 'rrow' + (x.id === myId ? ' me' : ''));
    row.append(el('span', 'pos', String(placeOf(r, x))), el('span', null, x.name), el('span', 'delta zero', x.correct + '/' + msg.total), el('span', 'pts', fmt(x.score)));
    list.appendChild(row);
  });
  $('#e-saved').textContent = savedText || '';
  $('#e-again').classList.toggle('hidden', !canRematch);
  const top = r.filter((x) => placeOf(r, x) === 1);
  const iWon = !!(myId && top.some((x) => x.id === myId));
  $('#e-title').textContent = r.length < 2 ? 'Classifica finale'
    : top.length > 1 ? (iWon ? 'Pareggio! Primi a pari merito' : 'Pareggio tra ' + namesOf(top) + '!')
      : iWon ? 'Hai vinto!' : 'Ha vinto ' + top[0].name + '!';
  if (H && showEnd.played !== msg) { showEnd.played = msg; sfx('drumroll', { dur: 1 }); ui.once('endsnd', 1150, () => { sfx('fanfare'); sfx('applause', { dur: 3 }); }); }
  else if (iWon && !H) sfx('fanfare');
  show('end');
  confetti();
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
  btn.classList.toggle('on', ready);
  btn.textContent = ready ? 'Pronto ✓' : 'Sono pronto';
  if (ready) btn.appendChild(el('small', null, 'tocca per annullare'));
}
// ✕ in alto: esce dalla partita o dall'allenamento
$('#g-quit').addEventListener('click', () => {
  if (H) { if (confirm('Chiudere la partita per tutti?')) closeRoom(); }
  else if (P) { if (confirm('Uscire dalla partita?')) leaveGame(); }
  else if (T) { if (confirm('Interrompere l\'allenamento?')) stopTraining(); }
  else show('home');
});
$('#e-home').addEventListener('click', () => {
  if (H) { if (confirm('Chiudere la sala?')) closeRoom(); return; }
  if (P) leaveGame(true);
  T = null; document.body.classList.remove('tv'); show('home');
});

/* ================================================================ 8. ORGANIZZATORE */
let H = null;

/* --- modulo "Nuova partita" --- */
function prepareCreate() {
  fillGroupSelect($('#c-group'), true);
  $('#c-newgroup').classList.toggle('hidden', $('#c-group').value !== '__new');
  $('#c-hostname').value = store.get(KEY.name, '');
  setSeg('c-level', store.get(KEY.level, 'difficile'));
  renderCats($('#c-cats'), segValue('c-level'));
  renderTeamNames();
  updateScreenHint();
}
$('#c-group').addEventListener('change', () => $('#c-newgroup').classList.toggle('hidden', $('#c-group').value !== '__new'));
$('#c-mode').addEventListener('change', () => $('#c-teams').classList.toggle('hidden', segValue('c-mode') !== 'teams'));
$('#c-nteams').addEventListener('change', renderTeamNames);
$('#c-screen').addEventListener('change', updateScreenHint);
$('#c-level').addEventListener('change', () => renderCats($('#c-cats'), segValue('c-level')));
function renderTeamNames() {
  const n = +segValue('c-nteams'); const box = $('#c-teamnames');
  const old = Array.from(box.querySelectorAll('input')).map((i) => i.value);
  box.textContent = '';
  for (let i = 0; i < n; i++) {
    const r = el('div', 'teamname'); const dot = el('span', 'dot'); dot.style.background = TEAM_COLORS[i];
    const inp = el('input'); inp.maxLength = 16; inp.value = old[i] || TEAM_NAMES[i]; inp.setAttribute('aria-label', 'Nome squadra ' + (i + 1));
    r.append(dot, inp); box.appendChild(r);
  }
}
function updateScreenHint() {
  const tv = segValue('c-screen') === 'tv';
  $('#c-hostname-wrap').classList.toggle('hidden', tv);
  $('#c-tvopts').classList.toggle('hidden', !tv);
  $('#c-screenhint').textContent = tv
    ? 'Le domande si vedono qui in grande; sui telefoni restano solo i 4 pulsanti.'
    : 'Le domande si vedono su ogni telefono. Tu giochi da qui.';
}
$('#c-open').addEventListener('click', () => {
  let group = $('#c-group').value;
  if (group === '__new') group = cleanGroup($('#c-newgroup').value);
  if (!group) { toast('Dai un nome al gruppo'); return; }
  if (!ALL) { toast('Un attimo: sto caricando le domande…'); loadBank((ok) => { if (!ok) bankError(); }); return; }
  const cats = selectedCats($('#c-cats'));
  if (!cats.length) { toast('Scegli almeno un argomento'); return; }
  const tv = segValue('c-screen') === 'tv';
  const hostName = cleanName($('#c-hostname').value);
  if (!tv && !hostName) { toast('Scrivi il tuo nome'); return; }
  const level = segValue('c-level');
  store.set(KEY.cats, cats); store.set(KEY.level, level);
  if (hostName) store.set(KEY.name, hostName);
  const teams = segValue('c-mode') === 'teams'
    ? Array.from($('#c-teamnames').querySelectorAll('input')).map((inp, i) => ({ name: cleanName(inp.value) || TEAM_NAMES[i], color: TEAM_COLORS[i] }))
    : [];
  const g = groups(); if (!g[group]) g[group] = { players: {}, matches: [] }; g[group].last = Date.now(); saveGroups(g);
  openRoom({ group, cats, teams, level, n: +segValue('c-n'), time: +segValue('c-time'), tv, showText: !tv || $('#c-textphones').checked, hostName });
});

/* --- sala --- */
function newHost(settings) {
  return {
    settings, code: null, peer: null, peerOpenAt: 0, keepCode: false, players: new Map(), chat: [],
    phase: 'lobby', game: '', qs: [], qi: -1, answers: {}, dur: 0, qStart: 0, lastTick: 0, readyLeft: 0,
    paused: false, hold: null, lastReveal: null, lastEnd: null, savedText: '', t: new Timers()
  };
}
function openRoom(settings) {
  if (typeof Peer === 'undefined') { toast('Collegamento non disponibile: controlla la connessione e ricarica la pagina', 5000); return; }
  if (P) leaveGame(true);
  H = newHost(settings);
  if (!settings.tv) H.players.set('host', newPlayer('host', settings.hostName, null, true));
  hostScreens();
  show('lobby');
  renderLobby();
  startPeer();
  startHostTimers();
  saveHost(true);
}
function hostScreens() {
  document.body.classList.toggle('tv', H.settings.tv);
  $('#l-chat .chatin').classList.toggle('hidden', H.settings.tv);
  renderChat('l-chat', H.chat, 'host', true);
  $('#l-site').textContent = baseUrl().replace(/^https?:\/\//, '');
  $('#l-code').textContent = H.code || '····';
  $('#l-qr').textContent = '';
  $('#l-status').textContent = 'Collegamento in corso…';
  $('#l-teamhint').textContent = H.settings.teams.length ? 'Tocca un nome per cambiargli squadra.' : '';
  $('#h-resume').classList.add('hidden');
}
const SIG_EVERY_MS = 15000; const SIG_WAIT_MS = 6000;
// controllo periodico: il servizio di collegamento mi conosce ancora? Se no (collegamento mezzo morto dopo una pausa
// del telefono) mi ricollego con lo stesso codice, altrimenti chi prova a entrare vedrebbe "Partita non trovata"
function sigCheck() {
  const peer = H && H.peer;
  if (!peer || peer.destroyed || peer.disconnected || !peer.open || typeof Ponte === 'undefined' || !Ponte.check) return;
  if (document.visibilityState === 'hidden') return;
  Ponte.check(peer, SIG_WAIT_MS, (ok) => {
    if (ok !== false || !H || H.peer !== peer || peer.destroyed || peer.disconnected) return;
    if (H.phase === 'lobby') $('#l-status').textContent = 'Riapro la sala ' + H.code + '…';
    try { peer.disconnect(); } catch (e) { /* ignorato */ }
  });
}
function startHostTimers() {
  H.t.every('sig', SIG_EVERY_MS, sigCheck);
  H.t.every('beat', HB_MS, hostBeat);
  keepAwake();
}
function newPlayer(id, name, conn, isHost) {
  return { id, name, conn, connected: !!(conn || isHost), isHost: !!isHost, score: 0, correct: 0, ready: false,
    team: H.settings.teams.length ? smallestTeam() : null, lastSeen: Date.now(), lastSync: 0, lastChat: 0, wasLive: true };
}
function smallestTeam() {
  const cnt = H.settings.teams.map(() => 0);
  H.players.forEach((p) => { if (p.team !== null) cnt[p.team]++; });
  return cnt.indexOf(Math.min(...cnt));
}
// code: riapre la sala con lo stesso codice (partita ripristinata o servizio caduto); senza: ne genera uno nuovo
function startPeer(code) {
  if (H.peer && !H.peer.destroyed) { try { H.peer.destroy(); } catch (e) { /* ignorato */ } }
  if (code) H.code = code;
  else {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    H.code = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join('');
  }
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
      // sala nuova e vuota: prendo un altro codice; altrimenti il codice è già stato dato agli altri e lo riprendo appena si libera
      if (!H.keepCode && !H.peerOpenAt && H.phase === 'lobby' && !Array.from(H.players.values()).some((p) => !p.isHost)) { startPeer(); return; } // il codice è già stato mostrato (e magari mandato agli altri): non lo cambio mai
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
    if (!ok || !H || H.code !== code || $('#l-qr').firstChild) return; // il QR è facoltativo: restano codice e link
    try {
      const qr = qrcode(0, 'M'); qr.addData(baseUrl() + '?p=' + code); qr.make();
      $('#l-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); // SVG generato dalla libreria, non da input esterni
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
// chi aspetto prima di chiudere la domanda: anche chi è caduto da pochi secondi (di solito rientra subito)
function awaited(p) { return isLive(p) || (!p.connected && Date.now() - (p.lostAt || 0) < DROP_MS); }
function livePlayers() { return Array.from(H.players.values()).filter(isLive); }
function sendTo(p, msg) { if (p.conn && p.conn.open) { try { p.conn.send(msg); } catch (e) { /* canale in chiusura */ } } }
function broadcast(msg) { H.players.forEach((p) => { if (!p.isHost) sendTo(p, msg); }); }
function lobbyMsg() {
  return { t: 'lobby', teams: H.settings.teams,
    players: Array.from(H.players.values()).map((p) => ({ id: p.id, name: p.name, team: p.team, on: isLive(p), ready: p.ready })) };
}
function holdReason() { return H.hold ? H.hold.reason : 0; }
// stato completo per chi entra, rientra o è rimasto indietro
function sendState(p) {
  if (!H || p.isHost) return;
  if (H.phase === 'lobby') { sendTo(p, { t: 'tolobby' }); sendTo(p, lobbyMsg()); }
  else if (H.phase === 'intro') sendTo(p, introMsg());
  else if (H.phase === 'question') sendTo(p, questionMsg(p));
  else if (H.phase === 'reveal') sendTo(p, H.lastReveal);
  else if (H.phase === 'end') sendTo(p, H.lastEnd);
}
function hostBeat() {
  if (!H) return;
  // se il servizio di presentazione non ha mai risposto, PeerJS butta via il collegamento: lo ricreo con lo stesso codice
  if (!H.peer || H.peer.destroyed) startPeer(H.code); else retrySignal(H.peer);
  broadcast({ t: 'hb', ph: H.phase, n: H.qi, hold: holdReason(), ts: Date.now() });
  // chi non risponde da troppo tempo non viene più aspettato (e torna appena si rifà vivo)
  let changed = false;
  H.players.forEach((p) => { const l = isLive(p); if (l !== p.wasLive) { p.wasLive = l; changed = true; } });
  if (changed) afterPlayersChange();
  checkNetLost();
  saveHost(true);
}
/* Caduta della rete di chi organizza: tutti i giocatori spariscono insieme. Invece di far scorrere le domande a vuoto,
   la partita va in pausa e riprende appena rientrano (al massimo WAIT_MS dopo il primo, o dopo NET_MAX_MS comunque).
   Se la pagina stessa è rimasta ferma qualche secondo, prima lascio ai giocatori il tempo di farsi risentire. */
function checkNetLost() {
  const now = Date.now(); const frozen = now - (H.lastBeat || now) > HB_MS * 2; H.lastBeat = now;
  if (frozen || H.hold || H.soloOk || !['intro', 'question', 'reveal'].includes(H.phase)) return;
  const remote = Array.from(H.players.values()).filter((p) => !p.isHost && !p.left);
  const recent = remote.filter((p) => now - p.lastSeen < 30000);
  if (!recent.length || remote.some((p) => p.connected && now - p.lastSeen < LOST_MS)) return;
  holdGame('net', recent.map((p) => p.id));
  H.t.every('hold', 300, holdTick);
  holdTick();
  saveHost(true);
}
function heardFrom(p) {
  if (p.isHost) return;
  H.soloOk = false;
  if (H.hold && H.hold.reason === 'net' && !H.hold.backAt && H.hold.wait.includes(p.id)) H.hold.backAt = Date.now();
}
function onHostMsg(conn, msg) {
  if (!H || !msg || typeof msg !== 'object') return;
  if (msg.t === 'join') { hostJoin(conn, msg); return; }
  const p = Array.from(H.players.values()).find((x) => x.conn === conn);
  if (!p) { try { conn.send({ t: 'who' }); } catch (e) { /* canale in chiusura */ } return; } // canale sconosciuto: si ripresenti
  p.lastSeen = Date.now();
  heardFrom(p);
  if (!p.connected) { p.connected = true; afterPlayersChange(); }
  switch (msg.t) {
    case 'pong': {
      // il telefono dice a che punto è: se è rimasto indietro lo riallineo
      const behind = msg.ph !== H.phase || (H.phase !== 'lobby' && msg.n !== H.qi);
      if (behind && Date.now() - p.lastSync > 1500) { p.lastSync = Date.now(); sendState(p); }
      break;
    }
    case 'sync': if (Date.now() - p.lastSync > 800) { p.lastSync = Date.now(); sendState(p); } break;
    case 'answer': registerAnswer(p.id, msg.n, msg.c, msg.ms); break;
    case 'chat': hostChat(p.id, msg.text); break;
    case 'team':
      if (H.phase === 'lobby' && Number.isInteger(msg.team) && msg.team >= 0 && msg.team < H.settings.teams.length) { p.team = msg.team; afterPlayersChange(); }
      break;
    case 'ready': if (H.phase === 'lobby') { p.ready = !!msg.v; afterPlayersChange(); } break;
    case 'leave': // uscita voluta: non lo aspetto
      if (H.phase === 'lobby') H.players.delete(p.id); else { p.connected = false; p.left = true; p.lostAt = 0; }
      afterPlayersChange();
      break;
    default: break;
  }
}
function hostJoin(conn, msg) {
  const id = String(msg.id || '').slice(0, 40) || randId();
  // stesso dispositivo di chi ha creato la partita, da un'altra scheda: la sala andrebbe in secondo piano e si fermerebbe
  if (id === myPid()) { try { conn.send({ t: 'same' }); } catch (e) { /* ignorato */ } setTimeout(() => { try { conn.close(); } catch (e) { /* già chiusa */ } }, 800); return; }
  let p = H.players.get(id);
  const isNew = !p;
  if (p) {
    if (p.isHost) return;
    if (p.conn && p.conn !== conn) { try { p.conn.close(); } catch (e) { /* già chiusa */ } }
    p.conn = conn; p.connected = true; p.left = false; p.lastSeen = Date.now(); p.wasLive = true;
    heardFrom(p);
  } else {
    if (H.players.size >= MAX_PLAYERS) { try { conn.send({ t: 'full' }); } catch (e) { /* ignorato */ } setTimeout(() => conn.close(), 500); return; }
    let name = cleanName(msg.name) || 'Giocatore';
    const taken = new Set(Array.from(H.players.values()).map((x) => x.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) { let k = 2; while (taken.has((name.slice(0, 13) + ' ' + k).toLowerCase())) k++; name = name.slice(0, 13) + ' ' + k; }
    p = newPlayer(id, name, conn, false);
    if (H.settings.teams.length && Number.isInteger(msg.team) && msg.team >= 0 && msg.team < H.settings.teams.length) p.team = msg.team;
    H.players.set(id, p);
    H.keepCode = true; // da ora il codice è "pubblico": se il servizio cade lo riprendo uguale
  }
  // risposta data poco prima di cadere o di ricaricare la pagina: arriva insieme alla richiesta di ingresso, senza un giro in più
  const a = msg.ans;
  if (a && typeof a === 'object' && H.game && a.g === H.game) registerAnswer(p.id, a.n, a.c, a.ms);
  sendTo(p, { t: 'welcome', id: p.id, name: p.name, team: p.team, teams: H.settings.teams, chat: H.chat, ph: H.phase, n: H.qi, hold: holdReason() });
  if (H.phase !== 'lobby') sendState(p);
  afterPlayersChange();
  if (isNew && H.phase === 'lobby') { toast(p.name + ' è nella sala'); sfx('join'); }
  if (H.hold) holdTick();
  saveHost(true);
}
function afterPlayersChange() {
  if (!H) return;
  if (H.phase === 'lobby') { renderLobby(); broadcast(lobbyMsg()); checkAllReady(); }
  else if (H.phase === 'question') { renderAnswered(); checkAllAnswered(); }
  saveHost();
}

/* --- sala d'attesa --- */
function checkAllReady() {
  if (!H || H.phase !== 'lobby') return;
  const act = livePlayers();
  const ok = !H.hold && act.length >= (H.settings.tv ? 1 : 2) && act.every((p) => p.ready);
  if (ok && !H.readyLeft) { H.readyLeft = READY_S; readyTick(); }
  else if (!ok && H.readyLeft) { cancelReady(); }
}
function readyTick() {
  if (!H || H.phase !== 'lobby' || !H.readyLeft) return;
  broadcast({ t: 'countdown', s: H.readyLeft });
  renderReadyInfo();
  H.t.once('ready', 1000, () => { if (!H || !H.readyLeft) return; H.readyLeft--; if (H.readyLeft) readyTick(); else startGame(); });
}
function cancelReady() {
  H.t.clear('ready'); H.readyLeft = 0;
  broadcast({ t: 'countdown', s: -1 });
  renderReadyInfo();
}
function renderReadyInfo() {
  const act = livePlayers();
  const info = $('#l-ready');
  if (H.readyLeft) { info.textContent = 'Tutti pronti! Si parte tra ' + H.readyLeft + '…'; info.className = 'readyinfo go'; }
  else { info.textContent = act.length ? act.filter((p) => p.ready).length + ' su ' + act.length + ' pronti' : ''; info.className = 'readyinfo'; }
  const me = H.players.get('host');
  const btn = $('#l-me-ready');
  btn.classList.toggle('hidden', !me);
  if (me) setReadyLabel(btn, me.ready);
}
$('#l-me-ready').addEventListener('click', () => {
  const me = H && H.players.get('host');
  if (me && H.phase === 'lobby') { me.ready = !me.ready; afterPlayersChange(); }
});
function renderLobby() {
  const list = $('#l-list'); list.textContent = '';
  const ps = Array.from(H.players.values());
  ps.forEach((p) => {
    const c = el('button', 'pchip' + (isLive(p) ? '' : ' off'));
    c.type = 'button';
    if (p.team !== null) { const d = el('span', 'dot'); d.style.background = H.settings.teams[p.team].color; c.appendChild(d); }
    c.appendChild(el('span', null, p.name + (p.isHost ? ' (tu)' : '')));
    if (p.ready) c.appendChild(el('span', 'ok', '✓'));
    if (H.settings.teams.length) c.addEventListener('click', () => { p.team = (p.team + 1) % H.settings.teams.length; afterPlayersChange(); });
    list.appendChild(c);
  });
  const active = ps.filter(isLive).length;
  $('#l-count').textContent = active ? plural(active, 'giocatore', 'giocatori') : 'Nessun giocatore';
  $('#l-start').disabled = active < 1;
  renderReadyInfo();
}
$('#l-start').addEventListener('click', () => { if (H && H.phase === 'lobby' && !H.hold) startGame(); });
$('#l-share').addEventListener('click', async () => {
  if (!H || !H.code) return;
  const url = baseUrl() + '?p=' + H.code;
  const text = 'Entra nella mia partita di Quiz by Ebriel! Codice ' + H.code;
  try { if (navigator.share) { await navigator.share({ title: 'Quiz by Ebriel', text, url }); return; } } catch (e) { return; /* annullato */ }
  try { await navigator.clipboard.writeText(text + ' ' + url); toast('Link copiato'); } catch (e) { toast(url, 6000); }
});
$('#l-full').addEventListener('click', () => { const d = document.documentElement; if (d.requestFullscreen) d.requestFullscreen().catch(() => {}); });
$('#l-close').addEventListener('click', () => { if (confirm('Chiudere la sala? I giocatori verranno scollegati.')) closeRoom(); });
// chiusura voluta (✕, "Chiudi sala", "Esci"): avvisa tutti e dimentica la partita salvata
function closeRoom() {
  if (!H) return;
  broadcast({ t: 'closed' });
  H.t.clearAll();
  const peer = H.peer; H = null;
  store.del(KEY.host); tabMark.del();
  setTimeout(() => { try { if (peer) peer.destroy(); } catch (e) { /* ignorato */ } if (typeof Canale !== 'undefined' && !H) Canale.stop(); }, 300);
  stopCountdown(); hideIntro(); setHold(null); letSleep();
  document.body.classList.remove('tv');
  show('home');
}
function pushChat(m) {
  H.chat.push(m); if (H.chat.length > 60) H.chat.shift();
  broadcast({ t: 'chat', m });
  renderChat('l-chat', H.chat, 'host');
  if (m.id !== 'host' && H.phase === 'lobby') sfx('pop');
  saveHost();
}
function hostChat(fromId, text) {
  if (!H) return;
  const t = cleanChat(text); if (!t) return;
  const p = H.players.get(fromId);
  if (p) { const now = Date.now(); if (now - p.lastChat < 700) return; p.lastChat = now; } // anti-spam
  pushChat({ id: fromId, name: p ? p.name : 'Schermo', text: t, ts: Date.now() });
}
setupChat('l-chat', (t) => hostChat('host', t));

/* --- partita --- */
function startGame() {
  if (!H || H.phase !== 'lobby') return;
  if (!ALL) { loadBank((ok) => { if (ok) startGame(); else bankError(); }); return; } // sala ripristinata dopo un ricaricamento: l'archivio arriva tra un attimo
  const list = pickQuestions(H.settings.n, H.settings.cats, H.settings.level);
  if (!list.length) { toast('Nessuna domanda con questi argomenti e questo livello'); return; }
  H.t.clear('ready'); H.readyLeft = 0;
  H.qs = list; H.qi = -1; H.game = randId();
  H.players.forEach((p) => { p.score = 0; p.correct = 0; p.ready = false; });
  H.paused = false; $('#g-pause').textContent = 'Pausa';
  $('#g-score').textContent = '';
  broadcast({ t: 'start' });
  nextQuestion();
}
function introMsg() { return { t: 'intro', n: H.qi, total: H.qs.length, cat: H.qs[H.qi].catLabel || catLabel(H.qs[H.qi].cat) }; }
// tempo trascorso della domanda: in pausa resta fermo
function elapsed() { return (H.hold ? H.hold.since : Date.now()) - H.qStart; }
function questionMsg(p) {
  const q = H.qs[H.qi]; const a = p && H.answers[p.id];
  return { t: 'q', g: H.game, n: H.qi, total: H.qs.length, cat: q.catName || catName(q.cat), text: H.settings.showText ? q.text : null, opts: H.settings.showText ? q.opts : null,
    dur: H.dur, left: Math.max(0, H.dur - elapsed()), mine: a ? a.c : null, hold: holdReason(), ts: Date.now() };
}
function nextQuestion() {
  if (!H || H.hold) return;
  H.t.clear('auto');
  H.qi++;
  if (H.qi >= H.qs.length) { endGame(); return; }
  H.phase = 'intro'; H.answers = {};
  const m = introMsg();
  broadcast(m);
  hostCtl.classList.add('hidden');
  showIntro(m.n, m.total, m.cat);
  H.t.once('intro', INTRO_MS, beginQuestion);
  saveHost(true);
}
function beginQuestion() {
  if (!H || H.phase !== 'intro' || H.hold) return;
  H.phase = 'question'; H.answers = {}; H.dur = H.settings.time * 1000; H.qStart = Date.now();
  markSeen(H.qs[H.qi].id);
  H.players.forEach((p) => { if (!p.isHost) sendTo(p, questionMsg(p)); });
  hostQuestionView();
  startQuestionTimer();
  saveHost(true);
}
function hostQuestionView() {
  const q = H.qs[H.qi]; const mine = H.answers.host;
  renderQuestion({ n: H.qi, total: H.qs.length, cat: q.catName || catName(q.cat), text: q.text, opts: q.opts, picked: mine ? mine.c : null },
    H.settings.tv ? 'tv' : 'play', { left: () => (H ? H.dur - elapsed() : 0), dur: H.dur }, hostPick);
  hostCtl.classList.add('hidden');
  renderAnswered();
}
function hostPick(c) {
  if (!H || H.phase !== 'question' || H.hold || elapsed() >= H.dur) { lockOptions('Tempo scaduto'); return false; }
  registerAnswer('host', H.qi, c);
  return true;
}
function startQuestionTimer() {
  H.lastTick = Date.now();
  H.t.every('q', 100, () => {
    if (!H || H.hold || H.phase !== 'question') return;
    const now = Date.now(); const gap = now - H.lastTick; H.lastTick = now;
    // la pagina è rimasta ferma senza avvisare (telefono bloccato, browser sospeso): quel tempo non conta
    if (gap > 2500) { H.qStart += gap - 100; H.players.forEach((p) => sendState(p)); }
    if (elapsed() >= H.dur + GRACE_MS && !waitingRejoin()) reveal(); else checkAllAnswered();
  });
}
// a tempo scaduto aspetto ancora un attimo (al massimo DROP_MS) chi stava giocando ed è caduto da pochi secondi senza
// risposta: la sua risposta può essere andata persa col collegamento e la rimanda appena rientra. Chi era già muto da
// prima (telefono bloccato) non lo aspetto.
function waitingRejoin() {
  if (elapsed() >= H.dur + GRACE_MS + DROP_MS) return false;
  const now = Date.now();
  return Array.from(H.players.values()).some((p) => !p.isHost && !p.left && !p.connected && p.lostAt && now - p.lostAt < DROP_MS &&
    p.lostAt - (p.lastSeen || 0) < DROP_MS && !H.answers[p.id]);
}
/* ms: tempo misurato dal telefono di chi risponde, senza le pause e senza i ritardi di rete (giusto anche se la rete
   o l'organizzatore hanno avuto un intoppo). Ogni risposta riceve una conferma, anche se doppia o fuori tempo.
   Una risposta data in tempo ma arrivata a risultati già mostrati (rete caduta proprio in quel momento) vale lo stesso:
   i risultati si aggiornano per tutti. */
function registerAnswer(id, n, c, ms) {
  if (!H) return;
  const p = H.players.get(id);
  if (!p) return;
  const valid = n === H.qi && !H.answers[id] && Number.isInteger(c) && c >= 0 && c <= 3;
  const open = H.phase === 'question' && valid;
  if (H.phase === 'reveal' && valid && !p.isHost && Number.isFinite(ms) && ms >= 0 && ms <= H.dur && H.lastReveal && H.lastReveal.n === n) lateAnswer(p, c, ms);
  else if (open && !(p.isHost && (H.hold || elapsed() > H.dur))) {
    const t = (!p.isHost && Number.isFinite(ms)) ? Math.max(0, ms) : elapsed();
    H.answers[id] = { c, ms: Math.min(t, H.dur) };
    renderAnswered();
    saveHost(true); // salvata prima di confermarla: se la pagina si ricarica non va persa
    checkAllAnswered();
  }
  if (!p.isHost && Number.isInteger(n)) sendTo(p, { t: 'ack', n });
}
function checkAllAnswered() {
  if (!H || H.hold || H.phase !== 'question' || H.t.has('allIn')) return;
  const act = Array.from(H.players.values()).filter(awaited);
  if (act.length && act.every((p) => H.answers[p.id])) H.t.once('allIn', ALL_IN_MS, () => { if (H && H.phase === 'question' && !H.hold) reveal(); });
}
function renderAnswered() {
  const box = $('#g-answered'); box.textContent = '';
  H.players.forEach((p) => { if (isLive(p)) box.appendChild(el('span', H.answers[p.id] ? 'done' : '', p.name)); });
}
function teamScores() {
  return H.settings.teams.map((t, i) => {
    const mem = Array.from(H.players.values()).filter((p) => p.team === i);
    return { idx: i, name: t.name, color: t.color, avg: mem.length ? mem.reduce((s, p) => s + p.score, 0) / mem.length : 0, members: mem.length };
  }).sort((a, b) => b.avg - a.avg);
}
function ranking() {
  return Array.from(H.players.values())
    .map((p) => ({ id: p.id, name: p.name, team: p.team, score: p.score, correct: p.correct }))
    .sort((a, b) => b.score - a.score || b.correct - a.correct);
}
function reveal() {
  if (!H || H.phase !== 'question' || H.hold) return;
  H.t.clear('q', 'allIn');
  H.phase = 'reveal';
  const q = H.qs[H.qi];
  const results = {};
  H.players.forEach((p) => {
    const a = H.answers[p.id];
    const ok = !!a && a.c === q.correct;
    const pts = ok ? points(a.ms, H.dur) : 0;
    if (ok) { p.score += pts; p.correct++; }
    results[p.id] = { c: a ? a.c : null, ok, pts };
  });
  const msg = { t: 'reveal', n: H.qi, total: H.qs.length, correct: q.correct, correctText: q.opts[q.correct], results,
    ranking: ranking(), teams: H.settings.teams.length ? teamScores() : null, last: H.qi === H.qs.length - 1 };
  H.lastReveal = msg;
  broadcast(msg);
  hostRevealView();
  scheduleAuto();
  saveHost(true);
}
function lateAnswer(p, c, ms) {
  const q = H.qs[H.qi];
  const ok = c === q.correct; const pts = ok ? points(ms, H.dur) : 0;
  H.answers[p.id] = { c, ms };
  if (ok) { p.score += pts; p.correct++; }
  const results = Object.assign({}, H.lastReveal.results, { [p.id]: { c, ok, pts } });
  H.lastReveal = Object.assign({}, H.lastReveal, { results, ranking: ranking(), teams: H.settings.teams.length ? teamScores() : null, again: true });
  broadcast(H.lastReveal);
  hostRevealView();
  saveHost(true);
}
function hostRevealView() {
  $('#g-pause').classList.remove('hidden'); // l'allenamento lo nasconde
  showReveal(H.lastReveal, H.settings.tv ? null : 'host', true);
  $('#g-next').textContent = H.lastReveal.last ? 'Classifica finale ›' : 'Avanti ›';
  $('#g-pause').textContent = H.paused ? 'Riprendi' : 'Pausa';
}
function scheduleAuto() {
  H.t.clear('auto');
  if (!H.paused && !H.hold) H.t.once('auto', REVEAL_MS, () => { if (H && H.phase === 'reveal' && !H.hold) nextQuestion(); });
}
$('#g-next').addEventListener('click', () => {
  if (H) { if (H.phase === 'reveal' && !H.hold) nextQuestion(); }
  else if (T && T.phase === 'reveal') trainNext();
});
$('#g-pause').addEventListener('click', () => {
  if (!H) return;
  H.paused = !H.paused;
  $('#g-pause').textContent = H.paused ? 'Riprendi' : 'Pausa';
  if (H.phase === 'reveal') scheduleAuto();
  saveHost();
});
function endGame() {
  H.t.clear('q', 'auto', 'allIn', 'intro');
  H.phase = 'end';
  const rank = ranking();
  const teams = H.settings.teams.length ? teamScores() : null;
  H.savedText = saveMatch(rank, teams);
  H.lastEnd = { t: 'end', ranking: rank, teams, total: H.qs.length };
  broadcast(H.lastEnd);
  showEnd(H.lastEnd, H.settings.tv ? null : 'host', H.savedText, true);
  saveHost(true);
}
function saveMatch(rank, teams) {
  const all = groups(); const name = H.settings.group;
  const g = all[name] || (all[name] = { players: {}, matches: [] });
  let winners;
  if (teams) {
    const best = teams[0].avg;
    const winTeams = teams.filter((t) => t.avg === best && t.members > 0).map((t) => t.idx);
    winners = new Set(rank.filter((r) => winTeams.includes(r.team)).map((r) => r.id));
  } else {
    const top = rank.length ? rank[0].score : 0;
    winners = new Set(rank.filter((r) => r.score === top && top > 0).map((r) => r.id));
  }
  rank.forEach((r) => {
    const k = r.name.toLowerCase();
    const rec = g.players[k] || { name: r.name, games: 0, wins: 0, correct: 0, questions: 0, points: 0 };
    rec.name = r.name; rec.games++; rec.correct += r.correct; rec.questions += H.qs.length; rec.points += r.score;
    if (winners.has(r.id)) rec.wins++;
    g.players[k] = rec;
  });
  const label = teams ? 'Squadra ' + teams[0].name : rank.filter((r) => winners.has(r.id)).map((r) => r.name).join(', ');
  g.matches.unshift({ date: Date.now(), n: H.qs.length, winner: label || '—', people: rank.length });
  g.matches = g.matches.slice(0, 30);
  g.last = Date.now();
  saveGroups(all);
  return 'Risultati salvati nella classifica del gruppo "' + name + '".';
}
// rivincita: restano tutti quelli ancora collegati (anche se in questo momento hanno il telefono in tasca)
$('#e-again').addEventListener('click', () => {
  if (!H || H.phase !== 'end') return;
  Object.assign(H, { phase: 'lobby', qi: -1, qs: [], answers: {}, lastReveal: null, lastEnd: null, savedText: '' });
  H.players.forEach((p, id) => { if (!p.isHost && !p.connected) H.players.delete(id); p.ready = false; });
  broadcast({ t: 'tolobby' });
  afterPlayersChange();
  show('lobby');
  saveHost(true);
});

/* --- l'organizzatore esce dalla pagina ---
   La sala resta aperta e la partita va in pausa: il tempo della domanda si ferma per tutti. Al ritorno riprende
   appena chi si stava ricollegando è di nuovo dentro (al massimo WAIT_MS). Se la pagina viene ricaricata o
   riaperta, la partita salvata si ripristina con lo stesso codice e gli stessi punteggi. */
function holdGame(reason, wait) {
  if (!H.hold) {
    H.hold = { since: Date.now(), reason, backAt: 0, wait: wait || Array.from(H.players.values()).filter((p) => !p.isHost && isLive(p)).map((p) => p.id) };
    H.t.clear('q', 'auto', 'intro', 'allIn');
    if (H.readyLeft) cancelReady();
  } else { H.hold.reason = reason; H.hold.backAt = 0; }
  broadcast({ t: 'hold', r: reason });
}
function hostAway() {
  if (!H || H.phase === 'end') return;
  if (!H.hold || H.hold.reason !== 'away') holdGame('away');
  H.t.clear('hold');
  saveHost(true);
}
function hostBack() {
  if (H && document.visibilityState === 'visible') setTimeout(sigCheck, 1500); // dopo una pausa il collegamento al servizio può essere mezzo morto
  if (!H || !H.hold || H.hold.reason !== 'away' || document.visibilityState !== 'visible') return;
  H.hold.reason = 'back'; H.hold.backAt = Date.now();
  if (!H.peer || H.peer.destroyed) startPeer(H.code); else retrySignal(H.peer);
  broadcast({ t: 'hb', ph: H.phase, n: H.qi, hold: 'back', ts: Date.now() }); // chi ha il canale ancora aperto risponde subito
  keepAwake();
  H.t.every('hold', 300, holdTick);
  holdTick();
}
// rientrato: collegato e sentito dopo l'inizio dell'attesa (per la rete persa, dopo l'inizio della pausa: un canale
// rimasto "aperto" ma muto non conta)
function playerBack(id) {
  const p = H.players.get(id);
  const since = H.hold.reason === 'net' ? H.hold.since + 1 : H.hold.backAt;
  return !p || (p.connected && !!p.conn && p.conn.open && p.lastSeen >= since);
}
function holdTick() {
  if (!H || !H.hold || H.hold.reason === 'away') return;
  const inGame = ['intro', 'question', 'reveal'].includes(H.phase);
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
  const gone = Date.now() - H.hold.since;
  // chi non è ancora rientrato viene aspettato ancora qualche secondo, come un collegamento appena caduto
  H.hold.wait.forEach((id) => { const p = H.players.get(id); if (p && !p.connected) p.lostAt = Date.now(); });
  H.hold = null;
  H.t.clear('hold');
  setHold(null);
  broadcast({ t: 'resume' });
  if (H.phase === 'question') {
    H.qStart += gone;
    H.players.forEach((p) => sendState(p));
    if (questionShown()) {
      if (!H.answers.host && H.dur - elapsed() > 0) unlockOptions();
      startCountdown(() => (H ? H.dur - elapsed() : 0), H.dur, () => lockOptions('Tempo scaduto'));
    } else hostQuestionView();
    startQuestionTimer();
    checkAllAnswered();
  } else if (H.phase === 'intro') {
    const m = introMsg(); broadcast(m); showIntro(m.n, m.total, m.cat);
    H.t.once('intro', INTRO_MS, beginQuestion);
  } else if (H.phase === 'reveal') {
    scheduleAuto();
  } else if (H.phase === 'lobby') {
    afterPlayersChange();
  }
  saveHost(true);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (H || P || T)) keepAwake();
  if (H) { if (document.visibilityState === 'hidden') hostAway(); else hostBack(); }
});
window.addEventListener('pagehide', () => { if (H) hostAway(); });
document.addEventListener('freeze', () => { if (H) hostAway(); });
document.addEventListener('resume', () => { if (H) hostBack(); });
window.addEventListener('pageshow', (e) => { if (H && e.persisted) hostBack(); });

/* --- copia della partita sul dispositivo dell'organizzatore --- */
function snapshot() {
  return { v: 1, at: Date.now(), code: H.code, settings: H.settings, phase: H.phase, game: H.game, qs: H.qs, qi: H.qi, answers: H.answers, dur: H.dur,
    elapsed: H.phase === 'question' ? Math.max(0, elapsed()) : 0, paused: H.paused,
    lastReveal: H.lastReveal, lastEnd: H.lastEnd, savedText: H.savedText, chat: H.chat,
    players: Array.from(H.players.values()).map((p) => ({ id: p.id, name: p.name, isHost: p.isHost, score: p.score, correct: p.correct, team: p.team,
      ready: p.ready, on: !p.isHost && (H.hold ? H.hold.wait.includes(p.id) : isLive(p)) })) };
}
function saveHost(now) {
  if (!H || !H.code) return;
  if (!now) { if (!H.t.has('save')) H.t.once('save', 400, () => saveHost(true)); return; }
  H.t.clear('save');
  store.set(KEY.host, snapshot());
}
function validSnapshot(s) {
  return !!(s && s.v === 1 && validCode(s.code) && s.settings && Array.isArray(s.players)
    && Date.now() - (+s.at || 0) < KEEP_MS && ['lobby', 'intro', 'question', 'reveal', 'end'].includes(s.phase));
}
function restoreHost(s) {
  if (typeof Peer === 'undefined' || !validSnapshot(s)) return false;
  if (P) leaveGame(true);
  H = newHost(s.settings);
  Object.assign(H, { phase: s.phase, game: String(s.game || ''), qs: s.qs || [], qi: s.qi, answers: s.answers || {}, dur: +s.dur || 0, paused: !!s.paused,
    keepCode: true, lastReveal: s.lastReveal || null, lastEnd: s.lastEnd || null, savedText: s.savedText || '', chat: Array.isArray(s.chat) ? s.chat : [], code: s.code });
  if (['intro', 'question', 'reveal'].includes(H.phase) && !H.qs[H.qi]) H.phase = 'lobby';
  if (H.phase === 'reveal' && !H.lastReveal) H.phase = 'intro';
  if (H.phase === 'end' && !H.lastEnd) H.phase = 'lobby';
  s.players.forEach((x) => {
    if (!x || typeof x.id !== 'string') return;
    H.players.set(x.id, { id: x.id, name: cleanName(x.name) || 'Giocatore', conn: null, connected: !!x.isHost, isHost: !!x.isHost,
      score: +x.score || 0, correct: +x.correct || 0, ready: false, team: Number.isInteger(x.team) ? x.team : null,
      lastSeen: x.isHost ? Date.now() : 0, lastSync: 0, lastChat: 0, wasLive: !!x.isHost });
  });
  hostScreens();
  const me = H.settings.tv ? null : 'host';
  if (H.phase === 'lobby') { show('lobby'); renderLobby(); }
  else if (H.phase === 'end') showEnd(H.lastEnd, me, H.savedText, true);
  else {
    H.hold = { since: Date.now(), reason: 'restore', backAt: Date.now(), wait: s.players.filter((x) => x && x.on).map((x) => x.id) };
    if (H.phase === 'question') { H.qStart = H.hold.since - (+s.elapsed || 0); hostQuestionView(); show('game'); }
    else if (H.phase === 'reveal') { hostQuestionView(); hostRevealView(); show('game'); }
    else { const m = introMsg(); showIntro(m.n, m.total, m.cat); }
    H.t.every('hold', 300, holdTick);
    holdTick();
  }
  startPeer(s.code);
  startHostTimers();
  saveHost(true);
  return true;
}
// partita lasciata aperta (scheda chiusa, browser chiuso): la propongo dalla home quando nessun'altra scheda la sta ospitando
function offerResume() {
  ui.clear('offer');
  const s = store.get(KEY.host, null);
  if (!validSnapshot(s)) { if (s) store.del(KEY.host); $('#h-resume').classList.add('hidden'); return; }
  if (H) return;
  const age = Date.now() - s.at;
  // un'altra scheda la ospita ancora se la copia viene aggiornata (ogni HB_MS): ricontrollo fra poco
  if (age < HB_MS * 2.5) { ui.once('offer', HB_MS * 2.5 - age + 200, offerResume); return; }
  $('#h-rcode').textContent = s.code;
  $('#h-resume').classList.remove('hidden');
}
$('#h-rgo').addEventListener('click', () => {
  $('#h-resume').classList.add('hidden');
  if (!restoreHost(store.get(KEY.host, null))) { store.del(KEY.host); toast('Non è più possibile riprendere quella partita'); }
});
$('#h-rno').addEventListener('click', () => { store.del(KEY.host); $('#h-resume').classList.add('hidden'); });

/* ================================================================ 9. GIOCATORE */
let P = null;
let lastPlayed = ''; // codice dell'ultima partita in cui questo telefono è entrato davvero
function myPid() { let id = store.get(KEY.pid, null); if (!id) { id = randId(); store.set(KEY.pid, id); } return id; }
function prepareJoin() {
  $('#j-name').value = store.get(KEY.name, ''); $('#j-status').textContent = ''; $('#j-go').disabled = false;
  if ($('#j-code').value && $('#j-code').value === lastPlayed) $('#j-code').value = ''; // il codice della partita appena finita non serve più
  const sj = store.get(KEY.join, null); // ultima partita di questo telefono, se recente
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
// again: rientro automatico dopo un ricaricamento della pagina (si insiste finché l'organizzatore non risponde)
function joinGame(code, name, again) {
  if (typeof Peer === 'undefined') { $('#j-status').textContent = 'Collegamento non disponibile: controlla la connessione e ricarica la pagina.'; return; }
  if (P) leaveGame(true);
  P = { code, name, id: myPid(), peer: null, conn: null, team: null, teams: [], connected: false, connecting: false, ever: !!again,
    findUntil: Date.now() + FIND_MS, retries: 0, reconnectAt: 0, left: false, chat: [], ready: false, counting: false,
    ph: 'lobby', n: -1, game: '', lastMsg: Date.now(), hostHold: 0, q: null, mine: null, shownQ: -1, savedAt: 0, offs: [], off: 0, t: new Timers() };
  tabMark.set('player:' + code);
  rememberJoin();
  renderChat('w-chat', P.chat, P.id, true);
  renderReadyBtn();
  $('#w-readyinfo').className = 'readyinfo'; $('#w-readyinfo').textContent = 'Quando tutti sono pronti, la partita parte da sola.';
  $('#w-list').textContent = '';
  $('#w-teams').classList.add('hidden');
  $('#j-status').textContent = 'Mi collego…';
  $('#j-go').disabled = true;
  if (again) { $('#w-hello').textContent = 'Rientro nella partita ' + code + '…'; show('wait'); }
  P.t.every('watch', HB_MS, watchdog);
  P.t.every('hold', 1000, updatePlayerHold);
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
    conn.send(joinMsg());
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
    // primo ingresso: insisto per un po' (magari chi organizza ha cambiato app un attimo), poi spiego il problema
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
// richiesta di ingresso; porta con sé la risposta non ancora confermata (anche quella salvata prima di un ricaricamento)
function joinMsg() {
  const m = { t: 'join', id: P.id, name: P.name, team: P.team };
  const saved = tabAnswer.get();
  const a = P.mine && !P.mine.acked ? P.mine : saved && saved.code === P.code ? saved : null;
  if (a && a.g && Number.isInteger(a.n) && Number.isInteger(a.c)) m.ans = { g: a.g, n: a.n, c: a.c, ms: a.ms };
  return m;
}
function forceReconnect() {
  if (!P || P.left || !P.ever) return;
  if (Date.now() - P.reconnectAt < 8000) return;
  P.reconnectAt = Date.now();
  P.connected = false;
  const old = P.conn; P.conn = null;
  try { if (old) old.close(); } catch (e) { /* già chiusa */ }
  connectPlayer();
}
function askSync() { if (connOpen()) { try { P.conn.send({ t: 'pong', ph: P.ph, n: P.n }); } catch (e) { /* ignorato */ } } }
/* Controllo del collegamento, volutamente delicato:
   - canale chiuso: mi ricollego;
   - canale aperto ma l'organizzatore tace (es. ha cambiato app): non lo abbatto, chiedo solo di riallinearmi;
     lo considero morto solo dopo STALE_MS di silenzio. */
function watchdog() {
  if (!P || !P.ever || P.left) return;
  const quiet = Date.now() - P.lastMsg;
  if (!connOpen()) { if (!P.t.has('retry') && !P.connecting && quiet > 3000) forceReconnect(); return; }
  if (quiet > STALE_MS) { forceReconnect(); return; }
  if (quiet > 5000) askSync();
  if (P.mine && !P.mine.acked && Date.now() - P.mine.sent > RESEND_MS) sendAnswer();
  if (Date.now() - P.savedAt > 10000) rememberJoin();
  retrySignal(P.peer);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !P || !P.ever || P.left) return;
  if (connOpen()) askSync(); else if (!P.connecting) forceReconnect();
});

/* --- orologio locale della domanda: si ferma quando la partita è in pausa ---
   Un messaggio può arrivare in ritardo (picchi delle reti mobili, o telefono rimasto bloccato con i messaggi in coda):
   confrontando l'orario di invio dei battiti con quello di arrivo, il telefono stima di quanto è in ritardo ogni domanda
   e la fa finire insieme a quella dell'organizzatore. Se l'ora del telefono viene cambiata, la stima riparte da capo. */
function clockSample(ts) {
  if (!Number.isFinite(ts)) return;
  const wall = Date.now() - performance.now(); // costante, a meno che qualcuno non cambi l'ora del telefono
  if (P.wall === undefined || Math.abs(wall - P.wall) > 1000) { P.offs = []; P.wall = wall; }
  P.offs.push(ts - Date.now()); if (P.offs.length > 20) P.offs.shift();
  P.off = Math.max(...P.offs); // il campione più alto è quello arrivato col ritardo minimo
}
function transit(ts) { return Number.isFinite(ts) && P.offs.length ? Math.max(0, Math.min(60000, Date.now() + P.off - ts)) : 0; }
function qClock(m) { const now = performance.now(); return { n: m.n, dur: m.dur, base: m.dur - m.left + transit(m.ts), from: now, stop: m.hold ? now : 0 }; }
function qElapsed() { const q = P && P.q; return q ? q.base + ((q.stop || performance.now()) - q.from) : 0; }
function qLeft() { return P && P.q ? P.q.dur - qElapsed() : 0; }
function qPause() { if (P && P.q && !P.q.stop) P.q.stop = performance.now(); }
function qResume() { if (P && P.q && P.q.stop) { P.q.from += performance.now() - P.q.stop; P.q.stop = 0; } }
// la risposta resta in memoria fino ai risultati: viene rimandata finché non è confermata, e di nuovo se l'organizzatore l'ha persa
function pickAnswer(n, c) {
  if (!P || P.mine) return false;
  if (qLeft() <= 0) { lockOptions('Tempo scaduto'); return false; } // schermo rimasto indietro (telefono appena riacceso)
  P.mine = { g: P.game, n, c, ms: Math.round(qElapsed()), acked: false, sent: 0 };
  tabAnswer.set({ code: P.code, g: P.game, n, c, ms: P.mine.ms });
  sendAnswer();
}
function sendAnswer() {
  if (!P || !P.mine || P.mine.acked || !connOpen()) return;
  if (P.ph !== 'question' || P.n !== P.mine.n) return;
  P.mine.sent = Date.now();
  if (!P.t.has('ackwait')) P.t.once('ackwait', ACK_WAIT_MS, ackCheck);
  try { P.conn.send({ t: 'answer', n: P.mine.n, c: P.mine.c, ms: P.mine.ms }); } catch (e) { /* riprovo al prossimo giro */ }
}
// risposta non confermata e canale ormai chiuso (rete cambiata, organizzatore caduto di colpo): mi ricollego subito,
// così la risposta arriva prima che la domanda si chiuda. Un canale ancora aperto ma lento non lo tocco: la rete mobile
// può avere ritardi di qualche secondo e abbatterlo farebbe perdere proprio la risposta in viaggio.
function ackCheck() {
  if (!P || P.left || !P.mine || P.mine.acked || P.hostHold || P.ph !== 'question' || P.n !== P.mine.n) return;
  if (!connOpen() && !P.t.has('retry') && !P.connecting) forceReconnect();
}

/* --- avviso "in pausa" del giocatore ---
   - l'organizzatore ha detto che è uscito dalla pagina (o che sta riprendendo): lo dico;
   - non lo sento da QUIET_MS: lo dico lo stesso (magari ha chiuso la scheda o è senza rete). */
const HOLD_TEXT = {
  away: ['Partita in pausa', 'L\'organizzatore è uscito un attimo dalla pagina: si riprende appena torna.'],
  lobby: ['L\'organizzatore è uscito un attimo', 'La sala resta aperta: si parte quando torna.'],
  back: ['Si riparte…', 'L\'organizzatore è tornato: aspettiamo un attimo che tutti siano di nuovo collegati.'],
  restore: ['Si riparte…', 'L\'organizzatore ha riaperto la partita: aspettiamo un attimo che tutti siano di nuovo collegati.'],
  net: ['Si riparte…', 'Si erano scollegati tutti: si riprende appena tutti sono di nuovo collegati.'],
  lost: ['Collegamento in pausa', 'Non sento l\'organizzatore: mi ricollego da solo. Se ha chiuso la pagina, si riprende appena la riapre.']
};
function updatePlayerHold() {
  if (!P || P.left || !P.ever) { if (!H) setHold(null); return; }
  const quiet = Date.now() - P.lastMsg;
  const r = P.hostHold || ((quiet > QUIET_MS || (!connOpen() && quiet > 2500)) ? 'lost' : null);
  if (!r || onScreen('end')) { setHold(null); return; }
  const inGame = onScreen('game');
  const text = HOLD_TEXT[r === 'away' && onScreen('wait') ? 'lobby' : r] || HOLD_TEXT.away;
  setHold({ t: text[0], p: text[1], exit: inGame, banner: !inGame });
}
function setHostHold(r) {
  if (!P) return;
  const was = P.hostHold;
  P.hostHold = r || 0;
  if (P.hostHold) qPause(); else qResume();
  // pausa finita ma il messaggio di ripresa non mi è arrivato: chiedo lo stato aggiornato
  if (was && !P.hostHold && (P.ph === 'question' || P.ph === 'intro') && connOpen()) { try { P.conn.send({ t: 'sync' }); } catch (e) { /* ignorato */ } }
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
  stopCountdown(); hideIntro(); setHold(null); letSleep();
  $('#j-go').disabled = false;
  if (!silent) show('home');
}
$('#w-leave').addEventListener('click', () => { if (confirm('Uscire dalla partita?')) leaveGame(); });
function playerSend(msg) { if (connOpen()) { P.conn.send(msg); return true; } toast('Non sei collegato, riprova tra un attimo'); return false; }
setupChat('w-chat', (t) => playerSend({ t: 'chat', text: t }));

function onPlayerMsg(m) {
  if (!P || !m || typeof m !== 'object') return;
  P.lastMsg = Date.now();
  if (m.t === 'hb' || m.t === 'q') clockSample(m.ts);
  switch (m.t) {
    case 'hb': setHostHold(m.hold); askSync(); break;
    case 'hold': setHostHold(m.r || 'away'); break;
    case 'resume': setHostHold(0); break;
    case 'who': if (connOpen()) P.conn.send(joinMsg()); break;
    case 'same':
      leaveGame(true); show('join');
      $('#j-status').textContent = 'Hai creato tu questa partita in un\'altra scheda di questo dispositivo: torna a quella scheda per giocare (se entri anche da qui, la partita si blocca).';
      break;
    case 'full':
      leaveGame(true); show('join');
      $('#j-status').textContent = 'La partita è al completo (' + MAX_PLAYERS + ' giocatori).';
      break;
    case 'welcome':
      P.id = m.id; P.name = m.name; P.team = m.team; P.teams = m.teams || [];
      // rientro durante una domanda: il tempo rimasto lo dice lo stato che arriva subito dopo (il mio orologio può essere
      // rimasto fermo o indietro), quindi niente tocchi fino ad allora; se la domanda è ormai un'altra, la mia risposta non vale più
      if (P.ph === 'question') {
        P.q = null; lockOptions('Un attimo…');
        if (m.ph !== 'question' || m.n !== P.n) P.mine = null;
      }
      $('#j-go').disabled = false;
      $('#w-hello').textContent = 'Ciao ' + P.name + '!';
      if (Array.isArray(m.chat)) { P.chat = m.chat.slice(-60).map(sanitizeMsg).filter(Boolean); renderChat('w-chat', P.chat, P.id, true); }
      renderTeamPick();
      if (m.ph === 'lobby') { Object.assign(P, { ph: 'lobby', n: -1, shownQ: -1, mine: null, q: null }); stopCountdown(); hideIntro(); show('wait'); }
      setHostHold(m.hold);
      rememberJoin();
      break;
    case 'lobby': {
      P.teams = m.teams || [];
      const me = m.players.find((x) => x.id === P.id);
      if (me) { P.team = me.team; P.ready = !!me.ready; renderReadyBtn(); }
      if (!P.counting) $('#w-readyinfo').textContent = m.players.filter((x) => x.on && x.ready).length + ' su ' + m.players.filter((x) => x.on).length + ' pronti';
      renderTeamPick();
      renderWaitList(m.players);
      break;
    }
    case 'tolobby':
      Object.assign(P, { ph: 'lobby', n: -1, ready: false, counting: false, mine: null, q: null, shownQ: -1 });
      tabAnswer.set(null);
      renderReadyBtn(); stopCountdown(); hideIntro(); $('#g-score').textContent = '';
      $('#w-readyinfo').className = 'readyinfo';
      show('wait');
      break;
    case 'countdown': {
      const info = $('#w-readyinfo');
      if (m.s >= 0) { P.counting = true; info.textContent = 'Tutti pronti! Si parte tra ' + m.s + '…'; info.className = 'readyinfo go'; if (m.s <= 3) sfx('countdown', { n: m.s }); }
      else { P.counting = false; info.textContent = 'Partenza annullata: qualcuno non è più pronto'; info.className = 'readyinfo'; }
      break;
    }
    case 'chat': {
      const cm = sanitizeMsg(m.m); if (!cm) break;
      P.chat.push(cm); if (P.chat.length > 60) P.chat.shift();
      renderChat('w-chat', P.chat, P.id);
      if (cm.id !== P.id && onScreen('wait')) sfx('pop');
      break;
    }
    case 'start':
      Object.assign(P, { counting: false, ready: false });
      renderReadyBtn(); $('#w-readyinfo').className = 'readyinfo'; $('#g-score').textContent = '';
      break;
    case 'intro': {
      if (P.mine && P.mine.n !== m.n) P.mine = null;
      const sv = tabAnswer.get(); if (sv && sv.n !== m.n) tabAnswer.set(null);
      Object.assign(P, { ph: 'intro', n: m.n, shownQ: -1, q: null });
      showIntro(m.n, m.total, String(m.cat || ''));
      break;
    }
    case 'q': playerQuestion(m); break;
    case 'ack': if (P.mine && P.mine.n === m.n) P.mine.acked = true; break;
    case 'reveal':
      Object.assign(P, { ph: 'reveal', n: m.n, mine: null, q: null, shownQ: -1 });
      tabAnswer.set(null);
      if (!onScreen('game') || introShown() || !$('#g-opts').children.length) {
        renderQuestion({ n: m.n, total: m.total, cat: '', text: '', opts: null, picked: null }, 'pad', { left: () => 0, dur: 0 }, () => {});
        show('game');
      }
      showReveal(m, P.id, false);
      break;
    case 'end': Object.assign(P, { ph: 'end', mine: null, q: null, shownQ: -1 }); tabAnswer.set(null); showEnd(m, P.id, '', false); break;
    case 'closed': toast('La partita è stata chiusa', 4000); leaveGame(); break;
    default: break;
  }
}
function playerQuestion(m) {
  if (P.mine && (P.mine.n !== m.n || P.mine.g !== m.g)) P.mine = null;
  const saved = tabAnswer.get(); // risposta data un attimo prima di ricaricare la pagina
  if (!P.mine && saved && saved.code === P.code && saved.n === m.n && saved.g === m.g && Number.isInteger(saved.c)) P.mine = { g: m.g, n: m.n, c: saved.c, ms: saved.ms, acked: false, sent: 0 };
  // l'organizzatore non ha (più) la mia risposta, per esempio dopo aver ricaricato la pagina: la rimando
  if (P.mine && m.mine === null) { P.mine.acked = false; P.mine.sent = 0; }
  const same = P.shownQ === m.n && P.ph === 'question' && questionShown();
  Object.assign(P, { ph: 'question', n: m.n, game: m.g || '', q: qClock(m) });
  P.hostHold = m.hold || 0;
  const picked = Number.isInteger(m.mine) ? m.mine : P.mine ? P.mine.c : null;
  if (same) {
    if (Number.isInteger(picked)) { if (!$('#g-opts .picked')) markPicked(picked); }
    else if (qLeft() > 0) unlockOptions();
    startCountdown(qLeft, m.dur, () => lockOptions('Tempo scaduto'));
  } else {
    renderQuestion({ n: m.n, total: m.total, cat: m.cat, text: m.text, opts: m.opts, picked }, m.text ? 'play' : 'pad',
      { left: qLeft, dur: m.dur }, (c) => pickAnswer(m.n, c));
    P.shownQ = m.n;
    show('game');
  }
  sendAnswer();
  updatePlayerHold();
}
function renderReadyBtn() { if (P) setReadyLabel($('#w-ready'), P.ready); }
$('#w-ready').addEventListener('click', () => {
  if (!P) return;
  if (playerSend({ t: 'ready', v: !P.ready })) { P.ready = !P.ready; renderReadyBtn(); }
});
function renderTeamPick() {
  const box = $('#w-teampick'); box.textContent = '';
  $('#w-teams').classList.toggle('hidden', !P.teams.length);
  P.teams.forEach((t, i) => {
    const b = el('button', P.team === i ? 'on' : '', t.name);
    b.type = 'button'; b.style.background = t.color;
    b.addEventListener('click', () => { if (playerSend({ t: 'team', team: i })) { P.team = i; renderTeamPick(); } });
    box.appendChild(b);
  });
}
function renderWaitList(players) {
  const box = $('#w-list'); box.textContent = '';
  players.forEach((p) => {
    const c = el('span', 'pchip' + (p.on ? '' : ' off') + (p.id === P.id ? ' me' : ''));
    if (P.teams[p.team]) { const d = el('span', 'dot'); d.style.background = P.teams[p.team].color; c.appendChild(d); }
    c.appendChild(el('span', null, p.name));
    if (p.ready) c.appendChild(el('span', 'ok', '✓'));
    box.appendChild(c);
  });
}

/* ================================================================ 10. ALLENAMENTO (da solo, senza rete) */
let T = null;
function prepareTrain() {
  $('#t-name').value = store.get(KEY.name, '');
  setSeg('t-level', store.get(KEY.level, 'difficile'));
  renderCats($('#t-cats'), segValue('t-level'));
  showBest();
}
$('#t-level').addEventListener('change', () => renderCats($('#t-cats'), segValue('t-level')));
function showBest() {
  const rec = store.get(KEY.train, {})[cleanName($('#t-name').value).toLowerCase()];
  $('#t-best').textContent = rec ? 'Il tuo record: ' + fmt(rec.best) + ' punti · ' + plural(rec.games, 'allenamento', 'allenamenti') : '';
}
$('#t-name').addEventListener('input', showBest);
$('#t-go').addEventListener('click', () => {
  const name = cleanName($('#t-name').value);
  if (!name) { toast('Scrivi il tuo nome'); return; }
  if (!ALL) { toast('Un attimo: sto caricando le domande…'); loadBank((ok) => { if (!ok) bankError(); }); return; }
  const cats = selectedCats($('#t-cats'));
  if (!cats.length) { toast('Scegli almeno un argomento'); return; }
  const level = segValue('t-level');
  store.set(KEY.name, name); store.set(KEY.cats, cats); store.set(KEY.level, level);
  const list = pickQuestions(+segValue('t-n'), cats, level);
  if (!list.length) { toast('Nessuna domanda con questi argomenti e questo livello'); return; }
  T = { name, qs: list, qi: -1, score: 0, correct: 0, time: +segValue('t-time') * 1000, phase: 'intro', start: 0, t: new Timers() };
  document.body.classList.remove('tv');
  $('#g-score').textContent = '';
  keepAwake();
  trainNext();
});
function trainNext() {
  T.t.clearAll();
  T.qi++;
  if (T.qi >= T.qs.length) { trainEnd(); return; }
  T.phase = 'intro';
  const q = T.qs[T.qi];
  showIntro(T.qi, T.qs.length, q.catLabel);
  T.t.once('intro', INTRO_MS, () => trainBegin(q));
}
function trainBegin(q) {
  if (!T || T.phase !== 'intro') return;
  T.phase = 'q';
  T.start = performance.now();
  markSeen(q.id);
  renderQuestion({ n: T.qi, total: T.qs.length, cat: q.catName, text: q.text, opts: q.opts, picked: null }, 'play',
    { left: () => (T ? T.time - (performance.now() - T.start) : 0), dur: T.time }, trainAnswer);
  hostCtl.classList.add('hidden');
  $('#g-score').textContent = fmt(T.score) + ' pt';
  if (T.time) T.t.once('q', T.time + 200, () => trainAnswer(null));
}
function trainAnswer(c) {
  if (!T || T.phase !== 'q') return;
  T.t.clear('q');
  T.phase = 'reveal';
  const q = T.qs[T.qi];
  const ok = c === q.correct;
  const pts = ok ? (T.time ? points(performance.now() - T.start, T.time) : 1000) : 0;
  if (ok) { T.score += pts; T.correct++; }
  $('#g-pause').classList.add('hidden');
  showReveal({ correct: q.correct, correctText: q.opts[q.correct], results: { me: { c, ok, pts } },
    ranking: [{ id: 'me', name: T.name, score: T.score, team: null }], teams: null }, 'me', true);
  $('#g-next').textContent = T.qi === T.qs.length - 1 ? 'Risultato ›' : 'Avanti ›';
}
function trainEnd() {
  const all = store.get(KEY.train, {});
  const k = T.name.toLowerCase();
  const rec = all[k] || { name: T.name, best: 0, games: 0, correct: 0, questions: 0 };
  const record = T.score > rec.best;
  Object.assign(rec, { name: T.name, best: Math.max(rec.best, T.score), games: rec.games + 1, correct: rec.correct + T.correct, questions: rec.questions + T.qs.length });
  all[k] = rec; store.set(KEY.train, all);
  showEnd({ ranking: [{ id: 'me', name: T.name, score: T.score, correct: T.correct }], teams: null, total: T.qs.length }, 'me',
    (record ? 'Nuovo record personale! ' : 'Record: ' + fmt(rec.best) + ' pt. ') + T.correct + ' risposte esatte su ' + T.qs.length + '.', false);
  $('#g-pause').classList.remove('hidden');
  T = null; letSleep();
}
function stopTraining() {
  if (T) T.t.clearAll();
  T = null; stopCountdown(); hideIntro(); letSleep(); show('home');
}

/* ================================================================ 11. CLASSIFICHE */
function renderRanks() {
  const names = fillGroupSelect($('#r-group'), false);
  renderGroupTable(names.length ? $('#r-group').value : null);
  renderTrainTable();
}
$('#r-group').addEventListener('change', () => renderGroupTable($('#r-group').value));
function table(headers, rows) {
  const tb = el('table', 'table');
  const hr = el('tr'); headers.forEach((h) => hr.appendChild(el('th', null, h))); tb.appendChild(hr);
  rows.forEach((cells) => { const tr = el('tr'); cells.forEach((c) => tr.appendChild(el('td', null, c))); tb.appendChild(tr); });
  return tb;
}
function pct(a, b) { return b ? Math.round(100 * a / b) + '%' : '–'; }
function renderGroupTable(name) {
  const tbox = $('#r-table'); const mbox = $('#r-matches');
  tbox.textContent = ''; mbox.textContent = '';
  $('#r-group').classList.toggle('hidden', !name);
  $('#r-delete').classList.toggle('hidden', !name);
  if (!name) { tbox.appendChild(el('p', 'empty', 'Nessuna partita ancora. Crea una partita per iniziare la classifica del tuo gruppo.')); return; }
  const g = groups()[name];
  const ratio = (p) => (p.questions ? p.correct / p.questions : 0);
  const ps = Object.values(g.players).sort((a, b) => b.wins - a.wins || ratio(b) - ratio(a));
  if (!ps.length) tbox.appendChild(el('p', 'empty', 'Ancora nessuna partita finita in questo gruppo.'));
  else tbox.appendChild(table(['Giocatore', 'Vittorie', 'Partite', '% esatte', 'Punti medi'],
    ps.map((p, i) => [(i === 0 ? '🏆 ' : '') + p.name, String(p.wins), String(p.games), pct(p.correct, p.questions), fmt(p.points / Math.max(1, p.games))])));
  if (!g.matches.length) mbox.appendChild(el('p', 'empty', '—'));
  g.matches.slice(0, 10).forEach((m) => {
    const d = el('div', 'match');
    d.append(document.createTextNode(new Date(m.date).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) + ' · '
      + plural(m.n, 'domanda', 'domande') + ' · ' + plural(m.people, 'giocatore', 'giocatori') + ' · vince '), el('b', null, m.winner));
    mbox.appendChild(d);
  });
}
function renderTrainTable() {
  const box = $('#r-train'); box.textContent = '';
  const recs = Object.values(store.get(KEY.train, {})).sort((a, b) => b.best - a.best);
  if (!recs.length) { box.appendChild(el('p', 'empty', 'Nessun allenamento ancora.')); return; }
  box.appendChild(table(['Nome', 'Record', 'Allenamenti', '% esatte'], recs.map((r) => [r.name, fmt(r.best), String(r.games), pct(r.correct, r.questions)])));
}
$('#r-export').addEventListener('click', () => {
  const data = { app: 'sfidaquiz', v: 2, groups: groups(), train: store.get(KEY.train, {}), seen: seenMap() };
  const a = el('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = 'quiz-by-ebriel-classifiche.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('#r-import').addEventListener('click', () => $('#r-file').click());
$('#r-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data || data.app !== 'sfidaquiz' || !data.groups || typeof data.groups !== 'object') throw new Error('file');
    const mine = groups();
    Object.keys(data.groups).forEach((k) => {
      const g = data.groups[k]; const name = cleanGroup(k);
      if (name && g && typeof g.players === 'object' && Array.isArray(g.matches)) {
        mine[name] = { players: g.players, matches: g.matches.slice(0, 30), last: +g.last || Date.now() };
      }
    });
    saveGroups(mine);
    if (data.train && typeof data.train === 'object') store.set(KEY.train, Object.assign(store.get(KEY.train, {}), data.train));
    // domande già uscite sull'altro dispositivo: le segno come viste anche qui (da riproporre per ultime)
    if (data.seen && typeof data.seen === 'object' && await new Promise((r) => loadBank(r))) {
      const known = new Set(QID); const seen = seenMap(); let n = store.get(KEY.seenN, 0);
      Object.keys(data.seen).sort((a, b) => (+data.seen[a] || 0) - (+data.seen[b] || 0)).forEach((id) => { if (!seen[id] && known.has(id)) seen[id] = ++n; });
      store.set(KEY.seen, seen); store.set(KEY.seenN, n);
    }
    toast('Classifiche caricate');
    renderRanks();
  } catch (err) { toast('File non valido'); }
});
$('#r-delete').addEventListener('click', () => {
  const name = $('#r-group').value; if (!name) return;
  if (!confirm('Eliminare la classifica del gruppo "' + name + '"?')) return;
  const g = groups(); delete g[name]; saveGroups(g); renderRanks();
});

/* ================================================================ 12. avvio */
/* aggiornamento automatico: se il sito è stato aggiornato e non sei in partita, ricarico la pagina
   (una sola volta per versione, così una cache lenta non crea ricariche a catena) */
const APP_VER = '202612191545';
function checkUpdate() {
  if (H || P || new URLSearchParams(location.search).has('test') || !window.fetch) return;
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
  migrateSeen();
  const code = new URLSearchParams(location.search).get('p');
  const mark = tabMark.get();
  const hs = store.get(KEY.host, null);
  const sj = store.get(KEY.join, null);
  if (code) {
    $('#j-code').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    go('join');
    history.replaceState(null, '', location.pathname + (SRV ? '?srv=' + SRV.host + ':' + SRV.port : ''));
  } else if (validSnapshot(hs) && mark === 'host:' + hs.code && restoreHost(hs)) {
    // questa scheda stava ospitando la partita ed è stata ricaricata: riapro la sala da sola (le domande servono per la rivincita)
    loadBank(); // se non arriva, riprovo alla rivincita
  } else if (sj && mark === 'player:' + sj.code && Date.now() - (+sj.at || 0) < KEEP_MS && validCode(sj.code) && cleanName(sj.name)) {
    joinGame(sj.code, cleanName(sj.name), true); // giocatore che ha ricaricato la pagina: rientro da solo
  } else {
    show('home');
    offerResume();
    checkUpdate();
  }
  window.addEventListener('beforeunload', (e) => { if (H && H.phase !== 'lobby' && H.phase !== 'end') { e.preventDefault(); e.returnValue = ''; } });
  // una versione precedente installava una cache offline: la rimuovo da chi l'aveva
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
    if (window.caches) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => {});
  }
})();
