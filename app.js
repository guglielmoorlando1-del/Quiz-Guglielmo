'use strict';
/* Quiz by Ebriel — quiz multigiocatore: il dispositivo che crea la partita fa da centrale,
   gli altri si collegano con un codice (WebRTC tramite PeerJS). Nessun account. */

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const PREFIX = 'sfidaquiz-v1-';
const TEAM_COLORS = ['#e8484d', '#2f7be5', '#f29b1f', '#2db36b'];
const TEAM_DEFAULT = ['Rossi', 'Blu', 'Arancioni', 'Verdi'];
const LETTERS = ['A', 'B', 'C', 'D'];
const hostCtl = document.getElementById('g-hostctl'); // pulsanti Avanti/Pausa (vengono spostati nel riquadro risultati)
const REVEAL_MS = 7000;
const INTRO_MS = 2000; // pausa tra una domanda e l'altra
const HB_MS = 2000;      // battito: l'host conferma lo stato a tutti ogni 2 secondi
const ABSENT_MS = 12000; // un giocatore che non risponde da 12 s non viene più aspettato
const STALE_MS = 30000;  // canale aperto ma muto da 30 s: lo considero morto e mi ricollego
/* solo per i test: ?srv=host:porta usa un server di collegamento diverso da quello pubblico */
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
  if (peer._lastRetry && Date.now() - peer._lastRetry < 4000) return;
  peer._lastRetry = Date.now();
  try { peer.reconnect(); } catch (e) { /* riproverò */ }
}

/* ---------- utilità ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* spazio pieno o privato */ } }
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
function baseUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

/* suoni brevi */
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
/* schermo sempre acceso durante la partita */
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { /* ignorato */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (H || P)) keepAwake(); });

/* ---------- domande ---------- */
// archivio completo: prima le facili (domande.js), poi le difficili (domande_difficili.js)
const ALL = DOMANDE.concat(typeof DOMANDE_DIFFICILI !== 'undefined' ? DOMANDE_DIFFICILI : []);
function levelOf(i) { return i < DOMANDE.length ? 'facile' : 'difficile'; }
function levelOk(i, level) { return !level || level === 'misto' || levelOf(i) === level; }
function catName(c) { return (CATEGORIE[c] && CATEGORIE[c].nome) || c; }
function buildQuestion(i) {
  const d = ALL[i];
  const opts = shuffle([d[2], d[3], d[4], d[5]]);
  return { id: i, cat: d[0], text: d[1], opts, correct: opts.indexOf(d[2]) };
}
function pickQuestions(n, cats, usedArr, level) {
  const used = new Set(usedArr || []);
  const pool = [];
  ALL.forEach((d, i) => { if (cats.includes(d[0]) && levelOk(i, level)) pool.push(i); });
  const fresh = shuffle(pool.filter((i) => !used.has(i)));
  let list = fresh.slice(0, n);
  let reset = false;
  if (list.length < n) {
    reset = true;
    const taken = new Set(list);
    list = list.concat(shuffle(pool.filter((i) => !taken.has(i))).slice(0, n - list.length));
  }
  return { list: list.map(buildQuestion), reset };
}
function points(ms, dur) {
  const f = Math.max(0, Math.min(1, 1 - ms / dur));
  return Math.round((500 + 500 * f) / 10) * 10;
}

/* ---------- controlli comuni ---------- */
function segValue(id) { const b = $('#' + id + ' button.on'); return b ? b.dataset.v : null; }
$$('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  seg.dispatchEvent(new Event('change'));
}));
function renderCats(box, level) {
  const before = box.children.length ? selectedCats(box) : null;
  box.textContent = '';
  const saved = before || store.get('sq_cats', null);
  Object.keys(CATEGORIE).forEach((c) => {
    let n = 0; ALL.forEach((d, i) => { if (d[0] === c && levelOk(i, level)) n++; });
    const b = el('button', !saved || saved.includes(c) ? 'on' : '', CATEGORIE[c].icona + ' ' + CATEGORIE[c].nome + ' (' + n + ')');
    b.dataset.v = c;
    b.addEventListener('click', () => b.classList.toggle('on'));
    box.appendChild(b);
  });
}
function selectedCats(box) { return $$('#' + box.id + ' button.on').map((b) => b.dataset.v); }

$$('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
function go(name) {
  if (name === 'create') prepareCreate();
  if (name === 'train') prepareTrain();
  if (name === 'ranks') renderRanks();
  if (name === 'join') { $('#j-name').value = store.get('sq_name', ''); $('#j-status').textContent = ''; }
  show(name);
}

/* ---------- gruppi e classifiche (salvati su questo dispositivo) ---------- */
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

/* ---------- chat della sala d'attesa (testo ed emoji) ---------- */
const EMOJI_ONLY = /^(\p{Extended_Pictographic}|️|‍|\s){1,8}$/u;
function cleanChat(t) { return String(t || '').replace(/\s+/g, ' ').trim().slice(0, 200); }
function sanitizeMsg(m) {
  if (!m || typeof m !== 'object') return null;
  const text = cleanChat(m.text);
  if (!text) return null;
  return { id: String(m.id || '').slice(0, 40), name: cleanName(m.name) || '?', ts: +m.ts || Date.now(), text };
}
function msgNode(m, myId) {
  const d = el('div', 'msg' + (m.id === myId ? ' me' : '') + (EMOJI_ONLY.test(m.text) ? ' emoji' : ''));
  d.appendChild(el('b', null, m.name));
  d.appendChild(document.createTextNode(m.text));
  return d;
}
// disegna solo i messaggi nuovi (ridisegna tutto solo se la lista è cambiata all'inizio)
function renderChat(rootId, list, myId, full) {
  const log = $('#' + rootId + ' .chatlog');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const head = list.length ? String(list[0].ts) + list[0].id : '';
  if (full || +(log.dataset.count || 0) > list.length || (log.dataset.first || '') !== head) { log.textContent = ''; log.dataset.count = '0'; }
  if (!list.length) { log.textContent = ''; log.appendChild(el('p', 'empty', 'Nessun messaggio. Rompi il ghiaccio!')); log.dataset.count = '0'; log.dataset.first = ''; return; }
  const empty = log.querySelector('.empty'); if (empty) empty.remove();
  for (let i = +(log.dataset.count || 0); i < list.length; i++) log.appendChild(msgNode(list[i], myId));
  log.dataset.count = String(list.length); log.dataset.first = head;
  if (atBottom || list[list.length - 1].id === myId) log.scrollTop = log.scrollHeight;
}
function setupChat(rootId, send) {
  const root = $('#' + rootId);
  const form = root.querySelector('.chatin'); const inp = form.querySelector('input');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = cleanChat(inp.value);
    if (!t) return;
    send(t); inp.value = '';
  });
  root.querySelectorAll('.quick button').forEach((b) => b.addEventListener('click', () => send(b.textContent)));
}

