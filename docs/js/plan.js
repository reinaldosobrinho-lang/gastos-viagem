// Planejamento de gastos diários (puro, testável). Tudo em centavos inteiros.
//
// Ideia: do saldo atual tira-se uma reserva de segurança e o custo das atividades que ainda faltam
// (no cenário escolhido: mínimo, médio ou máximo). O que sobra são os "gastos livres" (refeições, transporte,
// compras...), repartidos pelos dias do planejamento conforme o peso de cada dia.
// Teto do dia = custo das atividades daquele dia + parte dos gastos livres.
// Como o saldo e a previsão restante mudam a cada gasto lançado, o plano se recalcula sozinho.
import { addDays, diffDays, isValidDate } from './dates.js';
import { sum } from './money.js';
import { allocate } from './receipt.js';
import { roundDivHalfUp } from './tip.js';

export const SCENARIOS = [{ id: 'min', label: 'Mínimo' }, { id: 'mid', label: 'Médio' }, { id: 'max', label: 'Máximo' }];
// peso em "meios": 0 = sem gastos livres, 1 = ½×, 2 = 1×, 3 = 1½×, 4 = 2×
export const WEIGHT_LABELS = ['0×', '½×', '1×', '1½×', '2×'];
export const MAX_RESERVE_PCT = 50;
export const defaultPlan = () => ({ reservePct: 10, scenario: 'max', includeToday: false, weights: {} });

/** Valida/completa um plano guardado. Retorna null se algo estiver inválido. */
export function normalizePlan(p) {
  if (p === null || p === undefined) return defaultPlan();
  if (typeof p !== 'object' || Array.isArray(p)) return null;
  const d = defaultPlan();
  const reservePct = p.reservePct ?? d.reservePct;
  const scenario = p.scenario ?? d.scenario;
  const includeToday = p.includeToday ?? d.includeToday;
  const weights = p.weights ?? {};
  if (!Number.isInteger(reservePct) || reservePct < 0 || reservePct > MAX_RESERVE_PCT) return null;
  if (!SCENARIOS.some((s) => s.id === scenario)) return null;
  if (typeof includeToday !== 'boolean') return null;
  if (typeof weights !== 'object' || weights === null || Array.isArray(weights)) return null;
  const entries = Object.entries(weights);
  if (entries.length > 400 || entries.some(([k, v]) => !isValidDate(k) || !Number.isInteger(v) || v < 0 || v > 4)) return null;
  return { reservePct, scenario, includeToday, weights: Object.fromEntries(entries) };
}

/** Dias planejados: de amanhã (ou de hoje, se escolhido) até o fim; antes da viagem, desde o primeiro dia. */
export function windowDates({ trip, today, includeToday }) {
  const first = includeToday ? today : addDays(today, 1);
  const start = diffDays(first, trip.start) < 0 ? trip.start : first;
  const out = [];
  for (let d = start; diffDays(trip.end, d) >= 0; d = addDays(d, 1)) out.push(d);
  return out;
}

const REST = /descanso|retorno|folga|dia livre/;
const plain = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Peso sugerido: dia só de descanso/retorno pesa ½×; os demais, 1×. */
export function defaultWeight(dayActivities) {
  const live = dayActivities.filter((a) => a.status !== 'cancelled');
  return live.length > 0 && live.every((a) => REST.test(plain(a.title))) ? 1 : 2;
}

/**
 * forecast: saída de computeForecast (usa o que ainda resta de cada atividade, já descontado o gasto vinculado).
 * Retorna { windowDates, balance, reserve, windowActivity, otherActivity, pool, free, shortfall, unallocated, weightSum, days:[...] }.
 */
export function computePlan({ trip, today, balance, forecast, activities, plan }) {
  const dates = windowDates({ trip, today, includeToday: plan.includeToday });
  const inWindow = new Set(dates);
  const cost = (id) => {
    const r = forecast.perActivity[id];
    if (!r) return 0;
    if (plan.scenario === 'min') return r.remMin;
    if (plan.scenario === 'max') return r.remMax;
    return Math.floor((r.remMin + r.remMax + 1) / 2);
  };
  let windowActivity = 0;
  let otherActivity = 0; // atrasadas ou fora do período: ainda custam, mas não têm dia no plano
  const byDay = {};
  for (const a of activities) {
    const c = cost(a.id);
    if (!c) continue;
    if (inWindow.has(a.date)) { byDay[a.date] = (byDay[a.date] ?? 0) + c; windowActivity += c; } else otherActivity += c;
  }
  const reserve = balance > 0 ? roundDivHalfUp(balance * plan.reservePct, 100) : 0;
  const pool = balance - reserve - windowActivity - otherActivity;
  const free = Math.max(pool, 0);
  const shortfall = Math.max(-pool, 0);
  const weights = dates.map((d) => plan.weights[d] ?? defaultWeight(activities.filter((a) => a.date === d)));
  const weightSum = sum(weights);
  const shares = weightSum > 0 ? allocate(free, weights) : dates.map(() => 0);
  const days = dates.map((date, i) => {
    const activityCost = byDay[date] ?? 0;
    return {
      date, weight: weights[i], isDefaultWeight: plan.weights[date] === undefined,
      activityCost, free: shares[i], total: activityCost + shares[i],
      activities: activities.filter((a) => a.date === date && a.status !== 'cancelled').map((a) => a.id),
    };
  });
  return { windowDates: dates, balance, reserve, windowActivity, otherActivity, pool, free, shortfall, weightSum, unallocated: weightSum > 0 ? 0 : free, days };
}
