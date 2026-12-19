// Prova dal vivo dei collegamenti dei tre giochi sul sito pubblicato, con i servizi veri
// (PeerJS e i broker di riserva EMQX e HiveMQ). Gira su GitHub Actions solo quando la si avvia a mano:
// due "telefoni" sulla stessa rete, come in casa sullo stesso Wi-Fi.
import { chromium } from 'playwright';

const BASE = 'https://guglielmoorlando1-del.github.io/Quiz-Guglielmo/';
const APPS = { quiz: '', ruota: 'ruota/', ncc: 'ncc/' };
const EMQX = 'wss://broker.emqx.io:8084/mqtt';
const HIVE = 'wss://broker.hivemq.com:8884/mqtt';
const NOSRV = '127.0.0.1:9'; // PeerJS irraggiungibile: obbliga a usare la riserva
const CASES = [
  { name: 'normale (PeerJS + riserva)', host: '', player: '' },
  { name: 'PeerJS non raggiungibile per chi entra', host: '', player: `&srv=${NOSRV}` },
  { name: 'solo EMQX', host: '', player: `&srv=${NOSRV}&mq=${EMQX}` },
  { name: 'solo HiveMQ', host: '', player: `&srv=${NOSRV}&mq=${HIVE}` },
];
const PH = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const ROUNDS = +(process.env.ROUNDS || 2);
const results = [];

async function create(page, app) {
  if (app === 'quiz') {
    await page.click('text=Crea partita');
    await page.fill('#c-newgroup', 'Prova');
    await page.fill('#c-hostname', 'Capo');
  } else {
    await page.click('[data-go=create]');
    await page.click("#c-screen button[data-v='play']");
    await page.fill('#c-name', 'Capo');
  }
  await page.click('#c-open');
  await page.waitForFunction(() => !document.querySelector('#l-code').textContent.includes('·'), null, { timeout: 40000 });
  return (await page.textContent('#l-code')).trim();
}

async function one(browser, app, c, round) {
  const bust = `?v=${Date.now()}${round}`;
  const errors = [];
  const hc = await browser.newContext(PH); const h = await hc.newPage();
  const pc = await browser.newContext(PH); const p = await pc.newPage();
  for (const pg of [h, p]) pg.on('pageerror', (e) => errors.push(String(e)));
  const r = { app, caso: c.name, giro: round, ok: false };
  try {
    const t0 = Date.now();
    await h.goto(BASE + APPS[app] + bust + '&test' + c.host);
    r.codice = await create(h, app);
    r.salaPronta = ((Date.now() - t0) / 1000).toFixed(1) + 's';
    const t1 = Date.now();
    await p.goto(BASE + APPS[app] + bust + '&test' + c.player + '&p=' + r.codice);
    await p.fill('#j-name', 'Anna');
    await p.click('#j-go');
    await p.waitForSelector('#s-wait.on', { timeout: 60000 });
    r.entrato = ((Date.now() - t1) / 1000).toFixed(1) + 's';
    r.via = await p.evaluate(() => (P.conn && P.conn.canale ? 'riserva' : P.conn && P.conn.relay ? 'ponte' : 'diretto'));
    await p.evaluate(() => P.conn.send({ t: 'chat', text: 'prova dal vivo' }));
    await h.waitForFunction(() => JSON.stringify((typeof H !== 'undefined' && H && H.chat) || []).includes('prova dal vivo'), null, { timeout: 15000 });
    r.messaggi = 'ok';
    r.ok = true;
  } catch (e) {
    r.errore = String(e).split('\n')[0].slice(0, 160);
    try { r.statoTelefono = (await p.textContent('#j-status')).slice(0, 120); } catch (x) { /* */ }
    try { r.statoSala = (await h.textContent('#l-status')).slice(0, 120); } catch (x) { /* */ }
  }
  if (errors.length) r.erroriJS = errors.slice(0, 3);
  await hc.close(); await pc.close();
  results.push(r);
  console.log((r.ok ? '✅ ' : '❌ ') + JSON.stringify(r));
}

const browser = await chromium.launch();
for (let round = 1; round <= ROUNDS; round++) {
  for (const app of Object.keys(APPS)) for (const c of CASES) await one(browser, app, c, round);
}
await browser.close();
const bad = results.filter((r) => !r.ok || r.erroriJS);
console.log(`\nRISULTATO: ${results.length - bad.length}/${results.length} collegamenti riusciti`);
process.exit(bad.length ? 1 : 0);