/* =====================================================================
   CREA PARTITA (host)
   ===================================================================== */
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
$('#t-level').addEventListener('change', () => renderCats($('#t-cats'), segValue('t-level')));
function setSeg(id, v) { $$('#' + id + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }
function renderTeamNames() {
  const n = +segValue('c-nteams'); const box = $('#c-teamnames');
  const old = $$('#c-teamnames input').map((i) => i.value);
  box.textContent = '';
  for (let i = 0; i < n; i++) {
    const r = el('div', 'teamname'); const dot = el('span', 'dot'); dot.style.background = TEAM_COLORS[i];
    const inp = el('input'); inp.maxLength = 16; inp.value = old[i] || TEAM_DEFAULT[i];
    r.append(dot, inp); box.appendChild(r);
  }
}
function updateScreenHint() {
  const tv = segValue('c-screen') === 'tv';
  $('#c-hostname').classList.toggle('hidden', tv);
  $('#c-tvopts').classList.toggle('hidden', !tv);
  $('#c-screenhint').textContent = tv
    ? 'Le domande si vedono qui in grande; sui telefoni restano solo i 4 pulsanti.'
    : 'Le domande si vedono su ogni telefono. Tu giochi da qui.';
}
$('#c-open').addEventListener('click', () => {
  let group = $('#c-group').value;
  if (group === '__new') group = cleanName($('#c-newgroup').value);
  if (!group) { toast('Dai un nome al gruppo'); return; }
  const cats = selectedCats($('#c-cats'));
  if (!cats.length) { toast('Scegli almeno un argomento'); return; }
  store.set('sq_cats', cats);
  const level = segValue('c-level'); store.set('sq_level', level);
  const tv = segValue('c-screen') === 'tv';
  const hostName = cleanName($('#c-hostname').value);
  if (!tv && !hostName) { toast('Scrivi il tuo nome'); return; }
  if (hostName) store.set('sq_name', hostName);
  const teams = segValue('c-mode') === 'teams'
    ? $$('#c-teamnames input').map((inp, i) => ({ name: cleanName(inp.value) || TEAM_DEFAULT[i], color: TEAM_COLORS[i] }))
    : [];
  const g = groups(); if (!g[group]) { g[group] = { players: {}, matches: [], used: [] }; } g[group].last = Date.now(); saveGroups(g);
  openRoom({
    group, cats, teams, level, n: +segValue('c-n'), time: +segValue('c-time'),
    tv, showText: !tv || $('#c-textphones').checked, hostName
  });
});

let H = null; // stato dell'host

function openRoom(settings) {
  H = { settings, players: new Map(), phase: 'lobby', code: null, peer: null, qs: [], qi: -1, answers: {}, qStart: 0, timer: null, autoT: null, paused: false, reset: false, lastReveal: null, lastEnd: null, chat: [], readyT: null, readyLeft: 0 };
  document.body.classList.toggle('tv', settings.tv);
  $('#l-chat .chatin').classList.toggle('hidden', settings.tv);
  renderChat('l-chat', H.chat, 'host', true);
  if (!settings.tv) {
    H.players.set('host', newPlayer('host', settings.hostName, null, true));
  }
  $('#l-site').textContent = baseUrl().replace(/^https?:\/\//, '');
  $('#l-code').textContent = '····';
  $('#l-qr').textContent = '';
  $('#l-teamhint').textContent = settings.teams.length ? 'Tocca un nome per cambiargli squadra.' : '';
  show('lobby');
  renderLobby();
  startPeer();
  keepAwake();
  H.hb = setInterval(hostBeat, HB_MS);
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
  if (p) { const now = Date.now(); if (p.lastChat && now - p.lastChat < 700) return; p.lastChat = now; }
  pushChat({ id: fromId, name: p ? p.name : 'Schermo', text: t, ts: Date.now() });
}
setupChat('l-chat', (t) => hostChat('host', t));
function newPlayer(id, name, conn, isHost) {
  const p = { id, name, conn, connected: true, isHost: !!isHost, score: 0, correct: 0, team: null, ready: false, lastSeen: Date.now(), lastSync: 0 };
  p.team = H.settings.teams.length ? smallestTeam() : null;
  return p;
}
function smallestTeam() {
  const cnt = H.settings.teams.map(() => 0);
  H.players.forEach((p) => { if (p.team !== null && p.team < cnt.length) cnt[p.team]++; });
  return cnt.indexOf(Math.min(...cnt));
}
function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c = '';
  for (let i = 0; i < 4; i++) c += A[Math.floor(Math.random() * A.length)];
  return c;
}
function startPeer() {
  if (typeof Peer === 'undefined') { $('#l-status').textContent = 'Libreria di collegamento non caricata: controlla la connessione.'; return; }
  H.code = newCode();
  const peer = new Peer(PREFIX + H.code, peerOpts());
  H.peer = peer;
  peer.on('open', () => {
    $('#l-code').textContent = H.code;
    $('#l-status').textContent = 'Pronto. Aspetto i giocatori…';
    const url = baseUrl() + '?p=' + H.code;
    try {
      const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
      $('#l-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch (e) { /* QR facoltativo */ }
  });
  peer.on('connection', setupHostConn);
  peer.on('disconnected', () => { setTimeout(() => { if (H && H.peer === peer) retrySignal(peer); }, 1500); });
  peer.on('error', (err) => {
    if (!H || H.peer !== peer) return;
    if (err.type === 'unavailable-id' && H.phase === 'lobby' && !peer.open) { peer.destroy(); startPeer(); return; }
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
      $('#l-status').textContent = 'Collegamento al servizio instabile: chi è già dentro continua a giocare. Riprovo…';
      setTimeout(() => { if (H && H.peer === peer) retrySignal(peer); }, 2000);
    }
  });
  peer.on('open', () => { if (H && H.peer === peer && H.code) $('#l-status').textContent = 'Pronto. Aspetto i giocatori…'; });
}
function setupHostConn(conn) {
  conn.on('data', (msg) => { try { onHostMsg(conn, msg); } catch (e) { console.warn(e); } });
  conn.on('close', () => {
    if (!H) return;
    H.players.forEach((p) => { if (p.conn === conn) { p.connected = false; } });
    afterPlayersChange();
  });
}
function isLive(p) { return p.isHost || (p.connected && Date.now() - p.lastSeen < ABSENT_MS); }
function livePlayers() { return Array.from(H.players.values()).filter(isLive); }
function sendTo(p, msg) { if (p.conn && p.conn.open) { try { p.conn.send(msg); } catch (e) { /* ignorato */ } } }
function broadcast(msg) { H.players.forEach((p) => { if (!p.isHost) sendTo(p, msg); }); }
function playersPublic() {
  return Array.from(H.players.values()).map((p) => ({ id: p.id, name: p.name, team: p.team, on: isLive(p), score: p.score, ready: p.ready }));
}
function lobbyMsg() { return { t: 'lobby', players: playersPublic(), teams: H.settings.teams, phase: H.phase }; }

function sendState(p) {
  if (!H || p.isHost) return;
  if (H.phase === 'lobby') { sendTo(p, { t: 'tolobby' }); sendTo(p, lobbyMsg()); }
  else if (H.phase === 'intro') { const q = H.qs[H.qi]; sendTo(p, { t: 'intro', n: H.qi, total: H.qs.length, cat: catLabel(q.cat) }); }
  else if (H.phase === 'question') sendTo(p, questionMsg(!!H.answers[p.id]));
  else if (H.phase === 'reveal' && H.lastReveal) sendTo(p, H.lastReveal);
  else if (H.phase === 'end' && H.lastEnd) sendTo(p, H.lastEnd);
}
function hostBeat() {
  if (!H) return;
  retrySignal(H.peer);
  broadcast({ t: 'hb', ph: H.phase, n: H.qi });
  // chi non risponde da troppo tempo viene considerato assente (così non si aspetta lui)
  let changed = false;
  H.players.forEach((p) => { const l = isLive(p); if (l !== p.wasLive) { p.wasLive = l; changed = true; } });
  if (changed) afterPlayersChange();
}
function onHostMsg(conn, msg) {
  if (!H || !msg || typeof msg !== 'object') return;
  if (msg.t === 'join') {
    const id = String(msg.id || '').slice(0, 40) || randId();
    let name = cleanName(msg.name) || 'Giocatore';
    let p = H.players.get(id);
    const isNew = !p;
    if (p) {
      if (p.conn && p.conn !== conn) { try { p.conn.close(); } catch (e) { /* già chiusa */ } }
      p.conn = conn; p.connected = true; p.lastSeen = Date.now();
    } else {
      const taken = new Set(Array.from(H.players.values()).map((x) => x.name.toLowerCase()));
      if (taken.has(name.toLowerCase())) { let k = 2; while (taken.has((name + ' ' + k).toLowerCase())) k++; name = (name + ' ' + k).slice(0, 18); }
      p = newPlayer(id, name, conn, false);
      if (H.settings.teams.length && Number.isInteger(msg.team) && msg.team >= 0 && msg.team < H.settings.teams.length) p.team = msg.team;
      H.players.set(id, p);
    }
    p.wasLive = true;
    sendTo(p, { t: 'welcome', id: p.id, name: p.name, team: p.team, teams: H.settings.teams, showText: H.settings.showText, n: H.settings.n, chat: H.chat, ph: H.phase });
    // chi rientra a partita in corso riceve subito lo stato attuale (pausa, domanda, risultati o fine)
    if (H.phase !== 'lobby') sendState(p);
    afterPlayersChange();
    if (H.phase === 'lobby' && isNew) toast(p.name + ' è entrato');
    return;
  }
  const p = Array.from(H.players.values()).find((x) => x.conn === conn);
  if (!p) return;
  p.lastSeen = Date.now();
  if (!p.connected) { p.connected = true; afterPlayersChange(); }
  if (msg.t === 'pong') {
    // il telefono dice in che fase si trova: se è rimasto indietro lo riallineo
    const behind = msg.ph !== H.phase || (H.phase !== 'lobby' && msg.n !== H.qi);
    if (behind && Date.now() - p.lastSync > 1500) { p.lastSync = Date.now(); sendState(p); }
    return;
  }
  if (msg.t === 'team' && H.phase === 'lobby' && Number.isInteger(msg.team) && msg.team >= 0 && msg.team < H.settings.teams.length) {
    p.team = msg.team; afterPlayersChange();
  } else if (msg.t === 'answer') {
    registerAnswer(p.id, msg.n, msg.c);
  } else if (msg.t === 'chat') {
    hostChat(p.id, msg.text);
  } else if (msg.t === 'ready' && H.phase === 'lobby') {
    p.ready = !!msg.v; afterPlayersChange();
  } else if (msg.t === 'leave') {
    if (H.phase === 'lobby') H.players.delete(p.id); else p.connected = false;
    afterPlayersChange();
  }
}
function afterPlayersChange() {
  if (!H) return;
  if (H.phase === 'lobby') { renderLobby(); broadcast(lobbyMsg()); checkAllReady(); }
  else if (H.phase === 'question') { renderAnswered(); checkAllAnswered(); }
}

function checkAllReady() {
  if (!H || H.phase !== 'lobby') return;
  const act = livePlayers();
  const ok = act.length >= (H.settings.tv ? 1 : 2) && act.every((p) => p.ready);
  if (ok && !H.readyT) {
    H.readyLeft = 5;
    const tick = () => {
      if (!H || H.phase !== 'lobby') return;
      if (H.readyLeft <= 0) { H.readyT = null; startGame(); return; }
      H.readyT = H.readyT || true;
      broadcast({ t: 'countdown', s: H.readyLeft });
      renderReadyInfo();
      H.readyLeft--;
      H.readyT = setTimeout(tick, 1000);
    };
    tick();
  } else if (!ok && H.readyT) {
    clearTimeout(H.readyT); H.readyT = null; H.readyLeft = 0;
    broadcast({ t: 'countdown', s: -1 });
    renderReadyInfo();
  }
}
function renderReadyInfo() {
  const act = livePlayers();
  const r = act.filter((p) => p.ready).length;
  const info = $('#l-ready');
  if (H.readyT) { info.textContent = 'Tutti pronti! Si parte tra ' + H.readyLeft + '…'; info.className = 'readyinfo go'; }
  else { info.textContent = act.length ? r + ' su ' + act.length + ' pronti' : ''; info.className = 'readyinfo'; }
  const me = H.players.get('host');
  const btn = $('#l-me-ready');
  btn.classList.toggle('hidden', !me);
  if (me) { btn.classList.toggle('on', me.ready); btn.textContent = me.ready ? 'Pronto ✓ (tocca per annullare)' : 'Sono pronto'; }
}
$('#l-me-ready').addEventListener('click', () => {
  const me = H && H.players.get('host'); if (!me || H.phase !== 'lobby') return;
  me.ready = !me.ready; afterPlayersChange();
});
function renderLobby() {
  const list = $('#l-list'); list.textContent = '';
  const ps = Array.from(H.players.values());
  ps.forEach((p) => {
    const c = el('button', 'pchip' + (isLive(p) ? '' : ' off'));
    if (p.team !== null) { const d = el('span', 'dot'); d.style.background = H.settings.teams[p.team].color; c.appendChild(d); }
    c.appendChild(el('span', null, p.name + (p.isHost ? ' (tu)' : '')));
    if (p.ready) c.appendChild(el('span', 'ok', '✓'));
    if (H.settings.teams.length) c.addEventListener('click', () => { p.team = (p.team + 1) % H.settings.teams.length; afterPlayersChange(); });
    list.appendChild(c);
  });
  const active = ps.filter(isLive).length;
  $('#l-count').textContent = active;
  $('#l-start').disabled = active < 1 || (H.settings.tv && active < 1);
  renderReadyInfo();
}
$('#l-start').addEventListener('click', startGame);
$('#l-share').addEventListener('click', async () => {
  const url = baseUrl() + '?p=' + H.code;
  const text = 'Entra nella mia partita di Quiz by Ebriel! Codice ' + H.code;
  try {
    if (navigator.share) { await navigator.share({ title: 'Quiz by Ebriel', text, url }); return; }
  } catch (e) { /* annullato */ }
  try { await navigator.clipboard.writeText(text + ' ' + url); toast('Link copiato'); } catch (e) { toast(url, 6000); }
});
$('#l-full').addEventListener('click', () => { const d = document.documentElement; if (d.requestFullscreen) d.requestFullscreen().catch(() => {}); });
$('#l-close').addEventListener('click', () => { if (confirm('Chiudere la sala? I giocatori verranno scollegati.')) closeRoom(); });
function closeRoom() {
  if (!H) return;
  try { broadcast({ t: 'closed' }); } catch (e) { /* ignorato */ }
  clearInterval(H.timer); clearInterval(H.hb); clearTimeout(H.autoT); clearTimeout(H.introT); clearTimeout(H.readyT); hideIntro();
  const peer = H.peer; H = null;
  setTimeout(() => { try { peer && peer.destroy(); } catch (e) { /* ignorato */ } }, 300);
  document.body.classList.remove('tv');
  show('home');
}

function startGame() {
  const g = groups()[H.settings.group] || { used: [] };
  const pick = pickQuestions(H.settings.n, H.settings.cats, g.used, H.settings.level);
  if (!pick.list.length) { toast('Nessuna domanda con questi argomenti e questo livello'); return; }
  H.qs = pick.list; H.reset = pick.reset; H.qi = -1;
  if (H.readyT) { clearTimeout(H.readyT); H.readyT = null; }
  H.players.forEach((p) => { p.score = 0; p.correct = 0; p.ready = false; });
  H.paused = false; $('#g-pause').textContent = 'Pausa';
  broadcast({ t: 'start' });
  nextQuestion();
}
function questionMsg(already) {
  const q = H.qs[H.qi];
  const left = Math.max(0, H.dur - (Date.now() - H.qStart));
  return { t: 'q', n: H.qi, total: H.qs.length, cat: catName(q.cat), text: H.settings.showText ? q.text : null, opts: H.settings.showText ? q.opts : null, dur: H.dur, left, already: !!already };
}
function nextQuestion() {
  clearTimeout(H.autoT);
  H.qi++;
  if (H.qi >= H.qs.length) { endGame(); return; }
  H.phase = 'intro'; H.answers = {};
  const qi = H.qs[H.qi];
  broadcast({ t: 'intro', n: H.qi, total: H.qs.length, cat: catLabel(qi.cat) });
  hostCtl.classList.add('hidden');
  showIntro(H.qi, H.qs.length, catLabel(qi.cat));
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
  show('game');
}
function registerAnswer(id, n, c) {
  if (!H || H.phase !== 'question' || n !== H.qi) return;
  if (H.answers[id]) { const pp = H.players.get(id); if (pp && !pp.isHost) sendTo(pp, { t: 'ack', n }); return; }
  if (!Number.isInteger(c) || c < 0 || c > 3) return;
  const ms = Date.now() - H.qStart;
  if (ms > H.dur + 800) return;
  H.answers[id] = { c, ms };
  const p = H.players.get(id);
  if (p && !p.isHost) sendTo(p, { t: 'ack', n });
  renderAnswered();
  broadcast({ t: 'answered', ids: Object.keys(H.answers), count: activeIds().length });
  checkAllAnswered();
}
function activeIds() { return livePlayers().map((p) => p.id); }
function checkAllAnswered() {
  const act = activeIds();
  if (act.length && act.every((id) => H.answers[id])) setTimeout(() => { if (H && H.phase === 'question') reveal(); }, 600);
}
function renderAnswered() {
  const box = $('#g-answered'); box.textContent = '';
  if (!H) return;
  H.players.forEach((p) => {
    if (!isLive(p)) return;
    box.appendChild(el('span', H.answers[p.id] ? 'done' : '', p.name));
  });
}
function teamScores() {
  return H.settings.teams.map((t, i) => {
    const mem = Array.from(H.players.values()).filter((p) => p.team === i);
    const tot = mem.reduce((s, p) => s + p.score, 0);
    return { idx: i, name: t.name, color: t.color, avg: mem.length ? tot / mem.length : 0, members: mem.length };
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
  const msg = { t: 'reveal', n: H.qi, total: H.qs.length, correct: q.correct, correctText: q.opts[q.correct], results, ranking: ranking(), teams: H.settings.teams.length ? teamScores() : null, last: H.qi === H.qs.length - 1 };
  H.lastReveal = msg;
  broadcast(msg);
  showReveal(msg, H.settings.tv ? null : 'host', true);
  hostCtl.classList.remove('hidden');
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
  showEnd(msg, H.settings.tv ? null : 'host', saved);
  $('#e-again').classList.remove('hidden');
}
function saveMatch(rank, teams) {
  const all = groups(); const name = H.settings.group;
  const g = all[name] || (all[name] = { players: {}, matches: [], used: [] });
  const ids = H.qs.map((q) => q.id);
  g.used = H.reset ? ids : (g.used || []).concat(ids);
  const top = rank.length ? rank[0].score : 0;
  let winners;
  if (teams && teams.length) {
    const best = teams[0].avg;
    const winTeams = teams.filter((t) => t.avg === best && t.members > 0).map((t) => t.idx);
    winners = new Set(rank.filter((r) => winTeams.includes(r.team)).map((r) => r.id));
  } else {
    winners = new Set(rank.filter((r) => r.score === top && top > 0).map((r) => r.id));
  }
  rank.forEach((r) => {
    const k = r.name.toLowerCase();
    const rec = g.players[k] || { name: r.name, games: 0, wins: 0, correct: 0, questions: 0, points: 0 };
    rec.name = r.name; rec.games++; rec.correct += r.correct; rec.questions += H.qs.length; rec.points += r.score;
    if (winners.has(r.id)) rec.wins++;
    g.players[k] = rec;
  });
  const label = teams && teams.length ? 'Squadra ' + teams[0].name : rank.filter((r) => winners.has(r.id)).map((r) => r.name).join(', ');
  g.matches.unshift({ date: Date.now(), n: H.qs.length, winner: label || '—', mode: teams && teams.length ? 'squadre' : 'tutti', people: rank.length, top: rank.slice(0, 3).map((r) => ({ name: r.name, score: r.score })) });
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
  broadcast(lobbyMsg());
  renderLobby();
  show('lobby');
});
$('#e-home').addEventListener('click', () => {
  hideIntro();
  if (H) { if (confirm('Chiudere la sala?')) closeRoom(); return; }
  if (P) leaveGame();
  T = null; document.body.classList.remove('tv'); show('home');
});

/* =====================================================================
   VISTA DI GIOCO (comune a host, giocatore e allenamento)
   ===================================================================== */
let introT = null;
function showIntro(n, total, cat) {
  stopCountdown();
  $('#g-reveal').classList.add('hidden');
  const nEl = $('#in-n'); nEl.textContent = String(n + 1);
  const small = el('small', null, ' / ' + total); nEl.appendChild(small);
  $('#in-cat').textContent = cat || '';
  const bar = $('#in-bar'); bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = '';
  bar.style.animationDuration = INTRO_MS + 'ms';
  const box = $('#intro'); box.classList.remove('hidden');
  ['#in-n', '#in-cat'].forEach((x) => { const e = $(x); e.style.animation = 'none'; void e.offsetWidth; e.style.animation = ''; });
  clearTimeout(introT); introT = setTimeout(hideIntro, INTRO_MS + 1500);
  show('game');
}
function hideIntro() { clearTimeout(introT); $('#intro').classList.add('hidden'); }
function catLabel(c) { return ((CATEGORIE[c] && CATEGORIE[c].icona) ? CATEGORIE[c].icona + ' ' : '') + catName(c); }

let countdown = null;
function renderQuestion(q, mode, onPick) {
  hideIntro();
  // mode: 'tv' (solo schermo), 'play' (testo + pulsanti), 'pad' (solo pulsanti A-D)
  $('#g-reveal').classList.add('hidden');
  $('#g-feedback').textContent = ''; $('#g-feedback').className = 'feedback';
  $('#g-num').textContent = 'Domanda ' + (q.n + 1) + '/' + q.total;
  $('#g-cat').textContent = q.cat || '';
  const pad = mode === 'pad';
  $('#g-q').textContent = pad ? '' : q.text;
  $('#g-q').classList.toggle('hidden', pad);
  $('#g-tvnote').classList.toggle('hidden', !pad);
  const box = $('#g-opts'); box.textContent = ''; box.classList.toggle('pad', pad);
  ['#g-q', '#g-opts'].forEach((s) => { const e = $(s); e.classList.remove('enter'); void e.offsetWidth; e.classList.add('enter'); });
  for (let i = 0; i < 4; i++) {
    const b = el('button', 'opt k' + i);
    b.appendChild(el('span', 'k', LETTERS[i]));
    b.appendChild(el('span', 't', q.opts ? q.opts[i] : ''));
    if (mode === 'tv') b.disabled = true;
    else b.addEventListener('click', () => {
      if (box.dataset.locked) return;
      box.dataset.locked = '1';
      $$('#g-opts .opt').forEach((o, j) => { o.classList.toggle('picked', j === i); o.classList.toggle('dim', j !== i); });
      $('#g-feedback').textContent = 'Risposta data!';
      onPick(i);
    });
    box.appendChild(b);
  }
  delete box.dataset.locked;
  if (q.already) { box.dataset.locked = '1'; $('#g-feedback').textContent = 'Risposta data!'; }
  $('#g-answered').classList.toggle('hidden', mode !== 'tv' && !H);
  startCountdown(q.left, q.dur);
}
function startCountdown(left, dur) {
  cancelAnimationFrame(countdown);
  const bar = $('#g-bar'); const secs = $('#g-secs');
  if (!dur) { bar.style.transform = 'scaleX(1)'; secs.textContent = ''; $('.timer').classList.add('hidden'); return; }
  $('.timer').classList.remove('hidden');
  const end = performance.now() + left;
  let lastS = -1;
  const step = () => {
    const rem = Math.max(0, end - performance.now());
    bar.style.transform = 'scaleX(' + (rem / dur) + ')';
    const s = Math.ceil(rem / 1000);
    if (s !== lastS) { secs.textContent = s; lastS = s; $('.timer').classList.toggle('warn', s <= 5 && rem > 0); }
    if (rem > 0) countdown = requestAnimationFrame(step);
  };
  step();
}
function stopCountdown() { cancelAnimationFrame(countdown); $('.timer').classList.remove('warn'); }
function confetti() {
  const box = el('div', 'confetti');
  const colors = ['#e8484d', '#2f7be5', '#f29b1f', '#2db36b', '#ffc93c', '#ffffff'];
  for (let i = 0; i < 90; i++) {
    const c = el('i');
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDuration = (2.2 + Math.random() * 2.2) + 's';
    c.style.animationDelay = (Math.random() * 0.8) + 's';
    c.style.transform = 'rotate(' + Math.random() * 360 + 'deg)';
    box.appendChild(c);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 5500);
}

function showReveal(msg, myId, isHost) {
  stopCountdown();
  const opts = $$('#g-opts .opt');
  const mine = myId && msg.results[myId];
  opts.forEach((o, i) => {
    o.classList.remove('dim', 'picked');
    o.classList.toggle('right', i === msg.correct);
    o.classList.toggle('wrong', i !== msg.correct);
    if (mine && mine.c === i && i !== msg.correct) o.classList.add('picked');
  });
  const fb = $('#g-feedback');
  if (mine) {
    if (mine.ok) { fb.textContent = 'Esatto! +' + fmt(mine.pts); fb.className = 'feedback ok'; beep('ok'); }
    else { fb.textContent = mine.c === null ? 'Tempo scaduto' : 'Sbagliato'; fb.className = 'feedback ko'; beep('ko'); }
  } else { fb.textContent = 'Risposta esatta: ' + LETTERS[msg.correct]; fb.className = 'feedback'; }

  const box = $('#g-reveal'); box.textContent = '';
  if (mine) box.appendChild(el('div', 'feedback big-fb ' + (mine.ok ? 'ok' : 'ko'), fb.textContent));
  box.appendChild(el('h3', null, 'Esatta: ' + LETTERS[msg.correct] + ' – ' + msg.correctText));
  if (msg.teams) {
    const tw = el('div', 'teamres');
    msg.teams.forEach((t) => {
      const r = el('div', 'tres'); r.style.background = t.color;
      r.append(el('span', null, t.name), el('span', null, fmt(t.avg) + ' pt medi'));
      tw.appendChild(r);
    });
    box.appendChild(tw);
    box.appendChild(el('div', 'sub'));
  }
  const list = el('div', 'rlist');
  const limit = document.body.classList.contains('tv') ? 12 : 8;
  let rows = msg.ranking;
  const myPos = myId ? rows.findIndex((r) => r.id === myId) : -1;
  rows.slice(0, limit).forEach((r, i) => list.appendChild(rankRow(r, i, msg, myId)));
  if (myPos >= limit) list.appendChild(rankRow(rows[myPos], myPos, msg, myId));
  box.appendChild(list);
  if (isHost) box.appendChild(hostCtl);
  hostCtl.classList.toggle('hidden', !isHost);
  box.classList.remove('hidden');
}
function rankRow(r, i, msg, myId) {
  const row = el('div', 'rrow' + (r.id === myId ? ' me' : ''));
  row.appendChild(el('span', 'pos', String(i + 1)));
  const nm = el('span');
  if (msg.teams && r.team !== null && r.team !== undefined && TEAM_COLORS[r.team]) { const d = el('span', 'tdot'); d.style.background = TEAM_COLORS[r.team]; nm.appendChild(d); }
  nm.appendChild(document.createTextNode(r.name));
  row.appendChild(nm);
  const res = msg.results && msg.results[r.id];
  row.appendChild(el('span', 'delta' + (res && res.pts ? '' : ' zero'), res ? (res.pts ? '+' + fmt(res.pts) : '0') : ''));
  row.appendChild(el('span', 'pts', fmt(r.score)));
  return row;
}
function showEnd(msg, myId, savedText) {
  stopCountdown();
  const pod = $('#e-podium'); pod.textContent = '';
  const r = msg.ranking;
  [1, 0, 2].forEach((i) => {
    if (!r[i]) return;
    const d = el('div', 'pod p' + (i + 1));
    d.append(el('div', 'nm', r[i].name), el('div', 'blk', String(i + 1)), el('div', 'sc', fmt(r[i].score) + ' pt'));
    pod.appendChild(d);
  });
  const tbox = $('#e-teams'); tbox.textContent = '';
  if (msg.teams) {
    msg.teams.forEach((t, i) => {
      const row = el('div', 'tres'); row.style.background = t.color;
      row.append(el('span', null, (i === 0 ? '🏆 ' : '') + t.name), el('span', null, fmt(t.avg) + ' pt medi'));
      tbox.appendChild(row);
    });
  }
  const list = $('#e-list'); list.textContent = '';
  r.forEach((x, i) => {
    const row = el('div', 'rrow' + (x.id === myId ? ' me' : ''));
    row.append(el('span', 'pos', String(i + 1)), el('span', null, x.name), el('span', 'delta zero', x.correct + '/' + msg.total), el('span', 'pts', fmt(x.score)));
    list.appendChild(row);
  });
  $('#e-saved').textContent = savedText || '';
  $('#e-again').classList.add('hidden');
  if (myId && r.length && r[0].id === myId) beep('ok');
  show('end');
  confetti();
}

/* =====================================================================
   GIOCATORE
   ===================================================================== */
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
  if (typeof Peer === 'undefined') { $('#j-status').textContent = 'Connessione assente: riprova.'; return; }
  if (P) leaveGame(true);
  P = { code, name, id: myPid(), peer: null, conn: null, team: null, teams: [], showText: true, connected: false, ever: false, retries: 0, left: false, cur: null, chat: [], ready: false, counting: false, ph: 'lobby', n: -1, lastMsg: Date.now() };
  renderChat('w-chat', P.chat, P.id, true);
  renderReadyBtn(); $('#w-readyinfo').className = 'readyinfo'; $('#w-readyinfo').textContent = 'Quando tutti sono pronti, la partita parte da sola.';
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
  P.stage = 'server';
  const timeout = setTimeout(() => {
    if (!P || P.peer !== peer || P.connected) return;
    failOrRetry(P.stage === 'server'
      ? 'Non riesco a raggiungere il servizio di collegamento: prova a cambiare rete (Wi-Fi/dati) o a disattivare VPN e blocchi.'
      : 'Partita trovata, ma il collegamento con chi l\'ha creata non riesce: prova a passare tutti sullo stesso Wi-Fi.');
  }, 25000);
  peer.on('open', () => {
    P.stage = 'host';
    if (!P.ever) $('#j-status').textContent = 'Partita trovata, mi collego…';
    const conn = peer.connect(PREFIX + P.code, { reliable: true, serialization: 'json' });
    P.conn = conn;
    conn.on('open', () => {
      clearTimeout(timeout);
      P.connected = true; P.connecting = false; P.ever = true; P.retries = 0; P.lastMsg = Date.now();
      conn.send({ t: 'join', id: P.id, name: P.name, team: P.team });
    });
    conn.on('data', (m) => { try { onPlayerMsg(m); } catch (e) { console.warn(e); } });
    conn.on('close', () => { if (P && P.conn === conn) { P.connected = false; if (!P.left) failOrRetry(); } });
  });
  // il collegamento col servizio di presentazione cade spesso sulle reti mobili:
  // non serve per giocare, quindi lo ripristino in silenzio senza toccare il collegamento diretto
  peer.on('disconnected', () => {
    setTimeout(() => { if (P && P.peer === peer && !P.left) retrySignal(peer); }, 1000);
  });
  peer.on('error', (err) => {
    if (!P || P.peer !== peer) return;
    if (connOpen() && P.conn.peer === PREFIX + P.code) return; // il gioco funziona: ignoro
    clearTimeout(timeout);
    if (err.type === 'peer-unavailable' && !P.ever) {
      $('#j-status').textContent = 'Partita non trovata: controlla il codice e che il telefono di chi l\'ha creata abbia lo schermo acceso con la sala aperta.';
      $('#j-go').disabled = false;
      try { peer.destroy(); } catch (e) { /* ignorato */ }
      P = null;
      return;
    }
    failOrRetry();
  });
}
function failOrRetry(msg) {
  if (!P || P.left) return;
  P.connecting = false;
  if (!P.ever) {
    $('#j-status').textContent = msg || 'Collegamento non riuscito. Riprova.';
    $('#j-go').disabled = false;
    try { P.peer.destroy(); } catch (e) { /* ignorato */ }
    P = null;
    return;
  }
  if (P.retries++ < 40) {
    toast('Connessione persa, mi ricollego…');
    clearTimeout(P.retryT);
    P.retryT = setTimeout(connectPlayer, P.retries < 3 ? 800 : 2000);
  } else {
    toast('Impossibile ricollegarsi alla partita', 5000);
  }
}
/* Controllo del collegamento, volutamente delicato:
   - se il canale è chiuso, mi ricollego;
   - se è aperto ma l'host tace (es. ha cambiato app per qualche secondo) NON lo abbatto:
     gli chiedo solo di riallinearmi; lo considero morto solo dopo 30 secondi di silenzio. */
function forceReconnect(reason) {
  if (!P || P.left || !P.ever) return;
  if (P.reconnectAt && Date.now() - P.reconnectAt < 8000) return;
  P.reconnectAt = Date.now();
  P.connected = false;
  if (reason) toast(reason);
  const old = P.conn;
  P.conn = null;
  try { if (old) old.close(); } catch (e) { /* già chiusa */ }
  connectPlayer();
}
function connOpen() { return !!(P && P.conn && P.conn.open); }
// la risposta viene rimandata finché chi ha creato la partita non conferma di averla ricevuta
function sendAnswer() {
  if (!P || !P.pend || !connOpen()) return;
  if (P.ph !== 'question' || P.n !== P.pend.n) { P.pend = null; return; }
  P.pend.t = Date.now();
  try { P.conn.send({ t: 'answer', n: P.pend.n, c: P.pend.c }); } catch (e) { /* riprovo al prossimo giro */ }
}
function askSync() { if (connOpen()) { try { P.conn.send({ t: 'pong', ph: P.ph, n: P.n }); } catch (e) { /* ignorato */ } } }
setInterval(() => {
  if (!P || !P.ever || P.left) return;
  const quiet = Date.now() - P.lastMsg;
  if (!connOpen()) { if (!P.retryT && !P.connecting && quiet > 3000) forceReconnect('Mi ricollego…'); }
  else if (quiet > STALE_MS) forceReconnect('Collegamento bloccato, mi ricollego…');
  else if (quiet > 5000) askSync();
  if (P.pend && Date.now() - P.pend.t > 1500) sendAnswer();
  if (connOpen()) retrySignal(P.peer);
}, HB_MS);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !P || !P.ever || P.left) return;
  if (connOpen()) askSync(); else if (!P.connecting) forceReconnect('Mi ricollego…');
});
function leaveGame(silent) {
  if (!P) return;
  P.left = true;
  try { if (P.conn && P.conn.open) P.conn.send({ t: 'leave' }); } catch (e) { /* ignorato */ }
  const peer = P.peer; P = null;
  setTimeout(() => { try { peer && peer.destroy(); } catch (e) { /* ignorato */ } }, 300);
  stopCountdown();
  if (!silent) show('home');
}
$('#w-leave').addEventListener('click', () => { if (confirm('Uscire dalla partita?')) leaveGame(); });
setupChat('w-chat', (t) => { if (P && P.conn && P.conn.open) P.conn.send({ t: 'chat', text: t }); else toast('Non sei collegato'); });

