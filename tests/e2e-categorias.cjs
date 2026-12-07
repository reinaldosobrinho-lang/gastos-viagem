// Novas categorias (Pedágio e Estacionamento) no Chromium (iPhone 13 emulado). Dados FICTÍCIOS.
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert/strict');
const root = path.join(__dirname, '..', 'docs');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => { let p = q.url.split('?')[0]; if (p.endsWith('/')) p += 'index.html'; const f = path.join(root, p);
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] || 'x', 'cache-control': 'no-store' }); r.end(fs.readFileSync(f)); });
const pad = (n) => String(n).padStart(2, '0');
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const norm = (s) => s.replace(/\s/g, ' ');
(async () => {
  await new Promise((r) => server.listen(0, r));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'pt-BR', deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const closed = () => page.waitForSelector('#sheet[hidden]', { state: 'attached' });
  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForSelector('#setupForm');
  await page.fill('[name=name]', 'Teste'); await page.fill('[name=start]', addDays(-1)); await page.fill('[name=end]', addDays(5));
  await page.fill('[name=p0]', 'Ana'); await page.fill('[name=p1]', 'Bia'); await page.fill('[name=p2]', 'Caio');
  await page.click('#setupForm button[type=submit]'); await page.waitForSelector('#tabs:not([hidden])');
  await page.click('[data-tab=gastos]'); await page.click('[data-act=new-expense]');
  const opts = (await page.locator('#fCat option').allInnerTexts()).map((s) => s.trim());
  assert.deepEqual(opts.slice(0, 5), ['Alimentação', 'Transporte', 'Pedágio', 'Estacionamento', 'Hospedagem']);
  await page.fill('#fAmount', '7,25'); await page.selectOption('#fCat', 'pedagio'); await page.click('[data-all]'); await page.click('#expForm button[type=submit]'); await closed();
  await page.click('[data-act=new-expense]'); await page.fill('#fAmount', '30'); await page.selectOption('#fCat', 'estacionamento'); await page.click('[data-all]'); await page.click('#expForm button[type=submit]'); await closed();
  const t = norm(await page.locator('#app').innerText());
  assert.match(t, /Pedágio/); assert.match(t, /Estacionamento/);
  // a nota fiscal também oferece as categorias
  await page.click('[data-act=new-note]'); await page.click('#nNone'); await page.waitForSelector('#rcForm');
  assert.ok((await page.locator('#rcCat option').allInnerTexts()).map((s) => s.trim()).includes('Estacionamento'));
  console.log('erros de console/página:', errors.length ? errors : 'nenhum');
  assert.equal(errors.length, 0);
  console.log('E2E CATEGORIAS OK');
  await browser.close(); server.close();
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
