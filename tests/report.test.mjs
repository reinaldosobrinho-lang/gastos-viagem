import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, reportDates, reportText, reportCsv } from '../docs/js/report.js';
import { splitEqual } from '../docs/js/split.js';
import { categoryLabel } from '../docs/js/constants.js';

const IDS = ['p1', 'p2', 'p3'];
const people = IDS.map((id, i) => ({ id, name: ['Ana', 'Bia', 'Caio'][i] }));
const trip = { name: 'Viagem Teste', start: '2026-12-02', end: '2026-12-10', currency: 'USD' };
const X = (id, date, cents, category, consumers, store = '') => ({ id, date, cents, store, category, description: '', splitMode: 'custom', createdAt: id, activityId: null, consumers: consumers ?? splitEqual(cents, IDS) });
const exps = [
  X('1', '2026-12-02', 9000, 'alimentacao', null, 'Mercado'),                                        // 30,00 cada
  X('2', '2026-12-03', 5000, 'compras', [{ personId: 'p1', cents: 3000 }, { personId: 'p2', cents: 2000 }], 'Loja X'),
  X('3', '2026-12-03', 1000, 'pedagio', [{ personId: 'p3', cents: 1000 }]),
  X('4', '2026-12-05', 1, 'outros', [{ personId: 'p1', cents: 1 }]),
];
const today = '2026-12-05';

test('dias do relatório: início da viagem até hoje; antecipados e fora do período entram', () => {
  assert.deepEqual(reportDates({ trip, today, expenses: exps }).map((d) => d.slice(8)), ['02', '03', '04', '05']);
  assert.equal(reportDates({ trip, today: '2026-12-20', expenses: [] }).at(-1), '2026-12-10');                       // não passa do fim
  assert.equal(reportDates({ trip, today: '2026-11-20', expenses: [X('a', '2026-11-28', 10, 'outros')] })[0], '2026-11-28'); // gasto antes da viagem
  assert.equal(reportDates({ trip, today, expenses: [X('b', '2026-12-12', 10, 'outros')] }).at(-1), '2026-12-12');   // gasto depois do fim
  assert.equal(reportDates({ trip, today: '2026-11-01', expenses: [] }).length >= 1, true);
});
test('totais por pessoa somam exatamente o total; percentuais e médias', () => {
  const R = buildReport({ trip, people, expenses: exps, today });
  assert.equal(R.total, 15001);
  assert.deepEqual(R.persons.map((p) => p.total), [6001, 5000, 4000]);               // Ana 30+30+0,01 ; Bia 30+20 ; Caio 30+10
  assert.equal(R.persons.reduce((n, p) => n + p.total, 0), R.total);
  assert.ok(Math.abs(R.persons.reduce((n, p) => n + p.share, 0) - 1) < 1e-12);
  assert.deepEqual(R.persons.map((p) => p.avgPerDay), [1500, 1250, 1000]);           // /4 dias (6001/4 = 1500,25 -> 1500)
  assert.equal(R.stats.dayCount, 4); assert.equal(R.stats.avgPerDay, 3750); assert.equal(R.stats.spendingDays, 3);
  assert.deepEqual(R.stats.peakDay, { date: '2026-12-02', total: 9000 });
});
test('dia a dia e acumulado: por pessoa e total', () => {
  const R = buildReport({ trip, people, expenses: exps, today });
  assert.deepEqual(R.days.map((d) => d.total), [9000, 6000, 0, 1]);
  assert.deepEqual(R.days[1].byPerson, { p1: 3000, p2: 2000, p3: 1000 });
  assert.deepEqual(R.cum.total, [9000, 15000, 15000, 15001]);
  assert.deepEqual(R.cum.p1, [3000, 6000, 6000, 6001]);
  for (let i = 0; i < R.days.length; i++) assert.equal(R.cum.p1[i] + R.cum.p2[i] + R.cum.p3[i], R.cum.total[i]);
  for (const d of R.days) assert.equal(IDS.reduce((n, id) => n + d.byPerson[id], 0), d.total);
});
test('categorias: por pessoa (ordenadas) e matriz geral', () => {
  const R = buildReport({ trip, people, expenses: exps, today });
  assert.deepEqual(R.persons[0].cats.map((c) => [c.category, c.cents]), [['alimentacao', 3000], ['compras', 3000], ['outros', 1]]);
  assert.deepEqual(R.categories.map((c) => [c.category, c.total]), [['alimentacao', 9000], ['compras', 5000], ['pedagio', 1000], ['outros', 1]]);
  assert.deepEqual(R.categories.find((c) => c.category === 'compras').byPerson, { p1: 3000, p2: 2000, p3: 0 });
  assert.equal(R.categories.reduce((n, c) => n + c.total, 0), R.total);
});
test('maiores gastos de cada pessoa (a parte dela) e dia mais caro dela', () => {
  const R = buildReport({ trip, people, expenses: exps, today });
  const bia = R.persons[1];
  assert.deepEqual(bia.biggest.map((b) => [b.id, b.cents, b.total]), [['1', 3000, 9000], ['2', 2000, 5000]]);
  assert.deepEqual(bia.peak, { date: '2026-12-02', cents: 3000 });
});
test('sem gastos: tudo zerado e nada quebra', () => {
  const R = buildReport({ trip, people, expenses: [], today });
  assert.equal(R.total, 0); assert.equal(R.stats.peakDay, null); assert.ok(R.persons.every((p) => p.total === 0 && p.share === 0 && p.peak === null));
  assert.equal(R.categories.length, 0);
});
test('texto do resumo', () => {
  const R = buildReport({ trip, people, expenses: exps, today });
  const t = reportText(R, { tripName: trip.name, fmt: (c) => `$${(c / 100).toFixed(2)}`, fd: (d) => d.split('-').reverse().join('/'), cat: categoryLabel });
  assert.match(t, /Relatório de gastos — Viagem Teste/); assert.match(t, /Período: 02\/12\/2026 a 05\/12\/2026 \(4 dias\)/);
  assert.match(t, /Total gasto: \$150\.01/); assert.match(t, /• Ana: \$60\.01 \(40%\)/); assert.match(t, /Alimentação \$30\.00 · Compras \$30\.00/);
  assert.match(t, /Pedágio: \$10\.00/);
});
test('CSV: ; como separador, vírgula decimal, BOM, aspas e proteção contra fórmula', () => {
  const ex = [X('1', '2026-12-02', 1234, 'alimentacao', [{ personId: 'p1', cents: 1000 }, { personId: 'p2', cents: 234 }], 'Loja; "Boa"'), X('2', '2026-12-03', 500, 'outros', null, '=SOMA(A1)')];
  const csv = reportCsv({ expenses: ex, people, currency: 'USD', cat: categoryLabel });
  assert.ok(csv.startsWith('﻿')); const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines[0], 'Data;Loja;Categoria;Descrição;Atividade;Total (USD);Ana;Bia;Caio');
  assert.equal(lines[1], '2026-12-02;"Loja; ""Boa""";Alimentação;;;12,34;10,00;2,34;0,00');
  assert.match(lines[2], /^2026-12-03;'=SOMA\(A1\);Outros;;;5,00;1,67;1,67;1,66$/);
  assert.equal(lines.at(-1), 'TOTAL;;;;;17,34;11,67;4,01;1,66');
  assert.equal(lines.length, 4);
});