function onPlayerMsg(m) {
  if (!P || !m || typeof m !== 'object') return;
  P.lastMsg = Date.now();
  switch (m.t) {
    case 'hb':
      if (P.conn && P.conn.open) P.conn.send({ t: 'pong', ph: P.ph, n: P.n });
      break;
    case 'welcome':
      P.id = m.id; P.name = m.name; P.team = m.team; P.teams = m.teams || []; P.showText = m.showText;
      $('#j-go').disabled = false;
      $('#w-hello').textContent = 'Ciao ' + P.name + '!';
      if (Array.isArray(m.chat)) { P.chat = m.chat.slice(-60).map(sanitizeMsg).filter(Boolean); renderChat('w-chat', P.chat, P.id, true); }
      renderTeamPick();
      if (m.ph === 'lobby') { P.ph = 'lobby'; P.n = -1; hideIntro(); stopCountdown(); show('wait'); }
      setTimeout(sendAnswer, 300); // se una risposta era rimasta in sospeso durante il ricollegamento
      break;
    case 'lobby': {
      const me = m.players.find((x) => x.id === P.id);
      if (me) { P.team = me.team; P.ready = !!me.ready; renderReadyBtn(); }
      if (!P.counting) $('#w-readyinfo').textContent = m.players.filter((x) => x.on && x.ready).length + ' su ' + m.players.filter((x) => x.on).length + ' pronti';
      P.teams = m.teams || [];
      renderTeamPick();
      renderWaitList(m.players);
      break;
    }
    case 'tolobby': P.ph = 'lobby'; P.n = -1; P.ready = false; renderReadyBtn(); hideIntro(); stopCountdown(); show('wait'); break;
    case 'countdown': {
      const info = $('#w-readyinfo');
      if (m.s >= 0) { P.counting = true; info.textContent = 'Tutti pronti! Si parte tra ' + m.s + '…'; info.className = 'readyinfo go'; if (m.s <= 3) beep(); }
      else { P.counting = false; info.textContent = 'Partenza annullata: qualcuno non è più pronto'; info.className = 'readyinfo'; }
      break;
    }
    case 'chat':
      if (m.m && typeof m.m === 'object') {
        const cm = sanitizeMsg(m.m); if (!cm) break;
        P.chat.push(cm);
        if (P.chat.length > 60) P.chat.shift();
        renderChat('w-chat', P.chat, P.id);
        if (m.m.id !== P.id && $('#s-wait').classList.contains('on')) beep();
      }
      break;
    case 'start': P.counting = false; P.ready = false; renderReadyBtn(); $('#w-readyinfo').className = 'readyinfo'; break;
    case 'intro':
      P.ph = 'intro'; P.n = m.n; P.pend = null;
      showIntro(m.n, m.total, String(m.cat || ''));
      break;
    case 'q':
      P.ph = 'question'; P.n = m.n;
      P.cur = m;
      if (!m.already && (!P.pend || P.pend.n !== m.n)) P.pend = null;
      renderQuestion(m, m.text ? 'play' : 'pad', (c) => { if (!P) return; P.pend = { n: m.n, c, t: Date.now() }; sendAnswer(); });
      $('#g-score').textContent = '';
      show('game');
      break;
    case 'ack': if (P.pend && P.pend.n === m.n) P.pend = null; break;
    case 'answered': break;
    case 'reveal': {
      P.ph = 'reveal'; P.n = m.n; P.pend = null;
      if (!$('#s-game').classList.contains('on') || !$('#intro').classList.contains('hidden')) {
        renderQuestion({ n: m.n, total: m.total, cat: '', text: '', opts: null, left: 0, dur: 1 }, 'pad', () => {});
        show('game');
      }
      showReveal(m, P.id, false);
      const me = m.ranking.findIndex((r) => r.id === P.id);
      if (me >= 0) $('#g-score').textContent = fmt(m.ranking[me].score) + ' pt · ' + (me + 1) + '°';
      break;
    }
    case 'end': P.ph = 'end'; hideIntro(); showEnd(m, P.id, ''); break;
    case 'closed': toast('La partita è stata chiusa', 4000); leaveGame(); break;
    default: break;
  }
}
function renderReadyBtn() {
  if (!P) return;
  const b = $('#w-ready');
  b.classList.toggle('on', !!P.ready);
  b.textContent = P.ready ? 'Pronto ✓ (tocca per annullare)' : 'Sono pronto';
}
$('#w-ready').addEventListener('click', () => {
  if (!P || !P.conn || !P.conn.open) { toast('Non sei collegato'); return; }
  P.ready = !P.ready; renderReadyBtn();
  P.conn.send({ t: 'ready', v: P.ready });
});
function renderTeamPick() {
  const box = $('#w-teampick'); box.textContent = '';
  $('#w-teams').classList.toggle('hidden', !P.teams.length);
  P.teams.forEach((t, i) => {
    const b = el('button', P.team === i ? 'on' : '', t.name);
    b.style.background = t.color;
    b.addEventListener('click', () => { P.team = i; if (P.conn && P.conn.open) P.conn.send({ t: 'team', team: i }); renderTeamPick(); });
    box.appendChild(b);
  });
}
function renderWaitList(players) {
  const box = $('#w-list'); box.textContent = '';
  players.forEach((p) => {
    const c = el('span', 'pchip' + (p.on ? '' : ' off') + (p.id === P.id ? ' me' : ''));
    if (p.team !== null && P.teams[p.team]) { const d = el('span', 'dot'); d.style.background = P.teams[p.team].color; c.appendChild(d); }
    c.appendChild(el('span', null, p.name));
    if (p.ready) c.appendChild(el('span', 'ok', '✓'));
    box.appendChild(c);
  });
}

