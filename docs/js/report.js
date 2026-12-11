// Relatório de gastos por pessoa e evolução dia a dia (puro, testável). Tudo em centavos inteiros.
// "Gasto de cada membro" = o que cada pessoa CONSUMIU (a parte dela em cada gasto). O app não registra quem pagou.
import { addDays, diffDays } from './dates.js';
import { sum, formatPlain } from './money.js';
import { roundDivHalfUp } from './tip.js';

const MAX_DAYS = 800;

/** Dias do relatório: do início da viagem (ou do 1º gasto, se for antes) até hoje (limitado ao fim da viagem) ou o último gasto. */
export function reportDates({ trip, today, expenses }) {
  const ds = expenses.map((x) => x.date).sort();
  const first = ds[0] ?? trip.start;
  const last = ds[ds.length - 1] ?? trip.start;
  const start = diffDays(trip.start, first) > 0 ? first : trip.start;
  const capEnd = diffDays(today, trip.end) > 0 ? trip.end : today;
  const end = diffDays(last, capEnd) > 0 ? last : capEnd;
  const out = [];
  for (let d = start; diffDays(end, d) >= 0 && out.length < MAX_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}

const sortedCats = (cats, total) => Object.entries(cats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
  .map(([category, cents]) => ({ category, cents, share: total ? cents / total : 0 }));

export function buildReport({ trip, people, expenses, today }) {
  const dates = reportDates({ trip, today, expenses });
  const ids = people.map((p) => p.id);
  const days = dates.map((date) => {
    const own = expenses.filter((x) => x.date === date);
    const byPerson = Object.fromEntries(ids.map((id) => [id, sum(own.flatMap((x) => x.consumers.filter((c) => c.personId === id).map((c) => c.cents)))]));
    return { date, total: sum(own.map((x) => x.cents)), byPerson, expenseIds: own.map((x) => x.id), count: own.length };
  });
  const cum = { total: [] };
  for (const id of ids) cum[id] = [];
  let run = 0; const runBy = Object.fromEntries(ids.map((id) => [id, 0]));
  for (const d of days) {
    run += d.total; cum.total.push(run);
    for (const id of ids) { runBy[id] += d.byPerson[id]; cum[id].push(runBy[id]); }
  }
  const total = sum(expenses.map((x) => x.cents));

  const persons = people.map((p) => {
    const mine = expenses.map((x) => ({ x, c: x.consumers.find((q) => q.personId === p.id)?.cents ?? 0 })).filter((r) => r.c > 0);
    const pTotal = sum(mine.map((r) => r.c));
    const cats = {};
    for (const r of mine) cats[r.x.category] = (cats[r.x.category] ?? 0) + r.c;
    const peak = days.reduce((best, d) => (d.byPerson[p.id] > (best?.cents ?? 0) ? { date: d.date, cents: d.byPerson[p.id] } : best), null);
    return {
      id: p.id, name: p.name, total: pTotal, share: total ? pTotal / total : 0, count: mine.length,
      avgPerDay: days.length ? roundDivHalfUp(pTotal, days.length) : 0, peak,
      cats: sortedCats(cats, pTotal),
      biggest: [...mine].sort((a, b) => b.c - a.c).slice(0, 3).map((r) => ({ id: r.x.id, date: r.x.date, store: r.x.store, category: r.x.category, cents: r.c, total: r.x.cents })),
    };
  });

  const catTotals = {};
  for (const x of expenses) {
    const row = (catTotals[x.category] ??= { total: 0, byPerson: Object.fromEntries(ids.map((id) => [id, 0])) });
    row.total += x.cents;
    for (const c of x.consumers) if (c.personId in row.byPerson) row.byPerson[c.personId] += c.cents;
  }
  const categories = Object.entries(catTotals).sort((a, b) => b[1].total - a[1].total).map(([category, v]) => ({ category, total: v.total, byPerson: v.byPerson }));

  const peakDay = days.reduce((best, d) => (d.total > (best?.total ?? 0) ? d : best), null);
  return {
    total, days, cum, persons, categories,
    stats: {
      dayCount: days.length, avgPerDay: days.length ? roundDivHalfUp(total, days.length) : 0,
      spendingDays: days.filter((d) => d.total > 0).length, expenseCount: expenses.length,
      peakDay: peakDay ? { date: peakDay.date, total: peakDay.total } : null,
    },
  };
}

/** Resumo em texto para compartilhar. fmt: centavos -> "US$ 1,00"; fd: data -> "dd/mm/aaaa"; cat: id -> rótulo. */
export function reportText(R, { tripName, fmt, fd, cat }) {
  const L = [];
  L.push(`Relatório de gastos — ${tripName}`);
  if (R.days.length) L.push(`Período: ${fd(R.days[0].date)} a ${fd(R.days[R.days.length - 1].date)} (${R.stats.dayCount} dias)`);
  L.push(`Total gasto: ${fmt(R.total)} · média por dia: ${fmt(R.stats.avgPerDay)}`);
  if (R.stats.peakDay) L.push(`Dia mais caro: ${fd(R.stats.peakDay.date)} (${fmt(R.stats.peakDay.total)})`);
  L.push('');
  L.push('Consumo por pessoa:');
  for (const p of R.persons) {
    L.push(`• ${p.name}: ${fmt(p.total)} (${Math.round(p.share * 100)}%) — média ${fmt(p.avgPerDay)}/dia`);
    if (p.cats.length) L.push(`   ${p.cats.slice(0, 4).map((c) => `${cat(c.category)} ${fmt(c.cents)}`).join(' · ')}`);
  }
  if (R.categories.length) {
    L.push('');
    L.push('Por categoria:');
    for (const c of R.categories) L.push(`• ${cat(c.category)}: ${fmt(c.total)}`);
  }
  return L.join('\n');
}

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita que a planilha trate texto como fórmula
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV (separador ";" e vírgula decimal, como o Excel em português espera), com BOM UTF-8. */
export function reportCsv({ expenses, people, currency, cat, activities = [] }) {
  const money = (c) => formatPlain(c, currency);
  const header = ['Data', 'Loja', 'Categoria', 'Descrição', 'Atividade', `Total (${currency})`, ...people.map((p) => p.name)];
  const rows = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || ''))
    .map((x) => [x.date, x.store, cat(x.category), x.description, activities.find((a) => a.id === x.activityId)?.title ?? '', money(x.cents),
      ...people.map((p) => money(x.consumers.find((c) => c.personId === p.id)?.cents ?? 0))]);
  const totals = ['TOTAL', '', '', '', '', money(sum(expenses.map((x) => x.cents))), ...people.map((p) => money(sum(expenses.flatMap((x) => x.consumers.filter((c) => c.personId === p.id).map((c) => c.cents)))))];
  return `﻿${[header, ...rows, totals].map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
}
