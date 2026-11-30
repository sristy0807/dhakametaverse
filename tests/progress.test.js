/**
 * Saved-progress test: wallet, income, rides and free race tickets must survive a reload.
 *
 * Run:  npm install && npm test
 * Needs Chrome/Chromium. Set CHROME=/path/to/chrome if it is not at /usr/bin/google-chrome.
 * Three.js is served from node_modules (three@0.128) instead of the CDN, so it runs offline.
 */
const pp = require('puppeteer-core');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const THREE = path.join(ROOT, 'node_modules/three/build/three.min.js');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const KEY = 'dhaka.progress';
const STATE = 'Object.fromEntries(PROGRESS.fields.map(k=>[k,G[k]]))';

let failed = 0;
const check = (name, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + name); if (!cond) failed++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Minimal static server: localStorage needs a real http origin (file:// is not reliable).
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const URL = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await pp.launch({ executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const pg = await browser.newPage();
  const errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  pg.on('dialog', d => d.accept());
  await pg.setRequestInterception(true);
  pg.on('request', r => r.url().endsWith('/three.min.js')
    ? r.respond({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(THREE) })
    : r.continue());

  const open = async () => { await pg.goto(URL); await pg.waitForFunction('typeof G!=="undefined"&&typeof PROGRESS!=="undefined"', { timeout: 60000 }); };
  const state = () => pg.evaluate(STATE);
  const saved = () => pg.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);

  try {
    await open();
    await pg.evaluate(k => localStorage.removeItem(k), KEY);
    await open();
    check('fresh start uses defaults', JSON.stringify(await state()) === JSON.stringify(await pg.evaluate('PROGRESS.defaults')));

    await pg.evaluate(() => { earn(1200); G.done += 3; });
    await sleep(2600);
    const s = await saved();
    check('autosave within 2 s', s && s.bal === 1700 && s.income === 1200 && s.done === 3);
    check('free race ticket earned and saved', s && s.offers === 2 && s.nextRace === 1500);

    await open();
    check('reload restores progress', JSON.stringify(await state()) === JSON.stringify({ bal: 1700, income: 1200, done: 3, offers: 2, nextRace: 1500 }));

    await pg.evaluate(() => { G.bal = 1650; });
    await pg.goto('about:blank'); // leaving the page fires pagehide -> immediate save
    await open();
    check('leaving the page saves immediately', (await state()).bal === 1650);

    await pg.evaluate(k => localStorage.setItem(k, JSON.stringify({ v: 1, bal: -5, income: 'x', done: 1, offers: 0, nextRace: 500 })), KEY);
    await open();
    check('invalid save is ignored', (await state()).bal === 500);

    await pg.evaluate(k => localStorage.setItem(k, '{not json'), KEY);
    await open();
    check('broken JSON is ignored', (await state()).bal === 500);

    await pg.evaluate(() => earn(900));
    await pg.waitForFunction('!document.getElementById("home").classList.contains("hide")', { timeout: 60000 });
    await pg.click('#hReset');
    check('New career resets progress', JSON.stringify(await state()) === JSON.stringify(await pg.evaluate('PROGRESS.defaults')));
    check('New career is saved', (await saved()).bal === 500);

    check('no page errors', errors.length === 0);
    if (errors.length) console.log(errors);
  } finally {
    await browser.close();
    server.close();
  }
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
