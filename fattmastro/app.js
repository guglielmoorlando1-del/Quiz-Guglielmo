import { LINGUE, domande, daVecchia, unisci, codifica, decodifica, idProva, provaDi, livello } from './scheda.js';
import { L, LIVELLI } from './lingue.js';
import { icona, indovina } from './icone.js';
import { ESEMPIO } from './esempio.js';
import * as A from './archivio.js';

const $ = (i) => document.getElementById(i);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const data = (t) => new Date(t).toLocaleDateString('it-IT');
const dir = (l) => `lang="${l}" dir="${l === 'ar' ? 'rtl' : 'ltr'}"`;
const tratto = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const SI = tratto('<path d="M4 13 9.5 18.5 20 6"/>'), NO = tratto('<path d="M6 6 18 18M18 6 6 18"/>'), INDIETRO = tratto('<path d="M15 5 8 12 15 19"/>'), STOP = tratto('<path d="M12 6V13M12 18V18.2"/>');
const VOCE = tratto('<path d="M4 10V14H7L12 18V6L7 10ZM16 9Q18 12 16 15M19 6Q23 12 19 18"/>');
const nota = (svg, t, x, k = '') => `<div class="nota ${k}">${svg}<p><b>${esc(t)}</b>${esc(x)}</p></div>`;
const OCCHIO = '<svg viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="24" fill="#23408e"/><path d="M14 50Q50 14 86 50Q50 86 14 50Z" fill="#fff"/><circle cx="50" cy="50" r="14" fill="#ffd21f"/><circle cx="50" cy="50" r="6" fill="#101a35"/></svg>';
const CROCE = '<svg viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="24" fill="#a3231a"/><path d="M30 30 70 70M70 30 30 70" stroke="#fff" stroke-width="12" stroke-linecap="round"/></svg>';
const CASCO = `<svg viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="24" fill="#23408e"/><g transform="translate(16 14) scale(.68)">${icona('casco').replace(/<\/?svg[^>]*>/g, '')}</g></svg>`;

const conosciute = Object.keys(LINGUE), delTelefono = (navigator.languages || []).map((x) => x.slice(0, 2)).find((x) => conosciute.includes(x));
let schede = [], prove = [], nome = A.nota.get('nome', ''), lingua = A.nota.get('lingua', '') || delTelefono || 'it', lez = null, risposte = {}, voce = false, installa = null;
if (!LINGUE[lingua]) lingua = 'it';

const tutte = () => [...schede.filter((s) => s.id !== 'esempio').reverse(), ESEMPIO];
const trova = (id) => tutte().find((s) => s.id === id);
const avviso = (t) => { $('msg').textContent = t || ''; };
const lin = (s) => (s.t[lingua] ? lingua : Object.keys(s.t)[0]);
const strada = () => { const [, v = '', id = ''] = location.hash.split('/'); return { v, id }; };
const qui = () => trova(strada().id);
/* Il pittogramma arriva dal QR; se manca si ricava dal testo italiano, quando c'è. */
const fig = (s, i) => s.t[lin(s)].steps[i].ic || (s.t.it ? indovina(s.t.it.steps[i]?.do) : 'cazzuola');

