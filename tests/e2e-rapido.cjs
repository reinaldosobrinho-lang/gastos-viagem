// Lançamento rápido do Painel (dados fictícios).
// Uso: NODE_PATH=$(npm root -g) node tests/e2e-rapido.cjs [pasta-de-screenshots]
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert/strict');
const root = path.join(__dirname, '..', 'docs');
const shots = process.argv[2];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f));
});
const pad = (n) => String(n).padStart(2, '0');
const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

(async () => {
  await new Promise((r) => server.listen(0, r));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'pt-BR', deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const text = async () => (await page.locator('#app').innerText()).replace(/\s/g, ' ');

  await page.goto(`http://localhost:${server.address().port}/`);
  await page.fill('[name=name]', 'Viagem de teste');
  await page.fill('[name=start]', iso(-2)); await page.fill('[name=end]', iso(7));
  await page.selectOption('[name=currency]', 'USD');
  await page.fill('[name=p0]', 'Ana'); await page.fill('[name=p1]', 'Bia'); await page.fill('[name=p2]', 'Caio');
  await page.click('#setupForm button[type=submit]');
  await page.waitForSelector('#quickForm');
  assert.match(await text(), /Nenhuma atividade no cronograma para hoje/);

  await page.click('[data-tab=crono]'); await page.click('[data-act=new-activity]');
  await page.fill('#aTitle', 'Parque'); await page.fill('#actForm input[type=date]', iso(0));
  await page.click('#actForm [data-all]');
  await page.click('#actForm button[type=submit]');
  await page.waitForSelector('#sheet[hidden]', { state: 'attached' });
  await page.click('[data-tab=painel]');
  assert.match(await page.locator('#qAct option:checked').innerText(), /Parque/);

  await page.click('#quickForm button[type=submit]');
  assert.match(await page.locator('#qErr').innerText(), /maior que zero/);
  await page.fill('#qAmount', '100,01');
  // o rascunho sobrevive a um redesenho do Painel
  await page.click('[data-tab=gastos]'); await page.click('[data-tab=painel]');
  assert.equal(await page.inputValue('#qAmount'), '100,01');
  if (shots) await page.screenshot({ path: path.join(shots, 'rapido.png') });
  await page.dblclick('#quickForm button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#qAmount')?.value === '');
  assert.match(await text(), /Gasto de hoje\s*US\$ 100,01/i);
  assert.match(await text(), /Ana\s*US\$ 33,34/);
  await page.reload(); await page.waitForSelector('#quickForm');
  await page.click('[data-tab=gastos]');
  assert.equal(await page.locator('[data-act=edit-expense]').count(), 1);
  assert.match(await text(), /Parque/);
  assert.deepEqual(errors, []);
  console.log('OK lançamento rápido');
  await browser.close(); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
