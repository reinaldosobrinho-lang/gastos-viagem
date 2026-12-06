// Análise de gastos e estimativa no Chromium (iPhone 13 emulado). Dados FICTÍCIOS.
// Uso: NODE_PATH=$(npm root -g) node tests/e2e-analise.cjs [pasta-de-screenshots]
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
  const shot = (n) => shots && page.screenshot({ path: path.join(shots, n + '.png') });
  const closed = () => page.waitForSelector('#sheet[hidden]', { state: 'attached' });
  const sheet = async () => norm(await page.locator('#sheet').innerText());

  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForSelector('#setupForm');
  await page.fill('[name=name]', 'Teste'); await page.fill('[name=start]', addDays(-4)); await page.fill('[name=end]', addDays(4));
  await page.fill('[name=p0]', 'Ana'); await page.fill('[name=p1]', 'Bia'); await page.fill('[name=p2]', 'Caio');
  await page.click('#setupForm button[type=submit]'); await page.waitForSelector('#tabs:not([hidden])');
  await page.click('[data-tab=saldo]'); await page.click('[data-act=new-entry]'); await page.fill('#eAmount', '5000'); await page.fill('#eDate', addDays(-4)); await page.click('#entForm button[type=submit]'); await closed();

  /* sem histórico (nenhum dia encerrado lançado ainda): aviso, sem inventar */
  await page.click('[data-tab=crono]'); await page.click('[data-act=insights]');
  // a viagem começou há 4 dias, mas sem gastos lançados: 4 dias com zero + alerta
  assert.match(await sheet(), /4 dias sem nenhum gasto lançado/);
  await page.click('#sheet [data-close]');

  /* cronograma: 4 dias passados e 4 futuros */
  await page.click('[data-act=paste-schedule]');
  await page.fill('#pText', JSON.stringify({ app: 'gastos-viagem', kind: 'cronograma', schema: 1, activities: [
    { date: addDays(-4), title: 'Chegada', icon: '✈️' }, { date: addDays(-4), title: 'Wal-Mart', icon: '🛒' }, { date: addDays(-3), title: 'Outlet', icon: '🛍️' },
    { date: addDays(-2), title: 'Praia', icon: '🏖️' }, { date: addDays(-2), title: 'Jogo', icon: '🏟️' }, { date: addDays(-1), title: 'Parque', icon: '🏰', min: 30000, max: 50000 },
    { date: addDays(1), title: 'Parque 2', icon: '🌐' }, { date: addDays(2), title: 'Outlet 2', icon: '🛍️' }, { date: addDays(3), title: 'Descanso', icon: '🛋️' }] }));
  await page.click('#pasteForm button[type=submit]'); await page.waitForSelector('.dlg'); await page.click('[data-ok]');
  await page.waitForFunction(() => /Parque 2/.test(document.querySelector('#app').innerText));

  const addExpense = async (v, date, cat, linkTitle) => {
    await page.click('[data-tab=gastos]'); await page.click('[data-act=new-expense]');
    await page.fill('#fAmount', v); await page.fill('#fDate', date); await page.selectOption('#fCat', cat); await page.click('[data-all]');
    if (linkTitle) { const val = await page.locator('#fAct option', { hasText: linkTitle }).first().getAttribute('value'); await page.selectOption('#fAct', val); }
    await page.click('#expForm button[type=submit]'); await closed();
  };
  await addExpense('60', addDays(-4), 'alimentacao');
  await addExpense('250', addDays(-3), 'compras');
  await addExpense('120', addDays(-2), 'alimentacao');
  await addExpense('350', addDays(-1), 'passeios', 'Parque');
  await addExpense('50', addDays(-1), 'alimentacao');
  await addExpense('1000', addDays(-1), 'hospedagem');                              // não entra no hábito diário

  await page.click('[data-tab=crono]'); await page.click('[data-act=insights]'); await page.waitForSelector('text=Seu ritmo até agora');
  let t = await sheet();
  assert.match(t, /Dias analisados\s*4/); assert.match(t, /Total gasto nesses dias\s*US\$ 830,00/); assert.match(t, /Média por dia\s*US\$ 207,50/);
  assert.doesNotMatch(t, /sem nenhum gasto lançado/);
  assert.match(t, /Compras\s*2 dias\s*Média por dia\s*US\$ 155,00\s*Menor e maior dia\s*US\$ 60,00 a US\$ 250,00/);
  assert.match(t, /Parque\s*1 dia\s*Média por dia\s*US\$ 400,00\s*Só 1 dia/);
  assert.match(t, /Passeios e ingressos 88%/);                                      // 350 de 400 no dia de parque
  assert.match(t, /gastaram 88% do valor médio previsto \(US\$ 350,00 de US\$ 400,00\)/);
  assert.match(t, /base: 1 dia parecido[\s\S]*Costuma gastar \(estimativa\)\s*US\$ 400,00/);          // parque (1 dia: sem faixa)
  assert.match(t, /base: 2 dias parecidos[\s\S]*Costuma gastar \(estimativa\)\s*US\$ 155,00\s*Faixa observada\s*US\$ 60,00 a US\$ 250,00/);
  assert.match(t, /sem dia parecido: usei a média geral[\s\S]*Costuma gastar \(estimativa\)\s*US\$ 207,50/);
  // saldo 3.170,00 - reserva 10% = 2.853,00 repartidos na proporção 400 : 155 : 207,50 : 207,50
  assert.match(t, /Parque · base: 1 dia parecido\s*Pode gastar US\$ 1\.176,49/);
  // 400 + 155 + 207,50 + 207,50 = 970,00 ; saldo 5000 - 1830 = 3170 -> 2.200,00
  assert.match(t, /Estimativa dos 4 dias que faltam\s*US\$ 970,00/); assert.match(t, /Saldo ao fim da viagem\s*US\$ 2\.200,00/);
  assert.match(t, /Teto do planejamento/);
  await shot('a1-analise');
  await page.click('#sheet [data-close]');

  /* no ritmo atual faltaria saldo: aviso */
  await addExpense('2300', addDays(0), 'compras');                                  // hoje (não entra na média) -> saldo 870
  await page.click('[data-tab=crono]'); await page.click('[data-act=insights]'); await page.waitForSelector('text=Seu ritmo até agora');
  t = await sheet();
  assert.match(t, /Dias analisados\s*4/); assert.match(t, /Total gasto nesses dias\s*US\$ 830,00/);   // hoje continua fora
  assert.match(t, /Faltariam\s*US\$ 100,00/); assert.match(t, /saldo não chega até o fim/);          // 870 - 970
  await page.click('[data-act=plan-from-insights]'); await page.waitForSelector('#planRoot .pday');

  /* gráfico: estimativa do dia, faixa, teto do plano e saldo no ritmo estimado */
  await page.click('#sheet [data-close]');
  await page.click('[data-tab=crono]'); await page.waitForSelector('#tlCard svg.tl-svg');
  const svgHtml = await page.locator('#tlCard svg.tl-svg').innerHTML();
  const count = (cls) => (svgHtml.match(new RegExp(`class="${cls}"`, 'g')) || []).length;
  assert.equal(count('tl-est-dot'), 4);       // um losango por dia futuro
  assert.equal(count('tl-est-range'), 1);     // faixa só no tipo com 2+ dias (compras)
  assert.equal(count('tl-teto-dot'), 4);     // teto do plano: um ponto por dia futuro (sempre, mesmo sem abrir o planejamento)
  assert.ok(svgHtml.includes('<polyline class="tl-teto-line"'));
  assert.ok(svgHtml.includes('class="tl-est"')); // linha do saldo no ritmo estimado
  const legend = norm(await page.locator('#tlCard .tl-legend').innerText());
  assert.match(legend, /Costuma gastar/); assert.match(legend, /Saldo no ritmo estimado/); assert.match(legend, /Teto do plano/); assert.match(legend, /Gasto planejado \(pode gastar\)/);
  const tomorrow = await page.evaluate(() => { const t = document.querySelector('.tl-today'); const x1 = Number(t.getAttribute('x1'));
    return [...document.querySelectorAll('#tlCard .tl-hit')].findIndex((r) => Math.abs(Number(r.getAttribute('x')) + 20 - x1) < 1) + 1; });
  await page.locator('#tlCard .tl-hit').nth(tomorrow).click({ force: true });
  const dayTxt = norm(await page.locator('#tlDay').innerText());
  assert.match(dayTxt, /Costuma gastar \(estimativa\)\s*US\$ 400,00/);
  assert.match(dayTxt, /Pode gastar \(pelo histórico\)\s*US\$ 322,88/);
  assert.match(dayTxt, /Teto do planejamento/);
  assert.match(dayTxt, /Saldo no ritmo estimado \(fim do dia\)\s*US\$ 470,00/);   // 870 - 400
  // LINHA do gasto planejado (pode gastar) ligando os dias, com os valores escritos
  assert.ok(svgHtml.includes('<polyline class="tl-plan-line"')); assert.equal(count('tl-plan-dot'), 4);
  assert.deepEqual([...svgHtml.matchAll(/class="tl-plan-lbl"[^>]*>([^<]+)</g)].map((m) => m[1]), ['322,9', '125,1', '167,5', '167,5']);
  // ligar/desligar as séries do gráfico por dia
  await page.click('[data-tl=allow]');
  assert.ok(!(await page.locator('#tlCard svg.tl-svg').innerHTML()).includes('tl-plan-line'));
  assert.equal(await page.locator('[data-tl=allow]').getAttribute('aria-pressed'), 'false');
  await page.click('[data-tl=allow]');
  assert.ok((await page.locator('#tlCard svg.tl-svg').innerHTML()).includes('<polyline class="tl-plan-line"'));
  const lbl = [...svgHtml.matchAll(/class="tl-est-lbl"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.ok(lbl.length <= 4 && lbl.every((v) => ['400', '155', '207,5'].includes(v)));   // o valor do losango só é escrito quando há espaço; o da linha azul (planejado) sempre            // os números aparecem escritos no gráfico
  /* quadro "Quanto posso gastar" logo abaixo do gráfico: saldo 870,00; reserva 10% -> 783,00 repartidos pelo histórico */
  const card = norm(await page.locator('#app .card', { hasText: 'Quanto posso gastar nos próximos dias' }).innerText());
  assert.match(card, /Disponível \(saldo − reserva de 10%\)\s*US\$ 783,00/);
  assert.match(card, /Costumam gastar nos 4 dias\s*US\$ 970,00/);
  assert.match(card, /No ritmo atual o saldo não chega até o fim[\s\S]*cerca de 81%/);
  assert.match(card, /Parque 2[\s\S]*Costuma gastar\s*US\$ 400,00\s*Pode gastar\s*US\$ 322,88/);
  assert.match(card, /Costuma gastar\s*US\$ 155,00\s*Pode gastar\s*US\$ 125,12/);
  assert.match(card, /Costuma gastar\s*US\$ 207,50\s*Pode gastar\s*US\$ 167,50/);
  assert.match(card, /Sem dia parecido ainda: usei a média geral/);
  const vals = [...card.matchAll(/Pode gastar\s*US\$ ([\d.]+),(\d\d)/g)].map((m) => Number(m[1].replace('.', '')) * 100 + Number(m[2]));
  assert.equal(vals.length, 4); assert.equal(vals.reduce((a, b) => a + b, 0), 78300);   // a soma é exatamente o disponível
  await page.click('[data-tab=painel]'); const pn = norm(await page.locator('#app').innerText());   // Painel inicial: próximo dia
  assert.match(pn, /Quanto posso gastar[\s\S]*Pode gastar\s*US\$ 322,88[\s\S]*Costuma gastar\s*US\$ 400,00/);
  await page.click('[data-tab=crono]'); await page.waitForSelector('#tlCard svg.tl-svg'); await page.waitForTimeout(2800);
  await page.locator('#app .card', { hasText: 'Quanto posso gastar nos próximos dias' }).scrollIntoViewIfNeeded();
  await shot('a3-quanto-posso-gastar');
  await page.locator('#tlCard').scrollIntoViewIfNeeded(); await shot('a2-grafico');
  console.log('erros de console/página:', errors.length ? errors : 'nenhum');
  assert.equal(errors.length, 0);
  console.log('E2E ANALISE OK');
  await browser.close(); server.close();
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