const scegliLingua = (s) => { const k = Object.keys(s.t); return k.length > 1 ? `<div class="lingue" role="group" aria-label="Lingua">${k.map((l) => `<button data-f="lingua" data-l="${l}" lang="${l}" aria-pressed="${l === lin(s)}">${LINGUE[l]}</button>`).join('')}</div>` : '<span class="lingue"></span>'; };
const semaforo = (s, l) => `<p class="appr ${s.tech ? '' : 'no'}">${s.tech ? SI : STOP}<span>${esc(s.tech ? L[l].ok + ' ' + s.tech + (s.okAt ? ', ' + data(s.okAt) : '') : L[l].wait)}</span></p>`;
const automatica = (s, l) => (l !== 'it' && !s.rivista.includes(l) ? `<p class="mid sm mt">${esc(L[l].auto)}</p>` : '');
const serve = (c, l) => (c.need.length ? `<h3 class="mtt">${esc(L[l].need)}</h3><ul class="serve">${c.need.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
const rischio = (c, l) => (c.risk ? nota(CASCO, L[l].risk, c.risk, 'no') : '');

function vCasa() {
  const imp = prove.map((x) => ({ x, s: trova(x.sheet) })).filter((y) => y.s && y.x.ver === y.s.ver).sort((a, b) => b.x.at - a.x.at);
  return `<div class="fascia"><div class="w apri"><h1>Nisciuno nasce ’mparato</h1><p>Inquadra il QR sul cartello del cantiere: la lezione parte da sola.</p><div class="tre"><div>${icona('guardare')}Inquadri</div><div>${icona('toccare')}Impari</div><div>${icona('cazzuola')}Ti fai mastro</div></div></div></div>
  <div class="w pag">${A.stabile ? '' : '<p class="appr no">Questo browser non salva i dati. Per ritrovare le schede esci dalla navigazione privata.</p>'}
  <h2>Lavori</h2>${tutte().map((s) => { const l = lin(s); return `<a class="item" href="#/impara/${esc(s.id)}"><span class="tes">${icona(fig(s, 0))}</span><div><h3 ${dir(l)}>${esc(s.t[l].title)}</h3><span class="mid">${esc(s.trade)}</span><span class="st ${s.tech ? 'ok' : 'no'}">${s.tech ? 'Approvata' : s.id === 'esempio' ? 'Esempio, da controllare' : 'Da controllare'}</span></div></a>`; }).join('')}
  ${imp.length ? `<h2 class="mtt">Chi sta imparando</h2>${imp.map(({ x, s }) => `<a class="item" href="#/scheda/${esc(s.id)}" data-nome="${esc(x.name)}"><span class="tes">${icona(x.work ? 'cazzuola' : fig(s, 0))}</span><div><h3>${esc(x.name)}</h3><span class="mid">${esc(s.t[lin(s)].title)}</span><span class="st">${LIVELLI[livello(x)]}</span></div></a>`).join('')}` : ''}
  <div class="mtt"><details><summary>Come funziona</summary><ol><li>Un mastro racconta un lavoro e un tecnico lo controlla.</li><li>Chi impara inquadra il QR, legge o ascolta un passo alla volta e risponde alle domande.</li><li>Poi fa il lavoro. Se un mastro lo vede e lo conferma, è fatt mastro di quel lavoro.</li></ol><p class="mt">Non è un attestato. Non sostituisce la formazione obbligatoria sulla sicurezza né le schede tecniche dei prodotti.</p></details>
  <details><summary>I tuoi dati</summary><p>Schede e nomi restano su questo telefono: l'app non li invia a nessuno. Se cancelli i dati del browser si perdono. Dopo la prima apertura funziona anche senza rete.</p></details></div></div>`;
}

