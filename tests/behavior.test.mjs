import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSpending, estimateDays, projectionTotal, dayType, activityType } from '../docs/js/behavior.js';

const trip = { name: 'T', start: '2026-12-02', end: '2026-12-10', currency: 'USD' };
const today = '2026-12-06';
const A = (id, date, title, icon = '', o = {}) => ({ id, date, title, icon, status: o.status ?? 'planned', min: o.min ?? null, max: o.max ?? null });
const X = (id, date, cents, category = 'compras', activityId = null) => ({ id, date, cents, category, activityId, consumers: [] });

const activities = [
  A('a1', '2026-12-02', 'Chegada', '✈️'), A('a2', '2026-12-02', 'Wal-Mart', '🛒'), A('a3', '2026-12-03', 'Outlet', '🛍️'),
  A('a4', '2026-12-04', 'Praia', '🏖️'), A('a5', '2026-12-04', 'Jogo', '🏟️'), A('a6', '2026-12-05', 'Magic Kingdom', '🏰', { min: 30000, max: 50000 }),
  A('f1', '2026-12-07', 'Epcot', '🌐'), A('f2', '2026-12-08', 'Outlet 2', '🛍️'), A('f3', '2026-12-09', 'Descanso', '🛋️'),
];
const expenses = [
  X('e1', '2026-12-02', 6000, 'alimentacao'), X('e2', '2026-12-03', 25000), X('e3', '2026-12-04', 12000, 'alimentacao'),
  X('e4', '2026-12-05', 35000, 'passeios', 'a6'), X('e5', '2026-12-05', 5000, 'alimentacao'),
  X('h', '2026-12-04', 100000, 'hospedagem'),          // hospedagem não entra no hábito diário
  X('hoje', '2026-12-06', 99999),                      // hoje ainda está em andamento
];

test('tipo do dia: prioridade parque > compras > jogo > passeio > viagem > descanso; refeição sozinha = sem atividade', () => {
  const T = (...icons) => dayType(icons.map((i, k) => A(`x${k}`, 'd', 'x', i)));
  assert.equal(T('✈️', '🛒'), 'shopping'); assert.equal(T('🏖️', '🏟️'), 'game'); assert.equal(T('🛍️', '🏰'), 'park');
  assert.equal(T('🛋️'), 'rest'); assert.equal(T('🍽️'), 'none'); assert.equal(T(), 'none'); assert.equal(T('📍'), 'other');
  assert.equal(dayType([A('c', 'd', 'x', '🏰', { status: 'cancelled' }), A('r', 'd', 'x', '🛋️')]), 'rest'); // cancelada não conta
  assert.equal(activityType(A('s', 'd', 'Sea World')), 'park');   // sem ícone: sugerido pelo nome
  assert.equal(activityType(A('s', 'd', 'Descanso')), 'rest');
});
test('análise: só dias encerrados, sem hospedagem, média por tipo e faixa', () => {
  const r = analyzeSpending({ trip, today, expenses, activities });
  assert.equal(r.daysCount, 4);                                   // 02, 03, 04, 05 (hoje fica de fora)
  assert.deepEqual(r.days.map((d) => [d.date.slice(8), d.type, d.spend]), [['02', 'shopping', 6000], ['03', 'shopping', 25000], ['04', 'game', 12000], ['05', 'park', 40000]]);
  assert.equal(r.total, 83000); assert.equal(r.avgPerDay, 20750);
  assert.deepEqual([r.byType.shopping.n, r.byType.shopping.mean, r.byType.shopping.min, r.byType.shopping.max], [2, 15500, 6000, 25000]);
  assert.deepEqual([r.byType.park.n, r.byType.park.mean], [1, 40000]);
  assert.deepEqual(r.byType.park.cats, { passeios: 35000, alimentacao: 5000 });
  assert.deepEqual(r.daysWithoutRecords, []);
});
test('calibração: gasto vinculado ÷ previsto médio das atividades passadas com valor', () => {
  const r = analyzeSpending({ trip, today, expenses, activities });
  assert.equal(r.calibration.n, 1); assert.equal(r.calibration.spent, 35000); assert.equal(r.calibration.forecast, 40000);
  assert.ok(Math.abs(r.calibration.ratio - 0.875) < 1e-9);
  assert.equal(analyzeSpending({ trip, today, expenses: [], activities }).calibration, null);
});
test('estimativa: média do tipo, faixa só com 2+ dias, média geral quando não há histórico do tipo', () => {
  const an = analyzeSpending({ trip, today, expenses, activities });
  const e = estimateDays({ trip, today, activities, analysis: an });
  assert.deepEqual(e.map((x) => [x.date.slice(8), x.type, x.est, x.range, x.basis, x.fallback]), [
    ['07', 'park', 40000, null, 1, false],                    // 1 dia só: sem faixa
    ['08', 'shopping', 15500, [6000, 25000], 2, false],
    ['09', 'rest', 20750, null, 0, true],                     // nunca teve dia de descanso: média geral
    ['10', 'none', 20750, null, 0, true],
  ]);
  assert.equal(projectionTotal(e), 40000 + 15500 + 20750 + 20750);
});
test('dias sem lançamento são sinalizados (podem ser dias em que nada foi anotado)', () => {
  const r = analyzeSpending({ trip, today, expenses: expenses.filter((x) => x.date !== '2026-12-03'), activities });
  assert.deepEqual(r.daysWithoutRecords, ['2026-12-03']);
  assert.equal(r.byType.shopping.mean, 3000); // o dia sem registro entra com zero
});
test('sem histórico (viagem não começou ou 1º dia): sem estimativa em vez de inventar', () => {
  const an = analyzeSpending({ trip, today: '2026-12-02', expenses, activities });
  assert.equal(an.daysCount, 0); assert.equal(an.avgPerDay, null);
  const e = estimateDays({ trip, today: '2026-12-02', activities, analysis: an });
  assert.ok(e.every((x) => x.est === null));
  assert.equal(projectionTotal(e), 0);
  assert.equal(estimateDays({ trip, today: '2026-11-20', activities, analysis: an })[0].date, '2026-12-02'); // antes da viagem
  assert.deepEqual(estimateDays({ trip, today: '2026-12-10', activities, analysis: an }), []);              // último dia: nada depois
});
test('arredondamento da média: meio centavo sobe', () => {
  const an = analyzeSpending({ trip, today: '2026-12-04', expenses: [X('a', '2026-12-02', 101), X('b', '2026-12-03', 100)], activities: [] });
  assert.equal(an.byType.none.mean, 101); // (101 + 100) / 2 = 100,5 -> 101
});

