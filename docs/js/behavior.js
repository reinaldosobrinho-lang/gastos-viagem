// Análise do comportamento de gastos e estimativa dos próximos dias (puro, testável, sem IA e sem rede).
//
// Método (transparente):
// 1. Cada dia JÁ ENCERRADO da viagem (antes de hoje) recebe um TIPO pelas suas atividades: parque, compras, jogo/evento,
//    passeio, viagem, descanso, outro, ou "sem atividade". Vale a atividade de maior prioridade do dia.
// 2. O gasto real do dia é a soma dos gastos lançados naquela data (hospedagem fica de fora: é um valor único, não um hábito diário).
// 3. A estimativa de um dia futuro é a MÉDIA dos dias encerrados do mesmo tipo. Sem histórico do tipo, usa a média geral.
//    A faixa (mín. a máx. observados) só aparece com 2+ dias do tipo: com 1 dia só, não há como medir variação.
import { addDays, diffDays } from './dates.js';
import { sum } from './money.js';
import { suggestIcon } from './icons.js';
import { roundDivHalfUp } from './tip.js';
import { allocate } from './receipt.js';

export const DAY_TYPES = [
  { id: 'park', label: 'Parque', icon: '🎢' }, { id: 'shopping', label: 'Compras', icon: '🛍️' }, { id: 'game', label: 'Jogo ou evento', icon: '🏟️' },
  { id: 'outing', label: 'Passeio', icon: '🏖️' }, { id: 'travel', label: 'Viagem', icon: '✈️' }, { id: 'rest', label: 'Descanso', icon: '🛋️' },
  { id: 'other', label: 'Outros', icon: '📍' }, { id: 'none', label: 'Sem atividade', icon: '▫️' },
];
const PRIORITY = ['park', 'shopping', 'game', 'outing', 'travel', 'rest', 'other'];
const ICON_TYPE = new Map([
  ...['🏰', '🎢', '🎡', '🎬', '🌐', '🦁', '🐬', '🚀'].map((e) => [e, 'park']),
  ...['🛍️', '🛒'].map((e) => [e, 'shopping']),
  ...['🏟️', '🏒', '🏀', '⚽', '🎭', '🎟️'].map((e) => [e, 'game']),
  ...['🏖️', '🚤', '🌹', '🌇', '🌳', '📸', '🏁', '🎄'].map((e) => [e, 'outing']),
  ...['✈️', '🚗'].map((e) => [e, 'travel']),
  ...['🛋️', '🏨'].map((e) => [e, 'rest']),
  ...['🍽️', '☕', '🍔'].map((e) => [e, 'meal']), // refeição sozinha não define o tipo do dia
]);
export const typeLabel = (id) => DAY_TYPES.find((t) => t.id === id)?.label ?? 'Outros';
export const typeIcon = (id) => DAY_TYPES.find((t) => t.id === id)?.icon ?? '📍';

export const activityType = (a) => ICON_TYPE.get(a.icon || suggestIcon(a.title)) ?? 'other';

export function dayType(dayActivities) {
  const types = dayActivities.filter((a) => a.status !== 'cancelled').map(activityType).filter((t) => t !== 'meal');
  if (!types.length) return 'none';
  return PRIORITY.find((t) => types.includes(t)) ?? 'other';
}

const EXCLUDED_CATEGORIES = new Set(['hospedagem']);
const mean = (total, n) => roundDivHalfUp(total, n);

