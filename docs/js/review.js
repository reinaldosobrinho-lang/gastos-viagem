// Revisão diária (pura, testável): guarda uma "foto" das estimativas a cada dia e compara o que foi previsto com o que aconteceu.
// Limite do iPhone: um app instalado não roda sozinho à noite com o app fechado. Por isso a revisão acontece quando você toca em
// "Fechar o dia" ou, no dia seguinte, ao abrir o app. As estimativas em si são recalculadas do zero sempre que o app abre.
import { isValidDate } from './dates.js';
import { sum } from './money.js';

export const MAX_SNAPSHOTS = 40;

/** Foto das estimativas de um dia: { est:{data:centavos}, cats:{data:{categoria:centavos}}, allow:{data:centavos} }. */
export function buildSnapshot({ estimates, allow }) {
  const est = {}; const cats = {}; const al = {};
  for (const e of estimates) {
    if (e.est === null || e.est === undefined) continue;
    est[e.date] = e.est;
    cats[e.date] = Object.fromEntries((e.cats ?? []).map((c) => [c.category, c.cents]));
    if (allow?.byDate?.[e.date] !== undefined) al[e.date] = allow.byDate[e.date];
  }
  return { est, cats, allow: al };
}

export function pruneSnapshots(snaps, keep = MAX_SNAPSHOTS) {
  return Object.fromEntries(Object.keys(snaps).sort().slice(-keep).map((k) => [k, snaps[k]]));
}

/** Estado guardado; qualquer coisa inválida volta ao padrão (é só cache, nunca bloqueia o app). */
export function normalizeReview(r) {
  const out = { snapshots: {}, closed: null, seen: null };
  if (!r || typeof r !== 'object') return out;
  if (r.snapshots && typeof r.snapshots === 'object' && !Array.isArray(r.snapshots)) {
    for (const [k, v] of Object.entries(r.snapshots)) {
      if (isValidDate(k) && v && typeof v === 'object' && v.est && typeof v.est === 'object') out.snapshots[k] = { est: v.est, cats: v.cats ?? {}, allow: v.allow ?? {} };
    }
  }
  if (isValidDate(r.closed)) out.closed = r.closed;
  if (isValidDate(r.seen)) out.seen = r.seen;
  out.snapshots = pruneSnapshots(out.snapshots);
  return out;
}

/** Foto mais recente tirada ANTES de `date` (ou até `date`, com inclusive). Retorna [dataDaFoto, foto] ou null. */
export function latestSnapshot(snaps, date, { inclusive = false } = {}) {
  const key = Object.keys(snaps).filter((k) => (inclusive ? k <= date : k < date)).sort().pop();
  return key ? [key, snaps[key]] : null;
}

/**
 * Previsto × real de um dia. `actualByCat`: gasto real por categoria. A previsão é a da foto mais recente
 * tirada antes do dia que tenha estimativa para ele. Sem foto: expected = null.
 */
export function compareDay({ date, actualByCat, snaps }) {
  const actual = sum(Object.values(actualByCat));
  const keys = Object.keys(snaps).filter((k) => k < date && snaps[k].est[date] !== undefined).sort();
  const asOf = keys.pop();
  if (!asOf) return { date, actual, expected: null, diff: null, asOf: null, cats: Object.entries(actualByCat).filter(([, v]) => v > 0).map(([category, v]) => ({ category, expected: 0, actual: v, diff: v })).sort((a, b) => b.actual - a.actual) };
  const snap = snaps[asOf];
  const expected = snap.est[date];
  const expCats = snap.cats[date] ?? {};
  const names = [...new Set([...Object.keys(expCats), ...Object.keys(actualByCat)])];
  const cats = names.map((category) => {
    const e = expCats[category] ?? 0; const a = actualByCat[category] ?? 0;
    return { category, expected: e, actual: a, diff: a - e };
  }).filter((c) => c.expected > 0 || c.actual > 0).sort((a, b) => Math.max(b.expected, b.actual) - Math.max(a.expected, a.actual));
  return { date, actual, expected, diff: actual - expected, asOf, cats };
}

/** O que mudou nos dias seguintes: estimativa/“pode gastar” antes (foto) × depois (agora). Só datas posteriores a `after`. */
export function compareNext({ before, estimates, allow, after }) {
  return estimates.filter((e) => e.est !== null && e.date > after).map((e) => {
    const b = before?.est?.[e.date];
    const ab = before?.allow?.[e.date];
    const aa = allow?.byDate?.[e.date];
    return { date: e.date, type: e.type, before: b ?? null, after: e.est, delta: b === undefined ? null : e.est - b, allowBefore: ab ?? null, allowAfter: aa ?? null, allowDelta: ab === undefined || aa === undefined ? null : aa - ab };
  });
}
