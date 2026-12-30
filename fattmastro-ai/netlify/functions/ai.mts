import type { Config } from '@netlify/functions';
import Anthropic from '@anthropic-ai/sdk';
import { getStore } from '@netlify/blobs';
import { servi } from '../../lib/logica.js';

const SITO = 'https://guglielmoorlando1-del.github.io';
/* L'app sta su GitHub Pages, quindi il servizio accetta richieste solo da quell'indirizzo. */
const intesta = { 'access-control-allow-origin': SITO, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST', 'access-control-max-age': '86400', vary: 'origin', 'cache-control': 'no-store' };
const rispondi = (stato: number, x: unknown) => Response.json(x, { status: stato, headers: intesta });

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: intesta });
  if (req.headers.get('origin') !== SITO) return rispondi(403, { errore: 'origine' });
  const testo = await req.text();
  if (testo.length > 60000) return rispondi(413, { errore: 'dati' });
  let corpo; try { corpo = JSON.parse(testo); } catch { return rispondi(400, { errore: 'dati' }); }
  const codice = Netlify.env.get('CODICE_AI') || '';
  /* Conto approssimato: richieste contemporanee possono sfuggire, ma ognuna vale una frazione di credito. */
  const store = getStore({ name: 'spesa', consistency: 'strong' }), mese = new Date().toISOString().slice(0, 7);
  const leggi = async () => Number(await store.get(mese)) || 0;
  const [stato, x] = await servi({ corpo, codice, limite: Number(Netlify.env.get('LIMITE_CREDITI') || 30), contatore: { leggi, aggiungi: async (n: number) => { await store.set(mese, String((await leggi()) + n)); } },
    chiama: (m: any) => new Anthropic({ timeout: 50000, maxRetries: 0 }).messages.create(m) });
  return rispondi(stato, x);
};

export const config: Config = { path: '/ai', method: ['POST', 'OPTIONS'], rateLimit: { action: 'rate_limit', aggregateBy: ['ip', 'domain'], windowSize: 60, windowLimit: 20 } };
