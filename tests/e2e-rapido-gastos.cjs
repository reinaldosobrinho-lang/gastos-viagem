// Lançamento rápido também na aba Gastos (dados fictícios).
// Uso: NODE_PATH=$(npm root -g) node tests/e2e-rapido-gastos.cjs [pasta-de-screenshots]
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert/strict');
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
  const text = async () => norm(await page.locator('#app').innerText());
  const setup = async (start, end) => {
    await page.fill('[name=name]', 'Teste'); await page.fill('[name=start]', start); await page.fill('[name=end]', end);
    await page.fill('[name=p0]', 'Ana'); await page.fill('[name=p1]', 'Bia'); await page.fill('[name=p2]', 'Caio');
    await page.click('#setupForm button[type=submit]'); await page.waitForSelector('#tabs:not([hidden])');
  };
  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForSelector('#setupForm');
  await setup(addDays(-1), addDays(4));

  // o cartão aparece no topo da aba Gastos, acima dos botões
  await page.click('[data-tab=gastos]'); await page.waitForSelector('#quickForm');
  const order = await page.evaluate(() => { const a = document.querySelector('#quickForm').getBoundingClientRect().top; const b = document.querySelector('[data-act=new-expense]').getBoundingClientRect().top; return a < b; });
  assert.ok(order, 'o lançamento rápido fica no topo');
  assert.match(await text(), /Lançamento rápido/);
  // valida e salva
  await page.click('#quickForm button[type=submit]'); assert.match(await page.locator('#qErr').innerText(), /maior que zero/);
  await page.fill('#qAmount', '12,50'); await page.selectOption('#qCat', 'transporte');
  // o rascunho sobrevive à troca de aba
  await page.click('[data-tab=painel]'); await page.click('[data-tab=gastos]');
  assert.equal(await page.inputValue('#qAmount'), '12,50');
  await page.click('[data-qpid=p3]');                                                      // tira o Caio: divide entre Ana e Bia
  await page.click('#quickForm button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#qAmount')?.value === '');
  let t = await text();
  assert.match(t, /Hoje · \d\d\/\d\d\/\d{4}\s*US\$ 12,50/); assert.match(t, /Transporte/); assert.match(t, /Ana, Bia/);
  assert.equal(await page.locator('.xrow').count(), 1);                                    // o gasto entrou na lista (com o círculo de conferência)
  if (shots) await page.screenshot({ path: path.join(shots, 'rapido-gastos.png') });
  // o gasto rápido também pode ser marcado como conferido
  await page.locator('.xrow .chk-btn').click(); assert.match(await text(), /Conferidos com o banco: 1 de 1/);
  await page.click('[data-tab=painel]'); assert.match(await text(), /Gasto de hoje\s*US\$ 12,50/i);   // e aparece no Painel

  // depois do fim da viagem o cartão some, como no Painel
  await page.click('[data-tab=ajustes]'); await page.fill('[name=start]', addDays(-10)); await page.fill('[name=end]', addDays(-2)); await page.click('#tripForm button[type=submit]');
  await page.waitForTimeout(200); await page.click('[data-tab=gastos]');
  assert.equal(await page.locator('#quickForm').count(), 0);
  console.log('erros de console/página:', errors.length ? errors : 'nenhum');
  assert.equal(errors.length, 0);
  console.log('E2E RAPIDO NA ABA GASTOS OK');
  await browser.close(); server.close();
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
