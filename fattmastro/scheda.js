/* Logica pura delle schede: nessun accesso alla pagina, così si può provare con Node. */
export const LINGUE = { it: 'Italiano', ro: 'Română', ar: 'العربية', sq: 'Shqip', en: 'English', fr: 'Français', uk: 'Українська', es: 'Español' };

const testo = (x, max = 600) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const lista = (x, n = 30, max = 300) => (Array.isArray(x) ? x : []).slice(0, n).map((v) => testo(v, max)).filter(Boolean);
export const idValido = (x) => typeof x === 'string' && /^[\w-]{1,60}$/.test(x);
export const nuovoId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* Ripulisce il contenuto di una scheda che arriva da un link, da una copia o da una traduzione. */
export function pulisci(c) {
  const passi = (Array.isArray(c?.steps) ? c.steps : []).slice(0, 30)
    .map((p, i) => ({ id: idValido(p?.id) ? p.id : 'p' + (i + 1), do: testo(p?.do), sign: testo(p?.sign), err: testo(p?.err) }))
    .filter((p) => p.do);
  const visti = new Set();
  passi.forEach((p) => { while (visti.has(p.id)) p.id += 'x'; visti.add(p.id); });
  return {
    title: testo(c?.title, 120), risk: testo(c?.risk, 1200), meteo: testo(c?.meteo, 800),
    need: lista(c?.need), open: lista(c?.open), steps: passi,
    quiz: (Array.isArray(c?.quiz) ? c.quiz : []).slice(0, 8)
      .map((q) => ({ q: testo(q?.q, 300), o: lista(q?.o, 4), k: Number(q?.k) }))
      .filter((q) => q.q && q.o.length > 1 && Number.isInteger(q.k) && q.o[q.k]),
  };
}

/* Domande finali ricavate dai segnali e dagli errori raccontati dal mastro.
   L'ordine dipende solo dalla posizione dei passi: in ogni lingua la risposta giusta è la stessa. */
export function domande(passi, frasi) {
  const crea = (campo, frase) => {
    const con = passi.filter((p) => p[campo]);
    const diversi = con.filter((p, i) => con.findIndex((x) => x[campo].toLowerCase() === p[campo].toLowerCase()) === i);
    if (diversi.length < 2) return [];
    return diversi.map((p, i) => {
      const n = diversi.length, altre = [diversi[(i + 1) % n], diversi[(i + 2) % n]].filter((x, j, a) => x !== p && a.indexOf(x) === j);
      const o = altre.map((x) => x[campo]), k = i % (o.length + 1);
      o.splice(k, 0, p[campo]);
      return { q: frase.replace('{}', p.do), o, k };
    });
  };
  const s = crea('sign', frasi.qs), e = crea('err', frasi.qe), out = [];
  for (let i = 0; out.length < 4 && (i < s.length || i < e.length); i++) {
    if (s[i]) out.push(s[i]);
    if (e[i] && out.length < 4) out.push(e[i]);
  }
  return out;
}
export const quizDi = (c, frasi) => (c.quiz?.length ? c.quiz : domande(c.steps, frasi));

/* Una scheda completa, da qualsiasi fonte esterna. Restituisce null se non è utilizzabile. */
export function schedaValida(x) {
  if (!x || !idValido(x.id)) return null;
  const c = pulisci(x.c);
  if (!c.title || !c.steps.length) return null;
  const tr = {};
  for (const l of Object.keys(LINGUE)) if (l !== 'it' && x.tr?.[l]) { const t = pulisci(x.tr[l]); if (stessaForma(c, t)) tr[l] = t; }
  const ok = x.status === 'ok' && testo(x.tech, 80);
  const num = (n) => (Number.isFinite(n) && n > 0 && n < 4e12 ? Math.floor(n) : 0);
  return {
    id: x.id, trade: testo(x.trade, 60), who: testo(x.who, 80), status: ok ? 'ok' : 'wait', tech: ok ? testo(x.tech, 80) : '',
    note: testo(x.note), okAt: ok ? num(x.okAt) : 0, ver: num(x.ver), at: num(x.at) || Date.now(), mod: num(x.mod), c, tr,
    media: (Array.isArray(x.media) ? x.media : []).filter((m) => idValido(m?.id)).map((m) => ({ id: m.id, t: m.t === 'v' ? 'v' : 'i', step: idValido(m.step) ? m.step : '' })),
  };
}

export const stessaForma = (a, b) => a.steps.length === b.steps.length && a.steps.every((p, i) => p.id === b.steps[i].id && !p.sign === !b.steps[i].sign && !p.err === !b.steps[i].err)
  && a.quiz.length === b.quiz.length && a.quiz.every((q, i) => q.k === b.quiz[i].k && q.o.length === b.quiz[i].o.length);

