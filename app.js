'use strict';
/* Quiz by Ebriel
   Il dispositivo che crea la partita fa da "centrale": tiene domande, tempi e punteggi.
   Gli altri si collegano direttamente a lui (WebRTC tramite PeerJS) con un codice di 4 lettere.
   Il servizio pubblico di PeerJS serve solo a "presentare" i telefoni all'inizio. */

/* ================================================================ configurazione */
const PREFIX = 'sfidaquiz-v1-';
const TEAM_COLORS = ['#e8484d', '#2f7be5', '#f29b1f', '#2db36b'];
const TEAM_DEFAULT = ['Rossi', 'Blu', 'Arancioni', 'Verdi'];
const LETTERS = ['A', 'B', 'C', 'D'];
const REVEAL_MS = 7000;   // risultati di una domanda prima di passare da soli alla successiva
const INTRO_MS = 2000;    // pausa "Domanda N" tra una domanda e l'altra
const HB_MS = 2000;       // battito: chi ha creato la partita conferma lo stato a tutti
const ABSENT_MS = 12000;  // un giocatore muto da 12 s non viene più aspettato
const STALE_MS = 30000;   // canale aperto ma muto da 30 s: lo considero morto
const MAX_PLAYERS = 30;

// solo per i test: ?srv=host:porta usa un server di presentazione diverso da quello pubblico
const SRV = (() => {
  const v = new URLSearchParams(location.search).get('srv');
  if (!v) return null;
  const [host, port] = v.split(':');
  return { host, port: +port || 9000, path: '/', secure: false };
})();
function peerOpts() { return Object.assign({ debug: 1 }, SRV || {}); }
// ricollega al servizio di presentazione solo se serve davvero (altrimenti PeerJS dà errore)
function retrySignal(peer) {
  if (!peer || peer.destroyed || !peer.disconnected) return;
  if (peer.lastRetry && Date.now() - peer.lastRetry < 4000) return;
  peer.lastRetry = Date.now();
  try { peer.reconnect(); } catch (e) { /* riproverò */ }
}

/* ================================================================ utilità */
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* memoria piena o navigazione privata */ } }
};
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
function cleanName(s) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 16); }
function cleanGroup(s) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 24); }
function cleanChat(s) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 200); }
function randId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
function fmt(n) { return Math.round(n).toLocaleString('it-IT'); }
let toastT = null;
function toast(msg, ms) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms || 2600);
}
function show(name) {
  $$('.screen').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
  window.scrollTo(0, 0);
}
function onScreen(name) { return $('#s-' + name).classList.contains('on'); }
function baseUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

let audioCtx = null;
function beep(kind) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = kind === 'ok' ? [660, 880] : kind === 'ko' ? [260, 190] : [520];
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
      o.frequency.value = f; o.type = 'triangle';
      const t0 = audioCtx.currentTime + i * 0.13;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      o.connect(g); g.connect(audioCtx.destination); o.start(t0); o.stop(t0 + 0.22);
    });
  } catch (e) { /* audio non disponibile */ }
}
// schermo sempre acceso durante la partita
let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (e) { /* non supportato */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (H || P || T)) keepAwake(); });

/* ================================================================ domande */
// archivio completo: prima le facili (domande.js), poi le difficili (domande_difficili.js)
const ALL = DOMANDE.concat(typeof DOMANDE_DIFFICILI !== 'undefined' ? DOMANDE_DIFFICILI : []);
function levelOk(i, level) { return level === 'misto' || (i < DOMANDE.length ? 'facile' : 'difficile') === level; }
function catName(c) { return (CATEGORIE[c] && CATEGORIE[c].nome) || c; }
function catLabel(c) { return (CATEGORIE[c] ? CATEGORIE[c].icona + ' ' : '') + catName(c); }
function buildQuestion(i) {
  const d = ALL[i];
  const opts = shuffle([d[2], d[3], d[4], d[5]]);
  return { id: i, cat: d[0], text: d[1], opts, correct: opts.indexOf(d[2]) };
}
// sceglie domande non ancora viste dal gruppo; quando sono finite ricomincia il giro
function pickQuestions(n, cats, usedArr, level) {
  const used = new Set(usedArr || []);
  const pool = [];
  ALL.forEach((d, i) => { if (cats.includes(d[0]) && levelOk(i, level)) pool.push(i); });
  let list = shuffle(pool.filter((i) => !used.has(i))).slice(0, n);
  const reset = list.length < n;
  if (reset) {
    const taken = new Set(list);
    list = list.concat(shuffle(pool.filter((i) => !taken.has(i))).slice(0, n - list.length));
  }
  return { list: list.map(buildQuestion), reset };
}
// 500 punti per la risposta esatta + fino a 500 di bonus velocità
function points(ms, dur) {
  const f = Math.max(0, Math.min(1, 1 - ms / dur));
  return Math.round((500 + 500 * f) / 10) * 10;
}

/* ================================================================ controlli dei moduli */
function segValue(id) { const b = $('#' + id + ' button.on'); return b ? b.dataset.v : null; }
function setSeg(id, v) { $$('#' + id + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }
$$('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  seg.dispatchEvent(new Event('change'));
}));
function selectedCats(box) { return Array.from(box.querySelectorAll('button.on')).map((b) => b.dataset.v); }
function renderCats(box, level) {
  const saved = box.children.length ? selectedCats(box) : store.get('sq_cats', null);
  box.textContent = '';
  Object.keys(CATEGORIE).forEach((c) => {
    let n = 0; ALL.forEach((d, i) => { if (d[0] === c && levelOk(i, level)) n++; });
    const b = el('button', !saved || saved.includes(c) ? 'on' : '', CATEGORIE[c].icona + ' ' + CATEGORIE[c].nome + ' (' + n + ')');
    b.type = 'button'; b.dataset.v = c;
    b.addEventListener('click', () => b.classList.toggle('on'));
    box.appendChild(b);
  });
}
$$('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
function go(name) {
  if (name === 'create') prepareCreate();
  if (name === 'train') prepareTrain();
  if (name === 'ranks') renderRanks();
  if (name === 'join') { $('#j-name').value = store.get('sq_name', ''); $('#j-status').textContent = ''; $('#j-go').disabled = false; }
  show(name);
}

/* ================================================================ gruppi (classifiche su questo dispositivo) */
function groups() { return store.get('sq_groups', {}); }
function saveGroups(g) { store.set('sq_groups', g); }
function fillGroupSelect(sel, withNew) {
  const g = groups(); const names = Object.keys(g).sort((a, b) => (g[b].last || 0) - (g[a].last || 0));
  sel.textContent = '';
  names.forEach((n) => { const o = el('option', null, n); o.value = n; sel.appendChild(o); });
  if (withNew) { const o = el('option', null, '+ Nuovo gruppo…'); o.value = '__new'; sel.appendChild(o); }
  if (!names.length && withNew) sel.value = '__new';
  return names;
}

/* ================================================================ chat della sala d'attesa (testo ed emoji) */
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
    if (t) { send(t); inp.value = ''; }
  });
  root.querySelectorAll('.quick button').forEach((b) => b.addEventListener('click', () => send(b.textContent)));
}

