// Prove della logica di Fatt Mastro: node --test tests/fattmastro.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pulisci, domande, codifica, decodifica, schedaValida, richiestaTraduzione, leggiTraduzione, stessaForma, provaDi, idProva, LINGUE } from '../fattmastro/scheda.js';
import { L } from '../fattmastro/lingue.js';
import { ESEMPIO } from '../fattmastro/esempio.js';

test('ogni lingua ha tutti i testi', () => { for (const l of Object.keys(LINGUE)) assert.deepEqual(Object.keys(L[l]).sort(), Object.keys(L.it).sort(), l); });
test('l’esempio è valido e le traduzioni hanno la stessa forma', () => { const s = schedaValida(ESEMPIO); assert.equal(s.c.steps.length, 5); assert.deepEqual(Object.keys(s.tr).sort(), ['ar', 'ro']); });
test('il link riporta la stessa scheda', async () => { const s = schedaValida(ESEMPIO), x = await decodifica(await codifica(s, 'ar')); assert.deepEqual(x.c, s.c); assert.deepEqual(x.tr.ar, { ...s.tr.ar }); assert.equal(x.tr.ro, undefined); });
test('i link rovinati vengono rifiutati', async () => { for (const c of ['', '1', '1AAAA', '0e30', '9abc', '0' + btoa('[1,"../x"]')]) await assert.rejects(decodifica(c), undefined, c); });
test('un link che si espande troppo viene fermato', async () => { const b = await new Response(new Blob([new Uint8Array(5e6)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer(); await assert.rejects(decodifica('1' + Buffer.from(b).toString('base64url')), /grande/); });
test('domande: la risposta giusta è quella del passo e le opzioni sono diverse', () => {
  const p = ESEMPIO.c.steps, q = domande(p, L.it); assert.equal(q.length, 4);
  for (const x of q) { assert.equal(new Set(x.o).size, x.o.length); assert.ok(p.some((s) => x.q.includes(s.do) && (s.sign === x.o[x.k] || s.err === x.o[x.k]))); }
  assert.deepEqual(domande(ESEMPIO.tr.ro.steps, L.ro).map((x) => x.k), q.map((x) => x.k));
  assert.deepEqual(domande([{ do: 'a', sign: 'x', err: '' }], L.it), []);
  assert.ok(domande([{ do: 'a', sign: 'x', err: '' }, { do: 'b', sign: 'y', err: '' }], L.it).every((x) => x.o.length === 2));
});
test('approvazione senza nome del tecnico non vale', () => { assert.equal(schedaValida({ ...ESEMPIO, status: 'ok', tech: ' ' }).status, 'wait'); });
test('traduzione incollata: accettata se completa, rifiutata se mancano parti', () => {
  const c = pulisci(ESEMPIO.c), t = { ...structuredClone(c), title: 'X' }; assert.match(richiestaTraduzione(c, 'rumeno'), /rumeno/);
  assert.equal(leggiTraduzione(c, 'Ecco:\n```json\n' + JSON.stringify(t) + '\n```').title, 'X');
  assert.throws(() => leggiTraduzione(c, JSON.stringify({ ...t, risk: '' })), /avvertenze/);
  assert.throws(() => leggiTraduzione(c, JSON.stringify({ ...t, steps: t.steps.slice(1) })), /passi/); assert.throws(() => leggiTraduzione(c, 'ciao'));
  assert.equal(stessaForma(c, t), true);
});
test('le prove valgono solo per la versione superata', () => { const s = { id: 'a', ver: 1 }, p = [{ id: idProva(s, ' Ion  B '), ver: 0 }]; assert.equal(provaDi(p, s, 'ion b'), null); p[0].ver = 1; assert.ok(provaDi(p, s, 'ion b')); });
