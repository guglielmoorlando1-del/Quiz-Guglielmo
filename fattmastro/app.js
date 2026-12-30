import { LINGUE, pulisci, quizDi, schedaValida, codifica, decodifica, richiestaTraduzione, leggiTraduzione, LIVELLI, idProva, provaDi, livello, nuovoId, stessaForma } from './scheda.js';
import { L, NOMI } from './lingue.js';
import { ESEMPIO } from './esempio.js';
import * as A from './archivio.js';
import * as AI from './ai.js';

const $ = (i) => document.getElementById(i);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const data = (t) => new Date(t).toLocaleDateString('it-IT');
const VUOTA = () => ({ fase: 'info', title: '', trade: '', who: '', steps: [], testo: '', i: 0, need: '', risk: '', meteo: '', pericoli: [], racconto: '', dom: null });
const PERICOLI = [['quota', 'Si lavora in quota o su una scala'], ['corrente', 'Ci sono corrente, gas o tubi in pressione'], ['strutture', 'Si toccano muri portanti, solai o scavi'], ['macchine', 'Si usano macchine o utensili che tagliano'], ['polveri', 'Ci sono polveri, amianto o prodotti chimici']];

let schede = [], prove = [], bozza = { ...VUOTA(), ...A.nota.get('bozza', {}) }, nome = A.nota.get('nome', ''), lingua = A.nota.get('lingua', 'it');
let arrivo = null, lez = null, cerca = '', risposte = {}, pannello = '', bloccoInstalla = null;
if (!LINGUE[lingua]) lingua = 'it';

const tutte = () => [...schede.filter((s) => s.id !== 'esempio').sort((a, b) => b.at - a.at), schede.find((s) => s.id === 'esempio') || ESEMPIO];
const trova = (id) => tutte().find((s) => s.id === id);
const avviso = (t) => { $('msg').textContent = t || ''; };
const salvaBozza = () => A.nota.set('bozza', bozza);
async function salva(s) {
  s = { ...s, mod: Date.now() }; await A.metti('schede', s);
  schede = [...schede.filter((x) => x.id !== s.id), s];
  navigator.storage?.persist?.().catch(() => {});
  return s;
}
const contenuto = (s) => (lingua === 'it' ? s.c : s.tr?.[lingua] || s.c);
const tradotta = (s) => lingua === 'it' || !!s.tr?.[lingua];
/* Se manca la traduzione, le domande restano in italiano insieme al resto della scheda. */
const quiz = (s) => quizDi(contenuto(s), tradotta(s) ? L[lingua] : L.it);

