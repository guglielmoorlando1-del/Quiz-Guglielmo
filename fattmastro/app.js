import { LINGUE, domande, daVecchia, unisci, codifica, decodifica, idProva, provaDi, livello } from './scheda.js';
import { L, LIVELLI } from './lingue.js';
import { ESEMPIO } from './esempio.js';
import * as A from './archivio.js';

const $ = (i) => document.getElementById(i);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const data = (t) => new Date(t).toLocaleDateString('it-IT');
const dir = (l) => `lang="${l}" dir="${l === 'ar' ? 'rtl' : 'ltr'}"`;
let schede = [], prove = [], nome = A.nota.get('nome', ''), lingua = A.nota.get('lingua', 'it'), lez = null, risposte = {}, installa = null;
if (!LINGUE[lingua]) lingua = 'it';

const tutte = () => [...schede.filter((s) => s.id !== 'esempio').reverse(), ESEMPIO];
const trova = (id) => tutte().find((s) => s.id === id);
const avviso = (t) => { $('msg').textContent = t || ''; };
/* La lingua scelta, se la scheda ce l'ha; altrimenti la prima disponibile. */
const lin = (s) => (s.t[lingua] ? lingua : Object.keys(s.t)[0]);
const strada = () => { const [, v = '', id = ''] = location.hash.split('/'); return { v, id }; };
const qui = () => trova(strada().id);