/* =====================================================================
   ALLENAMENTO (da solo, senza rete)
   ===================================================================== */
let T = null;
function prepareTrain() {
  $('#t-name').value = store.get('sq_name', '');
  setSeg('t-level', store.get('sq_level', 'difficile'));
  renderCats($('#t-cats'), segValue('t-level'));
  showBest();
}
function showBest() {
  const name = cleanName($('#t-name').value).toLowerCase();
  const rec = store.get('sq_train', {})[name];
  $('#t-best').textContent = rec ? 'Il tuo record: ' + fmt(rec.best) + ' punti · ' + rec.games + ' allenamenti' : '';
}
$('#t-name').addEventListener('input', showBest);
$('#t-go').addEventListener('click', () => {
  const name = cleanName($('#t-name').value);
  if (!name) { toast('Scrivi il tuo nome'); return; }
  const cats = selectedCats($('#t-cats'));
  if (!cats.length) { toast('Scegli almeno un argomento'); return; }
  store.set('sq_name', name); store.set('sq_cats', cats);
  const used = store.get('sq_train_used', []);
  const level = segValue('t-level'); store.set('sq_level', level);
  const pick = pickQuestions(+segValue('t-n'), cats, used, level);
  store.set('sq_train_used', pick.reset ? pick.list.map((q) => q.id) : used.concat(pick.list.map((q) => q.id)));
  T = { name, qs: pick.list, qi: -1, score: 0, correct: 0, time: +segValue('t-time') * 1000, phase: 'q', timer: null, start: 0 };
  document.body.classList.remove('tv');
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
  renderQuestion({ n: T.qi, total: T.qs.length, cat: catName(q.cat), text: q.text, opts: q.opts, left: T.time, dur: T.time }, 'play', (c) => trainAnswer(c));
  hostCtl.classList.add('hidden');
  $('#g-answered').classList.add('hidden');
  $('#g-score').textContent = fmt(T.score) + ' pt';
  if (T.time) T.timer = setTimeout(() => trainAnswer(null), T.time + 200);
  show('game');
}
function trainAnswer(c) {
  if (!T || T.phase !== 'q') return;
  clearTimeout(T.timer);
  T.phase = 'reveal';
  const q = T.qs[T.qi];
  const ms = performance.now() - T.start;
  const ok = c === q.correct;
  const pts = ok ? (T.time ? points(ms, T.time) : 1000) : 0;
  if (ok) { T.score += pts; T.correct++; }
  const results = { me: { c, ok, pts } };
  showReveal({ correct: q.correct, correctText: q.opts[q.correct], results, ranking: [{ id: 'me', name: T.name, score: T.score, team: null }], teams: null }, 'me', true);
  $('#g-pause').classList.add('hidden');
  $('#g-next').textContent = T.qi === T.qs.length - 1 ? 'Risultato ›' : 'Avanti ›';
  $('#g-score').textContent = fmt(T.score) + ' pt';
}
function trainEnd() {
  const all = store.get('sq_train', {});
  const k = T.name.toLowerCase();
  const rec = all[k] || { name: T.name, best: 0, games: 0, correct: 0, questions: 0 };
  const record = T.score > rec.best;
  rec.best = Math.max(rec.best, T.score); rec.games++; rec.correct += T.correct; rec.questions += T.qs.length; rec.name = T.name;
  all[k] = rec; store.set('sq_train', all);
  showEnd({ ranking: [{ id: 'me', name: T.name, score: T.score, correct: T.correct }], teams: null, total: T.qs.length }, 'me',
    (record ? 'Nuovo record personale! ' : 'Record: ' + fmt(rec.best) + ' pt. ') + T.correct + ' risposte esatte su ' + T.qs.length + '.');
  $('#g-pause').classList.remove('hidden');
  T = null;
}

/* =====================================================================
   CLASSIFICHE
   ===================================================================== */
function renderRanks() {
  const sel = $('#r-group');
  const names = fillGroupSelect(sel, false);
  renderGroupTable(names.length ? sel.value : null);
  renderTrainTable();
}
$('#r-group').addEventListener('change', () => renderGroupTable($('#r-group').value));
function renderGroupTable(name) {
  const tbox = $('#r-table'); const mbox = $('#r-matches');
  tbox.textContent = ''; mbox.textContent = '';
  $('#r-group').classList.toggle('hidden', !name);
  if (!name) { tbox.appendChild(el('p', 'empty', 'Nessuna partita ancora. Crea una partita per iniziare la classifica del tuo gruppo.')); return; }
  const g = groups()[name];
  const ps = Object.values(g.players).sort((a, b) => b.wins - a.wins || (b.correct / b.questions) - (a.correct / a.questions));
  if (!ps.length) { tbox.appendChild(el('p', 'empty', 'Ancora nessuna partita finita in questo gruppo.')); }
  else {
    const tb = el('table', 'table');
    const hr = el('tr'); ['Giocatore', 'Vittorie', 'Partite', '% esatte', 'Punti medi'].forEach((h) => hr.appendChild(el('th', null, h)));
    tb.appendChild(hr);
    ps.forEach((p, i) => {
      const tr = el('tr');
      tr.append(el('td', null, (i === 0 ? '🏆 ' : '') + p.name), el('td', null, String(p.wins)), el('td', null, String(p.games)),
        el('td', null, p.questions ? Math.round(100 * p.correct / p.questions) + '%' : '–'), el('td', null, fmt(p.points / Math.max(1, p.games))));
      tb.appendChild(tr);
    });
    tbox.appendChild(tb);
  }
  if (!g.matches.length) mbox.appendChild(el('p', 'empty', '—'));
  g.matches.slice(0, 10).forEach((m) => {
    const d = el('div', 'match');
    const when = new Date(m.date).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) + ' · ' + m.n + ' domande · ' + m.people + ' giocatori · ';
    d.append(document.createTextNode(when + 'vince '), el('b', null, m.winner));
    mbox.appendChild(d);
  });
}
function renderTrainTable() {
  const box = $('#r-train'); box.textContent = '';
  const recs = Object.values(store.get('sq_train', {})).sort((a, b) => b.best - a.best);
  if (!recs.length) { box.appendChild(el('p', 'empty', 'Nessun allenamento ancora.')); return; }
  const tb = el('table', 'table');
  const hr = el('tr'); ['Nome', 'Record', 'Allenamenti', '% esatte'].forEach((h) => hr.appendChild(el('th', null, h)));
  tb.appendChild(hr);
  recs.forEach((r) => {
    const tr = el('tr');
    tr.append(el('td', null, r.name), el('td', null, fmt(r.best)), el('td', null, String(r.games)), el('td', null, Math.round(100 * r.correct / Math.max(1, r.questions)) + '%'));
    tb.appendChild(tr);
  });
  box.appendChild(tb);
}
$('#r-export').addEventListener('click', () => {
  const data = { app: 'sfidaquiz', v: 1, groups: groups(), train: store.get('sq_train', {}) };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = el('a'); a.href = URL.createObjectURL(blob); a.download = 'quiz-by-ebriel-classifiche.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('#r-import').addEventListener('click', () => $('#r-file').click());
$('#r-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data || data.app !== 'sfidaquiz' || typeof data.groups !== 'object') throw new Error('file');
    const mine = groups();
    Object.keys(data.groups).forEach((k) => {
      const g = data.groups[k];
      if (g && typeof g === 'object' && g.players && Array.isArray(g.matches)) mine[cleanName(k) || k] = { players: g.players, matches: g.matches.slice(0, 30), used: Array.isArray(g.used) ? g.used : [], last: g.last || Date.now() };
    });
    saveGroups(mine);
    if (data.train && typeof data.train === 'object') store.set('sq_train', Object.assign(store.get('sq_train', {}), data.train));
    toast('Classifiche caricate');
    renderRanks();
  } catch (err) { toast('File non valido'); }
  e.target.value = '';
});
$('#r-delete').addEventListener('click', () => {
  const name = $('#r-group').value; if (!name) return;
  if (!confirm('Eliminare la classifica del gruppo "' + name + '"?')) return;
  const g = groups(); delete g[name]; saveGroups(g); renderRanks();
});

/* ---------- avvio ---------- */
(function init() {
  $('#qcount').textContent = ALL.length + ' domande in ' + Object.keys(CATEGORIE).length + ' categorie';
  const code = new URLSearchParams(location.search).get('p');
  if (code) {
    $('#j-code').value = code.toUpperCase().slice(0, 4);
    go('join');
    history.replaceState(null, '', location.pathname);
  } else {
    show('home');
  }
  window.addEventListener('beforeunload', (e) => { if (H && H.phase !== 'lobby') { e.preventDefault(); e.returnValue = ''; } });
  // la cache offline introdotta in una versione precedente è stata tolta: la rimuovo da chi l'aveva
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
    if (window.caches) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => {});
  }
})();