/* ---- Collegamenti: la scheda viaggia dentro l'indirizzo, senza passare da nessun archivio ---- */
const corto = (c) => [c.title, c.risk, c.meteo, c.need, c.open, c.steps.map((p) => [p.id, p.do, p.sign, p.err]), c.quiz.map((q) => [q.q, q.o, q.k])];
const lungo = (a) => ({ title: a?.[0], risk: a?.[1], meteo: a?.[2], need: a?.[3], open: a?.[4], steps: (a?.[5] || []).map((p) => ({ id: p[0], do: p[1], sign: p[2], err: p[3] })), quiz: (a?.[6] || []).map((q) => ({ q: q[0], o: q[1], k: q[2] })) });
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const MAX = 200000;

export async function codifica(s, lingua) {
  const dati = [1, s.id, s.trade, s.who, s.status === 'ok' ? s.tech : '', s.okAt || 0, s.ver || 0, s.mod || 0, corto(s.c), lingua && lingua !== 'it' && s.tr?.[lingua] ? { [lingua]: corto(s.tr[lingua]) } : 0, s.note || '', s.at || 0];
  const grezzo = new TextEncoder().encode(JSON.stringify(dati));
  if (typeof CompressionStream === 'undefined') return '0' + b64(grezzo);
  const out = await new Response(new Blob([grezzo]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  return '1' + b64(new Uint8Array(out));
}
export async function decodifica(testoLink) {
  if (testoLink.length > MAX) throw new Error('troppo lungo');
  let dati = unb64(testoLink.slice(1));
  if (testoLink[0] === '1') {
    const r = new Blob([dati]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), pezzi = [];
    let n = 0;
    for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > MAX) { r.cancel().catch(() => {}); throw new Error('troppo grande'); } pezzi.push(value); }
    dati = new Uint8Array(n); let i = 0; for (const p of pezzi) { dati.set(p, i); i += p.length; }
  } else if (testoLink[0] !== '0') throw new Error('formato');
  const a = JSON.parse(new TextDecoder().decode(dati));
  if (!Array.isArray(a) || a[0] !== 1) throw new Error('versione');
  const tr = {}; for (const [k, v] of Object.entries(a[9] || {})) tr[k] = lungo(v);
  const s = schedaValida({ id: a[1], trade: a[2], who: a[3], status: a[4] ? 'ok' : 'wait', tech: a[4], okAt: a[5], ver: a[6], mod: a[7], c: lungo(a[8]), tr, note: a[10], at: a[11] });
  if (!s) throw new Error('scheda');
  return s;
}

/* ---- Traduzione con un'AI esterna: richiesta da copiare e risposta da incollare ---- */
export function richiestaTraduzione(c, nome) {
  return `Traduci in ${nome} i testi di questo JSON, che è una scheda di lavoro per apprendisti edili. Usa parole semplici e termini di cantiere. Non cambiare chiavi, id, numeri, ordine e numero degli elementi. Lascia vuoti i testi vuoti. Non togliere e non aggiungere avvertenze. Rispondi solo con il JSON.\n\n${JSON.stringify(c)}`;
}
export function leggiTraduzione(c, risposta) {
  const i = risposta.indexOf('{'), j = risposta.lastIndexOf('}');
  if (i < 0 || j < i) throw new Error('Nel testo incollato manca il JSON.');
  let x; try { x = JSON.parse(risposta.slice(i, j + 1)); } catch { throw new Error('Il testo incollato è incompleto. Copia tutta la risposta.'); }
  const t = pulisci(x);
  if (!stessaForma(c, t)) throw new Error('La traduzione non ha gli stessi passi della scheda. Chiedila di nuovo.');
  if (!t.title || !!c.risk !== !!t.risk || !!c.meteo !== !!t.meteo || c.need.length !== t.need.length) throw new Error('Nella traduzione manca una parte, per esempio le avvertenze. Chiedila di nuovo.');
  return t;
}

/* ---- Percorso di chi impara ---- */
export const LIVELLI = [['Guaglione', 'Legge la scheda'], ['Mezza cucchiara', 'Supera la prova'], ['Mastro', 'Fa bene il lavoro']];
const norma = (x) => x.trim().toLowerCase().replace(/\s+/g, ' ');
export const idProva = (s, nome) => s.id + '|' + norma(nome);
export const provaDi = (prove, s, nome) => (nome.trim() ? prove.find((x) => x.id === idProva(s, nome) && x.ver === (s.ver || 0)) : null) || null;
export const livello = (x) => (x?.work ? 2 : x?.quiz ? 1 : 0);