const parla = (x) => (window.speechSynthesis ? `<button class="tondo" data-f="ascolta" aria-pressed="${voce}" aria-label="${esc(voce ? x.stop : x.listen)}">${VOCE}</button>` : '');
function vImpara(s) {
  const l = lin(s), x = L[l], c = s.t[l], q = domande(c.steps, x), n = c.steps.length;
  if (!lez || lez.id !== s.id || lez.ver !== s.ver) { lez = { id: s.id, ver: s.ver, i: 0 }; risposte = {}; }
  const i = lez.i, tot = n + q.length, qi = i - n - 1;
  if (i === 0) return `<div class="lez" ${dir(l)}><div class="fascia"><div class="w intro" id="lettura"><div class="barra"><a class="btn tondo" href="#/" aria-label="${esc(x.close)}">${NO}</a>${scegliLingua(s)}${parla(x)}</div><h1>${esc(c.title)}</h1><div class="film" aria-hidden="true">${c.steps.slice(0, 8).map((_, j) => `<span>${icona(fig(s, j))}</span>`).join('')}</div></div></div>
   <div class="w testo">${semaforo(s, l)}${rischio(c, l)}${serve(c, l)}${automatica(s, l)}<p class="mt"><a class="btn wide" href="#/scheda/${esc(s.id)}">${esc(x.all)}</a></p></div><div class="nav"><div class="w"><button class="go" data-f="lezDopo">${esc(x.start)}</button></div></div></div>`;
  if (i > tot) return `<div class="lez" ${dir(l)}><div class="fascia"><div class="w"><div class="barra"><a class="btn tondo" href="#/scheda/${esc(s.id)}" aria-label="${esc(x.close)}">${NO}</a><div class="tacche">${'<i class="si"></i>'.repeat(tot)}</div></div><div class="scena">${icona('cazzuola')}</div></div></div>
   <div class="w testo"><h2>${esc(q.length ? x.done : x.read)}</h2><label for="nome">${esc(x.name)}</label><input id="nome" maxlength="40" value="${esc(nome)}" autocomplete="given-name" enterkeyhint="done"></div><div class="nav"><div class="w"><button class="ind" data-f="lezPrima" aria-label="${esc(x.back)}">${INDIETRO}</button><button class="go" data-f="registra">${esc(x.save)}</button></div></div></div>`;
  const testa = `<div class="fascia"><div class="w"><div class="barra"><a class="btn tondo" href="#/" aria-label="${esc(x.close)}">${NO}</a><div class="tacche" role="img" aria-label="${i} / ${tot}">${Array.from({ length: tot }, (_, j) => `<i class="${j < i ? 'si' : ''}"></i>`).join('')}</div>${parla(x)}</div>`;
  let corpo, puo = true, scena;
  if (i <= n) { const p = c.steps[i - 1]; scena = icona(fig(s, i - 1)); corpo = `<p class="n">${esc(x.step)} ${i} / ${n}</p><p class="do">${esc(p.do)}</p>${p.sign ? nota(OCCHIO, x.sign, p.sign) : ''}${p.err ? nota(CROCE, x.err, p.err, 'no') : ''}${i === n && c.meteo ? `<p class="mt"><b>${esc(x.meteo)}:</b> ${esc(c.meteo)}</p>` : ''}`; }
  else { const d = q[qi], r = risposte[qi]; puo = r === d.k; corpo = `<p class="n">${esc(x.test)} ${qi + 1} / ${q.length}</p><p class="do">${esc(d.q)}</p><div class="q">${d.o.map((o, j) => `<button data-f="rispondi" data-j="${j}" class="${r === j ? (j === d.k ? 'yes' : 'no') : ''}"><span>${esc(o)}</span>${r === j ? (j === d.k ? SI : NO) : ''}</button>`).join('')}</div><p class="esito" role="status">${r === undefined ? '' : esc(puo ? x.right : x.wrong)}</p>`; }
  return `<div class="lez entra" ${dir(l)}>${testa}${scena ? `<div class="scena">${scena}</div>` : '<div class="mt"></div>'}</div></div><div class="w testo" id="lettura">${corpo}</div><div class="nav"><div class="w"><button class="ind" data-f="lezPrima" aria-label="${esc(x.back)}">${INDIETRO}</button><button class="go" data-f="lezDopo" ${puo ? '' : 'disabled'}>${esc(x.next)}</button></div></div></div>`;
}

