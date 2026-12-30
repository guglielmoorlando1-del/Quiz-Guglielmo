/* Logica delle schede, senza accesso alla pagina: la usano sia questa app sia lo strumento che crea le schede. */
export const LINGUE = { it: 'Italiano', ro: 'Română', ar: 'العربية' };

const testo = (x, max = 600) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const lista = (x, n = 30, max = 300) => (Array.isArray(x) ? x : []).slice(0, n).map((v) => testo(v, max)).filter(Boolean);
const num = (n) => (Number.isFinite(n) && n > 0 && n < 4e12 ? Math.floor(n) : 0);
const segno = (x) => (typeof x === 'string' && /^[a-z]{2,12}$/.test(x) ? x : '');
export const idValido = (x) => typeof x === 'string' && /^[\w-]{1,60}$/.test(x);

export function pulisci(c) {
  return {
    title: testo(c?.title, 120), risk: testo(c?.risk, 1200), meteo: testo(c?.meteo, 800), need: lista(c?.need),
    steps: (Array.isArray(c?.steps) ? c.steps : []).slice(0, 30).map((p) => ({ do: testo(p?.do), sign: testo(p?.sign), err: testo(p?.err), ic: segno(p?.ic) })).filter((p) => p.do),
  };
}
/* Una traduzione vale solo se ha gli stessi passi, segnali, errori e avvertenze. */
export const stessaForma = (a, b) => !!b.title && !a.risk === !b.risk && !a.meteo === !b.meteo && a.need.length === b.need.length
  && a.steps.length === b.steps.length && a.steps.every((p, i) => !p.sign === !b.steps[i].sign && !p.err === !b.steps[i].err);

/* Domande finali ricavate dai segnali e dagli errori. L'ordine dipende solo dalla posizione dei passi. */
export function domande(passi, frasi) {
  const crea = (campo, frase) => {
    const con = passi.filter((p) => p[campo]);
    const diversi = con.filter((p, i) => con.findIndex((x) => x[campo].toLowerCase() === p[campo].toLowerCase()) === i);
    if (diversi.length < 2) return [];
    return diversi.map((p, i) => {
      const n = diversi.length, altre = [diversi[(i + 1) % n], diversi[(i + 2) % n]].filter((x, j, a) => x !== p && a.indexOf(x) === j);
      const o = altre.map((x) => x[campo]), k = i % (o.length + 1);
      o.splice(k, 0, p[campo]);
      return { q: frase.replace('{}', () => p.do), o, k };
    });
  };
  const s = crea('sign', frasi.qs), e = crea('err', frasi.qe), out = [];
  for (let i = 0; out.length < 4 && (i < s.length || i < e.length); i++) { if (s[i]) out.push(s[i]); if (e[i] && out.length < 4) out.push(e[i]); }
  return out;
}

/* Scheda: { id, trade, who, tech, okAt, ver, t: { it, ro, ar }, rivista: ['ro'] }. tech vuoto = non ancora approvata. */
export function schedaValida(x) {
  if (!x || !idValido(x.id)) return null;
  const t = {};
  for (const l of Object.keys(LINGUE)) if (x.t?.[l]) { const c = pulisci(x.t[l]); if (c.title && c.steps.length) t[l] = c; }
  if (!Object.keys(t).length) return null;
  const tech = testo(x.tech, 80);
  return { id: x.id, trade: testo(x.trade, 60), who: testo(x.who, 80), tech, okAt: tech ? num(x.okAt) : 0, ver: num(x.ver), t, rivista: (Array.isArray(x.rivista) ? x.rivista : []).filter((l) => t[l]) };
}
/* Schede salvate con la prima versione dell'app: contenuto italiano in c, traduzioni in tr. */
export const daVecchia = (x) => (x?.c ? schedaValida({ id: x.id, trade: x.trade, who: x.who, tech: x.status === 'ok' ? x.tech : '', okAt: x.okAt, ver: x.ver, t: { it: x.c, ...(x.tr || {}) } }) : schedaValida(x));

/* Un cartello in un'altra lingua completa la scheda; uno più recente la sostituisce; uno vecchio non la tocca. */
export function unisci(mia, nuova) {
  if (!mia || nuova.ver > mia.ver) return { scheda: nuova, vecchio: false };
  if (nuova.ver < mia.ver) return { scheda: mia, vecchio: true };
  const base = (nuova.okAt || 0) >= (mia.okAt || 0) ? nuova : mia;
  return { scheda: { ...base, t: { ...mia.t, ...nuova.t }, rivista: [...new Set([...mia.rivista, ...nuova.rivista])] }, vecchio: false };
}

/* ---- La scheda viaggia dentro l'indirizzo, dopo il #: non passa da nessun archivio ---- */
const corto = (c) => [c.title, c.risk, c.meteo, c.need, c.steps.map((p) => [p.do, p.sign, p.err, ...(p.ic ? [p.ic] : [])])];
const lungo = (a) => ({ title: a?.[0], risk: a?.[1], meteo: a?.[2], need: a?.[3], steps: (a?.[4] || []).map((p) => ({ do: p?.[0], sign: p?.[1], err: p?.[2], ic: p?.[3] })) });
const lungo1 = (a) => ({ title: a?.[0], risk: a?.[1], meteo: a?.[2], need: a?.[3], steps: (a?.[5] || []).map((p) => ({ do: p?.[1], sign: p?.[2], err: p?.[3] })) });
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const MAX = 200000;

export async function codifica(s, lingue) {
  const t = {}; for (const l of lingue) if (s.t[l]) t[l] = corto(s.t[l]);
  const grezzo = new TextEncoder().encode(JSON.stringify([2, s.id, s.trade, s.who, s.tech, s.okAt, s.ver, s.rivista.filter((l) => t[l]), t]));
  if (typeof CompressionStream === 'undefined') return '0' + b64(grezzo);
  return '1' + b64(new Uint8Array(await new Response(new Blob([grezzo]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()));
}
export async function decodifica(cod) {
  if (cod.length > MAX) throw new Error('troppo lungo');
  let dati = unb64(cod.slice(1));
  if (cod[0] === '1') {
    const r = new Blob([dati]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), pezzi = [];
    let n = 0;
    for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > MAX) { r.cancel().catch(() => {}); throw new Error('troppo grande'); } pezzi.push(value); }
    dati = new Uint8Array(n); let i = 0; for (const p of pezzi) { dati.set(p, i); i += p.length; }
  } else if (cod[0] !== '0') throw new Error('formato');
  const a = JSON.parse(new TextDecoder().decode(dati)), t = {};
  if (!Array.isArray(a) || (a[0] !== 1 && a[0] !== 2)) throw new Error('versione');
  if (a[0] === 2) for (const [l, c] of Object.entries(a[8] || {})) t[l] = lungo(c);
  else { t.it = lungo1(a[8]); for (const [l, c] of Object.entries(a[9] || {})) t[l] = lungo1(c); }
  const s = schedaValida({ id: a[1], trade: a[2], who: a[3], tech: a[4], okAt: a[5], ver: a[6], rivista: a[0] === 2 ? a[7] : [], t });
  if (!s) throw new Error('scheda');
  return s;
}

/* ---- Percorso di chi impara ---- */
const norma = (x) => x.trim().toLowerCase().replace(/\s+/g, ' ');
export const idProva = (s, nome) => s.id + '|' + norma(nome);
export const provaDi = (prove, s, nome) => (nome.trim() ? prove.find((x) => x.id === idProva(s, nome) && x.ver === s.ver) : null) || null;
export const livello = (x) => (x?.work ? 2 : x?.quiz ? 1 : 0);
