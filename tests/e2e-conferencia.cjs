// Marcação "conferido com o banco" (só muda a cor) no Chromium (iPhone 13 emulado). Dados FICTÍCIOS.
// Uso: NODE_PATH=$(npm root -g) node tests/e2e-conferencia.cjs [pasta-de-screenshots]
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.join(__dirname, '..', 'docs');
const shots = process.argv[2];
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
  const shot = (n) => shots && page.screenshot({ path: path.join(shots, n + '.png') });
  const closed = () => page.waitForSelector('#sheet[hidden]', { state: 'attached' });
  const row = (store) => page.locator('.xrow', { hasText: store });
  const sum = async () => norm(await page.locator('#chkSum').innerText());
  const idbExpenses = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open('gastos-viagem'); r.onsuccess = () => { const q = r.result.transaction('expenses').objectStore('expenses').getAll(); q.onsuccess = () => res(q.result); }; }));

  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForSelector('#setupForm');
  await page.fill('[name=name]', 'Teste'); await page.fill('[name=start]', addDays(-1)); await page.fill('[name=end]', addDays(3));
  await page.fill('[name=p0]', 'Ana'); await page.fill('[name=p1]', 'Bia'); await page.fill('[name=p2]', 'Caio');
  await page.click('#setupForm button[type=submit]'); await page.waitForSelector('#tabs:not([hidden])');
  const add = async (v, store) => { await page.click('[data-tab=gastos]'); await page.click('[data-act=new-expense]'); await page.fill('#fAmount', v); await page.fill('#fStore', store); await page.click('[data-all]'); await page.click('#expForm button[type=submit]'); await closed(); };
  await page.click('[data-tab=gastos]');
  assert.equal(await page.locator('#chkSum').count(), 0);                                   // sem gastos, sem contador
  await add('10', 'Loja A'); await add('25,50', 'Loja B'); await add('4,50', 'Loja C');

  assert.match(await sum(), /Conferidos com o banco: 0 de 3 · US\$ 0,00 de US\$ 40,00/);
  assert.equal(await page.locator('.xrow.chk').count(), 0);
  // marcar Loja B: só muda a cor, não abre nada
  await row('Loja B').locator('.chk-btn').click();
  assert.equal(await page.locator('#sheet').isHidden(), true);
  assert.ok(await row('Loja B').evaluate((e) => e.classList.contains('chk')));
  assert.equal(await row('Loja B').locator('.chk-btn').getAttribute('aria-pressed'), 'true');
  assert.equal(await row('Loja B').locator('.chk-btn').innerText(), '✓');
  const colorOn = await row('Loja B').locator('.item').evaluate((e) => getComputedStyle(e).backgroundColor);
  const colorOff = await row('Loja A').locator('.item').evaluate((e) => getComputedStyle(e).backgroundColor);
  assert.notEqual(colorOn, colorOff);                                                          // a cor realmente muda
  assert.match(await sum(), /1 de 3 · US\$ 25,50 de US\$ 40,00/);
  await shot('c1-marcado');
  // desmarcar volta à cor original
  await row('Loja B').locator('.chk-btn').click();
  assert.equal(await row('Loja B').locator('.item').evaluate((e) => getComputedStyle(e).backgroundColor), colorOff);
  assert.equal(await row('Loja B').locator('.chk-btn').getAttribute('aria-pressed'), 'false');
  assert.equal(await row('Loja B').locator('.chk-btn').innerText(), '');
  assert.match(await sum(), /0 de 3/);
  // marca duas e confere persistência
  await row('Loja A').locator('.chk-btn').click(); await row('Loja C').locator('.chk-btn').click();
  assert.match(await sum(), /2 de 3 · US\$ 14,50 de US\$ 40,00/);
  const saved = await idbExpenses(); assert.deepEqual(saved.filter((x) => x.checked).map((x) => x.store).sort(), ['Loja A', 'Loja C']);
  await page.reload(); await page.waitForSelector('[data-tab=gastos]'); await page.click('[data-tab=gastos]');
  assert.equal(await page.locator('.xrow.chk').count(), 2); assert.match(await sum(), /2 de 3/);

  // tocar na linha continua abrindo o gasto; editar não perde a marcação
  await row('Loja A').locator('.item').click(); await page.waitForSelector('#expForm');
  await page.fill('#fStore', 'Loja A2'); await page.click('#expForm button[type=submit]'); await closed();
  assert.ok(await row('Loja A2').evaluate((e) => e.classList.contains('chk')));
  assert.match(await sum(), /2 de 3/);

  // backup leva a marcação e a restauração devolve
  await page.click('[data-tab=ajustes]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=export]')]);
  const bf = path.join(os.tmpdir(), 'bk-chk.json'); await dl.saveAs(bf);
  const bk = JSON.parse(fs.readFileSync(bf, 'utf8'));
  assert.deepEqual(bk.expenses.filter((x) => x.checked).map((x) => x.store).sort(), ['Loja A2', 'Loja C']);
  await page.click('[data-tab=gastos]'); await row('Loja C').locator('.chk-btn').click(); assert.match(await sum(), /1 de 3/);   // muda depois do backup
  await page.click('[data-tab=ajustes]'); await page.setInputFiles('#filePicker', bf); await page.waitForSelector('.dlg'); await page.click('[data-ok]'); await page.waitForTimeout(300);
  await page.click('[data-tab=gastos]'); assert.match(await sum(), /2 de 3/); assert.equal(await page.locator('.xrow.chk').count(), 2);
  console.log('erros de console/página:', errors.length ? errors : 'nenhum');
  assert.equal(errors.length, 0);
  console.log('E2E CONFERENCIA OK');
  await browser.close(); server.close();
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