/* ---------- Foto e video ---------- */
const indirizzi = new Map();
async function mostraMedia() {
  for (const el of document.querySelectorAll('[data-media]')) {
    const id = el.dataset.media;
    if (!indirizzi.has(id)) { const m = await A.leggi('media', id).catch(() => null); if (m?.blob) indirizzi.set(id, URL.createObjectURL(m.blob)); }
    if (indirizzi.has(id)) el.src = indirizzi.get(id); else el.closest('figure')?.remove();
  }
}
const media = (s, passo, togli) => {
  const m = (s.media || []).filter((x) => passo === null || x.step === passo);
  return m.length ? `<div class="ph">${m.map((x) => `<figure class="nm">${x.t === 'v' ? `<video controls playsinline preload="metadata" data-media="${esc(x.id)}"></video>` : `<img alt="Foto del lavoro" data-media="${esc(x.id)}">`}${togli ? `<button data-f="viaFoto" data-id="${esc(x.id)}">Togli</button>` : ''}</figure>`).join('')}</div>` : '';
};
async function rimpicciolisci(f) {
  const u = URL.createObjectURL(f);
  try {
    const im = new Image(); im.src = u; await im.decode();
    const k = Math.min(1, 1400 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
    if (!b) throw 0; return b;
  } finally { URL.revokeObjectURL(u); }
}

/* ---------- Voce ---------- */
const Ric = window.SpeechRecognition || window.webkitSpeechRecognition;
let ascolto = null;
const detta = (id) => (Ric ? `<button data-f="detta" data-id="${id}" aria-pressed="false">Detta</button>` : '');
function fermaVoce() { ascolto?.abort(); ascolto = null; window.speechSynthesis?.cancel(); }
function avviaDettatura(b) {
  if (ascolto) { ascolto.stop(); return; }
  const el = $(b.dataset.id), r = new Ric(); ascolto = r;
  r.lang = 'it-IT'; r.interimResults = false; r.continuous = true;
  let fatti = 0;
  r.onresult = (e) => { for (let i = Math.max(fatti, e.resultIndex); i < e.results.length; i++) if (e.results[i].isFinal) { fatti = i + 1; el.value = (el.value + ' ' + e.results[i][0].transcript).trim(); el.dispatchEvent(new Event('input', { bubbles: true })); } };
  r.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') avviso('La dettatura non è disponibile adesso. Usa il microfono della tastiera.'); };
  r.onend = () => { if (ascolto === r) ascolto = null; if (b.isConnected) { b.textContent = 'Detta'; b.setAttribute('aria-pressed', 'false'); } };
  try { r.start(); b.textContent = 'Ferma'; b.setAttribute('aria-pressed', 'true'); } catch { ascolto = null; }
}
function leggi(b) {
  const v = window.speechSynthesis; if (!v) return;
  if (v.speaking) { v.cancel(); b.textContent = L[lingua].listen; return; }
  const cod = $('lettura').lang === 'it' ? 'it-IT' : L[lingua].voce, u = new SpeechSynthesisUtterance([...$('lettura').querySelectorAll('.do,p,h2,li')].map((x) => x.textContent).join('. '));
  u.lang = cod; const vv = v.getVoices().find((x) => x.lang.replace('_', '-').slice(0, 2) === cod.slice(0, 2)); if (vv) u.voice = vv; else if (v.getVoices().length) { avviso('Su questo telefono manca la voce per questa lingua.'); return; }
  u.rate = 0.92; u.onend = u.onerror = () => { if (b.isConnected) b.textContent = L[lingua].listen; };
  v.speak(u); b.textContent = L[lingua].stop;
}

/* ---------- Schermate ---------- */
const stato = (s) => `<span class="st ${s.status === 'ok' ? 'ok' : ''}">${s.status === 'ok' ? 'Approvata' : 'Da controllare'}</span>`;
const vuotaBozza = () => !(bozza.title || bozza.steps.length || bozza.testo);
function vCasa() {
  const q = cerca.toLowerCase(), v = tutte().filter((s) => !q || (s.c.title + ' ' + s.trade + ' ' + s.who).toLowerCase().includes(q));
  const imp = prove.map((x) => ({ x, s: trova(x.sheet) })).filter((y) => y.s && y.x.ver === (y.s.ver || 0)).sort((a, b) => b.x.at - a.x.at);
  return `${A.stabile ? '' : '<p class="wait">Questo browser non salva i dati: quando chiudi la pagina le schede si perdono. Esci dalla navigazione privata.</p>'}
  <a class="btn go wide" href="#/racconta">${vuotaBozza() ? 'Racconta un lavoro' : 'Riprendi il racconto'}</a>
  <h2 class="mtt">Schede</h2>${tutte().length > 5 ? `<label for="cerca">Cerca</label><input id="cerca" type="search" value="${esc(cerca)}" placeholder="Lavoro, mestiere o nome">` : ''}
  <div id="elenco">${v.map((s) => `<a class="item" href="#/scheda/${esc(s.id)}"><h3>${esc(s.c.title)}</h3><span class="mid">${esc(s.trade)} · ${esc(s.who)}</span>${stato(s)}</a>`).join('') || '<p class="mt">Nessuna scheda trovata.</p>'}</div>
  ${imp.length ? `<h2 class="mtt">Chi sta imparando</h2>${imp.map(({ x, s }) => `<a class="item" href="#/scheda/${esc(s.id)}" data-nome="${esc(x.name)}"><h3>${esc(x.name)}</h3><span class="mid">${esc(s.c.title)}</span><span class="st ${x.work ? 'ok' : ''}">${LIVELLI[livello(x)][0]}</span></a>`).join('')}` : ''}
  <details class="spazio"><summary>Come funziona</summary><ol><li>Il mastro racconta un lavoro, un passo alla volta. L'app gli chiede da cosa capisce che va bene e dove sbagliano tutti.</li><li>Un tecnico controlla la scheda e la approva.</li><li>Chi impara la legge o la ascolta nella sua lingua, poi risponde alle domande.</li><li>Quando un mastro vede il lavoro finito e lo conferma, chi impara è fatt mastro di quel lavoro.</li></ol><p class="mt">Le schede non sostituiscono la formazione obbligatoria sulla sicurezza né le schede tecniche dei prodotti.</p></details>
  ${pannelloAI()}
  <details><summary>Dati e copia di sicurezza</summary><p>Schede, foto e nomi restano su questo telefono. Se accendi l'AI, il testo delle schede viene inviato solo quando la usi. Se cancelli i dati del browser si perdono, quindi salva ogni tanto una copia.</p><p class="mt">Un link o un QR contiene il testo della scheda: chi lo riceve può leggerla. Le foto non sono comprese. Se usi Detta, la voce viene trascritta dal servizio del tuo browser.</p>
  <div class="row"><button data-f="copia">Salva una copia</button><span class="btn up">Carica una copia<input type="file" id="ripristina" accept=".json,application/json" aria-label="Carica una copia"></span></div><p class="mid sm mt">La copia comprende le foto, non i video.</p></details>
  <details><summary>Installa sul telefono</summary><p><b>Android:</b> tocca Installa in alto, oppure apri il menu di Chrome e scegli “Aggiungi a schermata Home”.</p><p class="mt"><b>iPhone:</b> in Safari tocca Condividi e poi “Aggiungi alla schermata Home”.</p><p class="mt">Dopo la prima apertura funziona anche senza rete.</p></details>`;
}

/* Durante una richiesta all'AI il pulsante resta fermo; se nel frattempo si cambia schermata il risultato non si applica. */
async function conAI(b, testo, f) {
  const prima = b.textContent, dove = location.hash; b.disabled = true; b.textContent = testo; avviso('');
  try { const x = await f(); return location.hash === dove ? x : null; } finally { if (b.isConnected) { b.disabled = false; b.textContent = prima; } }
}
const pannelloAI = () => `<details id="ai"><summary>Intelligenza artificiale: ${AI.accesa() ? 'accesa' : 'spenta'}</summary><p>Divide il racconto in passi, fa domande su misura al mastro, sistema la scheda, la traduce e risponde a chi impara. Senza AI l'app funziona lo stesso.</p><p class="mt">Quando la usi, il testo della scheda passa da Netlify a Claude, l'AI di Anthropic. Nomi, foto e prove non vengono inviati: non scriverli nel racconto.</p>${AI.accesa() ? '<div class="row"><button data-f="spegniAI">Spegni l’AI</button></div>' : '<label for="codice">Codice di accesso</label><input id="codice" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="80"><div class="row"><button class="go" data-f="accendiAI">Accendi l’AI</button></div>'}</details>`;

const campo = (id, et, val, segna, max = 600, area = true) => `<label for="${id}">${et}</label>${area ? `<textarea id="${id}" data-b="${id}" maxlength="${max}" placeholder="${esc(segna)}">${esc(val)}</textarea>` : `<input id="${id}" data-b="${id}" maxlength="${max}" value="${esc(val)}" placeholder="${esc(segna)}">`}`;
function vRacconta() {
  const b = bozza;
  if (b.fase === 'info') return `<h2>Che lavoro racconti?</h2><p class="mid mt">Uno solo per volta. Meglio un lavoro piccolo, spiegato bene.</p>
   ${campo('title', 'Nome del lavoro', b.title, 'Posare una soglia', 120, false)}${campo('trade', 'Mestiere', b.trade, 'Muratore', 60, false)}${campo('who', 'Chi lo racconta', b.who, 'Nome o soprannome', 80, false)}
   <div class="row"><button class="go" data-f="dopoInfo">Avanti</button>${vuotaBozza() ? '' : '<button data-f="svuota">Ricomincia da capo</button>'}</div>`;
  if (b.fase === 'passi') return `<h2>${esc(b.title)}</h2>${AI.accesa() && !b.steps.length ? `<div class="box">${campo('racconto', 'Racconta tutto insieme, come viene', b.racconto, 'Prima pulisco il fondo, poi…', 8000)}<div class="row">${detta('racconto')}<button class="go" data-f="dividiAI">Dividi in passi con l’AI</button></div></div><p class="mid mtt">Oppure un passo alla volta:</p>` : ''}${b.steps.length ? `<ol class="fatti">${b.steps.map((p, i) => `<li>${esc(p.do)}<div class="row"><button data-f="cambiaPasso" data-i="${i}">Cambia</button>${i ? `<button data-f="suPasso" data-i="${i}" aria-label="Sposta su il passo ${i + 1}">Sposta su</button>` : ''}<button data-f="viaPasso" data-i="${i}" aria-label="Togli il passo ${i + 1}">Togli</button></div></li>`).join('')}</ol>` : ''}
   ${campo('testo', b.steps.length ? 'E poi cosa fai?' : 'Cosa fai per prima cosa?', b.testo, b.steps.length ? 'Stendo la malta' : 'Pulisco bene il fondo e lo bagno')}
   <div class="row">${detta('testo')}<button class="go" data-f="aggiungiPasso">Aggiungi il passo</button></div>
   <div class="row"><button data-f="fase" data-v="info">Indietro</button>${b.steps.length > 1 ? '<button data-f="finePassi">Ho finito i passi</button>' : ''}</div>`;
  if (b.fase === 'segreti') { const p = b.steps[b.i], d = b.dom?.[p.id] || {}; return `<p class="mid">Passo ${b.i + 1} di ${b.steps.length}</p><progress max="${b.steps.length}" value="${b.i + 1}" aria-label="Passi raccontati"></progress><h2 class="mt">${esc(p.do)}</h2>
   ${campo('sign', esc(d.sign || 'Da cosa capisci che va bene? Cosa guardi, tocchi o senti?'), p.sign, 'Il dito esce pulito')}<div class="row">${detta('sign')}</div>
   ${campo('err', esc(d.err || 'Dove sbaglia chi è alle prime armi?'), p.err, 'Parte troppo presto')}<div class="row">${detta('err')}</div>
   <div class="row"><button data-f="segretoPrima">Indietro</button><button class="go" data-f="segretoDopo">${p.sign || p.err ? 'Avanti' : 'Avanti, qui non serve'}</button></div>`; }
  return `<h2>Ultime cose</h2>${campo('need', 'Cosa serve? Scrivi una cosa per riga', b.need, 'Cazzuola\nLivella\nGuanti', 3000)}
   <fieldset><legend>C'è qualcuno di questi pericoli?</legend>${PERICOLI.map(([k, t]) => `<label class="ck"><input type="checkbox" data-per="${k}" ${b.pericoli.includes(k) ? 'checked' : ''}>${t}</label>`).join('')}</fieldset>
   ${campo('risk', esc(b.dom?.risk || 'Come ci si può fare male e come lo eviti?'), b.risk, 'Metto i guanti e gli occhiali', 1200)}<div class="row">${detta('risk')}</div>
   ${campo('meteo', 'Cosa cambia con caldo, freddo o pioggia?', b.meteo, 'Con il sole forte bagno più spesso', 800)}<div class="row">${detta('meteo')}</div>
   <div class="row"><button data-f="fase" data-v="segreti">Indietro</button><button class="go" data-f="creaScheda">Crea la scheda</button></div>`;
}

const opzLingue = (s) => Object.entries(LINGUE).map(([k, n]) => `<option value="${k}" ${k === lingua ? 'selected' : ''}>${n}${k === 'it' || s.tr?.[k] ? '' : ' (da tradurre)'}</option>`).join('');
const semaforo = (s, l) => `<p class="wait ${s.status === 'ok' ? 'ok' : ''}">${esc(s.status === 'ok' ? l.ok + ': ' + s.tech : l.wait)}</p>`;
function corpoScheda(s) {
  const c = contenuto(s), l = tradotta(s) ? L[lingua] : L.it, cod = tradotta(s) ? lingua : 'it';
  return `<article lang="${cod}" dir="${cod === 'ar' ? 'rtl' : 'ltr'}"><h2 class="mt">${esc(c.title)}</h2><p class="mid mt">${esc(s.trade)} · ${esc(s.who)}</p>${semaforo(s, l)}
  ${c.risk ? `<p><b>${esc(l.risk)}:</b> ${esc(c.risk)}</p>` : ''}${c.need.length ? `<h3 class="mtt">${esc(l.need)}</h3><ul>${c.need.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  <div class="mtt">${c.steps.map((p, i) => `<div class="step"><b>${i + 1}</b><div><p class="do">${esc(p.do)}</p>${p.sign ? `<p><b>${esc(l.sign)}:</b> ${esc(p.sign)}</p>` : ''}${p.err ? `<p class="er"><b>${esc(l.err)}:</b> ${esc(p.err)}</p>` : ''}${media(s, p.id)}</div></div>`).join('')}</div>
  ${c.meteo ? `<p class="mt"><b>${esc(l.meteo)}:</b> ${esc(c.meteo)}</p>` : ''}</article>`;
}
function traduci(s) {
  if (tradotta(s)) return lingua === 'it' ? '' : `<p class="mid sm mt no-p">Traduzione automatica: falla rileggere a chi parla ${NOMI[lingua]}.</p>`;
  if (AI.accesa()) return `<div class="box no-p"><h3>Traduci in ${NOMI[lingua]}</h3><p class="mt">La scheda è ancora in italiano.</p><div class="row"><button class="go" data-f="traduciAI">Traduci con l’AI</button></div></div>`;
  return `<div class="box no-p"><h3>Traduci in ${NOMI[lingua]}</h3><p class="mt">La scheda è ancora in italiano. Puoi farla tradurre da un'AI che usi già, come Claude o ChatGPT.</p>
  <div class="row">${'Translator' in window ? '<button class="go" data-f="traduciQui">Traduci con il browser</button>' : ''}<button data-f="copiaRichiesta">1. Copia la richiesta</button></div>
  <label for="incolla">2. Incolla qui la risposta dell'AI</label><textarea id="incolla"></textarea><div class="row"><button data-f="usaTraduzione">3. Usa questa traduzione</button></div></div>`;
}
function percorso(s) {
  const x = provaDi(prove, s, nome), n = livello(x);
  return `<div class="box no-p" id="percorso"><h3>Fatti mastro di questo lavoro</h3><label for="nome">Chi sta imparando</label><input id="nome" maxlength="40" value="${esc(nome)}" placeholder="Nome o iniziali" autocomplete="off">
  <div class="lv">${LIVELLI.map(([a, b], i) => `<div class="${i === n ? 'on' : ''}" ${i === n ? 'aria-current="step"' : ''}>${a}<small>${b}</small></div>`).join('')}</div>
  ${n === 0 ? '<p class="mt">Scrivi il nome, poi impara il lavoro e supera la prova finale.</p>' : ''}
  ${n === 1 ? (s.status === 'ok' ? `<label class="ck"><input type="checkbox" id="visto">Ho visto il lavoro finito ed è fatto bene</label><label for="mastro">Nome del mastro</label><input id="mastro" maxlength="80" autocomplete="off"><div class="row"><button class="go" data-f="confermaMastro">È fatt mastro</button></div>` : '<p class="mt">Prova superata. Prima del lavoro in cantiere serve il controllo del tecnico sulla scheda.</p>') : ''}
  ${n === 2 ? `<div class="done"><svg viewBox="0 0 512 512" aria-hidden="true"><circle cx="256" cy="256" r="256" fill="#23408e"/><path d="M118 306 286 118Q414 184 386 324Z" fill="#fff"/><path d="M252 316 286 354 188 436Q164 446 152 430T160 398Z" fill="#c9573a"/></svg><div><h3>${esc(x.name)} è fatt mastro</h3><p>${esc(s.c.title)}</p><p class="sm">Confermato da ${esc(x.by)}, ${data(x.at)}</p></div></div>` : ''}
  <p class="mid sm mt">Vale per questo lavoro. Non è un attestato e non sostituisce la formazione obbligatoria.</p></div>`;
}
function tecnico(s) {
  const ap = s.c.open || [];
  return `<div class="box no-p"><h3>Controllo del tecnico</h3>${ap.length ? `<p class="mt"><b>Da chiarire</b></p><ul>${ap.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  ${s.status === 'ok' ? `<p class="mt">Approvata da ${esc(s.tech)}${s.okAt ? ' il ' + data(s.okAt) : ''}.</p>${s.note ? `<p class="mt">${esc(s.note)}</p>` : ''}<div class="row"><button data-f="ritira">Ritira l'approvazione</button></div>` : `
  <label class="ck"><input type="checkbox" data-ok>I passi sono corretti e completi</label><label class="ck"><input type="checkbox" data-ok>Rischi e protezioni sono indicati</label><label class="ck"><input type="checkbox" data-ok>Ho confrontato la scheda con quella tecnica dei prodotti</label>${ap.length ? '<label class="ck"><input type="checkbox" data-ok>Ho chiarito tutti i punti in sospeso</label>' : ''}
  <label for="tech">Nome del tecnico</label><input id="tech" maxlength="80" autocomplete="off"><label for="note">Nota</label><textarea id="note" maxlength="600"></textarea><div class="row"><button class="go" data-f="approva">Approva la scheda</button></div>`}
  <div class="row"><a class="btn" href="#/modifica/${esc(s.id)}">Correggi la scheda</a></div></div>`;
}
function vScheda(s) {
  const l = L[lingua];
  return `<div class="no-p"><a class="torna" href="#/">Tutte le schede</a><label for="lingua">Lingua di chi impara</label><select id="lingua">${opzLingue(s)}</select><div class="row"><a class="btn go wide" href="#/impara/${esc(s.id)}" lang="${lingua}">${esc(l.learn)}</a></div></div>
  ${corpoScheda(s)}${traduci(s)}
  <div class="row no-p"><button data-f="invia">Invia il link</button><button data-f="qr">Mostra il QR</button><button data-f="stampa">Stampa</button></div><div id="qr">${pannello}</div>
  ${percorso(s)}
  <div class="box no-p"><h3>Foto e video</h3><p class="mt">Una foto accanto al passo giusto vale più di molte parole.</p>${media(s, null, true)}<label for="passoFoto">Dove la metti?</label><select id="passoFoto"><option value="">Prova di chi impara, o tutto il lavoro</option>${s.c.steps.map((p, i) => `<option value="${esc(p.id)}">Passo ${i + 1}: ${esc(p.do.slice(0, 45))}</option>`).join('')}</select><div class="row"><span class="btn up">Aggiungi foto o video<input type="file" id="foto" accept="image/*,video/*" aria-label="Aggiungi foto o video"></span></div></div>
  ${tecnico(s)}${s.demo && !schede.some((x) => x.id === s.id) ? '' : `<div class="row no-p"><button data-f="elimina">${s.id === 'esempio' ? "Riporta l'esempio all'inizio" : 'Elimina la scheda'}</button></div>`}`;
}

function vImpara(s) {
  const c = contenuto(s), t = tradotta(s), l = L[lingua], lc = t ? l : L.it, cod = t ? lingua : 'it', q = quiz(s), n = c.steps.length;
  if (!lez || lez.id !== s.id || lez.ver !== (s.ver || 0)) { lez = { id: s.id, ver: s.ver || 0, i: 0 }; risposte = {}; }
  const i = lez.i, tot = n + 1 + (q.length || 0), qi = i - n - 1; let corpo, puo = true;
  if (i === 0) corpo = `<h2>${esc(c.title)}</h2>${semaforo(s, l)}${c.risk ? `<p><b>${esc(lc.risk)}:</b> ${esc(c.risk)}</p>` : ''}${c.need.length ? `<h3 class="mt">${esc(lc.need)}</h3><ul>${c.need.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${media(s, '')}`;
  else if (i <= n) { const p = c.steps[i - 1]; corpo = `<p class="do">${esc(p.do)}</p>${media(s, p.id)}${p.sign ? `<p><b>${esc(lc.sign)}:</b> ${esc(p.sign)}</p>` : ''}${p.err ? `<p class="er"><b>${esc(lc.err)}:</b> ${esc(p.err)}</p>` : ''}${i === n && c.meteo ? `<p><b>${esc(lc.meteo)}:</b> ${esc(c.meteo)}</p>` : ''}`; }
  else if (qi < q.length) { const d = q[qi], r = risposte[qi]; puo = r === d.k; corpo = `<p class="do">${esc(d.q)}</p><div class="q">${d.o.map((o, j) => `<button data-f="rispondi" data-j="${j}" class="${r === j ? (j === d.k ? 'yes' : 'no') : ''}">${esc(o)}</button>`).join('')}</div><p role="status"><b>${r === undefined ? '' : esc(puo ? l.right : l.wrong)}</b></p>`; }
  else return `<div class="lez" lang="${lingua}" dir="${lingua === 'ar' ? 'rtl' : 'ltr'}"><div class="corpo"><h2>${esc(q.length ? l.done : l.read)}</h2>${semaforo(s, l)}<div lang="it" dir="ltr"><label for="nomeFine">Chi ha imparato?</label><input id="nomeFine" maxlength="40" value="${esc(nome)}" placeholder="Nome o iniziali" autocomplete="off"><div class="row"><button class="go" data-f="registra">Registra la prova</button></div></div></div><div class="nav"><a class="btn solo" href="#/scheda/${esc(s.id)}">${esc(l.close)}</a></div></div>`;
  return `<div class="lez"><progress max="${tot}" value="${i}" aria-label="Avanzamento"></progress><p class="n" lang="${lingua}" dir="${lingua === 'ar' ? 'rtl' : 'ltr'}">${i === 0 ? '' : i <= n ? `${esc(l.step)} ${i} / ${n}` : `${esc(l.test)} ${qi + 1} / ${q.length}`}</p>
  <div class="corpo" id="lettura" lang="${cod}" dir="${cod === 'ar' ? 'rtl' : 'ltr'}">${corpo}</div>${window.speechSynthesis ? `<div><button data-f="ascolta" lang="${lingua}">${esc(l.listen)}</button></div>` : ''}
  ${AI.accesa() && i <= n ? `<details class="chiedi" lang="${lingua}" dir="${lingua === 'ar' ? 'rtl' : 'ltr'}"><summary>${esc(l.ask)}</summary><textarea id="domanda" maxlength="400" aria-label="${esc(l.ask)}"></textarea><div class="row"><button class="go" data-f="chiediAI">${esc(l.send)}</button></div><p id="risposta" class="mt" role="status"></p><p class="mid sm mt">${esc(l.aiNote)}</p></details>` : ''}
  <div class="nav" lang="${lingua}" dir="${lingua === 'ar' ? 'rtl' : 'ltr'}">${i ? `<button data-f="lezPrima">${esc(l.back)}</button>` : `<a class="btn" href="#/scheda/${esc(s.id)}">${esc(l.close)}</a>`}<button class="go" data-f="lezDopo" ${puo ? '' : 'disabled'}>${esc(i ? l.next : l.start)}</button></div></div>`;
}

let mod = null;
function vModifica(s) {
  if (!mod || mod.id !== s.id) mod = { id: s.id, trade: s.trade, who: s.who, c: structuredClone(s.c) };
  const c = mod.c, a = (id, et, v, m = 600) => `<label for="${id}">${et}</label><textarea id="${id}" maxlength="${m}">${esc(v)}</textarea>`;
  return `<h2>Correggi la scheda</h2><p class="mid mt">Dopo una correzione servono di nuovo l'approvazione, le traduzioni e le prove.</p><label for="m-t">Nome del lavoro</label><input id="m-t" maxlength="120" value="${esc(c.title)}"><label for="m-m">Mestiere</label><input id="m-m" maxlength="60" value="${esc(mod.trade)}"><label for="m-w">Chi lo racconta</label><input id="m-w" maxlength="80" value="${esc(mod.who)}">
  ${a('m-r', 'Attenzione', c.risk, 1200)}${a('m-n', 'Cosa serve, una cosa per riga', c.need.join('\n'), 3000)}
  ${c.steps.map((p, i) => `<div class="box"><h3>Passo ${i + 1}</h3>${a('m-d' + i, 'Cosa fare', p.do)}${a('m-s' + i, 'Come capisci', p.sign)}${a('m-e' + i, 'Errore tipico', p.err)}<div class="row">${i ? `<button data-f="mSu" data-i="${i}">Sposta su</button>` : ''}<button data-f="mVia" data-i="${i}">Togli il passo</button></div></div>`).join('')}
  <div class="row"><button data-f="mPiu">Aggiungi un passo</button></div>${a('m-c', 'Con caldo, freddo o pioggia', c.meteo, 800)}${a('m-o', 'Da chiarire, una cosa per riga', (c.open || []).join('\n'), 3000)}
  <div class="row"><button class="go" data-f="mSalva">Salva</button><a class="btn" href="#/scheda/${esc(s.id)}">Annulla</a></div>`;
}
function raccogli() {
  const v = (i) => $(i).value, righe = (i) => v(i).split('\n').map((x) => x.trim()).filter(Boolean);
  mod.trade = v('m-m'); mod.who = v('m-w');
  mod.c = { ...mod.c, title: v('m-t'), risk: v('m-r'), need: righe('m-n'), meteo: v('m-c'), open: righe('m-o'), steps: mod.c.steps.map((p, i) => ({ id: p.id, do: v('m-d' + i), sign: v('m-s' + i), err: v('m-e' + i) })) };
}
function vArrivo() {
  const s = arrivo, gia = trova(s.id), presente = gia && !(s.id === 'esempio' && !schede.some((x) => x.id === s.id));
  return `<div class="box"><h3>Hai ricevuto una scheda</h3><p class="mt">${presente ? 'Ne hai già una copia su questo telefono. Se la aggiorni, questa versione prende il posto della tua.' : 'Salvala per impararla e usarla anche senza rete.'}</p>${s.status === 'ok' ? `<p class="mt">Il link dice che l'ha approvata ${esc(s.tech)}. Se non conosci chi te l'ha mandata, chiedi conferma.</p>` : ''}<div class="row"><button class="go" data-f="salvaArrivo">${presente ? 'Aggiorna la mia copia' : 'Salva la scheda'}</button><a class="btn" href="#/">${presente ? 'Tieni la mia' : 'Non salvare'}</a></div></div>${corpoScheda(s)}`;
}

/* ---------- Navigazione ---------- */
const strada = () => { const [, v = '', id = ''] = location.hash.split('/'); return { v, id: decodeURIComponent(id) }; };
function disegna(tieni) {
  const { v, id } = strada(), s = id && trova(id), casa = !v;
  let h, t = 'Fatt Mastro';
  if (v === 'racconta') { h = vRacconta(); t = 'Racconta un lavoro'; }
  else if (v === 'ricevuta' && arrivo) { h = vArrivo(); t = arrivo.c.title; }
  else if (['scheda', 'impara', 'modifica'].includes(v) && s) { h = v === 'scheda' ? vScheda(s) : v === 'impara' ? vImpara(s) : vModifica(s); t = s.c.title; }
  else if (casa) h = vCasa(); else { location.replace('#/'); return; }
  const y = scrollY; $('hero').hidden = !casa; $('vista').innerHTML = h; document.title = t === 'Fatt Mastro' ? t : t + ' · Fatt Mastro';
  mostraMedia(); if (tieni) scrollTo(0, y); else { scrollTo(0, 0); }
}
async function cambia() {
  fermaVoce(); avviso(''); pannello = '';
  if (location.hash.startsWith('#s=')) {
    const c = location.hash.slice(3); history.replaceState(null, '', location.pathname + '#/');
    try { arrivo = await decodifica(c); const l = Object.keys(arrivo.tr)[0]; if (l) lingua = l; location.replace('#/ricevuta'); } catch { disegna(); avviso('Il link della scheda è rovinato o incompleto. Fattelo rimandare.'); }
    return;
  }
  const { v } = strada(); if (v !== 'modifica') mod = null; if (v !== 'impara') lez = null; if (v !== 'ricevuta') arrivo = null;
  disegna(); $('vista').focus({ preventScroll: true });
}
const qui = () => trova(strada().id);

/* ---------- Condivisione ---------- */
const collegamento = async (s) => location.origin + location.pathname + '#s=' + await codifica(s, lingua);
async function copiaTesto(t) { try { await navigator.clipboard.writeText(t); return true; } catch { const a = document.createElement('textarea'); a.value = t; document.body.append(a); a.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { /* sotto si avvisa */ } a.remove(); return ok; } }
let caricaQr;
async function disegnaQr(s) {
  const link = await collegamento(s); if (link.length > 2300) throw new Error('lunga');
  caricaQr ??= new Promise((ok, no) => { const x = document.createElement('script'); x.src = 'lib/qrcode.min.js'; x.onload = ok; x.onerror = () => { caricaQr = null; no(new Error('qr')); }; document.head.append(x); });
  await caricaQr;
  const q = window.qrcode(0, 'L'); q.addData(link); q.make();
  const n = q.getModuleCount(), k = 6, m = 4, c = document.createElement('canvas'); c.width = c.height = (n + m * 2) * k; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + m) * k, (y + m) * k, k, k);
  c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Codice QR della scheda');
  const d = document.createElement('div'); d.className = 'qr'; d.append(c); $('qr').replaceChildren(d); return d;
}
function scarica(nomeFile, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nomeFile; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); }
const inBase = (b) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
async function carica(f) {
  const x = JSON.parse(await f.text()); if (x?.app !== 'fattmastro' || !Array.isArray(x.schede)) throw new Error('Questo file non è una copia di Fatt Mastro.');
  let n = 0, saltate = 0; const foto = new Set();
  for (const m of Array.isArray(x.media) ? x.media : []) {
    const g = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(m?.dati || ''); if (!g || !/^[\w-]{1,60}$/.test(m.id)) continue;
    await A.metti('media', { id: m.id, blob: new Blob([Uint8Array.from(atob(g[2]), (c) => c.charCodeAt(0))], { type: g[1] }) }); foto.add(m.id);
  }
  for (const r of x.schede) {
    const s = schedaValida(r); if (!s) { saltate++; continue; }
    const mia = schede.find((y) => y.id === s.id); if (mia && mia.mod >= s.mod) continue;
    s.media = s.media.filter((m) => foto.has(m.id) || mia?.media?.some((y) => y.id === m.id)); if (s.id === 'esempio') s.demo = true;
    await A.metti('schede', s); schede = [...schede.filter((y) => y.id !== s.id), s]; n++;
  }
  for (const p of Array.isArray(x.prove) ? x.prove : []) {
    if (typeof p?.name !== 'string' || !p.name.trim() || !trova(p.sheet)) continue;
    const q = { sheet: p.sheet, name: p.name.trim().slice(0, 40), ver: Number(p.ver) || 0, quiz: true, work: !!(p.work && p.by), by: String(p.by || '').slice(0, 80), at: Number(p.at) || Date.now() }; q.id = idProva({ id: q.sheet }, q.name);
    const mia = prove.find((y) => y.id === q.id); if (mia && mia.at >= q.at) continue;
    await A.metti('prove', q); prove = [...prove.filter((y) => y.id !== q.id), q];
  }
  return `Copia caricata: ${n === 1 ? '1 scheda aggiornata' : n + ' schede aggiornate'}${saltate ? `, ${saltate} non leggibili` : ''}.`;
}

/* ---------- Azioni ---------- */
const F = {
  detta: avviaDettatura, ascolta: leggi,
  svuota(b) { if (!b.dataset.si) { b.dataset.si = 1; b.textContent = 'Tocca di nuovo per cancellare'; return; } bozza = VUOTA(); salvaBozza(); disegna(); },
  fase(b) { bozza.fase = b.dataset.v; if (b.dataset.v === 'segreti') bozza.i = bozza.steps.length - 1; salvaBozza(); disegna(); },
  dopoInfo() { if (bozza.title.trim().length < 3) return avviso('Scrivi il nome del lavoro.'); bozza.fase = 'passi'; salvaBozza(); disegna(); $('testo').focus(); },
  aggiungiPasso() { const t = bozza.testo.trim(); if (t.length < 3) return avviso('Scrivi o detta cosa fai.'); if (bozza.steps.length >= 30) return avviso('Una scheda può avere al massimo 30 passi. Dividi il lavoro in due.'); const vecchio = bozza.torna; const p = { id: vecchio?.id || nuovoId('p'), do: t, sign: vecchio?.sign || '', err: vecchio?.err || '' }; if (vecchio) bozza.steps.splice(Math.min(vecchio.pos, bozza.steps.length), 0, p); else bozza.steps.push(p); bozza.torna = null; bozza.testo = ''; salvaBozza(); disegna(true); $('testo').focus(); },
  cambiaPasso(b) { if (bozza.testo.trim()) return avviso('Prima aggiungi il passo che stai scrivendo.'); const i = +b.dataset.i, [p] = bozza.steps.splice(i, 1); bozza.torna = { ...p, pos: i }; bozza.testo = p.do; salvaBozza(); disegna(true); $('testo').focus(); },
  suPasso(b) { const i = +b.dataset.i, a = bozza.steps; [a[i - 1], a[i]] = [a[i], a[i - 1]]; salvaBozza(); disegna(true); },
  viaPasso(b) { bozza.steps.splice(+b.dataset.i, 1); salvaBozza(); disegna(true); },
  async accendiAI(b) { const c = $('codice').value.trim(); if (!c) return avviso('Scrivi il codice di accesso.'); try { const ok = await conAI(b, 'Controllo…', async () => { await AI.accendi(c); return true; }); if (ok) { disegna(true); avviso('AI accesa.'); } } catch (e) { avviso(e.message); } },
  spegniAI() { AI.spegni(); disegna(true); avviso('AI spenta.'); },
  async dividiAI(b) {
    if (bozza.racconto.trim().length < 40) return avviso('Racconta il lavoro con almeno due o tre frasi.');
    try {
      const x = await conAI(b, 'Divido in passi…', () => AI.chiedi('passi', { title: bozza.title, trade: bozza.trade, racconto: bozza.racconto })); if (!x || bozza.steps.length) return;
      const c = pulisci({ title: 'x', ...x }); if (c.steps.length < 2) throw new Error('Il racconto è troppo breve per ricavarne i passi. Aggiungi qualche dettaglio.');
      bozza.steps = c.steps.map((p) => ({ ...p, id: nuovoId('p') })); bozza.need ||= c.need.join('\n'); bozza.risk ||= c.risk; bozza.meteo ||= c.meteo; salvaBozza(); disegna(); avviso('Controlla i passi con il mastro: correggi quelli che non tornano.');
    } catch (e) { avviso(e.message); }
  },
  async traduciAI(b) { const s = qui(), l = lingua; try { const n = await conAI(b, 'Traduco…', () => AI.traduci(s.c, l)); const ora = trova(s.id); if (!n || !ora || (ora.ver || 0) !== (s.ver || 0)) return; await salva({ ...ora, tr: { ...ora.tr, [l]: n } }); disegna(true); } catch (e) { avviso(e.message); } },
  async chiediAI(b) {
    const q = $('domanda').value.trim(), s = qui(); if (q.length < 3) return;
    try { const x = await conAI(b, '…', () => AI.chiedi('chiedi', { lingua, domanda: q, c: tradotta(s) ? contenuto(s) : s.c })), p = $('risposta'); if (!p || typeof x?.risposta !== 'string') return; p.textContent = x.risposta; p.className = x.trovata === true ? 'mt' : 'mt wait'; } catch (e) { avviso(e.message); }
  },
  async finePassi(b) { if (bozza.testo.trim()) return avviso('C’è un passo scritto e non aggiunto. Aggiungilo o cancella il testo.');
    const chiave = JSON.stringify(bozza.steps.map((p) => [p.id, p.do]));
    if (AI.accesa() && bozza.dom?.chiave !== chiave) {
      try { const x = await conAI(b, 'Preparo le domande…', () => AI.chiedi('domande', { title: bozza.title, trade: bozza.trade, steps: bozza.steps })); if (!x) return; const d = { chiave, risk: typeof x.risk === 'string' ? x.risk.slice(0, 300) : '' }; for (const p of Array.isArray(x.steps) ? x.steps : []) if (bozza.steps.some((y) => y.id === p?.id)) d[p.id] = { sign: String(p.sign || '').slice(0, 300), err: String(p.err || '').slice(0, 300) }; bozza.dom = d; } catch (e) { bozza.dom = null; bozza.fase = 'segreti'; bozza.i = 0; salvaBozza(); disegna(); return avviso(e.message + ' Uso le domande fisse.'); }
    } bozza.fase = 'segreti'; bozza.i = 0; salvaBozza(); disegna(); $('sign').focus({ preventScroll: true }); },
  segretoPrima() { if (bozza.i) bozza.i--; else bozza.fase = 'passi'; salvaBozza(); disegna(); },
  segretoDopo() { if (bozza.i + 1 < bozza.steps.length) bozza.i++; else bozza.fase = 'fine'; salvaBozza(); disegna(); $('sign')?.focus({ preventScroll: true }); },
  async creaScheda(btn) {
    const b = bozza, per = PERICOLI.filter(([k]) => b.pericoli.includes(k)), aperti = [];
    if (per.length && !b.risk.trim()) aperti.push('Mancano le protezioni per questi pericoli: ' + per.map((p) => p[1].toLowerCase()).join('; ') + '.');
    else if (per.length) aperti.push('Verificare che le protezioni bastino per: ' + per.map((p) => p[1].toLowerCase()).join('; ') + '.');
    if (!b.risk.trim() && !per.length) aperti.push('Il mastro non ha indicato rischi: verificare che sia davvero così.');
    if (!b.steps.some((p) => p.sign.trim())) aperti.push('Nessun passo dice come capire che va bene.');
    let c = pulisci({ title: b.title, risk: b.risk, meteo: b.meteo, need: b.need.split('\n'), open: aperti, steps: b.steps, quiz: [] }), nota = '';
    if (AI.accesa()) try { const n = await conAI(btn, 'Sistemo la scheda…', () => AI.rifinisci(b, c, per.map((p) => p[1]))); if (!n) return; c = n; } catch (e) { nota = e.message; }
    const s = await salva({ id: nuovoId('s'), trade: b.trade.trim() || 'Mestiere non indicato', who: b.who.trim() || 'Nome non indicato', status: 'wait', tech: '', note: '', okAt: 0, ver: 0, at: Date.now(), c, tr: {}, media: [] });
    bozza = VUOTA(); salvaBozza(); lingua = 'it'; A.nota.set('lingua', 'it'); location.replace('#/scheda/' + s.id); if (nota) setTimeout(() => avviso(nota), 200);
  },
  async invia() { const s = qui(), url = await collegamento(s); if (navigator.share) { try { await navigator.share({ title: s.c.title, text: 'Scheda Fatt Mastro: ' + s.c.title, url }); return; } catch (e) { if (e.name === 'AbortError') return; } } avviso(await copiaTesto(url) ? 'Link copiato. Incollalo in un messaggio.' : 'Non riesco a copiare il link su questo browser.'); },
  async qr() { try { (await disegnaQr(qui())).scrollIntoView({ block: 'center' }); } catch (e) { avviso(e.message === 'lunga' ? 'La scheda è troppo lunga per un QR. Usa Invia il link.' : 'Non riesco a creare il QR.'); } },
  async stampa() { try { await disegnaQr(qui()); } catch { $('qr').textContent = ''; } window.print(); },
  async copiaRichiesta() { avviso(await copiaTesto(richiestaTraduzione({ ...qui().c, open: [], quiz: qui().c.quiz }, NOMI[lingua])) ? 'Richiesta copiata. Incollala nella tua AI, poi porta qui la risposta.' : 'Non riesco a copiare su questo browser.'); },
  async usaTraduzione() { const s = qui(); try { const t = leggiTraduzione({ ...s.c, open: [] }, $('incolla').value); await salva({ ...s, tr: { ...s.tr, [lingua]: t } }); avviso(''); disegna(); } catch (e) { avviso(e.message); } },
  async traduciQui(b) {
    const s = qui(), l = lingua; b.disabled = true; b.textContent = 'Traduco…';
    try {
      const op = { sourceLanguage: 'it', targetLanguage: l }; if (await window.Translator.availability(op) === 'unavailable') throw 0;
      const t = await window.Translator.create(op), f = async (x) => (x ? t.translate(x) : ''), g = async (a) => { const o = []; for (const x of a) o.push(await f(x)); return o; }, c = s.c;
      const n = pulisci({ title: await f(c.title), risk: await f(c.risk), meteo: await f(c.meteo), need: await g(c.need), open: [], steps: await (async () => { const o = []; for (const p of c.steps) o.push({ id: p.id, do: await f(p.do), sign: await f(p.sign), err: await f(p.err) }); return o; })(), quiz: await (async () => { const o = []; for (const q of c.quiz) o.push({ q: await f(q.q), o: await g(q.o), k: q.k }); return o; })() });
      if (!stessaForma({ ...c }, n) || trova(s.id)?.ver !== s.ver) throw 0;
      await salva({ ...trova(s.id), tr: { ...trova(s.id).tr, [l]: n } }); if (qui()?.id === s.id) disegna();
    } catch { avviso('Il browser non riesce a tradurre in questa lingua. Usa la richiesta da copiare.'); if (b.isConnected) { b.disabled = false; b.textContent = 'Traduci con il browser'; } }
  },
  async confermaMastro() { const s = qui(), by = $('mastro').value.trim(), x = provaDi(prove, s, nome); if (!x || !$('visto').checked || !by) return avviso('Il mastro deve confermare di aver visto il lavoro e scrivere il suo nome.'); await salvaProva({ ...x, work: true, by, at: Date.now() }); avviso(''); disegna(true); },
  async approva() { const v = [...document.querySelectorAll('[data-ok]')], t = $('tech').value.trim(); if (!v.every((x) => x.checked) || !t) return avviso('Prima spunta tutti i controlli e scrivi il nome del tecnico.'); await salva({ ...qui(), status: 'ok', tech: t, note: $('note').value.trim(), okAt: Date.now() }); disegna(); avviso('Scheda approvata.'); },
  async ritira() { await salva({ ...qui(), status: 'wait', tech: '', okAt: 0, note: '' }); disegna(true); },
  async viaFoto(b) { if (!b.dataset.si) { b.dataset.si = 1; b.textContent = 'Conferma'; return; } const s = qui(), id = b.dataset.id; await salva({ ...s, media: s.media.filter((m) => m.id !== id) }); await A.togli('media', id); URL.revokeObjectURL(indirizzi.get(id)); indirizzi.delete(id); disegna(true); },
  async elimina(b) { if (!b.dataset.si) { b.dataset.si = 1; b.textContent = 'Tocca di nuovo per confermare'; return; } const s = qui(); for (const m of s.media || []) await A.togli('media', m.id); for (const x of prove.filter((y) => y.sheet === s.id)) await A.togli('prove', x.id); await A.togli('schede', s.id); prove = prove.filter((y) => y.sheet !== s.id); schede = schede.filter((y) => y.id !== s.id); location.replace('#/'); },
  lezPrima() { fermaVoce(); lez.i--; disegna(); }, lezDopo() { fermaVoce(); avviso(''); lez.i++; disegna(); },
  rispondi(b) { risposte[lez.i - contenuto(qui()).steps.length - 1] = +b.dataset.j; disegna(true); document.querySelector(`[data-j="${b.dataset.j}"]`)?.focus({ preventScroll: true }); },
  async registra() { const s = qui(), n = $('nomeFine').value.trim(); if (!n) return avviso('Scrivi il nome di chi ha imparato.'); nome = n; A.nota.set('nome', n); if (!provaDi(prove, s, n)) await salvaProva({ id: idProva(s, n), sheet: s.id, ver: s.ver || 0, name: n, quiz: true, work: false, by: '', at: Date.now() }); location.replace('#/scheda/' + s.id); addEventListener('hashchange', () => setTimeout(() => $('percorso')?.scrollIntoView(), 50), { once: true }); },
  mSu(b) { raccogli(); const i = +b.dataset.i, a = mod.c.steps; [a[i - 1], a[i]] = [a[i], a[i - 1]]; disegna(true); },
  mVia(b) { raccogli(); mod.c.steps.splice(+b.dataset.i, 1); disegna(true); },
  mPiu() { raccogli(); if (mod.c.steps.length >= 30) return avviso('Una scheda può avere al massimo 30 passi.'); mod.c.steps.push({ id: nuovoId('p'), do: '', sign: '', err: '' }); disegna(true); $('m-d' + (mod.c.steps.length - 1)).focus(); },
  async mSalva() {
    raccogli(); const s = qui(), c = pulisci({ ...mod.c, quiz: [] }); if (!c.title || !c.steps.length) return avviso('Servono il nome del lavoro e almeno un passo.');
    const uguale = (x) => JSON.stringify([x.title, x.risk, x.meteo, x.need, x.steps]), stesso = uguale(c) === uguale(pulisci(s.c));
    if (stesso) c.quiz = s.c.quiz;
    const ids = new Set(c.steps.map((p) => p.id)), base = { ...s, trade: mod.trade.trim() || 'Mestiere non indicato', who: mod.who.trim() || 'Nome non indicato', c, media: (s.media || []).map((m) => (ids.has(m.step) ? m : { ...m, step: '' })) };
    await salva(stesso ? base : { ...base, tr: {}, status: 'wait', tech: '', okAt: 0, note: '', ver: (s.ver || 0) + 1 }); mod = null; if (!stesso) lingua = 'it'; location.replace('#/scheda/' + s.id);
  },
  async salvaArrivo() { const s = arrivo, mia = schede.find((x) => x.id === s.id), ids = new Set(s.c.steps.map((p) => p.id)); const tr = { ...(mia && mia.ver === s.ver && JSON.stringify(mia.c.steps) === JSON.stringify(s.c.steps) ? mia.tr : {}), ...s.tr }; await salva({ ...s, tr, demo: s.id === 'esempio', media: (mia?.media || []).map((m) => (ids.has(m.step) ? m : { ...m, step: '' })) }); location.replace('#/scheda/' + s.id); },
  async copia(b) {
    b.disabled = true; try { const m = []; for (const s of schede) for (const x of s.media || []) if (x.t === 'i') { const r = await A.leggi('media', x.id); if (r?.blob) m.push({ id: x.id, dati: await inBase(r.blob) }); }
      const g = new Date(), d = `${g.getFullYear()}-${String(g.getMonth() + 1).padStart(2, '0')}-${String(g.getDate()).padStart(2, '0')}`; scarica(`fatt-mastro-copia-${d}.json`, new Blob([JSON.stringify({ app: 'fattmastro', v: 1, schede, prove, media: m })], { type: 'application/json' })); avviso('Copia pronta: la trovi tra i file scaricati.');
    } finally { b.disabled = false; }
  },
};
async function salvaProva(x) { await A.metti('prove', x); prove = [...prove.filter((y) => y.id !== x.id), x]; }

document.addEventListener('click', async (e) => {
  const a = e.target.closest('[data-nome]'); if (a) { nome = a.dataset.nome; A.nota.set('nome', nome); }
  const b = e.target.closest('[data-f]'); if (!b || b.disabled) return;
  try { await F[b.dataset.f](b); } catch (er) { console.error(er); avviso(er?.name === 'QuotaExceededError' ? 'La memoria del telefono è piena. Togli qualche video o salva una copia.' : 'Qualcosa non ha funzionato. Riprova.'); }
});
document.addEventListener('input', (e) => {
  const t = e.target, k = t.dataset.b;
  if (k) { if (k === 'sign' || k === 'err') { bozza.steps[bozza.i][k] = t.value; const p = bozza.steps[bozza.i], b = document.querySelector('[data-f=segretoDopo]'); if (b) b.textContent = p.sign || p.err ? 'Avanti' : 'Avanti, qui non serve'; } else bozza[k] = t.value; salvaBozza(); }
  if (t.dataset.per) { bozza.pericoli = t.checked ? [...bozza.pericoli, t.dataset.per] : bozza.pericoli.filter((x) => x !== t.dataset.per); salvaBozza(); }
  if (t.id === 'cerca') { cerca = t.value; const p = t.selectionStart; disegna(true); $('cerca').focus(); $('cerca').setSelectionRange(p, p); }
});
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'lingua') { lingua = t.value; A.nota.set('lingua', lingua); pannello = ''; disegna(true); }
  if (t.id === 'nome') { nome = t.value.trim(); A.nota.set('nome', nome); const h = document.createElement('div'); h.innerHTML = percorso(qui()); $('percorso').replaceWith(h.firstElementChild); }
  const f = t.type === 'file' && t.files[0]; if (!f) return;
  if (t.id === 'ripristina') { try { const m = await carica(f); disegna(); avviso(m); } catch (er) { avviso(er instanceof SyntaxError ? 'Questo file non è una copia di Fatt Mastro.' : er.message || 'Copia non leggibile.'); } t.value = ''; }
  if (t.id === 'foto') {
    const s = qui(), passo = $('passoFoto').value, video = f.type.startsWith('video/'); avviso('Salvo il file…');
    try { if (video && f.size > 80e6) throw new Error('Il video supera 80 MB. Fanne uno più corto.'); let blob = f; if (!video) try { blob = await rimpicciolisci(f); } catch { throw new Error('Questo tipo di foto non si apre. Prova con un JPG.'); }
      const id = nuovoId('m'); await A.metti('media', { id, blob }); await salva({ ...s, media: [...(s.media || []), { id, t: video ? 'v' : 'i', step: passo }] }); avviso(''); if (qui()?.id === s.id) disegna(true);
    } catch (er) { avviso(er?.name === 'QuotaExceededError' ? 'La memoria del telefono è piena.' : er?.message || 'File non salvato.'); t.value = ''; }
  }
});
addEventListener('hashchange', cambia);
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); bloccoInstalla = e; $('installa').hidden = false; });
$('installa').addEventListener('click', async () => { await bloccoInstalla?.prompt(); bloccoInstalla = null; $('installa').hidden = true; });

await A.apri();
try { schede = (await A.tutti('schede')).filter((s) => s?.c?.steps); prove = await A.tutti('prove'); } catch { avviso('Non riesco a leggere le schede salvate. Ricarica la pagina.'); }
await cambia();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
