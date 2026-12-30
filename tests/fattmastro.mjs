// Prove della logica di Fatt Mastro: node --test tests/fattmastro.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pulisci, domande, codifica, decodifica, schedaValida, stessaForma, daVecchia, unisci, provaDi, idProva, LINGUE } from '../fattmastro/scheda.js';
import { L } from '../fattmastro/lingue.js';
import { NOMI_ICONE, icona, indovina } from '../fattmastro/icone.js';
import { ESEMPIO } from '../fattmastro/esempio.js';
const E = schedaValida(ESEMPIO);

test('ogni lingua ha tutti i testi', () => { for (const l of Object.keys(LINGUE)) { assert.deepEqual(Object.keys(L[l]).sort(), Object.keys(L.it).sort(), l); assert.equal(L[l].lv.length, 3); } });
test('l’esempio è completo nelle tre lingue', () => { assert.deepEqual(E, { ...ESEMPIO }); assert.ok(stessaForma(E.t.it, E.t.ro) && stessaForma(E.t.it, E.t.ar)); });
test('il link riporta solo la lingua del cartello ed entra in un QR', async () => { const s = { ...E, tech: 'Rossi', okAt: 5, ver: 3, rivista: ['ro'] }; for (const l of ['it', 'ro', 'ar']) { const c = await codifica(s, [l]), x = await decodifica(c); assert.deepEqual(x.t, { [l]: s.t[l] }); assert.equal(x.tech, 'Rossi'); assert.equal(x.ver, 3); assert.deepEqual(x.rivista, l === 'ro' ? ['ro'] : []); assert.ok(c.length < 1400, c.length); } });
test('i link della prima versione si aprono ancora', async () => { const c = E.t.it, a = [1, 'a1', 'T', 'W', 'Rossi', 9, 2, 1, [c.title, c.risk, c.meteo, c.need, [], c.steps.map((p, i) => ['p' + i, p.do, p.sign, p.err]), []], 0, '', 1]; const x = await decodifica('0' + Buffer.from(JSON.stringify(a)).toString('base64url')); assert.deepEqual(x.t.it, { ...c, steps: c.steps.map((p) => ({ ...p, ic: '' })) }); assert.equal(x.ver, 2); });
test('i link rovinati vengono rifiutati', async () => { for (const c of ['', '1', '1AAAA', '0e30', '9abc', '0' + btoa('[2,"../x"]'), '0' + btoa('[2,"a","","","",0,0,[],{}]')]) await assert.rejects(decodifica(c), undefined, c); });
test('un link che si espande troppo viene fermato', async () => { const b = await new Response(new Blob([new Uint8Array(5e6)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer(); await assert.rejects(decodifica('1' + Buffer.from(b).toString('base64url')), /grande/); });
test('domande: la giusta è quella del passo e coincide in ogni lingua', () => {
  const q = domande(E.t.it.steps, L.it); assert.equal(q.length, 4);
  for (const x of q) { assert.equal(new Set(x.o).size, x.o.length); assert.ok(E.t.it.steps.some((s) => x.q.includes(s.do) && (s.sign === x.o[x.k] || s.err === x.o[x.k]))); }
  for (const l of ['ro', 'ar']) assert.deepEqual(domande(E.t[l].steps, L[l]).map((x) => x.k), q.map((x) => x.k));
  assert.deepEqual(domande([{ do: 'a', sign: 'x', err: '' }], L.it), []);
});
test('una traduzione che perde un avviso non vale', () => { assert.equal(stessaForma(E.t.it, { ...E.t.ro, risk: '' }), false); assert.equal(stessaForma(E.t.it, { ...E.t.ro, steps: E.t.ro.steps.slice(1) }), false); });
test('senza nome del tecnico non è approvata', () => { assert.equal(schedaValida({ ...E, tech: '  ', okAt: 9 }).okAt, 0); });
test('schede salvate con la prima versione', () => { const x = daVecchia({ id: 'v', trade: 'T', who: 'W', status: 'wait', tech: 'X', ver: 1, c: pulisci(E.t.it), tr: { ro: E.t.ro } }); assert.deepEqual(Object.keys(x.t), ['it', 'ro']); assert.equal(x.tech, ''); });
test('cartelli: stessa versione si unisce, nuova sostituisce, vecchia non tocca', () => {
  const it = { ...E, ver: 2, t: { it: E.t.it } }, ro = { ...E, ver: 2, t: { ro: E.t.ro }, tech: 'R', okAt: 3 };
  let u = unisci(it, ro); assert.deepEqual(Object.keys(u.scheda.t), ['it', 'ro']); assert.equal(u.scheda.tech, 'R');
  u = unisci(u.scheda, { ...ro, ver: 3 }); assert.deepEqual(Object.keys(u.scheda.t), ['ro']);
  u = unisci({ ...it, ver: 5 }, ro); assert.equal(u.vecchio, true); assert.equal(u.scheda.ver, 5);
});
test('le prove valgono solo per la versione superata', () => { const s = { id: 'a', ver: 1 }, p = [{ id: idProva(s, ' Ion  B '), ver: 0 }]; assert.equal(provaDi(p, s, 'ion b'), null); p[0].ver = 1; assert.ok(provaDi(p, s, 'ion b')); });
test('ogni passo dell’esempio ha un pittogramma; nomi strani usano quello generico', () => { for (const c of Object.values(E.t)) for (const p of c.steps) assert.ok(NOMI_ICONE.includes(p.ic)); assert.equal(icona('constructor'), icona('cazzuola')); assert.equal(indovina('Stendo la malta'), 'stendere'); assert.equal(indovina('Boh'), 'cazzuola'); });
