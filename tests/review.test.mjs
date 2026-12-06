import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot, pruneSnapshots, normalizeReview, latestSnapshot, compareDay, compareNext, MAX_SNAPSHOTS } from '../docs/js/review.js';
import { analyzeSpending, estimateDays, allowances, splitByCategory } from '../docs/js/behavior.js';

const trip = { name: 'T', start: '2026-12-02', end: '2026-12-10', currency: 'USD' };
const A = (id, date, title, icon) => ({ id, date, title, icon, status: 'planned', min: null, max: null });
const X = (id, date, cents, category) => ({ id, date, cents, category, activityId: null, consumers: [] });
const acts = [A('a', '2026-12-02', 'Outlet', '🛍️'), A('b', '2026-12-03', 'Outlet', '🛍️'), A('c', '2026-12-04', 'Parque', '🏰'), A('d', '2026-12-05', 'Outlet', '🛍️'), A('e', '2026-12-06', 'Parque', '🏰'), A('f', '2026-12-08', 'Outlet', '🛍️')];
const exps = [X('1', '2026-12-02', 6000, 'alimentacao'), X('2', '2026-12-02', 25000, 'compras'), X('3', '2026-12-03', 10000, 'alimentacao'), X('4', '2026-12-03', 10000, 'compras'), X('5', '2026-12-04', 30000, 'passeios'), X('6', '2026-12-04', 10000, 'alimentacao')];

test('estimativa por categoria: média do tipo repartida pelas categorias, somando exatamente a estimativa', () => {
  const an = analyzeSpending({ trip, today: '2026-12-05', expenses: exps, activities: acts });
  const e = estimateDays({ trip, today: '2026-12-05', activities: acts, analysis: an });
  const byDate = Object.fromEntries(e.map((x) => [x.date, x]));
  // compras (2 dias): 02 = 31000, 03 = 20000 -> média 25500; categorias: alimentacao 16000 + compras 35000 em 2 dias
  assert.equal(byDate['2026-12-08'].est, 25500);
  assert.deepEqual(byDate['2026-12-08'].cats, [{ category: 'compras', cents: 17500 }, { category: 'alimentacao', cents: 8000 }]);
  for (const x of e) assert.equal(x.cats.reduce((n, c) => n + c.cents, 0), x.est);
  // parque (1 dia): 40000 = passeios 30000 + alimentacao 10000
  assert.deepEqual(byDate['2026-12-06'].cats, [{ category: 'passeios', cents: 30000 }, { category: 'alimentacao', cents: 10000 }]);
});
test('fallback (sem dia parecido) usa as categorias do histórico geral', () => {
  const an = analyzeSpending({ trip, today: '2026-12-05', expenses: exps, activities: acts.filter((a) => a.id !== 'e') });
  const e = estimateDays({ trip, today: '2026-12-05', activities: [], analysis: an }); // dias sem atividade: sem tipo parecido
  assert.ok(e.every((x) => x.fallback));
  for (const x of e) assert.equal(x.cats.reduce((n, c) => n + c.cents, 0), x.est);
});
test('splitByCategory: soma exata, ordenado, ignora zero e entradas vazias', () => {
  assert.deepEqual(splitByCategory(100, { a: 1, b: 1, c: 1 }), [{ category: 'a', cents: 34 }, { category: 'b', cents: 33 }, { category: 'c', cents: 33 }]);
  assert.deepEqual(splitByCategory(0, { a: 5 }), []); assert.deepEqual(splitByCategory(null, { a: 5 }), []); assert.deepEqual(splitByCategory(100, {}), []);
  assert.deepEqual(splitByCategory(100, { a: 0, b: 7 }), [{ category: 'b', cents: 100 }]);
});
test('"pode gastar" também sai por categoria e soma o valor do dia', () => {
  const an = analyzeSpending({ trip, today: '2026-12-05', expenses: exps, activities: acts });
  const e = estimateDays({ trip, today: '2026-12-05', activities: acts, analysis: an });
  const al = allowances({ estimates: e, balance: 100000, reservePct: 10 });
  for (const d of Object.keys(al.byDate)) assert.equal(al.catsByDate[d].reduce((n, c) => n + c.cents, 0), al.byDate[d]);
});
test('fechar o dia: hoje entra no histórico (includeToday) e muda a estimativa dos próximos dias', () => {
  const hoje = [...exps, X('7', '2026-12-05', 5000, 'compras')];
  const antes = analyzeSpending({ trip, today: '2026-12-05', expenses: hoje, activities: acts });
  const depois = analyzeSpending({ trip, today: '2026-12-05', expenses: hoje, activities: acts, includeToday: true });
  assert.equal(antes.daysCount, 3); assert.equal(depois.daysCount, 4);
  assert.equal(antes.byType.shopping.n, 2); assert.equal(depois.byType.shopping.n, 3);
  assert.equal(depois.byType.shopping.mean, Math.round((31000 + 20000 + 5000) / 3));
  const e1 = estimateDays({ trip, today: '2026-12-05', activities: acts, analysis: antes });
  const e2 = estimateDays({ trip, today: '2026-12-05', activities: acts, analysis: depois });
  assert.equal(e1[0].date, '2026-12-06'); assert.equal(e2[0].date, '2026-12-06'); // a janela futura é a mesma
});