const scegliLingua = (s) => { const k = Object.keys(s.t); return k.length > 1 ? `<div class="lingue" role="group" aria-label="Lingua">${k.map((l) => `<button data-f="lingua" data-l="${l}" lang="${l}" aria-pressed="${l === lin(s)}">${LINGUE[l]}</button>`).join('')}</div>` : ''; };
const semaforo = (s, l) => `<p class="wait ${s.tech ? 'ok' : ''}">${esc(s.tech ? L[l].ok + ' ' + s.tech + (s.okAt ? ', ' + data(s.okAt) : '') : L[l].wait)}</p>`;
const automatica = (s, l) => (l !== 'it' && !s.rivista.includes(l) ? `<p class="mid sm">${esc(L[l].auto)}</p>` : '');
const voci = (c, l) => `${c.risk ? `<p class="risk"><b>${esc(L[l].risk)}:</b> ${esc(c.risk)}</p>` : ''}${c.need.length ? `<h3>${esc(L[l].need)}</h3><ul>${c.need.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
const passo = (p, l) => `${p.sign ? `<p><b>${esc(L[l].sign)}:</b> ${esc(p.sign)}</p>` : ''}${p.err ? `<p class="er"><b>${esc(L[l].err)}:</b> ${esc(p.err)}</p>` : ''}`;
const scala = (n, l) => `<div class="lv">${LIVELLI.map((a, i) => `<div class="${i === n ? 'on' : ''}" ${i === n ? 'aria-current="step"' : ''}><span lang="it">${a}</span><small>${esc(L[l].lv[i])}</small></div>`).join('')}</div>`;

function vCasa() {
  const imp = prove.map((x) => ({ x, s: trova(x.sheet) })).filter((y) => y.s && y.x.ver === y.s.ver).sort((a, b) => b.x.at - a.x.at);
  return `${A.stabile ? '' : '<p class="wait">Questo browser non salva i dati. Per ritrovare le schede esci dalla navigazione privata.</p>'}
  <p class="grande">Inquadra con la fotocamera il QR sul cartello del cantiere. La lezione si apre da sola.</p>
  <h2 class="mtt">Lavori</h2>${tutte().map((s) => { const l = lin(s); return `<a class="item" href="#/impara/${esc(s.id)}"><h3 ${dir(l)}>${esc(s.t[l].title)}</h3><span class="mid">${esc(s.trade)} · ${esc(s.who)}</span><span class="st ${s.tech ? 'ok' : ''}">${s.tech ? 'Approvata' : 'Da controllare'}</span></a>`; }).join('')}
  ${imp.length ? `<h2 class="mtt">Chi sta imparando</h2>${imp.map(({ x, s }) => `<a class="item" href="#/scheda/${esc(s.id)}" data-nome="${esc(x.name)}"><h3>${esc(x.name)}</h3><span class="mid">${esc(s.t[lin(s)].title)}</span><span class="st ${x.work ? 'ok' : ''}">${LIVELLI[livello(x)]}</span></a>`).join('')}` : ''}
  <details class="mtt"><summary>Come funziona</summary><ol><li>Un mastro racconta un lavoro e un tecnico lo controlla.</li><li>Chi impara inquadra il QR, legge o ascolta un passo alla volta e risponde alle domande.</li><li>Poi fa il lavoro. Se un mastro lo vede e lo conferma, è fatt mastro di quel lavoro.</li></ol><p class="mt">Non è un attestato. Non sostituisce la formazione obbligatoria sulla sicurezza né le schede tecniche dei prodotti.</p></details>
  <details><summary>I tuoi dati</summary><p>Schede e nomi restano su questo telefono: l'app non li invia a nessuno. Se cancelli i dati del browser si perdono.</p><p class="mt">Il QR contiene il testo della scheda, quindi dopo la prima apertura funziona anche senza rete.</p></details>`;
}

function vImpara(s) {
  const l = lin(s), x = L[l], c = s.t[l], q = domande(c.steps, x), n = c.steps.length;
  if (!lez || lez.id !== s.id || lez.ver !== s.ver) { lez = { id: s.id, ver: s.ver, i: 0 }; risposte = {}; }
  const i = lez.i, tot = n + 1 + q.length, qi = i - n - 1; let corpo, puo = true;
  if (i === 0) corpo = `<h1 class="tit">${esc(c.title)}</h1>${semaforo(s, l)}${voci(c, l)}`;
  else if (i <= n) corpo = `<p class="do">${esc(c.steps[i - 1].do)}</p>${passo(c.steps[i - 1], l)}${i === n && c.meteo ? `<p><b>${esc(x.meteo)}:</b> ${esc(c.meteo)}</p>` : ''}`;
  else if (qi < q.length) { const d = q[qi], r = risposte[qi]; puo = r === d.k; corpo = `<p class="do">${esc(d.q)}</p><div class="q">${d.o.map((o, j) => `<button data-f="rispondi" data-j="${j}" class="${r === j ? (j === d.k ? 'yes' : 'no') : ''}">${esc(o)}</button>`).join('')}</div><p role="status"><b>${r === undefined ? '' : esc(puo ? x.right : x.wrong)}</b></p>`; }
  else return `<div class="lez" ${dir(l)}><div class="corpo"><h1 class="tit">${esc(q.length ? x.done : x.read)}</h1>${semaforo(s, l)}<label for="nome">${esc(x.name)}</label><input id="nome" maxlength="40" value="${esc(nome)}" autocomplete="off"></div><div class="nav"><button data-f="lezPrima">${esc(x.back)}</button><button class="go" data-f="registra">${esc(x.save)}</button></div></div>`;
  return `<div class="lez" ${dir(l)}>${i ? `<progress max="${tot}" value="${i}" aria-label="${esc(x.step)}"></progress><p class="n">${i <= n ? `${esc(x.step)} ${i} / ${n}` : `${esc(x.test)} ${qi + 1} / ${q.length}`}</p>` : scegliLingua(s)}
  <div class="corpo" id="lettura">${corpo}</div>
  ${i ? '' : `${automatica(s, l)}<p><a class="torna" href="#/scheda/${esc(s.id)}">${esc(x.all)}</a></p>`}
  <div class="nav">${window.speechSynthesis ? `<button class="solo" data-f="ascolta">${esc(x.listen)}</button>` : ''}${i ? `<button data-f="lezPrima">${esc(x.back)}</button>` : ''}<button class="go ${i ? '' : 'solo'}" data-f="lezDopo" ${puo ? '' : 'disabled'}>${esc(i ? x.next : x.start)}</button></div></div>`;
}

function vScheda(s) {
  const l = lin(s), x = L[l], c = s.t[l], p = provaDi(prove, s, nome), n = livello(p);
  return `<div class="no-p">${scegliLingua(s)}</div>
  ${p ? `<section class="box no-p" id="percorso"><div ${dir(l)}><h3 dir="auto">${esc(p.name)}</h3>${scala(n, l)}${n === 1 ? `<p class="mt">${esc(s.tech ? x.call : x.wait)}</p>` : ''}</div>
  ${n === 1 && s.tech ? `<div class="mastro"><h3>Per il mastro</h3><label class="ck"><input type="checkbox" id="visto">Ho visto il lavoro finito ed è fatto bene</label><label for="mastro">Il tuo nome</label><input id="mastro" maxlength="80" autocomplete="off"><div class="row"><button class="go" data-f="conferma">È fatt mastro</button></div></div>` : ''}
  ${n === 2 ? `<div class="done"><svg viewBox="0 0 512 512" aria-hidden="true"><circle cx="256" cy="256" r="256" fill="#23408e"/><path d="M118 306 286 118Q414 184 386 324Z" fill="#fff"/><path d="M252 316 286 354 188 436Q164 446 152 430T160 398Z" fill="#c9573a"/></svg><div><h3>${esc(p.name)} è fatt mastro</h3><p dir="auto">${esc(c.title)}</p><p class="sm">Confermato da ${esc(p.by)}, ${data(p.at)}</p></div></div>` : ''}
  <p class="mid sm mt">Vale per questo lavoro. Non è un attestato e non sostituisce la formazione obbligatoria.</p></section>` : ''}
  <article ${dir(l)}><h1 class="tit mt">${esc(c.title)}</h1><p class="mid mt" dir="ltr">${esc(s.trade)} · ${esc(s.who)}</p>${semaforo(s, l)}${automatica(s, l)}
  <div class="row no-p"><a class="btn go wide" href="#/impara/${esc(s.id)}">${esc(x.learn)}</a></div>
  ${voci(c, l)}<div class="mt">${c.steps.map((y, i) => `<div class="step"><b>${i + 1}</b><div><p class="do">${esc(y.do)}</p>${passo(y, l)}</div></div>`).join('')}</div>${c.meteo ? `<p class="mt"><b>${esc(x.meteo)}:</b> ${esc(c.meteo)}</p>` : ''}</article>
  <div class="row no-p"><button data-f="invia">Invia la scheda</button><button data-f="stampa">Stampa</button>${s.id === 'esempio' ? '' : '<button data-f="elimina">Elimina</button>'}</div>`;
}

function disegna(tieni) {
  const { v, id } = strada(), s = id && trova(id), y = scrollY; let h;
  if (v === 'impara' && s) h = vImpara(s); else if (v === 'scheda' && s) h = vScheda(s); else if (!v) h = vCasa(); else { location.replace('#/'); return; }
  $('hero').hidden = !!v; $('vista').innerHTML = h; document.title = s ? s.t[lin(s)].title + ' · Fatt Mastro' : 'Fatt Mastro';
  scrollTo(0, tieni ? y : 0);
}
async function cambia() {
  window.speechSynthesis?.cancel(); avviso('');
  if (location.hash.startsWith('#s=')) {
    const cod = location.hash.slice(3); history.replaceState(null, '', location.pathname + '#/');
    try {
      const nuova = await decodifica(cod), l = Object.keys(nuova.t);
      if (l.length === 1 || !nuova.t[lingua]) { lingua = l[0]; A.nota.set('lingua', lingua); }
      let vecchio = false;
      if (nuova.id !== 'esempio') { const u = unisci(schede.find((x) => x.id === nuova.id), nuova); vecchio = u.vecchio; schede = [...schede.filter((x) => x.id !== nuova.id), u.scheda]; await A.metti('schede', u.scheda).catch(() => {}); navigator.storage?.persist?.().catch(() => {}); }
      lez = null; history.replaceState(null, '', '#/impara/' + nuova.id); disegna(); if (vecchio) avviso('Questo cartello è vecchio: ti mostro la versione più nuova, già salvata qui.');
    } catch { disegna(); avviso('Il QR è rovinato o incompleto. Inquadralo di nuovo.'); }
    return;
  }
  if (strada().v !== 'impara') lez = null;
  disegna(); $('vista').focus({ preventScroll: true });
}

function leggi(b) {
  const v = window.speechSynthesis, l = lin(qui()); if (v.speaking) { v.cancel(); b.textContent = L[l].listen; return; }
  const u = new SpeechSynthesisUtterance([...$('lettura').querySelectorAll('h1,h3,p,li,.q button')].map((x) => x.textContent).filter(Boolean).join('. ')), vv = v.getVoices(), mia = vv.find((x) => x.lang.slice(0, 2).toLowerCase() === l);
  if (vv.length && !mia) return avviso(L[l].novoice);
  u.lang = mia?.lang || L[l].voce; if (mia) u.voice = mia; u.rate = 0.9; u.onend = u.onerror = () => { if (b.isConnected) b.textContent = L[l].listen; };
  v.speak(u); b.textContent = L[l].stop;
}
async function salvaProva(x) { await A.metti('prove', x); prove = [...prove.filter((y) => y.id !== x.id), x]; }
const F = {
  lingua(b) { window.speechSynthesis?.cancel(); lingua = b.dataset.l; A.nota.set('lingua', lingua); disegna(true); document.querySelector(`[data-l="${lingua}"]`)?.focus({ preventScroll: true }); },
  ascolta: leggi,
  lezPrima() { window.speechSynthesis?.cancel(); lez.i--; disegna(); }, lezDopo() { window.speechSynthesis?.cancel(); avviso(''); lez.i++; disegna(); },
  rispondi(b) { const s = qui(); risposte[lez.i - s.t[lin(s)].steps.length - 1] = +b.dataset.j; disegna(true); document.querySelector(`[data-j="${b.dataset.j}"]`)?.focus({ preventScroll: true }); },
  async registra() { const s = qui(), n = $('nome').value.trim(); if (!n) return $('nome').focus(); nome = n; A.nota.set('nome', n); if (!provaDi(prove, s, n)) await salvaProva({ id: idProva(s, n), sheet: s.id, ver: s.ver, name: n, quiz: true, work: false, by: '', at: Date.now() }); location.replace('#/scheda/' + s.id); },
  async conferma() { const s = qui(), by = $('mastro').value.trim(), x = provaDi(prove, s, nome); if (!x || !$('visto').checked || !by) return avviso('Il mastro deve spuntare la conferma e scrivere il suo nome.'); await salvaProva({ ...x, work: true, by, at: Date.now() }); avviso(''); disegna(); },
  async invia() {
    const s = qui(), l = lin(s), url = location.origin + location.pathname + '#s=' + await codifica(s, Object.keys(s.t));
    if (navigator.share) try { await navigator.share({ title: s.t[l].title, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); avviso('Link copiato. Incollalo in un messaggio.'); } catch { avviso('Questo browser non permette di copiare il link.'); }
  },
  stampa() { window.print(); },
  async elimina(b) { if (!b.dataset.si) { b.dataset.si = 1; b.textContent = 'Tocca di nuovo per eliminare'; return; } const s = qui(); await A.togli('schede', s.id); for (const x of prove.filter((y) => y.sheet === s.id)) await A.togli('prove', x.id); schede = schede.filter((x) => x.id !== s.id); prove = prove.filter((x) => x.sheet !== s.id); location.replace('#/'); },
};
document.addEventListener('click', async (e) => {
  const a = e.target.closest('[data-nome]'); if (a) { nome = a.dataset.nome; A.nota.set('nome', nome); }
  const b = e.target.closest('[data-f]'); if (!b || b.disabled) return;
  try { await F[b.dataset.f](b); } catch (er) { console.error(er); avviso('Qualcosa non ha funzionato. Riprova.'); }
});
addEventListener('hashchange', cambia);
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installa = e; $('installa').hidden = false; });
$('installa').addEventListener('click', async () => { await installa?.prompt(); installa = null; $('installa').hidden = true; });
window.speechSynthesis?.getVoices();

await A.apri();
try { schede = (await A.tutti('schede')).map(daVecchia).filter((s) => s && s.id !== 'esempio'); prove = await A.tutti('prove'); } catch { avviso('Non riesco a leggere le schede salvate. Ricarica la pagina.'); }
await cambia();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