/* ---------- gráfico ---------- */
import { buildReportChart, RCOL } from '../docs/js/report-chart.js';
test('gráfico do relatório: barras empilhadas por pessoa, linhas acumuladas, rótulos e áreas de toque', () => {
  const R = buildReport({ trip, people, expenses: exps, today });
  const { plot, axis, width } = buildReportChart(R, { label: (v) => String(v / 100), ids: IDS });
  assert.equal(width, 4 * RCOL);
  assert.equal((plot.match(/class="rp-hit tl-hit"/g) || []).length, 4);
  // segmentos: dia 02 (3 pessoas), dia 03 (3), dia 04 (0), dia 05 (1) = 7
  assert.equal((plot.match(/class="tl-bar rp-b[123]"/g) || []).length, 7);
  assert.equal((plot.match(/class="rp-l rp-l[123]"/g) || []).length, 3);
  assert.equal((plot.match(/class="rp-l rp-ltot"/g) || []).length, 1);
  assert.ok(plot.includes('class="rp-dot-tot"'));
  assert.ok(!/NaN|undefined|Infinity/.test(plot + axis));
});
test('gráfico do relatório: sem gastos, um dia só e muitos dias não quebram', () => {
  const empty = buildReport({ trip, people, expenses: [], today });
  const a = buildReportChart(empty, { label: String, ids: IDS });
  assert.ok(!/NaN|undefined|Infinity/.test(a.plot + a.axis)); assert.equal((a.plot.match(/class="tl-bar/g) || []).length, 0);
  const one = buildReport({ trip, people, expenses: [X('1', '2026-12-02', 500, 'outros')], today: '2026-12-02' });
  const b = buildReportChart(one, { label: String, ids: IDS });
  assert.equal(b.width, RCOL); assert.ok(!/NaN|undefined|Infinity/.test(b.plot));
  const longTrip = { ...trip, end: '2027-12-31' };
  const many = buildReport({ trip: longTrip, people, expenses: exps, today: '2027-12-01' });
  const c = buildReportChart(many, { label: String, ids: IDS });
  assert.ok(many.days.length > 300 && !/NaN|undefined|Infinity/.test(c.plot));
});
