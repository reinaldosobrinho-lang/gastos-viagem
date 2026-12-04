// Planejamento de gastos diários no Chromium (iPhone 13 emulado). Dados FICTÍCIOS.
// Uso: NODE_PATH=$(npm root -g) node tests/e2e-plano.cjs [pasta-de-screenshots]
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
  const text = async () => norm(await page.locator('#app').innerText());
  const plan = async () => norm(await page.locator('#planRoot').innerText());
  const closed = () => page.waitForSelector('#sheet[hidden]', { state: 'attached' });
  const day = (i) => page.locator('#planRoot .pday').nth(i);
  const dayTxt = async (i) => norm(await day(i).innerText());
  const settle = () => page.waitForTimeout(250);

  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForSelector('#setupForm');
  await page.fill('[name=name]', 'Teste'); await page.fill('[name=start]', addDays(-2)); await page.fill('[name=end]', addDays(6));
  await page.fill('[name=p0]', 'Ana'); await page.fill('[name=p1]', 'Bia'); await page.fill('[name=p2]', 'Caio');
  await page.click('#setupForm button[type=submit]'); await page.waitForSelector('#tabs:not([hidden])');
  await page.click('[data-tab=saldo]'); await page.click('[data-act=new-entry]'); await page.fill('#eAmount', '3000'); await page.click('#entForm button[type=submit]'); await closed();
  const addExpense = async (v) => { await page.click('[data-tab=gastos]'); await page.click('[data-act=new-expense]'); await page.fill('#fAmount', v); await page.click('[data-all]'); await page.click('#expForm button[type=submit]'); await closed(); };
  await addExpense('120');                                                    // saldo 2.880,00

  await page.click('[data-tab=crono]');
  await page.click('[data-act=paste-schedule]');
  await page.fill('#pText', JSON.stringify({ app: 'gastos-viagem', kind: 'cronograma', schema: 1, activities: [
    { date: addDays(1), title: 'Parque', min: 10000, max: 30000 }, { date: addDays(2), title: 'Descanso' }, { date: addDays(3), title: 'Jogo', min: 8000, max: 15000 }] }));
  await page.click('#pasteForm button[type=submit]'); await page.waitForSelector('.dlg'); await page.click('[data-ok]');
  await page.waitForFunction(() => /Parque/.test(document.querySelector('#app').innerText));

  /* abrir o plano: números conferidos à mão */
  await page.click('[data-act=plan]'); await page.waitForSelector('#planRoot .pday');
  let t = await plan();
  assert.match(t, /Saldo atual\s*US\$ 2\.880,00/); assert.match(t, /− Reserva \(10%\)\s*US\$ 288,00/);
  assert.match(t, /− Atividades previstas \(máximo\)\s*US\$ 450,00/);
  assert.match(t, /= Sobra para gastos livres\s*US\$ 2\.142,00/);
  assert.equal(await page.locator('#planRoot .pday').count(), 6);               // amanhã até o fim (hoje+6)
  assert.match(await dayTxt(0), /Atividades previstas\s*US\$ 300,00[\s\S]*Teto do dia\s*US\$ 689,46[\s\S]*Peso 1× \(sugerido\)/);
  assert.match(await dayTxt(1), /Descanso/); assert.match(await dayTxt(1), /Teto do dia\s*US\$ 194,73[\s\S]*Peso ½× \(sugerido\)/);   // descanso pesa ½×
  assert.match(await dayTxt(2), /Teto do dia\s*US\$ 539,46/); assert.match(await dayTxt(3), /Teto do dia\s*US\$ 389,45/);
  assert.match(await plan(), /Reserva US\$ 288,00 \+ tetos = saldo atual/);
  await shot('p1-plano');

  /* ajustes: reserva, cenário, peso, incluir hoje */
  await page.selectOption('#planReserve', '20'); await settle();
  assert.match(await plan(), /Reserva \(20%\)\s*US\$ 576,00/); assert.match(await plan(), /Sobra para gastos livres\s*US\$ 1\.854,00/);
  await page.selectOption('#planReserve', '10'); await settle();
  await page.click('[data-scn=min]'); await settle();
  assert.match(await plan(), /Atividades previstas \(mínimo\)\s*US\$ 180,00/); assert.match(await plan(), /Sobra para gastos livres\s*US\$ 2\.412,00/);
  await page.click('[data-scn=mid]'); await settle();
  assert.match(await plan(), /Atividades previstas \(médio\)\s*US\$ 315,00/); // (100+300)/2 + (80+150)/2 = 200 + 115
  await page.click('[data-scn=max]'); await settle();
  await day(1).locator('[data-w="1"]').click(); await settle();                  // descanso: ½× -> 1×
  assert.match(await dayTxt(1), /Peso 1×(?! \(sugerido\))/); assert.doesNotMatch(await dayTxt(1), /sugerido/);
  await day(3).locator('[data-w="-1"]').click(); await day(3).locator('[data-w="-1"]').click(); await settle(); // 1× -> 0×
  assert.match(await dayTxt(3), /Gastos livres\s*US\$ 0,00[\s\S]*Teto do dia\s*US\$ 0,00[\s\S]*Peso 0×/);
  let freeSum = 0; for (let i = 0; i < 6; i++) { const m = (await dayTxt(i)).match(/Gastos livres\s*US\$ ([\d.]+),(\d\d)/); freeSum += Number(m[1].replace('.', '')) * 100 + Number(m[2]); }
  assert.equal(freeSum, 214200);                                                  // a soma dos gastos livres sempre fecha
  await page.click('[data-reset-w]'); await settle();
  assert.match(await dayTxt(1), /Peso ½× \(sugerido\)/);
  await page.check('#planToday'); await settle();
  assert.equal(await page.locator('#planRoot .pday').count(), 7); assert.match(await dayTxt(0), /Hoje/);
  await page.uncheck('#planToday'); await settle();

  /* persistência e telas que mostram o plano */
  await page.selectOption('#planReserve', '15'); await settle();
  await page.click('#sheet [data-close]');
  await page.reload(); await page.waitForSelector('[data-tab=crono]'); await page.click('[data-tab=crono]');
  assert.match(await text(), /Teto do dia \(planejamento\)/);
  await page.click('[data-act=plan]'); await page.waitForSelector('#planRoot .pday');
  assert.equal(await page.locator('#planReserve').inputValue(), '15');          // lembrou
  await page.selectOption('#planReserve', '10'); await settle(); await page.click('#sheet [data-close]');
  await page.click('[data-tab=painel]'); t = await text();
  assert.match(t, /Planejamento diário/); assert.match(t, /Teto de .*US\$ 689,46/);

  /* o plano acompanha os gastos reais */
  await addExpense('100');                                                        // saldo 2.780,00 -> reserva 278 -> sobra 2.052,00
  await page.click('[data-tab=crono]'); await page.click('[data-act=plan]'); await page.waitForSelector('#planRoot .pday');
  assert.match(await plan(), /Saldo atual\s*US\$ 2\.780,00/); assert.match(await plan(), /Sobra para gastos livres\s*US\$ 2\.052,00/);
  await page.click('#sheet [data-close]');
  await addExpense('2600');                                                       // saldo 180 -> não cobre reserva + atividades
  await page.click('[data-tab=crono]'); await page.click('[data-act=plan]'); await page.waitForSelector('#planRoot .pday');
  t = await plan(); assert.match(t, /O saldo não cobre a reserva e as atividades previstas/); assert.match(t, /Faltam US\$ 288,00/);
  assert.match(await dayTxt(0), /Gastos livres\s*US\$ 0,00[\s\S]*Teto do dia\s*US\$ 300,00/);   // a atividade continua no teto
  await shot('p2-sem-saldo');
  await page.click('#sheet [data-close]');

  /* backup leva o plano */
  await page.click('[data-tab=ajustes]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=export]')]);
  const bf = path.join(os.tmpdir(), 'bk-plano.json'); await dl.saveAs(bf);
  const bk = JSON.parse(fs.readFileSync(bf, 'utf8'));
  assert.deepEqual([bk.plan.reservePct, bk.plan.scenario, bk.plan.includeToday], [10, 'max', false]);
  console.log('erros de console/página:', errors.length ? errors : 'nenhum');
  assert.equal(errors.length, 0);
  console.log('E2E PLANO OK');
  await browser.close(); server.close();
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