/* ================================================================ vista di gioco (comune a host, giocatore e allenamento) */
const hostCtl = $('#g-hostctl'); // pulsanti Avanti/Pausa: vengono spostati dentro il riquadro dei risultati
let introT = null;
let countdown = null;
function showIntro(n, total, cat) {
  stopCountdown();
  $('#g-reveal').classList.add('hidden');
  const nEl = $('#in-n'); nEl.textContent = String(n + 1);
  nEl.appendChild(el('small', null, ' / ' + total));
  $('#in-cat').textContent = cat || '';
  ['#in-bar', '#in-n', '#in-cat'].forEach((x) => { const e = $(x); e.style.animation = 'none'; void e.offsetWidth; e.style.animation = ''; });
  $('#in-bar').style.animationDuration = INTRO_MS + 'ms';
  $('#intro').classList.remove('hidden');
  clearTimeout(introT); introT = setTimeout(hideIntro, INTRO_MS + 1500); // rete: sicurezza se la domanda tarda
  show('game');
}
function hideIntro() { clearTimeout(introT); $('#intro').classList.add('hidden'); }
// mode: 'tv' (solo schermo grande), 'play' (testo + pulsanti), 'pad' (solo pulsanti A-D)
function renderQuestion(q, mode, onPick) {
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
  let locked = !!q.already;
  for (let i = 0; i < 4; i++) {
    const b = el('button', 'opt k' + i);
    b.type = 'button';
    b.append(el('span', 'k', LETTERS[i]), el('span', 't', q.opts ? q.opts[i] : ''));
    if (mode === 'tv') b.disabled = true;
    else b.addEventListener('click', () => {
      if (locked) return;
      locked = true;
      $$('#g-opts .opt').forEach((o, j) => { o.classList.toggle('picked', j === i); o.classList.toggle('dim', j !== i); });
      fb.textContent = 'Risposta data!';
      onPick(i);
    });
    box.appendChild(b);
  }
  if (q.already) fb.textContent = 'Risposta data!';
  $('#g-answered').classList.toggle('hidden', !H);
  startCountdown(q.left, q.dur);
}
function startCountdown(left, dur) {
  cancelAnimationFrame(countdown);
  const timer = $('.timer'); const bar = $('#g-bar'); const secs = $('#g-secs');
  timer.classList.remove('warn');
  if (!dur) { timer.classList.add('hidden'); return; }
  timer.classList.remove('hidden');
  const end = performance.now() + left;
  let lastS = -1;
  const step = () => {
    const rem = Math.max(0, end - performance.now());
    bar.style.transform = 'scaleX(' + (rem / dur) + ')';
    const s = Math.ceil(rem / 1000);
    if (s !== lastS) { secs.textContent = s; lastS = s; timer.classList.toggle('warn', s <= 5 && rem > 0); }
    if (rem > 0) countdown = requestAnimationFrame(step);
  };
  step();
}
function stopCountdown() { cancelAnimationFrame(countdown); $('.timer').classList.remove('warn'); }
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
  if (mine) {
    const text = mine.ok ? 'Esatto! +' + fmt(mine.pts) : mine.c === null ? 'Tempo scaduto' : 'Sbagliato';
    box.appendChild(el('div', 'feedback big-fb ' + (mine.ok ? 'ok' : 'ko'), text));
    beep(mine.ok ? 'ok' : 'ko');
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
function rankRow(r, i, msg, myId) {
  const row = el('div', 'rrow' + (r.id === myId ? ' me' : ''));
  const nm = el('span');
  if (msg.teams && TEAM_COLORS[r.team]) { const d = el('span', 'tdot'); d.style.background = TEAM_COLORS[r.team]; nm.appendChild(d); }
  nm.appendChild(document.createTextNode(r.name));
  const res = msg.results && msg.results[r.id];
  row.append(el('span', 'pos', String(i + 1)), nm,
    el('span', 'delta' + (res && res.pts ? '' : ' zero'), res ? (res.pts ? '+' + fmt(res.pts) : '0') : ''),
    el('span', 'pts', fmt(r.score)));
  return row;
}
function showEnd(msg, myId, savedText, canRematch) {
  stopCountdown(); hideIntro();
  const r = msg.ranking;
  const pod = $('#e-podium'); pod.textContent = '';
  [1, 0, 2].forEach((i) => {
    if (!r[i]) return;
    const d = el('div', 'pod p' + (i + 1));
    d.append(el('div', 'nm', r[i].name), el('div', 'blk', String(i + 1)), el('div', 'sc', fmt(r[i].score) + ' pt'));
    pod.appendChild(d);
  });
  const tbox = $('#e-teams'); tbox.textContent = '';
  if (msg.teams) tbox.appendChild(teamBars(msg.teams, true));
  const list = $('#e-list'); list.textContent = '';
  r.forEach((x, i) => {
    const row = el('div', 'rrow' + (x.id === myId ? ' me' : ''));
    row.append(el('span', 'pos', String(i + 1)), el('span', null, x.name), el('span', 'delta zero', x.correct + '/' + msg.total), el('span', 'pts', fmt(x.score)));
    list.appendChild(row);
  });
  $('#e-saved').textContent = savedText || '';
  $('#e-again').classList.toggle('hidden', !canRematch);
  if (myId && r.length && r[0].id === myId) beep('ok');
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
// ✕ in alto: esce dalla partita o dall'allenamento
$('#g-quit').addEventListener('click', () => {
  if (H) { if (confirm('Chiudere la partita per tutti?')) closeRoom(); }
  else if (P) { if (confirm('Uscire dalla partita?')) leaveGame(); }
  else if (T) { if (confirm('Interrompere l\'allenamento?')) { clearTimeout(T.timer); T = null; stopCountdown(); hideIntro(); show('home'); } }
  else show('home');
});
$('#e-home').addEventListener('click', () => {
  if (H) { if (confirm('Chiudere la sala?')) closeRoom(); return; }
  if (P) leaveGame();
  T = null; document.body.classList.remove('tv'); show('home');
});

function setReadyLabel(btn, ready) {
  btn.classList.toggle('on', ready);
  btn.textContent = ready ? 'Pronto ✓' : 'Sono pronto';
  if (ready) btn.appendChild(el('small', null, 'tocca per annullare'));
}

/* ================================================================ HOST: crea partita */
let H = null; // stato di chi ha creato la partita

function prepareCreate() {
  fillGroupSelect($('#c-group'), true);
  $('#c-newgroup').classList.toggle('hidden', $('#c-group').value !== '__new');
  $('#c-hostname').value = store.get('sq_name', '');
  setSeg('c-level', store.get('sq_level', 'difficile'));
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
    const inp = el('input'); inp.maxLength = 16; inp.value = old[i] || TEAM_DEFAULT[i]; inp.setAttribute('aria-label', 'Nome squadra ' + (i + 1));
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
  const cats = selectedCats($('#c-cats'));
  if (!cats.length) { toast('Scegli almeno un argomento'); return; }
  const tv = segValue('c-screen') === 'tv';
  const hostName = cleanName($('#c-hostname').value);
  if (!tv && !hostName) { toast('Scrivi il tuo nome'); return; }
  const level = segValue('c-level');
  store.set('sq_cats', cats); store.set('sq_level', level);
  if (hostName) store.set('sq_name', hostName);
  const teams = segValue('c-mode') === 'teams'
    ? Array.from($('#c-teamnames').querySelectorAll('input')).map((inp, i) => ({ name: cleanName(inp.value) || TEAM_DEFAULT[i], color: TEAM_COLORS[i] }))
    : [];
  const g = groups(); if (!g[group]) g[group] = { players: {}, matches: [], used: [] }; g[group].last = Date.now(); saveGroups(g);
  openRoom({ group, cats, teams, level, n: +segValue('c-n'), time: +segValue('c-time'), tv, showText: !tv || $('#c-textphones').checked, hostName });
});

function openRoom(settings) {
  if (typeof Peer === 'undefined') { toast('Collegamento non disponibile: controlla la connessione e ricarica la pagina', 5000); return; }
  H = {
    settings, players: new Map(), phase: 'lobby', code: null, peer: null, qs: [], qi: -1, answers: {}, dur: 0, qStart: 0,
    timer: null, autoT: null, introT: null, readyT: null, readyLeft: 0, hb: null, paused: false, reset: false,
    lastReveal: null, lastEnd: null, chat: []
  };
  document.body.classList.toggle('tv', settings.tv);
  $('#l-chat .chatin').classList.toggle('hidden', settings.tv);
  renderChat('l-chat', H.chat, 'host', true);
  if (!settings.tv) H.players.set('host', newPlayer('host', settings.hostName, null, true));
  $('#l-site').textContent = baseUrl().replace(/^https?:\/\//, '');
  $('#l-code').textContent = '····';
  $('#l-qr').textContent = '';
  $('#l-status').textContent = 'Collegamento in corso…';
  $('#l-teamhint').textContent = settings.teams.length ? 'Tocca un nome per cambiargli squadra.' : '';
  show('lobby');
  renderLobby();
  startPeer();
  keepAwake();
  H.hb = setInterval(hostBeat, HB_MS);
}
function newPlayer(id, name, conn, isHost) {
  return { id, name, conn, connected: true, isHost: !!isHost, score: 0, correct: 0, ready: false,
    team: H.settings.teams.length ? smallestTeam() : null, lastSeen: Date.now(), lastSync: 0, lastChat: 0, wasLive: true };
}
function smallestTeam() {
  const cnt = H.settings.teams.map(() => 0);
  H.players.forEach((p) => { if (p.team !== null) cnt[p.team]++; });
  return cnt.indexOf(Math.min(...cnt));
}
function startPeer() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  H.code = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join('');
  const peer = new Peer(PREFIX + H.code, peerOpts());
  H.peer = peer;
  peer.on('open', () => {
    if (!H || H.peer !== peer) return;
    $('#l-code').textContent = H.code;
    $('#l-status').textContent = 'Pronto. Aspetto i giocatori…';
    if (!$('#l-qr').firstChild) {
      try {
        const qr = qrcode(0, 'M'); qr.addData(baseUrl() + '?p=' + H.code); qr.make();
        $('#l-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); // SVG generato dalla libreria, non da input esterni
      } catch (e) { /* QR facoltativo */ }
    }
  });
  peer.on('connection', setupHostConn);
  peer.on('disconnected', () => { setTimeout(() => { if (H && H.peer === peer) retrySignal(peer); }, 1500); });
  peer.on('error', (err) => {
    if (!H || H.peer !== peer) return;
    if (err.type === 'unavailable-id' && H.phase === 'lobby' && !peer.open) { peer.destroy(); startPeer(); return; } // codice già in uso: ne genero un altro
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
      $('#l-status').textContent = 'Collegamento al servizio instabile: chi è già dentro continua a giocare. Riprovo…';
      setTimeout(() => { if (H && H.peer === peer) retrySignal(peer); }, 2000);
    }
  });
}
function setupHostConn(conn) {
  conn.on('data', (msg) => { try { onHostMsg(conn, msg); } catch (e) { console.warn(e); } });
  conn.on('close', () => {
    if (!H) return;
    H.players.forEach((p) => { if (p.conn === conn) p.connected = false; });
    afterPlayersChange();
  });
}
function isLive(p) { return p.isHost || (p.connected && Date.now() - p.lastSeen < ABSENT_MS); }
function livePlayers() { return Array.from(H.players.values()).filter(isLive); }
function sendTo(p, msg) { if (p.conn && p.conn.open) { try { p.conn.send(msg); } catch (e) { /* canale in chiusura */ } } }
function broadcast(msg) { H.players.forEach((p) => { if (!p.isHost) sendTo(p, msg); }); }
function lobbyMsg() {
  return { t: 'lobby', teams: H.settings.teams,
    players: Array.from(H.players.values()).map((p) => ({ id: p.id, name: p.name, team: p.team, on: isLive(p), ready: p.ready })) };
}
// stato completo per chi entra, rientra o è rimasto indietro
function sendState(p) {
  if (!H || p.isHost) return;
  if (H.phase === 'lobby') { sendTo(p, { t: 'tolobby' }); sendTo(p, lobbyMsg()); }
  else if (H.phase === 'intro') sendTo(p, introMsg());
  else if (H.phase === 'question') sendTo(p, questionMsg(!!H.answers[p.id]));
  else if (H.phase === 'reveal') sendTo(p, H.lastReveal);
  else if (H.phase === 'end') sendTo(p, H.lastEnd);
}
function hostBeat() {
  if (!H) return;
  retrySignal(H.peer);
  broadcast({ t: 'hb', ph: H.phase, n: H.qi });
  // chi non risponde da troppo tempo non viene più aspettato (e torna appena si rifà vivo)
  let changed = false;
  H.players.forEach((p) => { const l = isLive(p); if (l !== p.wasLive) { p.wasLive = l; changed = true; } });
  if (changed) afterPlayersChange();
}
function onHostMsg(conn, msg) {
  if (!H || !msg || typeof msg !== 'object') return;
  if (msg.t === 'join') {
    const id = String(msg.id || '').slice(0, 40) || randId();
    let p = H.players.get(id);
    const isNew = !p;
    if (p) {
      if (p.conn && p.conn !== conn) { try { p.conn.close(); } catch (e) { /* già chiusa */ } }
      p.conn = conn; p.connected = true; p.lastSeen = Date.now(); p.wasLive = true;
    } else {
      if (H.players.size >= MAX_PLAYERS) { try { conn.send({ t: 'full' }); } catch (e) { /* ignorato */ } setTimeout(() => conn.close(), 500); return; }
      let name = cleanName(msg.name) || 'Giocatore';
      const taken = new Set(Array.from(H.players.values()).map((x) => x.name.toLowerCase()));
      if (taken.has(name.toLowerCase())) { let k = 2; while (taken.has((name + ' ' + k).toLowerCase())) k++; name = name.slice(0, 13) + ' ' + k; }
      p = newPlayer(id, name, conn, false);
      if (H.settings.teams.length && Number.isInteger(msg.team) && msg.team >= 0 && msg.team < H.settings.teams.length) p.team = msg.team;
      H.players.set(id, p);
    }
    sendTo(p, { t: 'welcome', id: p.id, name: p.name, team: p.team, teams: H.settings.teams, chat: H.chat, ph: H.phase });
    if (H.phase !== 'lobby') sendState(p);
    afterPlayersChange();
    if (isNew && H.phase === 'lobby') toast(p.name + ' è nella sala');
    return;
  }
  const p = Array.from(H.players.values()).find((x) => x.conn === conn);
  if (!p) return;
  p.lastSeen = Date.now();
  if (!p.connected) { p.connected = true; afterPlayersChange(); }
  switch (msg.t) {
    case 'pong': {
      // il telefono dice a che punto è: se è rimasto indietro lo riallineo
      const behind = msg.ph !== H.phase || (H.phase !== 'lobby' && msg.n !== H.qi);
      if (behind && Date.now() - p.lastSync > 1500) { p.lastSync = Date.now(); sendState(p); }
      break;
    }
    case 'answer': registerAnswer(p.id, msg.n, msg.c); break;
    case 'chat': hostChat(p.id, msg.text); break;
    case 'team':
      if (H.phase === 'lobby' && Number.isInteger(msg.team) && msg.team >= 0 && msg.team < H.settings.teams.length) { p.team = msg.team; afterPlayersChange(); }
      break;
    case 'ready': if (H.phase === 'lobby') { p.ready = !!msg.v; afterPlayersChange(); } break;
    case 'leave':
      if (H.phase === 'lobby') H.players.delete(p.id); else p.connected = false;
      afterPlayersChange();
      break;
    default: break;
  }
}
function afterPlayersChange() {
  if (!H) return;
  if (H.phase === 'lobby') { renderLobby(); broadcast(lobbyMsg()); checkAllReady(); }
  else if (H.phase === 'question') { renderAnswered(); checkAllAnswered(); }
}

/* --- sala d'attesa --- */
function checkAllReady() {
  if (!H || H.phase !== 'lobby') return;
  const act = livePlayers();
  const ok = act.length >= (H.settings.tv ? 1 : 2) && act.every((p) => p.ready);
  if (ok && !H.readyT) {
    H.readyLeft = 5;
    const tick = () => {
      if (!H || H.phase !== 'lobby') return;
      if (H.readyLeft <= 0) { H.readyT = null; startGame(); return; }
      broadcast({ t: 'countdown', s: H.readyLeft });
      H.readyT = true; renderReadyInfo();
      H.readyLeft--;
      H.readyT = setTimeout(tick, 1000);
    };
    tick();
  } else if (!ok && H.readyT) {
    clearTimeout(H.readyT); H.readyT = null;
    broadcast({ t: 'countdown', s: -1 });
    renderReadyInfo();
  }
}
function renderReadyInfo() {
  const act = livePlayers();
  const info = $('#l-ready');
  if (H.readyT) { info.textContent = 'Tutti pronti! Si parte tra ' + H.readyLeft + '…'; info.className = 'readyinfo go'; }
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
  $('#l-count').textContent = active === 1 ? '1 giocatore' : active + ' giocatori';
  $('#l-start').disabled = active < 1;
  renderReadyInfo();
}
$('#l-start').addEventListener('click', () => { if (H && H.phase === 'lobby') startGame(); });
$('#l-share').addEventListener('click', async () => {
  if (!H || !H.code) return;
  const url = baseUrl() + '?p=' + H.code;
  const text = 'Entra nella mia partita di Quiz by Ebriel! Codice ' + H.code;
  try { if (navigator.share) { await navigator.share({ title: 'Quiz by Ebriel', text, url }); return; } } catch (e) { return; /* annullato */ }
  try { await navigator.clipboard.writeText(text + ' ' + url); toast('Link copiato'); } catch (e) { toast(url, 6000); }
});
$('#l-full').addEventListener('click', () => { const d = document.documentElement; if (d.requestFullscreen) d.requestFullscreen().catch(() => {}); });
$('#l-close').addEventListener('click', () => { if (confirm('Chiudere la sala? I giocatori verranno scollegati.')) closeRoom(); });
function closeRoom() {
  if (!H) return;
  broadcast({ t: 'closed' });
  [H.timer, H.hb].forEach(clearInterval);
  [H.autoT, H.introT, H.readyT].forEach(clearTimeout);
  const peer = H.peer; H = null;
  setTimeout(() => { try { peer.destroy(); } catch (e) { /* ignorato */ } }, 300);
  stopCountdown(); hideIntro();
  document.body.classList.remove('tv');
  show('home');
}
function pushChat(m) {
  H.chat.push(m); if (H.chat.length > 60) H.chat.shift();
  broadcast({ t: 'chat', m });
  renderChat('l-chat', H.chat, 'host');
  if (m.id !== 'host' && H.phase === 'lobby') beep();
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
  const g = groups()[H.settings.group] || { used: [] };
  const pick = pickQuestions(H.settings.n, H.settings.cats, g.used, H.settings.level);
  if (!pick.list.length) { toast('Nessuna domanda con questi argomenti e questo livello'); return; }
  clearTimeout(H.readyT); H.readyT = null;
  H.qs = pick.list; H.reset = pick.reset; H.qi = -1;
  H.players.forEach((p) => { p.score = 0; p.correct = 0; p.ready = false; });
  H.paused = false; $('#g-pause').textContent = 'Pausa';
  $('#g-score').textContent = '';
  broadcast({ t: 'start' });
  nextQuestion();
}
function introMsg() { return { t: 'intro', n: H.qi, total: H.qs.length, cat: catLabel(H.qs[H.qi].cat) }; }
function questionMsg(already) {
  const q = H.qs[H.qi];
  return { t: 'q', n: H.qi, total: H.qs.length, cat: catName(q.cat), text: H.settings.showText ? q.text : null, opts: H.settings.showText ? q.opts : null,
    dur: H.dur, left: Math.max(0, H.dur - (Date.now() - H.qStart)), already: !!already };
}
function nextQuestion() {
  clearTimeout(H.autoT);
  H.qi++;
  if (H.qi >= H.qs.length) { endGame(); return; }
  H.phase = 'intro'; H.answers = {};
  const m = introMsg();
  broadcast(m);
  hostCtl.classList.add('hidden');
  showIntro(m.n, m.total, m.cat);
  clearTimeout(H.introT);
  H.introT = setTimeout(beginQuestion, INTRO_MS);
}
function beginQuestion() {
  if (!H || H.phase !== 'intro') return;
  H.phase = 'question'; H.answers = {}; H.dur = H.settings.time * 1000; H.qStart = Date.now();
  broadcast(questionMsg(false));
  const q = H.qs[H.qi];
  renderQuestion({ n: H.qi, total: H.qs.length, cat: catName(q.cat), text: q.text, opts: q.opts, left: H.dur, dur: H.dur },
    H.settings.tv ? 'tv' : 'play', (c) => registerAnswer('host', H.qi, c));
  hostCtl.classList.add('hidden');
  renderAnswered();
  clearInterval(H.timer);
  H.timer = setInterval(() => { if (Date.now() - H.qStart >= H.dur + 400) reveal(); }, 100);
}
function registerAnswer(id, n, c) {
  if (!H || H.phase !== 'question' || n !== H.qi) return;
  const p = H.players.get(id);
  if (H.answers[id]) { if (p && !p.isHost) sendTo(p, { t: 'ack', n }); return; } // doppione: confermo e basta
  if (!Number.isInteger(c) || c < 0 || c > 3) return;
  const ms = Date.now() - H.qStart;
  if (ms > H.dur + 800) return;
  H.answers[id] = { c, ms };
  if (p && !p.isHost) sendTo(p, { t: 'ack', n });
  renderAnswered();
  checkAllAnswered();
}
function checkAllAnswered() {
  const act = livePlayers();
  if (act.length && act.every((p) => H.answers[p.id])) setTimeout(() => { if (H && H.phase === 'question') reveal(); }, 600);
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
  if (!H || H.phase !== 'question') return;
  clearInterval(H.timer);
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
  showReveal(msg, H.settings.tv ? null : 'host', true);
  $('#g-next').textContent = msg.last ? 'Classifica finale ›' : 'Avanti ›';
  scheduleAuto();
}
function scheduleAuto() {
  clearTimeout(H.autoT);
  if (!H.paused) H.autoT = setTimeout(() => { if (H && H.phase === 'reveal') nextQuestion(); }, REVEAL_MS);
}
$('#g-next').addEventListener('click', () => {
  if (H && H.phase === 'reveal') nextQuestion();
  else if (T && T.phase === 'reveal') trainNext();
});
$('#g-pause').addEventListener('click', () => {
  if (!H) return;
  H.paused = !H.paused;
  $('#g-pause').textContent = H.paused ? 'Riprendi' : 'Pausa';
  if (H.phase === 'reveal') { if (H.paused) clearTimeout(H.autoT); else scheduleAuto(); }
});
function endGame() {
  clearInterval(H.timer); clearTimeout(H.autoT);
  H.phase = 'end';
  const rank = ranking();
  const teams = H.settings.teams.length ? teamScores() : null;
  const saved = saveMatch(rank, teams);
  const msg = { t: 'end', ranking: rank, teams, total: H.qs.length };
  H.lastEnd = msg;
  broadcast(msg);
  showEnd(msg, H.settings.tv ? null : 'host', saved, true);
}
function saveMatch(rank, teams) {
  const all = groups(); const name = H.settings.group;
  const g = all[name] || (all[name] = { players: {}, matches: [], used: [] });
  const ids = H.qs.map((q) => q.id);
  g.used = H.reset ? ids : (g.used || []).concat(ids);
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
$('#e-again').addEventListener('click', () => {
  if (!H) return;
  H.phase = 'lobby'; H.qi = -1;
  H.players.forEach((p, id) => { if (!isLive(p)) H.players.delete(id); p.ready = false; });
  broadcast({ t: 'tolobby' });
  afterPlayersChange();
  show('lobby');
});

/* ================================================================ GIOCATORE */
let P = null;
function myPid() { let id = store.get('sq_pid', null); if (!id) { id = randId(); store.set('sq_pid', id); } return id; }
$('#j-code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('#j-go').addEventListener('click', () => {
  const code = $('#j-code').value.trim().toUpperCase();
  const name = cleanName($('#j-name').value);
  if (code.length !== 4) { $('#j-status').textContent = 'Il codice ha 4 caratteri'; return; }
  if (!name) { $('#j-status').textContent = 'Scrivi il tuo nome'; return; }
  store.set('sq_name', name);
  joinGame(code, name);
});
function joinGame(code, name) {
  if (typeof Peer === 'undefined') { $('#j-status').textContent = 'Collegamento non disponibile: controlla la connessione e ricarica la pagina.'; return; }
  if (P) leaveGame(true);
  P = { code, name, id: myPid(), peer: null, conn: null, team: null, teams: [], connected: false, connecting: false, ever: false,
    retries: 0, retryT: null, reconnectAt: 0, left: false, chat: [], ready: false, counting: false, ph: 'lobby', n: -1, lastMsg: Date.now(), pend: null };
  renderChat('w-chat', P.chat, P.id, true);
  renderReadyBtn();
  $('#w-readyinfo').className = 'readyinfo'; $('#w-readyinfo').textContent = 'Quando tutti sono pronti, la partita parte da sola.';
  $('#w-list').textContent = '';
  $('#j-status').textContent = 'Mi collego…';
  $('#j-go').disabled = true;
  connectPlayer();
  keepAwake();
}
function connectPlayer() {
  if (!P || P.left) return;
  clearTimeout(P.retryT); P.retryT = null;
  P.connecting = true;
  P.conn = null; // la vecchia connessione, chiudendosi, non deve far partire un altro tentativo
  try { if (P.peer) P.peer.destroy(); } catch (e) { /* ignorato */ }
  const peer = new Peer(peerOpts());
  P.peer = peer;
  let stage = 'server';
  const timeout = setTimeout(() => {
    if (!P || P.peer !== peer || P.connected) return;
    failOrRetry(stage === 'server'
      ? 'Non riesco a raggiungere il servizio di collegamento: prova a cambiare rete (Wi-Fi/dati) o a disattivare VPN e blocchi.'
      : 'Partita trovata, ma il collegamento con chi l\'ha creata non riesce: prova a passare tutti sullo stesso Wi-Fi.');
  }, 25000);
  peer.on('open', () => {
    if (!P || P.peer !== peer || P.conn) return;
    stage = 'host';
    if (!P.ever) $('#j-status').textContent = 'Partita trovata, mi collego…';
    const conn = peer.connect(PREFIX + P.code, { reliable: true, serialization: 'json' });
    P.conn = conn;
    conn.on('open', () => {
      clearTimeout(timeout);
      Object.assign(P, { connected: true, connecting: false, ever: true, retries: 0, lastMsg: Date.now() });
      conn.send({ t: 'join', id: P.id, name: P.name, team: P.team });
    });
    conn.on('data', (m) => { if (P && P.conn === conn) { try { onPlayerMsg(m); } catch (e) { console.warn(e); } } });
    conn.on('close', () => { if (P && P.conn === conn) { P.connected = false; failOrRetry(); } });
  });
  // il collegamento col servizio di presentazione cade spesso sulle reti mobili:
  // non serve per giocare, quindi lo ripristino in silenzio senza toccare il collegamento diretto
  peer.on('disconnected', () => { setTimeout(() => { if (P && P.peer === peer && !P.left) retrySignal(peer); }, 1000); });
  peer.on('error', (err) => {
    if (!P || P.peer !== peer) return;
    if (connOpen()) return; // il gioco funziona: l'errore riguarda solo il servizio di presentazione
    clearTimeout(timeout);
    if (P.ever) { failOrRetry(); return; }
    failOrRetry(err.type === 'peer-unavailable'
      ? 'Partita non trovata: controlla il codice e che il telefono di chi l\'ha creata abbia lo schermo acceso con la sala aperta.'
      : ['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)
        ? 'Non riesco a raggiungere il servizio di collegamento: controlla la connessione e riprova.'
        : undefined);
  });
}
function failOrRetry(msg) {
  if (!P || P.left) return;
  P.connecting = false;
  if (!P.ever) { // primo ingresso non riuscito: torno al modulo con la spiegazione
    $('#j-status').textContent = msg || 'Collegamento non riuscito. Riprova.';
    $('#j-go').disabled = false;
    try { P.peer.destroy(); } catch (e) { /* ignorato */ }
    P = null;
    return;
  }
  if (P.retryT) return;
  P.retries++;
  if (P.retries === 1 || P.retries % 5 === 0) toast('Connessione persa, mi ricollego…');
  P.retryT = setTimeout(connectPlayer, P.retries < 3 ? 800 : 2500);
}
/* Controllo del collegamento, volutamente delicato:
   - canale chiuso: mi ricollego;
   - canale aperto ma l'host tace (es. ha cambiato app per qualche secondo): non lo abbatto,
     chiedo solo di riallinearmi; lo considero morto solo dopo STALE_MS di silenzio. */
function connOpen() { return !!(P && P.conn && P.conn.open); }
function forceReconnect(reason) {
  if (!P || P.left || !P.ever) return;
  if (Date.now() - P.reconnectAt < 8000) return;
  P.reconnectAt = Date.now();
  P.connected = false;
  if (reason) toast(reason);
  const old = P.conn; P.conn = null;
  try { if (old) old.close(); } catch (e) { /* già chiusa */ }
  connectPlayer();
}
function askSync() { if (connOpen()) { try { P.conn.send({ t: 'pong', ph: P.ph, n: P.n }); } catch (e) { /* ignorato */ } } }
// la risposta viene rimandata finché chi ha creato la partita non conferma di averla ricevuta
function sendAnswer() {
  if (!P || !P.pend || !connOpen()) return;
  if (P.ph !== 'question' || P.n !== P.pend.n) { P.pend = null; return; }
  P.pend.t = Date.now();
  try { P.conn.send({ t: 'answer', n: P.pend.n, c: P.pend.c }); } catch (e) { /* riprovo al prossimo giro */ }
}
setInterval(() => {
  if (!P || !P.ever || P.left) return;
  const quiet = Date.now() - P.lastMsg;
  if (!connOpen()) { if (!P.retryT && !P.connecting && quiet > 3000) forceReconnect('Mi ricollego…'); return; }
  if (quiet > STALE_MS) { forceReconnect('Collegamento bloccato, mi ricollego…'); return; }
  if (quiet > 5000) askSync();
  if (P.pend && Date.now() - P.pend.t > 1500) sendAnswer();
  retrySignal(P.peer);
}, HB_MS);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !P || !P.ever || P.left) return;
  if (connOpen()) askSync(); else if (!P.connecting) forceReconnect('Mi ricollego…');
});
function leaveGame(silent) {
  if (!P) return;
  P.left = true;
  clearTimeout(P.retryT);
  try { if (connOpen()) P.conn.send({ t: 'leave' }); } catch (e) { /* ignorato */ }
  const peer = P.peer; P = null;
  setTimeout(() => { try { if (peer) peer.destroy(); } catch (e) { /* ignorato */ } }, 300);
  stopCountdown(); hideIntro();
  if (!silent) show('home');
}
$('#w-leave').addEventListener('click', () => { if (confirm('Uscire dalla partita?')) leaveGame(); });
function playerSend(msg) { if (connOpen()) { P.conn.send(msg); return true; } toast('Non sei collegato, riprova tra un attimo'); return false; }
setupChat('w-chat', (t) => playerSend({ t: 'chat', text: t }));

