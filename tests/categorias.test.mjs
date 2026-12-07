import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, categoryLabel } from '../docs/js/constants.js';
import { buildBackup, validateBackup } from '../docs/js/backup.js';
import { analyzeSpending } from '../docs/js/behavior.js';
import { splitEqual } from '../docs/js/split.js';

const IDS = ['p1', 'p2', 'p3'];
const people = IDS.map((id) => ({ id, name: id }));
const trip = { name: 'T', start: '2026-12-01', end: '2026-12-10', currency: 'USD' };
const X = (id, date, cents, category) => ({ id, date, cents, store: '', category, description: '', splitMode: 'equal', createdAt: '', activityId: null, receiptId: null, consumers: splitEqual(cents, IDS) });

test('categorias novas existem, com rótulo certo, sem duplicar e mantendo as antigas', () => {
  const ids = CATEGORIES.map((c) => c.id);
  assert.ok(ids.includes('pedagio') && ids.includes('estacionamento'));
  assert.equal(categoryLabel('pedagio'), 'Pedágio'); assert.equal(categoryLabel('estacionamento'), 'Estacionamento');
  assert.equal(new Set(ids).size, ids.length);
  for (const old of ['alimentacao', 'transporte', 'hospedagem', 'compras', 'passeios', 'saude', 'outros']) assert.ok(ids.includes(old), old);
  assert.equal(categoryLabel('xyz'), 'Outros');
});
test('backup com gastos de pedágio e estacionamento valida e volta igual', () => {
  const state = { trip, people, entries: [{ id: 'e', date: '2026-11-30', cents: 100000, description: '', createdAt: '' }], activities: [], receipts: [],
    expenses: [X('a', '2026-12-02', 700, 'pedagio'), X('b', '2026-12-03', 3000, 'estacionamento'), X('c', '2026-12-03', 5000, 'transporte')] };
  const b = JSON.parse(JSON.stringify(buildBackup(state, new Date(2026, 11, 5))));
  const r = validateBackup(b);
  assert.ok(r.ok, r.errors.join('|'));
  assert.deepEqual(r.data.expenses.map((x) => x.category), ['pedagio', 'estacionamento', 'transporte']);
  b.expenses[0].category = 'inexistente';
  assert.equal(validateBackup(b).ok, false);
});
test('a análise por categoria trata pedágio e estacionamento como categorias próprias', () => {
  const an = analyzeSpending({ trip, today: '2026-12-04', expenses: [X('a', '2026-12-02', 700, 'pedagio'), X('b', '2026-12-02', 3000, 'estacionamento'), X('c', '2026-12-03', 5000, 'transporte')], activities: [] });
  assert.deepEqual(an.cats, { pedagio: 700, estacionamento: 3000, transporte: 5000 });
});