function vScheda(s) {
  const l = lin(s), x = L[l], c = s.t[l], p = provaDi(prove, s, nome), n = livello(p);
  return `<div class="fascia"><div class="w intro"><div class="barra no-p">${scegliLingua(s)}</div><h1 ${dir(l)}>${esc(c.title)}</h1><p class="mt">${esc(s.trade)} · ${esc(s.who)}</p></div></div><div class="w pag">
  ${p ? `<section class="box no-p" id="percorso">${n === 2 ? `<div class="done"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="49" fill="#ffd21f"/><circle cx="50" cy="50" r="42" fill="#23408e"/><g transform="translate(21 20) scale(.58)">${icona('cazzuola').replace(/<\/?svg[^>]*>/g, '')}</g></svg><h3>${esc(p.name)} è fatt mastro</h3><p dir="auto">${esc(c.title)}</p><p class="sm">Confermato da ${esc(p.by)}, ${data(p.at)}</p></div>` : `<div ${dir(l)}><h2 dir="auto">${esc(p.name)}</h2><div class="lv">${LIVELLI.map((a, i) => `<div class="${i === n ? 'on' : i < n ? 'fa' : ''}" ${i === n ? 'aria-current="step"' : ''}><span lang="it">${a}</span><small>${esc(x.lv[i])}</small></div>`).join('')}</div><p class="mt"><b>${esc(s.tech ? x.call : x.wait)}</b></p></div>`}
  ${n === 1 && s.tech ? `<div class="mastro"><h3>Per il mastro</h3><label class="ck"><input type="checkbox" id="visto">Ho visto il lavoro finito ed è fatto bene</label><label for="mastro">Il tuo nome</label><input id="mastro" maxlength="80" autocomplete="off"><div class="row"><button class="go wide" data-f="conferma">È fatt mastro</button></div></div>` : ''}
  <p class="mid sm mt">Vale per questo lavoro. Non è un attestato e non sostituisce la formazione obbligatoria.</p></section>` : ''}
  <article ${dir(l)}>${semaforo(s, l)}${automatica(s, l)}<div class="row no-p"><a class="btn go wide" href="#/impara/${esc(s.id)}">${esc(x.learn)}</a></div>
  ${rischio(c, l)}${serve(c, l)}<div class="mtt">${c.steps.map((y, i) => `<div class="step"><span class="tes">${icona(fig(s, i))}</span><div><p class="do">${i + 1}. ${esc(y.do)}</p>${y.sign ? `<p class="mt"><b>${esc(x.sign)}:</b> ${esc(y.sign)}</p>` : ''}${y.err ? `<p class="er"><b>${esc(x.err)}:</b> ${esc(y.err)}</p>` : ''}</div></div>`).join('')}</div>${c.meteo ? `<p class="mt"><b>${esc(x.meteo)}:</b> ${esc(c.meteo)}</p>` : ''}</article>
  <div class="row no-p"><button data-f="invia">Invia la scheda</button><button data-f="stampa">Stampa</button>${s.id === 'esempio' ? '' : '<button data-f="elimina">Elimina</button>'}</div></div>`;
}

function disegna(tieni) {
  const { v, id } = strada(), s = id && trova(id), y = scrollY; let h;
  if (v === 'impara' && s) h = vImpara(s); else if (v === 'scheda' && s) h = vScheda(s); else if (!v) h = vCasa(); else { location.replace('#/'); return; }
  document.querySelector('.top').hidden = v === 'impara'; $('vista').innerHTML = h; if (tieni) $('vista').querySelector('.entra')?.classList.remove('entra'); document.title = s ? s.t[lin(s)].title + ' · Fatt Mastro' : 'Fatt Mastro';
  scrollTo(0, tieni ? y : 0); if (voce && v === 'impara' && !tieni) pronuncia();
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
  if (strada().v !== 'impara') { lez = null; voce = false; }
  disegna(); $('vista').focus({ preventScroll: true });
}