function onPlayerMsg(m) {
  if (!P || !m || typeof m !== 'object') return;
  P.lastMsg = Date.now();
  switch (m.t) {
    case 'hb': askSync(); break;
    case 'full':
      $('#j-status').textContent = 'La partita è al completo (' + MAX_PLAYERS + ' giocatori).';
      leaveGame(true); show('join'); $('#j-go').disabled = false;
      break;
    case 'welcome':
      P.id = m.id; P.name = m.name; P.team = m.team; P.teams = m.teams || [];
      $('#j-go').disabled = false;
      $('#w-hello').textContent = 'Ciao ' + P.name + '!';
      if (Array.isArray(m.chat)) { P.chat = m.chat.slice(-60).map(sanitizeMsg).filter(Boolean); renderChat('w-chat', P.chat, P.id, true); }
      renderTeamPick();
      if (m.ph === 'lobby') { P.ph = 'lobby'; P.n = -1; stopCountdown(); hideIntro(); show('wait'); }
      setTimeout(sendAnswer, 300); // se una risposta era rimasta in sospeso durante il ricollegamento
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
      Object.assign(P, { ph: 'lobby', n: -1, ready: false, counting: false, pend: null });
      renderReadyBtn(); stopCountdown(); hideIntro(); $('#g-score').textContent = '';
      $('#w-readyinfo').className = 'readyinfo';
      show('wait');
      break;
    case 'countdown': {
      const info = $('#w-readyinfo');
      if (m.s >= 0) { P.counting = true; info.textContent = 'Tutti pronti! Si parte tra ' + m.s + '…'; info.className = 'readyinfo go'; if (m.s <= 3) beep(); }
      else { P.counting = false; info.textContent = 'Partenza annullata: qualcuno non è più pronto'; info.className = 'readyinfo'; }
      break;
    }
    case 'chat': {
      const cm = sanitizeMsg(m.m); if (!cm) break;
      P.chat.push(cm); if (P.chat.length > 60) P.chat.shift();
      renderChat('w-chat', P.chat, P.id);
      if (cm.id !== P.id && onScreen('wait')) beep();
      break;
    }
    case 'start':
      Object.assign(P, { counting: false, ready: false });
      renderReadyBtn(); $('#w-readyinfo').className = 'readyinfo'; $('#g-score').textContent = '';
      break;
    case 'intro':
      Object.assign(P, { ph: 'intro', n: m.n, pend: null });
      showIntro(m.n, m.total, String(m.cat || ''));
      break;
    case 'q':
      if (!m.already && P.pend && P.pend.n !== m.n) P.pend = null;
      Object.assign(P, { ph: 'question', n: m.n });
      renderQuestion(m, m.text ? 'play' : 'pad', (c) => { if (P) { P.pend = { n: m.n, c, t: 0 }; sendAnswer(); } });
      show('game');
      break;
    case 'ack': if (P.pend && P.pend.n === m.n) P.pend = null; break;
    case 'reveal':
      Object.assign(P, { ph: 'reveal', n: m.n, pend: null });
      if (!onScreen('game') || !$('#intro').classList.contains('hidden') || !$('#g-opts').children.length) {
        renderQuestion({ n: m.n, total: m.total, cat: '', text: '', opts: null, left: 0, dur: 1 }, 'pad', () => {});
        show('game');
      }
      showReveal(m, P.id, false);
      break;
    case 'end': P.ph = 'end'; showEnd(m, P.id, '', false); break;
    case 'closed': toast('La partita è stata chiusa', 4000); leaveGame(); break;
    default: break;
  }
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

/* ================================================================ ALLENAMENTO (da solo, senza rete) */
let T = null;
function prepareTrain() {
  $('#t-name').value = store.get('sq_name', '');
  setSeg('t-level', store.get('sq_level', 'difficile'));
  renderCats($('#t-cats'), segValue('t-level'));
  showBest();
}
$('#t-level').addEventListener('change', () => renderCats($('#t-cats'), segValue('t-level')));
function showBest() {
  const rec = store.get('sq_train', {})[cleanName($('#t-name').value).toLowerCase()];
  $('#t-best').textContent = rec ? 'Il tuo record: ' + fmt(rec.best) + ' punti · ' + rec.games + ' allenamenti' : '';
}
$('#t-name').addEventListener('input', showBest);
$('#t-go').addEventListener('click', () => {
  const name = cleanName($('#t-name').value);
  if (!name) { toast('Scrivi il tuo nome'); return; }
  const cats = selectedCats($('#t-cats'));
  if (!cats.length) { toast('Scegli almeno un argomento'); return; }
  const level = segValue('t-level');
  store.set('sq_name', name); store.set('sq_cats', cats); store.set('sq_level', level);
  const used = store.get('sq_train_used', []);
  const pick = pickQuestions(+segValue('t-n'), cats, used, level);
  if (!pick.list.length) { toast('Nessuna domanda con questi argomenti e questo livello'); return; }
  store.set('sq_train_used', pick.reset ? pick.list.map((q) => q.id) : used.concat(pick.list.map((q) => q.id)));
  T = { name, qs: pick.list, qi: -1, score: 0, correct: 0, time: +segValue('t-time') * 1000, phase: 'intro', timer: null, start: 0 };
  document.body.classList.remove('tv');
  $('#g-score').textContent = '';
  keepAwake();
  trainNext();
});
function trainNext() {
  clearTimeout(T.timer);
  T.qi++;
  if (T.qi >= T.qs.length) { trainEnd(); return; }
  T.phase = 'intro';
  const q = T.qs[T.qi];
  showIntro(T.qi, T.qs.length, catLabel(q.cat));
  T.timer = setTimeout(() => trainBegin(q), INTRO_MS);
}
function trainBegin(q) {
  if (!T || T.phase !== 'intro') return;
  T.phase = 'q';
  T.start = performance.now();
  renderQuestion({ n: T.qi, total: T.qs.length, cat: catName(q.cat), text: q.text, opts: q.opts, left: T.time, dur: T.time }, 'play', trainAnswer);
  hostCtl.classList.add('hidden');
  $('#g-score').textContent = fmt(T.score) + ' pt';
  if (T.time) T.timer = setTimeout(() => trainAnswer(null), T.time + 200);
}
function trainAnswer(c) {
  if (!T || T.phase !== 'q') return;
  clearTimeout(T.timer);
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
  const all = store.get('sq_train', {});
  const k = T.name.toLowerCase();
  const rec = all[k] || { name: T.name, best: 0, games: 0, correct: 0, questions: 0 };
  const record = T.score > rec.best;
  Object.assign(rec, { name: T.name, best: Math.max(rec.best, T.score), games: rec.games + 1, correct: rec.correct + T.correct, questions: rec.questions + T.qs.length });
  all[k] = rec; store.set('sq_train', all);
  showEnd({ ranking: [{ id: 'me', name: T.name, score: T.score, correct: T.correct }], teams: null, total: T.qs.length }, 'me',
    (record ? 'Nuovo record personale! ' : 'Record: ' + fmt(rec.best) + ' pt. ') + T.correct + ' risposte esatte su ' + T.qs.length + '.', false);
  $('#g-pause').classList.remove('hidden');
  T = null;
}

/* ================================================================ CLASSIFICHE */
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
    d.append(document.createTextNode(new Date(m.date).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) + ' · ' + m.n + (m.n === 1 ? ' domanda · ' : ' domande · ') + m.people + (m.people === 1 ? ' giocatore · vince ' : ' giocatori · vince ')), el('b', null, m.winner));
    mbox.appendChild(d);
  });
}
function renderTrainTable() {
  const box = $('#r-train'); box.textContent = '';
  const recs = Object.values(store.get('sq_train', {})).sort((a, b) => b.best - a.best);
  if (!recs.length) { box.appendChild(el('p', 'empty', 'Nessun allenamento ancora.')); return; }
  box.appendChild(table(['Nome', 'Record', 'Allenamenti', '% esatte'], recs.map((r) => [r.name, fmt(r.best), String(r.games), pct(r.correct, r.questions)])));
}
$('#r-export').addEventListener('click', () => {
  const data = { app: 'sfidaquiz', v: 1, groups: groups(), train: store.get('sq_train', {}) };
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
        mine[name] = { players: g.players, matches: g.matches.slice(0, 30), used: Array.isArray(g.used) ? g.used.filter(Number.isInteger) : [], last: +g.last || Date.now() };
      }
    });
    saveGroups(mine);
    if (data.train && typeof data.train === 'object') store.set('sq_train', Object.assign(store.get('sq_train', {}), data.train));
    toast('Classifiche caricate');
    renderRanks();
  } catch (err) { toast('File non valido'); }
});
$('#r-delete').addEventListener('click', () => {
  const name = $('#r-group').value; if (!name) return;
  if (!confirm('Eliminare la classifica del gruppo "' + name + '"?')) return;
  const g = groups(); delete g[name]; saveGroups(g); renderRanks();
});

/* ================================================================ avvio */
(function init() {
  $('#qcount').textContent = ALL.length + ' domande in ' + Object.keys(CATEGORIE).length + ' categorie';
  const code = new URLSearchParams(location.search).get('p');
  if (code) {
    $('#j-code').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    go('join');
    history.replaceState(null, '', location.pathname + (SRV ? '?srv=' + SRV.host + ':' + SRV.port : ''));
  } else {
    show('home');
  }
  window.addEventListener('beforeunload', (e) => { if (H && H.phase !== 'lobby') { e.preventDefault(); e.returnValue = ''; } });
  // una versione precedente installava una cache offline: la rimuovo da chi l'aveva
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
    if (window.caches) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => {});
  }
})();
