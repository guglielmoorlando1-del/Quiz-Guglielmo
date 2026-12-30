/* Collegamento al servizio AI. L'indirizzo è pubblico, il codice no: resta solo su questo telefono. */
import { nota } from './archivio.js';
import { pulisci, stessaForma } from './scheda.js';
export const INDIRIZZO = 'https://fatt-mastro-ai.netlify.app/ai';
const ERRORI = { codice: 'Il codice AI non è giusto.', limite: "L'AI ha raggiunto il limite di spesa del mese.", contatore: "L'AI è ferma per un problema di conteggio. Riprova più tardi.", lunga: "La scheda è troppo lunga per l'AI." };
export const accesa = () => !!nota.get('codice', '');
export const spegni = () => nota.set('codice', '');
export async function chiedi(op, dati, codice = nota.get('codice', '')) {
  if (!navigator.onLine) throw new Error("Per l'AI serve la rete.");
  const c = new AbortController(), t = setTimeout(() => c.abort(), 55000);
  let r, x;
  try { r = await fetch(INDIRIZZO, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, codice, dati }), signal: c.signal, referrerPolicy: 'no-referrer' }); x = await r.json().catch(() => ({})); } catch { throw new Error("L'AI non risponde. Riprova tra poco."); } finally { clearTimeout(t); }
  if (!r.ok) throw new Error(ERRORI[x.errore] || (r.status === 429 ? 'Troppe richieste insieme. Aspetta un minuto.' : "L'AI non ha dato una risposta utilizzabile. Riprova."));
  return x.dati;
}
export async function accendi(codice) { await chiedi('prova', {}, codice); nota.set('codice', codice); }

/* Le risposte si accettano solo se non perdono passi o avvertenze. */
const senzaQuiz = (c) => ({ ...c, quiz: [], open: [] });
export async function rifinisci(b, c, pericoli) {
  const n = pulisci(await chiedi('scheda', { title: b.title, trade: b.trade, c, pericoli }));
  if (!stessaForma(senzaQuiz(c), senzaQuiz(n)) || !!c.risk !== !!n.risk || !!c.meteo !== !!n.meteo || n.need.length < c.need.length) throw new Error("L'AI ha cambiato la struttura della scheda: tengo le parole del mastro.");
  return { ...n, title: c.title, open: [...c.open, ...n.open].slice(0, 12) };
}
export async function traduci(c, lingua) {
  const n = pulisci(await chiedi('traduci', { lingua, c }));
  if (!stessaForma(c, n) || !n.title || !!c.risk !== !!n.risk || !!c.meteo !== !!n.meteo || n.need.length !== c.need.length) throw new Error('La traduzione è incompleta. Riprova.');
  return { ...n, open: [] };
}