/* Una volta acceso, l'ascolto prosegue da solo a ogni passo. */
function spegniVoce() { voce = false; window.speechSynthesis.cancel(); const b = document.querySelector('[data-f=ascolta]'); if (b) b.setAttribute('aria-pressed', 'false'); }
function pronuncia() {
  const v = window.speechSynthesis, l = lin(qui()), z = $('lettura'); if (!z) return; v.cancel();
  const vv = v.getVoices(), mia = vv.find((x) => x.lang.slice(0, 2).toLowerCase() === l); if (vv.length && !mia) { spegniVoce(); return avviso(L[l].novoice); }
  const zona = lez.i === 0 ? document.querySelectorAll('.intro h1,.appr span,.nota p,.serve li') : z.querySelectorAll('.do,.nota p,.q button span'), u = new SpeechSynthesisUtterance([...zona].map((e) => [...e.childNodes].map((n) => n.textContent).join(': ')).join('. '));
  u.lang = mia?.lang || L[l].voce; if (mia) u.voice = mia; u.rate = 0.9; v.speak(u);
}
async function salvaProva(x) { await A.metti('prove', x); prove = [...prove.filter((y) => y.id !== x.id), x]; }
const F = {
  lingua(b) { lingua = b.dataset.l; A.nota.set('lingua', lingua); disegna(true); if (voce) pronuncia(); document.querySelector(`[data-l="${lingua}"]`)?.focus({ preventScroll: true }); },
  ascolta(b) { if (voce) return spegniVoce(); voce = true; b.setAttribute('aria-pressed', 'true'); pronuncia(); },
  lezPrima() { window.speechSynthesis?.cancel(); lez.i--; disegna(); }, lezDopo() { window.speechSynthesis?.cancel(); avviso(''); lez.i++; disegna(); $('nome')?.focus({ preventScroll: true }); },
  rispondi(b) { const s = qui(); risposte[lez.i - s.t[lin(s)].steps.length - 1] = +b.dataset.j; disegna(true); document.querySelector(`[data-j="${b.dataset.j}"]`)?.focus({ preventScroll: true }); if (b.dataset.j && !document.querySelector('[data-f=lezDopo]').disabled) navigator.vibrate?.(30); },
  async registra() { const s = qui(), n = $('nome').value.trim(); if (!n) return $('nome').focus(); nome = n; A.nota.set('nome', n); if (!provaDi(prove, s, n)) await salvaProva({ id: idProva(s, n), sheet: s.id, ver: s.ver, name: n, quiz: true, work: false, by: '', at: Date.now() }); location.replace('#/scheda/' + s.id); },
  async conferma() { const s = qui(), by = $('mastro').value.trim(), x = provaDi(prove, s, nome); if (!x || !$('visto').checked || !by) return avviso('Il mastro deve spuntare la conferma e scrivere il suo nome.'); await salvaProva({ ...x, work: true, by, at: Date.now() }); avviso(''); disegna(); navigator.vibrate?.([40, 60, 120]); },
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
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'nome') F.registra(); });
/* Scorrere col dito vale come Avanti e Indietro, nel verso di lettura. */
let tocco = null;
document.addEventListener('touchstart', (e) => { tocco = lez && e.touches.length === 1 && !e.target.closest('input') ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!tocco || !lez) return; const t = e.changedTouches[0], dx = t.clientX - tocco[0], dy = t.clientY - tocco[1]; tocco = null;
  if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2) return;
  document.querySelector((dx < 0) !== (lin(qui()) === 'ar') ? '[data-f=lezDopo]:not(:disabled)' : '[data-f=lezPrima]')?.click();
}, { passive: true });
addEventListener('hashchange', cambia);
addEventListener('pagehide', () => window.speechSynthesis?.cancel());
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installa = e; $('installa').hidden = false; });
$('installa').addEventListener('click', async () => { await installa?.prompt(); installa = null; $('installa').hidden = true; });
window.speechSynthesis?.getVoices();

await A.apri();
try { schede = (await A.tutti('schede')).map(daVecchia).filter((s) => s && s.id !== 'esempio'); prove = await A.tutti('prove'); } catch { avviso('Non riesco a leggere le schede salvate. Ricarica la pagina.'); }
await cambia();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
