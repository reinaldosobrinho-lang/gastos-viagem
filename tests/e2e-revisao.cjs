// Revisão diária (fechar o dia, revisão de ontem, categorias) no Chromium (iPhone 13 emulado). Dados FICTÍCIOS.
// Uso: NODE_PATH=$(npm root -g) node tests/e2e-revisao.cjs [pasta-de-screenshots]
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
  const app = async () => norm(await page.locator('#app').innerText());
  const sheet = async () => norm(await page.locator('#sheet').innerText());
  const idbMeta = (key) => page.evaluate((k) => new Promise((res) => { const r = indexedDB.open('gastos-viagem'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').get(k); q.onsuccess = () => res(q.result ? q.result.value : null); }; }), key);
  const T = (n) => addDays(n);

  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForSelector('#setupForm');
  await page.fill('[name=name]', 'Teste'); await page.fill('[name=start]', T(-4)); await page.fill('[name=end]', T(6));
  await page.fill('[name=p0]', 'Ana'); await page.fill('[name=p1]', 'Bia'); await page.fill('[name=p2]', 'Caio');
  await page.click('#setupForm button[type=submit]'); await page.waitForSelector('#tabs:not([hidden])');
  await page.click('[data-tab=saldo]'); await page.click('[data-act=new-entry]'); await page.fill('#eAmount', '5000'); await page.fill('#eDate', T(-4)); await page.click('#entForm button[type=submit]'); await closed();
  await page.click('[data-tab=crono]'); await page.click('[data-act=paste-schedule]');
  await page.fill('#pText', JSON.stringify({ app: 'gastos-viagem', kind: 'cronograma', schema: 1, activities: [
    { date: T(-4), title: 'Outlet', icon: '🛍️' }, { date: T(-3), title: 'Parque', icon: '🏰' }, { date: T(-2), title: 'Outlet', icon: '🛍️' }, { date: T(-1), title: 'Descanso', icon: '🛋️' },
    { date: T(0), title: 'Outlet', icon: '🛍️' }, { date: T(1), title: 'Outlet', icon: '🛍️' }, { date: T(2), title: 'Parque', icon: '🏰' }, { date: T(3), title: 'Descanso', icon: '🛋️' }] }));
  await page.click('#pasteForm button[type=submit]'); await page.waitForSelector('.dlg'); await page.click('[data-ok]');
  await page.waitForFunction(() => /Descanso/.test(document.querySelector('#app').innerText));
  const addExpense = async (v, date, cat) => { await page.click('[data-tab=gastos]'); await page.click('[data-act=new-expense]'); await page.fill('#fAmount', v); await page.fill('#fDate', date); await page.selectOption('#fCat', cat); await page.click('[data-all]'); await page.click('#expForm button[type=submit]'); await closed(); };
  await addExpense('250', T(-4), 'compras'); await addExpense('50', T(-4), 'alimentacao');
  await addExpense('300', T(-3), 'passeios'); await addExpense('100', T(-3), 'alimentacao');
  await addExpense('200', T(-2), 'compras'); await addExpense('50', T(-1), 'alimentacao');
  await addExpense('120', T(0), 'compras'); await addExpense('30', T(0), 'alimentacao');

  /* fotos de dias anteriores (como se o app tivesse sido aberto antes) */
  await page.evaluate(([d2, d1, today1, t2, t3]) => new Promise((res) => { const r = indexedDB.open('gastos-viagem'); r.onsuccess = () => {
    const tx = r.result.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key: 'review', value: { closed: null, seen: null, snapshots: {
      [d2]: { est: { [d1]: 35000, [today1]: 25000 }, cats: { [d1]: { alimentacao: 7500, compras: 12500, passeios: 15000 }, [today1]: { compras: 22500, alimentacao: 2500 } }, allow: {} },
      [d1]: { est: { [today1]: 25000, [t2]: 40000, [t3]: 30000 }, cats: { [today1]: { compras: 22500, alimentacao: 2500 } }, allow: {} } } } });
    tx.oncomplete = res; }; }), [T(-2), T(-1), T(0), T(2), T(3)].map((x, i) => (i === 2 ? T(0) : x)).concat([]).slice(0, 5).map((x) => x));
  await page.reload(); await page.waitForSelector('[data-tab=painel]'); await page.click('[data-tab=painel]');

  /* 1) a foto de hoje é criada ao abrir */
  const rv = await idbMeta('review');
  assert.ok(rv.snapshots[T(0)], 'foto do dia criada no primeiro acesso');
  assert.equal(rv.snapshots[T(0)].est[T(1)], 25000);     // Outlet amanhã: média de 06 e 08 = 250,00
  assert.equal(rv.snapshots[T(0)].est[T(3)], 5000);      // descanso: 50,00
  assert.equal(rv.snapshots[T(0)].est[T(4)], 23750);     // sem dia parecido: média geral (300+400+200+50)/4

  /* 2) revisão de ontem aparece no Painel */
  let t = await app();
  assert.match(t, /Revisão de ontem[\s\S]*gastaram\s*US\$ 50,00/);
  assert.match(t, /Estava previsto\s*US\$ 350,00 \(−US\$ 300,00\)/);
  await page.click('[data-act=review-yesterday]'); await page.waitForSelector('#sheet:not([hidden])');
  t = await sheet();
  assert.match(t, /Revisão de ontem/); assert.match(t, /Gastou\s*US\$ 50,00\s*Estava previsto\s*US\$ 350,00\s*Diferença\s*−US\$ 300,00/);
  assert.match(t, /Gastaram menos que o previsto/);
  assert.match(t, /Passeios e ingressos\s*US\$ 150,00\s*US\$ 0,00\s*−US\$ 150,00/);   // categoria esperada e não gasta
  assert.match(t, /Compras\s*US\$ 125,00\s*US\$ 0,00\s*−US\$ 125,00/);
  assert.match(t, /Costuma gastar\s*US\$ 400,00 \(igual\)/);                              // sem mudança aparece como "igual"
  assert.match(t, /Alimentação\s*US\$ 75,00\s*US\$ 50,00\s*−US\$ 25,00/);
  assert.match(t, /Costuma gastar\s*US\$ 300,00 → US\$ 50,00 \(−US\$ 250,00\)/);   // descanso: de média geral para o histórico real
  await shot('r1-revisao-ontem');
  await page.click('#rvMain'); await closed();
  assert.doesNotMatch(await app(), /Revisão de ontem/);

  /* 3) fechar o dia: previsto × real de hoje e próximos dias recalculados */
  await page.click('[data-act=review-close]'); await page.waitForSelector('#sheet:not([hidden])');
  t = await sheet();
  assert.match(t, /Fechamento do dia/); assert.match(t, /Gastou\s*US\$ 150,00\s*Estava previsto\s*US\$ 250,00\s*Diferença\s*−US\$ 100,00/);
  assert.match(t, /Compras\s*US\$ 225,00\s*US\$ 120,00\s*−US\$ 105,00/); assert.match(t, /Alimentação\s*US\$ 25,00\s*US\$ 30,00\s*\+US\$ 5,00/);
  assert.match(t, /Costuma gastar\s*US\$ 250,00 → US\$ 216,67 \(−US\$ 33,33\)/);    // hoje entra na média das compras: (300+200+150)/3
  await shot('r2-fechar-dia');
  await page.click('#rvMain'); await closed();
  t = await app();
  assert.match(t, /Dia fechado ✓/);
  assert.match(t, /Quanto posso gastar[\s\S]*Costuma gastar\s*US\$ 216,67/);         // o resto do app já usa o histórico com hoje
  assert.equal((await idbMeta('review')).closed, T(0));
  await page.reload(); await page.waitForSelector('[data-tab=painel]');
  assert.match(await app(), /Dia fechado ✓/); assert.match(await app(), /Costuma gastar\s*US\$ 216,67/);   // persiste

  /* 4) categorias no "quanto posso gastar" */
  await page.click('[data-tab=crono]'); await page.waitForSelector('#tlCard svg.tl-svg');
  const card = norm(await page.locator('#app .card', { hasText: 'Quanto posso gastar nos próximos dias' }).innerText());
  assert.match(card, /Compras\s*US\$ [\d.,]+ · Alimentação\s*US\$ [\d.,]+/);

  /* 5) reabrir o dia volta ao histórico sem hoje */
  await page.click('[data-tab=painel]'); await page.click('[data-act=review-close]'); await page.waitForSelector('#sheet:not([hidden])');
  assert.match(await sheet(), /Dia fechado\./);
  await page.click('#rvMain'); await closed();
  t = await app(); assert.match(t, /🌙 Fechar o dia/); assert.match(t, /Costuma gastar\s*US\$ 250,00/);
  assert.equal((await idbMeta('review')).closed, null);

  /* 6) revisão é só cache: não vai no backup */
  await page.click('[data-tab=ajustes]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=export]')]);
  const bf = path.join(os.tmpdir(), 'bk-rev.json'); await dl.saveAs(bf);
  assert.ok(!/snapshots|"review"/.test(fs.readFileSync(bf, 'utf8')));
  console.log('erros de console/página:', errors.length ? errors : 'nenhum');
  assert.equal(errors.length, 0);
  console.log('E2E REVISAO OK');
  await browser.close(); server.close();
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
