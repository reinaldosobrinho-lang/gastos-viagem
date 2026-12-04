import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlan, windowDates, normalizePlan, defaultPlan, defaultWeight } from '../docs/js/plan.js';
import { computeForecast } from '../docs/js/forecast.js';
import { buildShares } from '../docs/js/split.js';

const IDS = ['p1', 'p2', 'p3'];
const people = IDS.map((id) => ({ id, name: id }));
const trip = { name: 'T', start: '2026-12-02', end: '2026-12-08', currency: 'USD' }; // 7 dias
const act = (id, date, min, max, o = {}) => ({ id, date, title: o.title ?? 'X', status: o.status ?? 'planned', min, max, icon: '', notes: '', splitMode: 'equal', createdAt: '',
  participants: IDS, shares: min == null ? [] : buildShares({ mode: 'equal', min, max, order: IDS, selected: new Set(IDS) }).shares });
const run = ({ today = '2026-12-04', balance, activities = [], expenses = [], plan = {} }) => {
  const forecast = computeForecast({ trip, people, activities, expenses, today, balance });
  return computePlan({ trip, today, balance, forecast, activities, plan: { ...defaultPlan(), ...plan } });
};

test('janela: a partir de amanhã (ou de hoje), antes da viagem e depois do fim', () => {
  assert.deepEqual(windowDates({ trip, today: '2026-12-04', includeToday: false }), ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']);
  assert.deepEqual(windowDates({ trip, today: '2026-12-04', includeToday: true }).slice(0, 2), ['2026-12-04', '2026-12-05']);
  assert.equal(windowDates({ trip, today: '2026-11-20', includeToday: false })[0], '2026-12-02');
  assert.deepEqual(windowDates({ trip, today: '2026-12-08', includeToday: false }), []);
  assert.deepEqual(windowDates({ trip, today: '2026-12-20', includeToday: true }), []);
});
test('sem atividades: saldo - reserva dividido igualmente pelos dias, fechando no centavo', () => {
  const p = run({ balance: 100003 }); // reserva 10% = 10000,3 -> 10000
  assert.equal(p.reserve, 10000);
  assert.equal(p.free, 90003);
  assert.equal(p.days.length, 4);
  assert.equal(p.days.reduce((n, d) => n + d.total, 0), 90003);
  assert.deepEqual(p.days.map((d) => d.free), [22501, 22501, 22501, 22500]); // sobra de centavo vai para os primeiros
  assert.equal(p.shortfall, 0);
});
test('reserva arredonda meio centavo para cima; 0% e balanço zero/negativo', () => {
  assert.equal(run({ balance: 105 }).reserve, 11);          // 10,5
  assert.equal(run({ balance: 100000, plan: { reservePct: 0 } }).reserve, 0);
  assert.equal(run({ balance: 0 }).reserve, 0);
  const neg = run({ balance: -5000 });
  assert.deepEqual([neg.reserve, neg.free, neg.shortfall], [0, 0, 5000]);
});
test('atividades: cenário mín/médio/máx e teto do dia = atividades + parte dos gastos livres', () => {
  const acts = [act('a', '2026-12-06', 10000, 30000)];
  const base = { balance: 100000, activities: acts, plan: { reservePct: 0 } };
  assert.equal(run({ ...base, plan: { reservePct: 0, scenario: 'min' } }).windowActivity, 10000);
  assert.equal(run({ ...base, plan: { reservePct: 0, scenario: 'mid' } }).windowActivity, 20000);
  const mx = run(base);
  assert.equal(mx.windowActivity, 30000);
  assert.equal(mx.free, 70000);
  const d = Object.fromEntries(mx.days.map((x) => [x.date, x]));
  assert.deepEqual([d['2026-12-06'].activityCost, d['2026-12-06'].free, d['2026-12-06'].total], [30000, 17500, 47500]);
  assert.equal(d['2026-12-05'].total, 17500);
  assert.equal(mx.days.reduce((n, x) => n + x.total, 0) + mx.reserve + mx.otherActivity, 100000); // tudo fecha com o saldo
});
test('atividade já parcialmente gasta só conta o que resta; concluída/cancelada não contam', () => {
  const a = act('a', '2026-12-06', 10000, 30000);
  const exp = [{ id: 'x', date: '2026-12-04', cents: 12000, store: '', category: 'outros', description: '', splitMode: 'equal', activityId: 'a', consumers: [{ personId: 'p1', cents: 12000 }] }];
  const p = run({ balance: 88000, activities: [a], expenses: exp, plan: { reservePct: 0 } });
  assert.equal(p.windowActivity, 18000); // 300,00 - 120,00 já gastos
  for (const status of ['done', 'cancelled']) assert.equal(run({ balance: 88000, activities: [{ ...a, status }], plan: { reservePct: 0 } }).windowActivity, 0);
});
test('atividade sem valor previsto não entra', () => {
  assert.equal(run({ balance: 50000, activities: [act('a', '2026-12-06', null, null)], plan: { reservePct: 0 } }).windowActivity, 0);
});
test('atividade atrasada ou fora da janela é descontada do saldo, mas não vira teto de dia', () => {
  const late = act('l', '2026-12-03', 5000, 8000);           // ontem, ainda pendente
  const p = run({ balance: 100000, activities: [late], plan: { reservePct: 0 } });
  assert.equal(p.otherActivity, 8000); assert.equal(p.windowActivity, 0);
  assert.equal(p.free, 92000);
});
test('saldo não cobre reserva + atividades: faltam X e os gastos livres zeram', () => {
  const p = run({ balance: 20000, activities: [act('a', '2026-12-06', 10000, 30000)] }); // reserva 2000 + 30000 > 20000
  assert.equal(p.shortfall, 12000); assert.equal(p.free, 0);
  assert.ok(p.days.every((d) => d.free === 0));
  assert.equal(p.days.find((d) => d.date === '2026-12-06').total, 30000);
});
test('pesos: dobro leva o dobro, zero não recebe nada, soma sempre fecha', () => {
  const p = run({ balance: 100000, plan: { reservePct: 0, weights: { '2026-12-05': 4, '2026-12-06': 0, '2026-12-07': 1 } } }); // 2x, 0x, ½x, 1x(padrão=2)
  const d = Object.fromEntries(p.days.map((x) => [x.date, x.free]));
  assert.equal(d['2026-12-06'], 0);
  assert.ok(Math.abs(d['2026-12-05'] - 2 * d['2026-12-08']) <= 1); // o dobro, com até 1 centavo de arredondamento
  assert.equal(p.days.reduce((n, x) => n + x.free, 0), 100000);
  for (let s = 1; s < 80; s++) {
    const w = Object.fromEntries(['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'].map((k, i) => [k, (s + i * 3) % 5]));
    const q = run({ balance: 9000 + s * 137, plan: { weights: w } });
    assert.equal(q.days.reduce((n, x) => n + x.free, 0) + q.unallocated, q.free);
  }
});
test('todos os pesos em zero: nada é distribuído e sobra aparece como não destinado', () => {
  const p = run({ balance: 100000, plan: { reservePct: 0, weights: Object.fromEntries(['05', '06', '07', '08'].map((x) => [`2026-12-${x}`, 0])) } });
  assert.equal(p.weightSum, 0); assert.equal(p.unallocated, 100000);
  assert.ok(p.days.every((d) => d.free === 0));
});
test('peso sugerido: descanso/retorno ½×, demais 1×; cancelada ignorada', () => {
  const A = (title, status = 'planned') => ({ title, status });
  assert.equal(defaultWeight([A('Descanso')]), 1);
  assert.equal(defaultWeight([A('Natal – descanso'), A('RETORNO')]), 1);
  assert.equal(defaultWeight([A('Descanso'), A('Magic Kingdom')]), 2);
  assert.equal(defaultWeight([]), 2);
  assert.equal(defaultWeight([A('Magic Kingdom', 'cancelled'), A('Descanso')]), 1);
  const p = run({ balance: 60000, activities: [act('r', '2026-12-06', null, null, { title: 'Descanso' })], plan: { reservePct: 0 } });
  const d = Object.fromEntries(p.days.map((x) => [x.date, x]));
  assert.equal(d['2026-12-06'].weight, 1); assert.equal(d['2026-12-06'].isDefaultWeight, true);
  assert.ok(d['2026-12-06'].free < d['2026-12-05'].free);
});
test('incluir hoje: hoje entra na divisão (o saldo já desconta o que foi gasto hoje)', () => {
  const p = run({ balance: 80000, plan: { reservePct: 0, includeToday: true } });
  assert.equal(p.days.length, 5); assert.equal(p.days[0].date, '2026-12-04'); assert.equal(p.days[0].free, 16000);
});
test('o plano acompanha os gastos: gastar hoje reduz o teto dos próximos dias', () => {
  const antes = run({ balance: 100000, plan: { reservePct: 0 } });
  const depois = run({ balance: 100000 - 8000, plan: { reservePct: 0 } });
  assert.equal(antes.days[0].free - depois.days[0].free, 2000); // 80,00 / 4 dias
});
test('normalizePlan: padrões e rejeições', () => {
  assert.deepEqual(normalizePlan(null), defaultPlan());
  assert.deepEqual(normalizePlan({}), defaultPlan());
  assert.ok(normalizePlan({ reservePct: 20, scenario: 'min', includeToday: true, weights: { '2026-12-05': 3 } }));
  for (const bad of [{ reservePct: -1 }, { reservePct: 51 }, { reservePct: 10.5 }, { scenario: 'x' }, { includeToday: 'sim' }, { weights: [] },
    { weights: { '2026-13-01': 2 } }, { weights: { '2026-12-05': 5 } }, { weights: { '2026-12-05': 1.5 } }, 'x', []]) assert.equal(normalizePlan(bad), null, JSON.stringify(bad));
});