/* ---------- quanto pode gastar por dia, pelo histórico ---------- */
import { allowances } from '../docs/js/behavior.js';
const est4 = [{ date: '2026-12-07', est: 40000 }, { date: '2026-12-08', est: 15500 }, { date: '2026-12-09', est: 20750 }, { date: '2026-12-10', est: 20750 }];
test('allowances: (saldo - reserva) repartido na proporção da estimativa, fechando no centavo', () => {
  const r = allowances({ estimates: est4, balance: 87000, reservePct: 10 });
  assert.equal(r.reserve, 8700); assert.equal(r.available, 78300); assert.equal(r.sumEst, 97000);
  assert.deepEqual(Object.values(r.byDate), [32288, 12512, 16750, 16750]); // ~80,7% da estimativa de cada dia
  assert.equal(Object.values(r.byDate).reduce((a, b) => a + b, 0), 78300);
  assert.ok(Math.abs(r.ratio - 78300 / 97000) < 1e-12);
});
test('allowances: sobra de saldo aumenta o valor de cada dia na mesma proporção', () => {
  const r = allowances({ estimates: est4, balance: 970000, reservePct: 0 });
  assert.deepEqual(Object.values(r.byDate), [400000, 155000, 207500, 207500]); // 10x a estimativa
  assert.equal(r.ratio, 10);
});
test('allowances: sem saldo, tudo zero; sem estimativa ou estimativas zeradas, null', () => {
  const neg = allowances({ estimates: est4, balance: -5000, reservePct: 10 });
  assert.deepEqual([neg.reserve, neg.available], [0, 0]); assert.ok(Object.values(neg.byDate).every((v) => v === 0));
  assert.equal(allowances({ estimates: [], balance: 1000, reservePct: 10 }), null);
  assert.equal(allowances({ estimates: [{ date: 'd', est: null }], balance: 1000, reservePct: 10 }), null);
  assert.equal(allowances({ estimates: [{ date: 'd', est: 0 }], balance: 1000, reservePct: 10 }), null);
  const partial = allowances({ estimates: [{ date: 'a', est: null }, { date: 'b', est: 100 }], balance: 1000, reservePct: 0 });
  assert.deepEqual(partial.byDate, { b: 1000 }); // dia sem estimativa fica de fora
});
test('allowances: soma sempre igual ao disponível (aleatório)', () => {
  for (let s = 1; s < 150; s++) {
    const est = Array.from({ length: 1 + (s % 6) }, (_, i) => ({ date: `d${i}`, est: 500 + ((s * 97 + i * 331) % 30000) }));
    const r = allowances({ estimates: est, balance: 10000 + s * 733, reservePct: s % 4 * 10 });
    assert.equal(Object.values(r.byDate).reduce((a, b) => a + b, 0), r.available);
  }
});