/* ---------- fotos e comparação ---------- */
const snap = (est, cats = {}, allow = {}) => ({ est, cats, allow });
test('buildSnapshot guarda só dias com estimativa', () => {
  const s = buildSnapshot({ estimates: [{ date: 'd1', est: 100, cats: [{ category: 'a', cents: 60 }, { category: 'b', cents: 40 }] }, { date: 'd2', est: null, cats: [] }], allow: { byDate: { d1: 90 } } });
  assert.deepEqual(s, { est: { d1: 100 }, cats: { d1: { a: 60, b: 40 } }, allow: { d1: 90 } });
});
test('latestSnapshot: a mais recente antes (ou até) a data', () => {
  const sn = { '2026-12-03': snap({}), '2026-12-05': snap({}), '2026-12-07': snap({}) };
  assert.equal(latestSnapshot(sn, '2026-12-06')[0], '2026-12-05');
  assert.equal(latestSnapshot(sn, '2026-12-05')[0], '2026-12-03');
  assert.equal(latestSnapshot(sn, '2026-12-05', { inclusive: true })[0], '2026-12-05');
  assert.equal(latestSnapshot(sn, '2026-12-01'), null);
});
test('compareDay: previsto × real, geral e por categoria', () => {
  const sn = { '2026-12-04': snap({ '2026-12-05': 20000 }, { '2026-12-05': { compras: 15000, alimentacao: 5000 } }), '2026-12-05': snap({ '2026-12-06': 1 }) };
  const r = compareDay({ date: '2026-12-05', actualByCat: { compras: 12000, alimentacao: 9000, transporte: 2000 }, snaps: sn });
  assert.deepEqual([r.actual, r.expected, r.diff, r.asOf], [23000, 20000, 3000, '2026-12-04']);
  assert.deepEqual(r.cats.map((c) => [c.category, c.expected, c.actual, c.diff]), [['compras', 15000, 12000, -3000], ['alimentacao', 5000, 9000, 4000], ['transporte', 0, 2000, 2000]]);
});
test('compareDay: sem previsão anterior, não inventa', () => {
  const r = compareDay({ date: '2026-12-05', actualByCat: { compras: 100 }, snaps: { '2026-12-06': snap({ '2026-12-05': 5 }) } }); // foto posterior não vale
  assert.deepEqual([r.expected, r.diff, r.asOf, r.actual], [null, null, null, 100]);
});
test('compareNext: antes × depois por dia, só datas posteriores', () => {
  const rows = compareNext({
    before: snap({ '2026-12-06': 40000, '2026-12-07': 20000 }, {}, { '2026-12-06': 30000 }),
    estimates: [{ date: '2026-12-05', est: 1, type: 'x' }, { date: '2026-12-06', est: 35000, type: 'park' }, { date: '2026-12-07', est: 20000, type: 'rest' }, { date: '2026-12-08', est: 9000, type: 'none' }],
    allow: { byDate: { '2026-12-06': 28000 } }, after: '2026-12-05',
  });
  assert.deepEqual(rows.map((r) => [r.date.slice(8), r.before, r.after, r.delta, r.allowBefore, r.allowAfter, r.allowDelta]), [
    ['06', 40000, 35000, -5000, 30000, 28000, -2000], ['07', 20000, 20000, 0, null, null, null], ['08', null, 9000, null, null, null, null]]);
});
test('normalizeReview: aceita o válido, descarta o inválido, limita o tamanho', () => {
  assert.deepEqual(normalizeReview(null), { snapshots: {}, closed: null, seen: null });
  const r = normalizeReview({ snapshots: { '2026-12-05': snap({ a: 1 }), 'x': snap({}), '2026-12-06': { est: 5 }, '2026-12-07': null }, closed: '2026-12-05', seen: 'nada' });
  assert.deepEqual(Object.keys(r.snapshots), ['2026-12-05']); assert.equal(r.closed, '2026-12-05'); assert.equal(r.seen, null);
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, snap({ x: 1 })]));
  assert.equal(Object.keys(pruneSnapshots(many)).length, MAX_SNAPSHOTS);
  assert.equal(Object.keys(pruneSnapshots(many)).pop(), Object.keys(many).sort().pop()); // fica com as mais recentes
});
