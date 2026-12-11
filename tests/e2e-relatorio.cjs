// Relatório por pessoa e gráfico dia a dia no Chromium (iPhone 13 emulado). Dados FICTÍCIOS.
// Uso: NODE_PATH=$(npm root -g) node tests/e2e-relatorio.cjs [pasta-de-screenshots]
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
  await page.addInitScript(() => { navigator.share = async (d) => { window.__shared = d; }; navigator.canShare = () => false; });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = (n) => shots && page.screenshot({ path: path.join(shots, n + '.png') });
  const closed = () => page.waitForSelector('#sheet[hidden]', { state: 'attached' });
  const sheet = async () => norm(await page.locator('#sheet').innerText());

  await page.goto(`http://localhost:${server.address().port}/`); await page.waitForSelector('#setupForm');
  await page.fill('[name=name]', 'Viagem Teste'); await page.fill('[name=start]', addDays(-3)); await page.fill('[name=end]', addDays(4));
  await page.fill('[name=p0]', 'Ana'); await page.fill('[name=p1]', 'Bia'); await page.fill('[name=p2]', 'Caio');
  await page.click('#setupForm button[type=submit]'); await page.waitForSelector('#tabs:not([hidden])');
  await page.click('[data-tab=saldo]'); await page.click('[data-act=new-entry]'); await page.fill('#eAmount', '3000'); await page.fill('#eDate', addDays(-3)); await page.click('#entForm button[type=submit]'); await closed();

  /* sem gastos: aviso, nada quebra */
  await page.click('[data-tab=painel]'); await page.click('[data-act=report]'); await page.waitForSelector('#sheet:not([hidden])');
  assert.match(await sheet(), /Ainda não há gastos lançados/); await page.click('#sheet [data-close]');

  const add = async ({ v, date, cat, store = '', who }) => {
    await page.click('[data-tab=gastos]'); await page.click('[data-act=new-expense]');
    await page.fill('#fAmount', v); await page.fill('#fDate', date); await page.selectOption('#fCat', cat); if (store) await page.fill('#fStore', store);
    if (!who) await page.click('[data-all]');
    else {
      for (const pid of Object.keys(who)) await page.click(`[data-pid=${pid}]`);
      if (Object.values(who).some((x) => x !== null)) { await page.click('[data-mode=custom]'); for (const [pid, val] of Object.entries(who)) if (val !== null) await page.locator(`input.cust[data-cid=${pid}]`).fill(val); }
    }
    await page.click('#expForm button[type=submit]'); await closed();
  };
  await add({ v: '90', date: addDays(-3), cat: 'alimentacao', store: 'Mercado' });                              // 30 cada
  await add({ v: '50', date: addDays(-2), cat: 'compras', store: 'Loja X', who: { p1: '30', p2: '20' } });      // Ana 30, Bia 20
  await add({ v: '10', date: addDays(-2), cat: 'pedagio', who: { p3: null } });                                 // só o Caio
  await add({ v: '60', date: addDays(0), cat: 'alimentacao', store: 'Jantar' });                                // 20 cada

  /* relatório */
  await page.click('[data-tab=painel]'); await page.click('[data-act=report]'); await page.waitForSelector('#rpCard svg.rp-svg');
  let t = await sheet();
  assert.match(t, /Total gasto\s*US\$ 210,00/); assert.match(t, /Dias \/ dias com gasto\s*4 \/ 3/); assert.match(t, /Média por dia\s*US\$ 52,50/);
  assert.match(t, /Dia mais caro\s*\d\d\/\d\d\/\d{4} · US\$ 90,00/); assert.match(t, /Gastos lançados\s*4/); assert.match(t, /não registra quem pagou/);
  assert.match(t, /Ana\s*US\$ 80,00/); assert.match(t, /Bia\s*US\$ 70,00/); assert.match(t, /Caio\s*US\$ 60,00/);
  assert.match(t, /38% do total · média US\$ 20,00\/dia/); assert.match(t, /33% do total · média US\$ 17,50\/dia/); assert.match(t, /29% do total · média US\$ 15,00\/dia/);
  assert.match(t, /Compras\s*US\$ 30,00 \(38%\)/);                                                                  // categoria da Ana
  assert.match(t, /Maiores gastos[\s\S]*Mercado/);
  // matriz categoria × pessoa
  assert.match(t, /Compras\s*US\$ 30,00\s*US\$ 20,00\s*—\s*US\$ 50,00/); assert.match(t, /Pedágio\s*—\s*—\s*US\$ 10,00\s*US\$ 10,00/);
  assert.match(t, /Total\s*US\$ 80,00\s*US\$ 70,00\s*US\$ 60,00\s*US\$ 210,00/);
  // gráfico: 4 dias, 9 segmentos empilhados (3+3+0+3), 3 linhas por pessoa + total
  const svg = await page.locator('#rpCard svg.rp-svg').innerHTML();
  const cnt = (re) => (svg.match(re) || []).length;
  assert.equal(cnt(/class="rp-hit tl-hit"/g), 4); assert.equal(cnt(/class="tl-bar rp-b[123]"/g), 9);
  assert.equal(cnt(/class="rp-l rp-l[123]"/g), 3); assert.equal(cnt(/class="rp-l rp-ltot"/g), 1);
  assert.match(norm(await page.locator('#rpCard .tl-legend').innerText()), /Ana\s*Bia\s*Caio\s*Total acumulado/);
  // toque em um dia: gastos dele e acumulado
  await page.locator('#rpCard .rp-hit').nth(1).click({ force: true });
  let d = norm(await page.locator('#rpDay').innerText());
  assert.match(d, /Total do dia\s*US\$ 60,00/); assert.match(d, /Ana\s*US\$ 30,00/); assert.match(d, /Bia\s*US\$ 20,00/); assert.match(d, /Caio\s*US\$ 10,00/);
  assert.match(d, /Acumulado até o dia\s*US\$ 150,00/); assert.match(d, /Loja X[\s\S]*Pedágio/);
  await page.locator('#rpCard .rp-hit').nth(2).click({ force: true });
  assert.match(norm(await page.locator('#rpDay').innerText()), /Total do dia\s*US\$ 0,00[\s\S]*Nenhum gasto neste dia/);
  await page.locator('#rpCard .rp-hit').nth(3).click({ force: true });
  assert.match(norm(await page.locator('#rpDay').innerText()), /Hoje[\s\S]*Total do dia\s*US\$ 60,00[\s\S]*Acumulado até o dia\s*US\$ 210,00/);
  await page.waitForTimeout(1600); await page.locator('#rpCard').scrollIntoViewIfNeeded(); await shot('rel1-grafico');

  /* compartilhar resumo (texto) */
  await page.click('[data-act=report-share]'); await page.waitForFunction(() => window.__shared);
  const shared = norm(await page.evaluate(() => window.__shared.text));
  assert.match(shared, /Relatório de gastos — Viagem Teste/); assert.match(shared, /Total gasto: US\$ 210,00/);
  assert.match(shared, /• Ana: US\$ 80,00 \(38%\)/); assert.match(shared, /• Caio: US\$ 60,00 \(29%\)/); assert.match(shared, /Pedágio: US\$ 10,00/);

  /* exportar CSV */
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=report-csv]')]);
  const f = path.join(os.tmpdir(), 'rel.csv'); await dl.saveAs(f);
  assert.match(dl.suggestedFilename(), /^gastos-viagem-relatorio-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = fs.readFileSync(f, 'utf8');
  assert.ok(csv.startsWith('﻿')); const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines[0], 'Data;Loja;Categoria;Descrição;Atividade;Total (USD);Ana;Bia;Caio'); assert.equal(lines.length, 6);
  assert.ok(lines.includes(`${addDays(-2)};Loja X;Compras;;;50,00;30,00;20,00;0,00`));
  assert.equal(lines.at(-1), 'TOTAL;;;;;210,00;80,00;70,00;60,00');

  /* o relatório acompanha mudanças: novo gasto aparece */
  await page.click('#sheet [data-close]');
  await add({ v: '30', date: addDays(0), cat: 'estacionamento', who: { p1: null, p2: null } });                    // dividido entre Ana e Bia (15 cada)
  await page.click('[data-tab=painel]'); await page.click('[data-act=report]'); await page.waitForSelector('#rpCard svg.rp-svg');
  t = await sheet(); assert.match(t, /Total gasto\s*US\$ 240,00/); assert.match(t, /Ana\s*US\$ 95,00/); assert.match(t, /Caio\s*US\$ 60,00/);
  assert.match(t, /Estacionamento\s*US\$ 15,00\s*US\$ 15,00\s*—\s*US\$ 30,00/);
  // botão também na aba Gastos
  await page.click('#sheet [data-close]'); await page.click('[data-tab=gastos]'); assert.equal(await page.locator('[data-act=report]').count(), 1);
  console.log('erros de console/página:', errors.length ? errors : 'nenhum');
  assert.equal(errors.length, 0);
  console.log('E2E RELATORIO OK');
  await browser.close(); server.close();
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