// includeToday: "fechar o dia" — hoje também entra no histórico (por padrão só dias já encerrados, antes de hoje).
export function analyzeSpending({ trip, today, expenses, activities, includeToday = false }) {
  const days = [];
  for (let d = trip.start; diffDays(trip.end, d) >= 0 && diffDays(today, d) >= (includeToday ? 0 : 1); d = addDays(d, 1)) {
    const own = expenses.filter((x) => x.date === d && !EXCLUDED_CATEGORIES.has(x.category));
    const byCat = {};
    for (const x of own) byCat[x.category] = (byCat[x.category] ?? 0) + x.cents;
    days.push({ date: d, type: dayType(activities.filter((a) => a.date === d)), spend: sum(own.map((x) => x.cents)), byCat, records: own.length });
  }
  const byType = {};
  for (const d of days) {
    const t = (byType[d.type] ??= { n: 0, total: 0, min: Infinity, max: -Infinity, cats: {} });
    t.n += 1; t.total += d.spend; t.min = Math.min(t.min, d.spend); t.max = Math.max(t.max, d.spend);
    for (const [c, v] of Object.entries(d.byCat)) t.cats[c] = (t.cats[c] ?? 0) + v;
  }
  for (const t of Object.values(byType)) t.mean = mean(t.total, t.n);
  const total = sum(days.map((d) => d.spend));
  const cats = {};
  for (const d of days) for (const [c, v] of Object.entries(d.byCat)) cats[c] = (cats[c] ?? 0) + v;

  // Quanto vocês gastam em relação ao previsto: atividades com valor, já passadas, com gasto vinculado.
  const cal = activities.filter((a) => a.status !== 'cancelled' && a.min !== null && a.min !== undefined && diffDays(today, a.date) > 0)
    .map((a) => ({ spent: sum(expenses.filter((x) => x.activityId === a.id).map((x) => x.cents)), mid: Math.floor((a.min + a.max + 1) / 2) }))
    .filter((c) => c.spent > 0 && c.mid > 0);
  const calibration = cal.length
    ? { n: cal.length, spent: sum(cal.map((c) => c.spent)), forecast: sum(cal.map((c) => c.mid)), ratio: sum(cal.map((c) => c.spent)) / sum(cal.map((c) => c.mid)) }
    : null;

  return {
    days, daysCount: days.length, total, cats, avgPerDay: days.length ? mean(total, days.length) : null, byType,
    daysWithoutRecords: days.filter((d) => d.records === 0).map((d) => d.date), calibration,
  };
}

/** Reparte `total` pelas categorias na proporção de `weights` ({categoria: centavos}). Soma exatamente o total. */
export function splitByCategory(total, weights) {
  if (total === null || total === undefined || total <= 0 || !weights) return [];
  const entries = Object.entries(weights).filter(([, v]) => v > 0);
  if (!entries.length) return [];
  const parts = allocate(total, entries.map(([, v]) => v));
  return entries.map(([category], i) => ({ category, cents: parts[i] })).filter((c) => c.cents > 0).sort((a, b) => b.cents - a.cents);
}

/** Estimativa para cada dia depois de hoje (hoje ainda está em andamento). */
export function estimateDays({ trip, today, activities, analysis }) {
  const out = [];
  const first = addDays(today, 1);
  const start = diffDays(first, trip.start) < 0 ? trip.start : first;
  for (let d = start; diffDays(trip.end, d) >= 0; d = addDays(d, 1)) {
    const type = dayType(activities.filter((a) => a.date === d));
    const st = analysis.byType[type];
    let est = null; let range = null; let basis = 0; let fallback = false; let weights = null;
    if (st) { est = st.mean; basis = st.n; weights = st.cats; if (st.n >= 2) range = [st.min, st.max]; }
    else if (analysis.avgPerDay !== null) { est = analysis.avgPerDay; fallback = true; weights = analysis.cats; }
    out.push({ date: d, type, est, range, basis, fallback, cats: splitByCategory(est, weights) });
  }
  return out;
}

/**
 * Quanto PODE gastar em cada dia, pelo histórico: o saldo (menos a reserva) é repartido pelos dias na
 * proporção da estimativa de cada um. Soma sempre igual ao disponível, no centavo.
 * ratio = disponível / soma das estimativas (abaixo de 1: no ritmo atual o saldo não chega até o fim).
 * Retorna null se não há estimativa (sem histórico).
 */
export function allowances({ estimates, balance, reservePct }) {
  const rows = estimates.filter((e) => e.est !== null);
  if (!rows.length) return null;
  const sumEst = sum(rows.map((e) => e.est));
  if (sumEst === 0) return null;
  const reserve = balance > 0 ? roundDivHalfUp(balance * reservePct, 100) : 0;
  const available = Math.max(balance - reserve, 0);
  const shares = allocate(available, rows.map((e) => e.est));
  return {
    reserve, available, sumEst, ratio: available / sumEst, byDate: Object.fromEntries(rows.map((e, i) => [e.date, shares[i]])),
    catsByDate: Object.fromEntries(rows.map((e, i) => [e.date, splitByCategory(shares[i], Object.fromEntries((e.cats ?? []).map((c) => [c.category, c.cents])))])),
  };
}

export const projectionTotal = (estimates) => sum(estimates.map((e) => e.est ?? 0));
