// Interface do app. A lógica (dinheiro, datas, divisão, painel, backup) fica nos outros módulos.
import { APP_VERSION } from './version.js';
import { CURRENCIES, CATEGORIES, ACTIVITY_STATUS, categoryLabel, PERSON_IDS } from './constants.js';
import { parseMoney, formatMoney, formatPlain, minorDigits } from './money.js';
import { todayLocal, localTimestamp, diffDays, addDays, formatDateBR, formatDateLong } from './dates.js';
import { splitEqual, buildConsumers, buildShares } from './split.js';
import { computeForecast } from './forecast.js';
import { timelineData } from './timeline.js';
import { buildTimelineSvg, COL } from './chart.js';
import { ICON_CHOICES, DEFAULT_ICON, suggestIcon } from './icons.js';
import { parseScheduleImport } from './schedule-import.js';
import { applyBulkPrices } from './bulk-price.js';
import { computeReceipt, findDuplicates } from './receipt.js';
import { compressImage } from './image.js';
import { tipOptions, normalizePcts, DEFAULT_TIP_PCTS } from './tip.js';
import { computePlan, normalizePlan, defaultPlan, SCENARIOS, WEIGHT_LABELS, MAX_RESERVE_PCT } from './plan.js';
import { analyzeSpending, estimateDays, projectionTotal, allowances, DAY_TYPES, typeLabel, typeIcon } from './behavior.js';
import { buildSnapshot, pruneSnapshots, normalizeReview, latestSnapshot, compareDay, compareNext } from './review.js';
import { buildReport, reportText, reportCsv } from './report.js';
import { buildReportChart, RCOL } from './report-chart.js';
import { dashboard } from './calc.js';
import { buildBackup, validateBackup } from './backup.js';
import { validateTrip, validatePeopleNames } from './trip.js';
import * as db from './db.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

let S = { trip: null, plan: null, review: null, people: [], entries: [], expenses: [], activities: [], receipts: [] };
let view = 'painel';
const fmt = (c) => formatMoney(c, S.trip.currency);
const hasData = () => S.entries.length > 0 || S.expenses.length > 0 || S.activities.length > 0 || S.receipts.length > 0;
const STATUS_LABEL = Object.fromEntries(ACTIVITY_STATUS.map((x) => [x.id, x.label]));
const activityTitle = (id) => S.activities.find((a) => a.id === id)?.title ?? '';

/* ---------- utilitários de UI ---------- */
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

function openSheet(title, html) {
  const sheet = $('sheet');
  sheet.innerHTML = `<div class="sheet-panel" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="sheet-head"><button class="link" type="button" data-close>Cancelar</button><h2>${esc(title)}</h2><span></span></div>
    <div class="sheet-body">${html}</div></div>`;
  sheet.hidden = false;
  document.body.classList.add('noscroll');
  sheet.scrollTop = 0;
  sheet.querySelector('[data-close]').onclick = closeSheet;
  return sheet.querySelector('.sheet-body');
}
let photoUrl = null;
function closeSheet() {
  if (photoUrl) { URL.revokeObjectURL(photoUrl); photoUrl = null; }
  $('sheet').hidden = true; $('sheet').innerHTML = '';
  document.body.classList.remove('noscroll');
}
const sheetOpen = () => !$('sheet').hidden;

function confirmDialog({ title, message, okLabel = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    const el = $('dialog');
    el.innerHTML = `<div class="dlg" role="alertdialog" aria-modal="true"><h3>${esc(title)}</h3>
      <div class="dlg-msg">${message}</div>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button>
      <button class="btn" data-cancel>Cancelar</button></div>`;
    el.hidden = false;
    const done = (v) => { el.hidden = true; el.innerHTML = ''; resolve(v); };
    el.querySelector('[data-ok]').onclick = () => done(true);
    el.querySelector('[data-cancel]').onclick = () => done(false);
  });
}

function showErrors(el, errors) {
  if (!errors.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = errors.length === 1 ? esc(errors[0]) : `<ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
}

const optionsHtml = (list, sel, val, lab) => list.map((o) => `<option value="${esc(o[val])}" ${o[val] === sel ? 'selected' : ''}>${esc(o[lab])}</option>`).join('');

/* ---------- render principal ---------- */
function render() {
  const tabs = $('tabs');
  if (!S.trip) { tabs.hidden = true; $('title').textContent = 'Nova viagem'; renderSetup(); return; }
  tabs.hidden = false;
  const items = [['painel', '📊', 'Painel'], ['gastos', '🧾', 'Gastos'], ['crono', '🗓️', 'Cronograma'], ['saldo', '💰', 'Saldo'], ['ajustes', '⚙️', 'Ajustes']];
  tabs.innerHTML = items.map(([id, ic, lb]) => `<button data-tab="${id}" ${view === id ? 'aria-current="page"' : ''}><span aria-hidden="true">${ic}</span>${lb}</button>`).join('');
  $('title').textContent = { painel: S.trip.name, gastos: 'Gastos', crono: 'Cronograma', saldo: 'Saldo do caixa', ajustes: 'Ajustes' }[view];
  ({ painel: renderPainel, gastos: renderGastos, crono: renderCronograma, saldo: renderSaldo, ajustes: renderAjustes })[view]();
}

/* ---------- Lançamento rápido (topo do Painel) ---------- */
// Rascunho fica fora do DOM: o Painel é redesenhado ao voltar para o app e o que foi digitado não pode sumir.
let quick = null;
function quickState(today) {
  if (quick?.date !== today) quick = { date: today, amount: '', category: 'alimentacao', activityId: null, selected: new Set(S.people.map((p) => p.id)) };
  return quick;
}
function todayActivities(today) {
  return S.activities.filter((a) => a.date === today && a.status !== 'cancelled').sort((a, b) => a.title.localeCompare(b.title));
}
function quickCardHtml(today) {
  const q = quickState(today);
  const acts = todayActivities(today);
  // null = ainda não escolheu: sugere a primeira atividade do dia. '' = escolheu "Sem atividade".
  const actId = q.activityId === '' ? '' : (acts.find((a) => a.id === q.activityId) ?? acts[0])?.id ?? '';
  const actField = acts.length
    ? `<label>Atividade de hoje<select id="qAct">${acts.map((a) => `<option value="${esc(a.id)}" ${a.id === actId ? 'selected' : ''}>${esc(iconOf(a))} ${esc(a.title)}</option>`).join('')}<option value="" ${actId ? '' : 'selected'}>Sem atividade</option></select></label>`
    : '<p class="hint">Nenhuma atividade no cronograma para hoje.</p>';
  return `<div class="card"><h2>Lançamento rápido · ${formatDateBR(today)}</h2>
    <form id="quickForm" novalidate>
      <label>Valor (${esc(S.trip.currency)})<input id="qAmount" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(q.amount)}"></label>
      ${actField}
      <label>Categoria<select id="qCat">${optionsHtml(CATEGORIES, q.category, 'id', 'label')}</select></label>
      <div class="chips" role="group" aria-label="Quem consumiu (dividido igualmente)">${S.people.map((p) => `<button type="button" class="chip ${q.selected.has(p.id) ? 'on' : ''}" data-qpid="${p.id}" aria-pressed="${q.selected.has(p.id)}">${esc(p.name)}</button>`).join('')}</div>
      <div id="qErr" class="error" role="alert" hidden></div>
      <button class="btn primary" type="submit">Salvar gasto</button>
    </form></div>`;
}
function mountQuickCard(today) {
  const form = $('quickForm');
  if (!form) return;
  const q = quickState(today);
  form.addEventListener('input', (ev) => {
    if (ev.target.id === 'qAmount') q.amount = ev.target.value;
    else if (ev.target.id === 'qCat') q.category = ev.target.value;
    else if (ev.target.id === 'qAct') q.activityId = ev.target.value;
  });
  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-qpid]');
    if (!b) return;
    const id = b.dataset.qpid;
    q.selected.has(id) ? q.selected.delete(id) : q.selected.add(id);
    b.classList.toggle('on', q.selected.has(id));
    b.setAttribute('aria-pressed', q.selected.has(id));
  });
  let saving = false;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving) return; // toque duplo não lança duas vezes
    if (todayLocal() !== today) { render(); toast('O dia virou: confira e salve de novo'); return; }
    const total = parseMoney($('qAmount').value, S.trip.currency);
    const errors = [];
    if (total === null || total <= 0) errors.push('Informe um valor maior que zero (ex.: 25,90).');
    if (!q.selected.size) errors.push('Escolha quem consumiu (uma ou mais pessoas).');
    showErrors($('qErr'), errors);
    if (errors.length) return;
    const { consumers } = buildConsumers({ mode: 'equal', total, order: S.people.map((p) => p.id), selected: q.selected });
    const obj = {
      id: uid(), date: today, cents: total, store: '', category: $('qCat').value, description: '',
      splitMode: 'equal', consumers, createdAt: localTimestamp(), activityId: $('qAct')?.value || null, receiptId: null, checked: false,
    };
    saving = true;
    try {
      await db.putExpense(obj);
      S.expenses = [...S.expenses, obj];
      quick = null;
      render(); toast(`Gasto de ${fmt(total)} salvo`);
    } catch { saving = false; showErrors($('qErr'), ['Não foi possível salvar no aparelho. Tente de novo.']); }
  };
}

/* ---------- Painel ---------- */
function renderPainel() {
  const D = dashboard({ trip: S.trip, people: S.people, entries: S.entries, expenses: S.expenses, today: todayLocal() });
  const t = S.trip;
  const alerts = [];
  if (D.alerts.includes('negative_balance')) {
    alerts.push(`<div class="alert danger" role="alert"><strong>Saldo negativo.</strong> Os gastos passaram do dinheiro lançado em ${fmt(-D.balance)}. Lance uma nova entrada na aba Saldo ou revise os gastos.</div>`);
  }
  if (D.alerts.includes('over_daily_limit')) {
    alerts.push(`<div class="alert warn" role="alert"><strong>Limite de hoje estourado</strong> em ${fmt(-D.remainingToday)}. Isso reduz o limite dos próximos dias.</div>`);
  }
  if (D.alerts.includes('no_entries')) {
    alerts.push('<div class="alert info">Ainda não há saldo no caixa. Lance a primeira entrada na aba <strong>Saldo</strong>.</div>');
  }
  let status;
  if (D.phase === 'before') {
    const n = diffDays(t.start, todayLocal());
    status = `<div class="alert info">A viagem começa em ${n} dia${n === 1 ? '' : 's'} (${formatDateBR(t.start)}). O limite abaixo é o <strong>previsto</strong>: saldo atual ÷ ${D.daysTotal} dias de viagem.</div>`;
  } else if (D.phase === 'after') {
    status = `<div class="alert ok"><strong>Viagem encerrada</strong> em ${formatDateBR(t.end)}. Saldo final: ${fmt(D.balance)}.</div>`;
  } else {
    status = `<div class="alert info">Dia ${D.dayIndex} de ${D.daysTotal} · restam ${D.daysRemaining} dia${D.daysRemaining === 1 ? '' : 's'} (contando hoje).</div>`;
  }
  const limitCls = D.dailyLimit !== null && D.dailyLimit < 0 ? 'neg' : '';
  const restCls = D.remainingToday !== null && D.remainingToday < 0 ? 'neg' : '';
  const maxP = Math.max(1, ...D.perPerson.map((p) => p.cents));
  let forecastCard = '';
  if (S.activities.length) {
    const F = getForecast();
    alerts.push(...forecastAlerts(F));
    forecastCard = `<div class="card"><h2>Previsão da viagem</h2>
      <div class="kv"><span>Previsão restante</span><b>${range(F.trip.remMin, F.trip.remMax)}</b></div>
      <div class="kv"><span>Saldo projetado (mínimo)</span><b class="${F.trip.projMin < 0 ? 'neg' : ''}">${fmt(F.trip.projMin)}</b></div>
      <div class="kv"><span>Saldo projetado (máximo)</span><b class="${F.trip.projMax < 0 ? 'neg' : ''}">${fmt(F.trip.projMax)}</b></div>
      <button class="btn" data-act="goto" data-view="crono">Ver cronograma</button></div>`;
  }
  let histCard = '';
  {
    const ins = getInsights();
    const nx = ins.E[0];
    if (ins.allow && nx && ins.allow.byDate[nx.date] !== undefined) {
      histCard = `<div class="card"><h2>Quanto posso gastar</h2>
        <div class="kv"><span>${nx.date === ins.today ? 'Hoje' : `${formatDateLong(nx.date)} (${formatDateBR(nx.date)})`} · ${esc(typeIcon(nx.type))} ${esc(typeLabel(nx.type))}</span><span></span></div>
        <div class="kv pd-total"><span>Pode gastar</span><b class="est-c">${fmt(ins.allow.byDate[nx.date])}</b></div>
        <div class="kv"><span>Costuma gastar</span><b>${fmt(nx.est)}</b></div>
        <button class="btn" data-act="goto" data-view="crono">Ver todos os próximos dias</button></div>`;
    }
  }
  let planCard = '';
  if (S.plan) {
    const { today: td, P } = planData();
    const next = P.days[0];
    if (next) planCard = `<div class="card"><h2>Planejamento diário</h2>
      <div class="kv"><span>Teto de ${next.date === td ? 'hoje' : `${formatDateLong(next.date)} (${formatDateBR(next.date)})`}</span><b>${fmt(next.total)}</b></div>
      <div class="kv"><span>Sobra para gastos livres (todos os dias)</span><b class="${P.shortfall ? 'neg' : ''}">${P.shortfall ? `−${fmt(P.shortfall)}` : fmt(P.free)}</b></div>
      <button class="btn" data-act="plan">Ver planejamento por dia</button></div>`;
  }
  $('app').innerHTML = `${D.phase === 'after' ? '' : quickCardHtml(todayLocal())}${alerts.join('')}${status}
    <div class="card hero"><div class="label">Saldo disponível</div><div class="value ${D.balance < 0 ? 'neg' : ''}">${fmt(D.balance)}</div>
      <div class="hint">Entradas ${fmt(D.totalIn)} − gastos ${fmt(D.totalSpent)}</div></div>
    <div class="grid">
      <div class="card stat"><div class="label">Total gasto</div><div class="value">${fmt(D.totalSpent)}</div></div>
      <div class="card stat"><div class="label">Gasto de hoje</div><div class="value">${fmt(D.spentToday)}</div></div>
      <div class="card stat"><div class="label">${D.phase === 'before' ? 'Limite diário previsto' : 'Limite diário'}</div>
        <div class="value ${limitCls}">${D.dailyLimit === null ? '—' : fmt(D.dailyLimit)}</div></div>
      <div class="card stat"><div class="label">Resta hoje</div>
        <div class="value ${restCls}">${D.remainingToday === null ? '—' : fmt(D.remainingToday)}</div></div>
    </div>
    <div class="card"><h2>Consumido por pessoa</h2>
      ${D.perPerson.map((p) => `<div class="row" style="display:block"><div style="display:flex;justify-content:space-between"><span>${esc(p.name)}</span><strong>${fmt(p.cents)}</strong></div>
        <div class="bar"><i style="width:${Math.round((p.cents / maxP) * 100)}%"></i></div></div>`).join('')}
      <p class="hint">Soma das partes de cada gasto atribuídas à pessoa.</p></div>
    ${forecastCard}${histCard}${reviewCardsHtml()}${planCard}
    <button class="btn" data-act="report">📄 Relatório por pessoa e gráfico</button>
    <button class="btn primary" data-act="new-expense">+ Novo gasto</button>`;
  mountQuickCard(todayLocal());
}

/* ---------- Gastos ---------- */
function groupByDate(list) {
  const map = new Map();
  [...list].sort((a, b) => (a.date === b.date ? (b.createdAt || '').localeCompare(a.createdAt || '') : b.date.localeCompare(a.date)))
    .forEach((x) => { if (!map.has(x.date)) map.set(x.date, []); map.get(x.date).push(x); });
  return map;
}
function dayLabel(d) { return d === todayLocal() ? `Hoje · ${formatDateBR(d)}` : `${formatDateLong(d)} · ${formatDateBR(d)}`; }

function consumersLabel(x) {
  const names = x.consumers.map((c) => S.people.find((p) => p.id === c.personId)?.name ?? '?');
  const who = names.length === S.people.length ? 'Todos' : names.join(', ');
  return `${who}${x.splitMode === 'custom' ? ' (por valores)' : ''}`;
}

/* ---------- Conferência com o banco (só muda a cor) ---------- */
function chkSummaryHtml() {
  if (!S.expenses.length) return '';
  const done = S.expenses.filter((x) => x.checked);
  return `<div class="chk-sum" id="chkSum"><strong>Conferidos com o banco:</strong> ${done.length} de ${S.expenses.length} · ${fmt(done.reduce((a, x) => a + x.cents, 0))} de ${fmt(S.expenses.reduce((a, x) => a + x.cents, 0))}
    <div class="hint" style="margin:2px 0 0">Toque no círculo ao lado de um gasto para marcar. Toque de novo para desmarcar. Só muda a cor.</div></div>`;
}

async function toggleChecked(id) {
  const x = S.expenses.find((e) => e.id === id);
  if (!x) return;
  const next = { ...x, checked: !x.checked };
  const paint = (item) => { // atualiza a tela na hora, sem refazer a lista
    const row = document.querySelector(`.xrow[data-xid="${CSS.escape(id)}"]`);
    if (row) {
      row.classList.toggle('chk', Boolean(item.checked));
      const b = row.querySelector('.chk-btn');
      b.textContent = item.checked ? '✓' : '';
      b.setAttribute('aria-pressed', String(Boolean(item.checked)));
    }
    const sum = $('chkSum');
    if (sum) sum.outerHTML = chkSummaryHtml();
  };
  S.expenses = S.expenses.map((e) => (e.id === id ? next : e));
  paint(next);
  try { await db.putExpense(next); }
  catch { S.expenses = S.expenses.map((e) => (e.id === id ? x : e)); paint(x); toast('Não foi possível salvar a marcação.'); }
}

function renderGastos() {
  const groups = groupByDate(S.expenses);
  const body = [...groups.entries()].map(([d, list]) => `<div class="list-group"><h3><span>${esc(dayLabel(d))}</span><span>${fmt(list.reduce((a, x) => a + x.cents, 0))}</span></h3>
    ${list.map((x) => `<div class="xrow ${x.checked ? 'chk' : ''}" data-xid="${esc(x.id)}"><button class="chk-btn" type="button" data-act="toggle-check" data-id="${esc(x.id)}" aria-pressed="${Boolean(x.checked)}" aria-label="${x.checked ? 'Desmarcar' : 'Marcar como conferido com o banco'}: ${esc(x.store || categoryLabel(x.category))}">${x.checked ? '✓' : ''}</button><button class="item" data-act="edit-expense" data-id="${esc(x.id)}"><div><div class="t">${x.receiptId ? '🧾 ' : ''}${esc(x.store || categoryLabel(x.category))}</div>
      <div class="s">${esc(categoryLabel(x.category))}${x.description ? ' · ' + esc(x.description) : ''}</div><div class="s">${esc(consumersLabel(x))}</div>${x.activityId && activityTitle(x.activityId) ? `<div class="s">${esc(S.activities.find((a) => a.id === x.activityId)?.icon || '🗓️')} ${esc(activityTitle(x.activityId))}</div>` : ''}</div>
      <div class="amt">${fmt(x.cents)}</div></button></div>`).join('')}</div>`).join('');
  const pend = S.receipts.filter((r) => r.status === 'pending');
  const pendCard = pend.length ? `<div class="card pend"><h2>Notas pendentes (${pend.length})</h2>
      <p class="hint neg"><strong>Ainda NÃO entram no saldo.</strong> Abra cada uma, confira e confirme para lançar.</p>
      ${pend.map((r) => `<button class="item" data-act="open-receipt" data-id="${esc(r.id)}"><span class="ico big" aria-hidden="true">🧾</span><div style="flex:1">
        <div class="t">${esc(r.store || 'Nota sem loja')}</div>
        <div class="s">${r.date ? formatDateBR(r.date) : 'sem data'} · ${r.items.length} item(ns) · ${r.hasPhoto ? 'com foto' : 'sem foto'}</div></div><span class="badge cancelled">Pendente</span></button>`).join('')}</div>` : '';
  const quickOn = diffDays(todayLocal(), S.trip.end) <= 0; // igual ao Painel: some depois do fim da viagem
  $('app').innerHTML = `${quickOn ? quickCardHtml(todayLocal()) : ''}<div class="two"><button class="btn primary" data-act="new-expense" style="margin-top:0">+ Novo gasto</button><button class="btn" data-act="new-note" style="margin-top:0">📷 Nota fiscal</button></div>
    <button class="btn" data-act="tip-calc">🧮 Calcular gorjeta</button>
    <button class="btn" data-act="report">📄 Relatório por pessoa e gráfico</button>
    ${pendCard}
    ${chkSummaryHtml()}
    ${body || '<p class="muted center" style="margin-top:32px">Nenhum gasto lançado ainda.</p>'}`;
  if (quickOn) mountQuickCard(todayLocal());
}

/* ---------- Saldo (entradas) ---------- */
function renderSaldo() {
  const D = dashboard({ trip: S.trip, people: S.people, entries: S.entries, expenses: S.expenses, today: todayLocal() });
  const groups = groupByDate(S.entries);
  const body = [...groups.entries()].map(([d, list]) => `<div class="list-group"><h3><span>${esc(dayLabel(d))}</span></h3>
    ${list.map((e) => `<button class="item" data-act="edit-entry" data-id="${esc(e.id)}"><div><div class="t">${esc(e.description || 'Entrada de saldo')}</div></div>
      <div class="amt pos">+ ${fmt(e.cents)}</div></button>`).join('')}</div>`).join('');
  $('app').innerHTML = `<div class="card hero"><div class="label">Saldo disponível</div><div class="value ${D.balance < 0 ? 'neg' : ''}">${fmt(D.balance)}</div>
      <div class="hint">Entradas ${fmt(D.totalIn)} − gastos ${fmt(D.totalSpent)}</div></div>
    <button class="btn primary" data-act="new-entry" style="margin-top:0">+ Nova entrada de saldo</button>
    ${body || '<p class="muted center" style="margin-top:32px">Nenhuma entrada lançada ainda.</p>'}`;
}

/* ---------- Relatório por pessoa e evolução dia a dia ---------- */
function reportData() {
  const R = buildReport({ trip: S.trip, people: S.people, expenses: S.expenses, today: todayLocal() });
  return { R, ids: S.people.map((p) => p.id) };
}

async function shareReportText() {
  const { R } = reportData();
  const text = reportText(R, { tripName: S.trip.name, fmt, fd: formatDateBR, cat: categoryLabel });
  try {
    if (navigator.share) { await navigator.share({ title: `Relatório de gastos — ${S.trip.name}`, text }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Resumo copiado'); return; } catch { /* mostra na tela */ }
  await confirmDialog({ title: 'Resumo do relatório', message: `<textarea class="share-ta" readonly rows="12">${esc(text)}</textarea>`, okLabel: 'Fechar' });
}

async function exportReportCsv() {
  const csv = reportCsv({ expenses: S.expenses, people: S.people, currency: S.trip.currency, cat: categoryLabel, activities: S.activities });
  const name = `gastos-viagem-relatorio-${todayLocal()}.csv`;
  try {
    const file = new File([csv], name, { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); toast('Planilha pronta — salve em Arquivos'); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('Planilha exportada (CSV)');
}

function openReportSheet() {
  const { R, ids } = reportData();
  if (!S.expenses.length) { openSheet('Relatório', '<div class="alert info">Ainda não há gastos lançados. Quando houver, o relatório mostra o consumo de cada pessoa e a evolução dia a dia.</div>'); return; }
  const k = (id) => ids.indexOf(id) + 1;
  const dot = (id) => `<span class="dot d${k(id)}" aria-hidden="true"></span>`;
  const digits = minorDigits(S.trip.currency);
  const nf = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
  const label = (v) => nf.format(v / 10 ** digits);
  const ch = buildReportChart(R, { label, ids });
  const st = R.stats;

  const summary = `<div class="card"><h2>Resumo</h2>
    <div class="kv"><span>Total gasto</span><b>${fmt(R.total)}</b></div>
    <div class="kv"><span>Período</span><b>${formatDateBR(R.days[0].date)} a ${formatDateBR(R.days[R.days.length - 1].date)}</b></div>
    <div class="kv"><span>Dias / dias com gasto</span><b>${st.dayCount} / ${st.spendingDays}</b></div>
    <div class="kv"><span>Média por dia</span><b>${fmt(st.avgPerDay)}</b></div>
    ${st.peakDay ? `<div class="kv"><span>Dia mais caro</span><b>${formatDateBR(st.peakDay.date)} · ${fmt(st.peakDay.total)}</b></div>` : ''}
    <div class="kv"><span>Gastos lançados</span><b>${st.expenseCount}</b></div>
    <p class="hint">O relatório mostra o que cada pessoa <strong>consumiu</strong> (a parte dela em cada gasto). O app não registra quem pagou.</p></div>`;

  const legend = `<div class="tl-legend">${S.people.map((p) => `<span class="lg">${dot(p.id)}${esc(p.name)}</span>`).join('')}<span class="lg"><i class="sw rp-tot-sw"></i>Total acumulado</span></div>`;
  const chart = `<div class="card tl" id="rpCard"><h2>Evolução dia a dia</h2>${legend}
    <div class="tl-wrap"><div class="tl-axis">${ch.axis}</div><div class="tl-scroll tl-anim" id="rpScroll">${ch.plot}</div></div>
    <p class="hint">Em cima: gasto de cada dia, empilhado por pessoa. Embaixo: quanto já foi gasto no total até cada dia. Toque em um dia para ver os gastos dele.</p>
    <div id="rpDay" class="tl-day"></div></div>`;

  const persons = R.persons.map((p) => `<div class="card rp-person"><div class="rp-head">${dot(p.id)}<strong>${esc(p.name)}</strong><b>${fmt(p.total)}</b></div>
      <div class="bar"><i style="width:${Math.round(p.share * 100)}%;background:var(--p${k(p.id)})"></i></div>
      <div class="hint" style="margin:4px 0 8px">${Math.round(p.share * 100)}% do total · média ${fmt(p.avgPerDay)}/dia${p.peak ? ` · dia mais caro ${formatDateBR(p.peak.date)} (${fmt(p.peak.cents)})` : ''}</div>
      ${p.cats.slice(0, 5).map((c) => `<div class="kv"><span>${esc(categoryLabel(c.category))}</span><b>${fmt(c.cents)} <span class="muted">(${Math.round(c.share * 100)}%)</span></b></div>`).join('')}
      ${p.biggest.length ? `<h3 class="bulk-day">Maiores gastos</h3>${p.biggest.map((b) => `<button class="item" data-act="edit-expense" data-id="${esc(b.id)}" style="min-height:48px"><div><div class="t">${esc(b.store || categoryLabel(b.category))}</div><div class="s">${formatDateBR(b.date)}${b.total !== b.cents ? ` · parte dele(a) de ${fmt(b.total)}` : ''}</div></div><div class="amt">${fmt(b.cents)}</div></button>`).join('')}` : ''}</div>`).join('');

  const matrix = `<div class="card"><h2>Por categoria e pessoa</h2><div class="mx-wrap"><div class="mx mx-h"><span></span>${S.people.map((p) => `<span>${dot(p.id)}${esc(p.name)}</span>`).join('')}<span>Total</span></div>
    ${R.categories.map((c) => `<div class="mx"><span>${esc(categoryLabel(c.category))}</span>${ids.map((id) => `<span>${c.byPerson[id] ? fmt(c.byPerson[id]) : '—'}</span>`).join('')}<b>${fmt(c.total)}</b></div>`).join('')}
    <div class="mx mx-t"><span>Total</span>${R.persons.map((p) => `<b>${fmt(p.total)}</b>`).join('')}<b>${fmt(R.total)}</b></div></div></div>`;

  const body = openSheet('Relatório de gastos', `${summary}${chart}<h2 style="margin:16px 0 6px">Por pessoa</h2>${persons}${matrix}
    <button class="btn primary" type="button" data-act="report-share">Compartilhar resumo (texto)</button>
    <button class="btn" type="button" data-act="report-csv">Exportar planilha (CSV)</button>`);

  const dayHtml = (i) => {
    const d = R.days[i];
    const label2 = d.date === todayLocal() ? `Hoje · ${formatDateBR(d.date)}` : `${formatDateLong(d.date)} · ${formatDateBR(d.date)}`;
    const list = d.expenseIds.map((id) => S.expenses.find((x) => x.id === id)).filter(Boolean);
    return `<h3>${esc(label2)}</h3><div class="kv pd-total"><span>Total do dia</span><b>${fmt(d.total)}</b></div>
      ${S.people.map((p) => `<div class="kv"><span>${dot(p.id)} ${esc(p.name)}</span><b>${fmt(d.byPerson[p.id])}</b></div>`).join('')}
      <div class="kv"><span>Acumulado até o dia</span><b>${fmt(R.cum.total[i])}</b></div>
      ${list.map((x) => `<button class="item" data-act="edit-expense" data-id="${esc(x.id)}" style="min-height:48px"><div><div class="t">${x.receiptId ? '🧾 ' : ''}${esc(x.store || categoryLabel(x.category))}</div><div class="s">${esc(categoryLabel(x.category))}</div></div><div class="amt">${fmt(x.cents)}</div></button>`).join('') || '<p class="hint">Nenhum gasto neste dia.</p>'}`;
  };
  const scroll = body.querySelector('#rpScroll');
  const select = (i) => {
    const sel = body.querySelector('#rpSel');
    if (sel) { sel.setAttribute('x', i * RCOL); sel.setAttribute('visibility', 'visible'); }
    body.querySelector('#rpDay').innerHTML = dayHtml(i);
  };
  const last = R.days.length - 1;
  select(last);
  scroll.scrollLeft = scroll.scrollWidth;
  body.querySelector('#rpCard').addEventListener('click', (ev) => {
    const hit = ev.target.closest('.rp-hit');
    if (hit) select(Number(hit.dataset.i));
  });
}

/* ---------- Planejamento de gastos diários ---------- */
const getPlan = () => normalizePlan(S.plan) ?? defaultPlan();

function planData() {
  const today = todayLocal();
  const D = dashboard({ trip: S.trip, people: S.people, entries: S.entries, expenses: S.expenses, today });
  const F = computeForecast({ trip: S.trip, people: S.people, activities: S.activities, expenses: S.expenses, today, balance: D.balance });
  const plan = getPlan();
  return { plan, today, P: computePlan({ trip: S.trip, today, balance: D.balance, forecast: F, activities: S.activities, plan }) };
}

function planHtml() {
  const { plan, today, P } = planData();
  const scn = SCENARIOS.find((x) => x.id === plan.scenario).label.toLowerCase();
  const settings = `<div class="card"><h2>Ajustes</h2>
    <label>Reserva de segurança (% do saldo)<select id="planReserve">${[0, 5, 10, 15, 20, 25, 30, 40, MAX_RESERVE_PCT].map((v) => `<option value="${v}" ${v === plan.reservePct ? 'selected' : ''}>${v}%</option>`).join('')}</select></label>
    <p class="hint" style="margin-bottom:0">Atividades previstas: usar o valor</p>
    <div class="seg3">${SCENARIOS.map((x) => `<button type="button" data-scn="${x.id}" class="${x.id === plan.scenario ? 'on' : ''}">${x.label}</button>`).join('')}</div>
    <label class="check"><input type="checkbox" id="planToday" ${plan.includeToday ? 'checked' : ''}> Incluir hoje no planejamento</label>
    <p class="hint">Sem marcar, o plano começa amanhã. Marcando, hoje entra na divisão com o que ainda resta do saldo.</p></div>`;
  if (!P.windowDates.length) return `<div class="alert info">Não há dias a planejar: a viagem já terminou (ou não há dias restantes).</div>${settings}`;

  const alerts = [];
  if (P.shortfall > 0) alerts.push(`<div class="alert danger" role="alert"><strong>O saldo não cobre a reserva e as atividades previstas.</strong> Faltam ${fmt(P.shortfall)}; por isso os gastos livres estão zerados. Diminua a reserva, escolha o cenário mínimo, ou lance mais saldo.</div>`);
  if (P.unallocated > 0) alerts.push(`<div class="alert warn" role="alert"><strong>${fmt(P.unallocated)} sem destino:</strong> todos os dias estão com peso 0×. Aumente o peso de algum dia.</div>`);
  const nodata = S.activities.some((a) => a.status === 'planned' && !isPriced(a));
  const origin = `<div class="card"><h2>De onde vem o orçamento</h2>
    <div class="kv"><span>Saldo atual</span><b class="${projCls(P.balance)}">${fmt(P.balance)}</b></div>
    <div class="kv"><span>− Reserva (${plan.reservePct}%)</span><b>${fmt(P.reserve)}</b></div>
    <div class="kv"><span>− Atividades previstas (${scn})</span><b>${fmt(P.windowActivity + P.otherActivity)}</b></div>
    ${P.otherActivity ? `<p class="hint">Inclui ${fmt(P.otherActivity)} de atividades atrasadas ou fora do período, que ainda custam mas não têm dia neste plano.</p>` : ''}
    <div class="kv"><span><strong>= Sobra para gastos livres</strong></span><b class="${P.shortfall ? 'neg' : ''}">${P.shortfall ? `−${fmt(P.shortfall)}` : fmt(P.free)}</b></div>
    <p class="hint">Gastos livres: refeições, transporte, compras e tudo que não está numa atividade. Dividido em ${P.windowDates.length} dia${P.windowDates.length === 1 ? '' : 's'} pelo peso de cada um.${nodata ? ' Há atividades sem valor previsto: elas ainda não entram na conta.' : ''}</p></div>`;

  const days = P.days.map((d) => {
    const acts = d.activities.map((id) => S.activities.find((a) => a.id === id)).filter(Boolean);
    const label = d.date === today ? `Hoje · ${formatDateBR(d.date)}` : `${formatDateLong(d.date)} · ${formatDateBR(d.date)}`;
    return `<div class="card pday"><div class="pd-head"><strong>${esc(label)}</strong><span aria-hidden="true">${acts.slice(0, 4).map((a) => esc(iconOf(a))).join(' ')}</span></div>
      ${acts.length ? `<p class="hint" style="margin:0 0 4px">${esc(acts.map((a) => a.title).join(' · '))}</p>` : ''}
      <div class="kv"><span>Atividades previstas</span><b>${fmt(d.activityCost)}</b></div>
      <div class="kv"><span>Gastos livres</span><b>${fmt(d.free)}</b></div>
      <div class="kv pd-total"><span>Teto do dia</span><b>${fmt(d.total)}</b></div>
      <div class="pd-w"><button type="button" class="mini" data-w="-1" data-date="${d.date}" aria-label="Diminuir o peso do dia">−</button>
        <span>Peso <strong>${WEIGHT_LABELS[d.weight]}</strong>${d.isDefaultWeight ? ' <span class="muted">(sugerido)</span>' : ''}</span>
        <button type="button" class="mini" data-w="1" data-date="${d.date}" aria-label="Aumentar o peso do dia">+</button></div></div>`;
  }).join('');
  const total = P.days.reduce((n, d) => n + d.total, 0);
  return `${alerts.join('')}${origin}${settings}<h2 style="margin:16px 0 6px">Teto por dia</h2>${days}
    <div class="card"><div class="kv"><span>Soma dos tetos dos dias</span><b>${fmt(total)}</b></div>
      <p class="hint">Reserva ${fmt(P.reserve)}${P.otherActivity ? ` + atividades fora dos dias ${fmt(P.otherActivity)}` : ''} + tetos = saldo atual${P.shortfall ? ' (o saldo é menor que a soma por causa do que falta)' : ''}.
      O plano se recalcula sozinho a cada gasto lançado.</p>
      <button class="btn" type="button" data-reset-w>Voltar aos pesos sugeridos</button></div>`;
}

async function openPlanSheet() {
  const body = openSheet('Planejamento diário', '<div id="planRoot"></div>');
  const root = body.querySelector('#planRoot');
  const draw = () => { root.innerHTML = planHtml(); };
  const update = async (patch) => {
    const plan = { ...getPlan(), ...patch };
    try { await db.savePlan(plan); S.plan = plan; draw(); }
    catch { toast('Não foi possível salvar no aparelho.'); }
  };
  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.scn) update({ scenario: b.dataset.scn });
    else if (b.dataset.w) {
      const { P } = planData();
      const day = P.days.find((d) => d.date === b.dataset.date);
      if (!day) return;
      const w = Math.min(4, Math.max(0, day.weight + Number(b.dataset.w)));
      update({ weights: { ...getPlan().weights, [day.date]: w } });
    } else if (b.hasAttribute('data-reset-w')) update({ weights: {} });
  });
  root.addEventListener('change', (ev) => {
    if (ev.target.id === 'planReserve') update({ reservePct: Number(ev.target.value) });
    else if (ev.target.id === 'planToday') update({ includeToday: ev.target.checked });
  });
  if (S.plan === null) { try { await db.savePlan(getPlan()); S.plan = getPlan(); } catch { /* segue com o padrão em memória */ } }
  draw();
}

/* ---------- Quanto posso gastar (pelo histórico) ---------- */
let allowAll = false;
function getInsights(opts = {}) {
  const today = todayLocal();
  const includeToday = opts.includeToday ?? isClosedToday(); // "fechar o dia": hoje também entra no histórico
  const D = dashboard({ trip: S.trip, people: S.people, entries: S.entries, expenses: S.expenses, today });
  const A = analyzeSpending({ trip: S.trip, today, expenses: S.expenses, activities: S.activities, includeToday });
  const E = estimateDays({ trip: S.trip, today, activities: S.activities, analysis: A });
  const allow = A.daysCount > 0 ? allowances({ estimates: E, balance: D.balance, reservePct: getPlan().reservePct }) : null;
  return { today, D, A, E, allow };
}

function eventsOf(date) {
  const t = S.activities.filter((a) => a.date === date && a.status !== 'cancelled').map((a) => `${iconOf(a)} ${a.title}`);
  return t.length > 2 ? `${t.slice(0, 2).join(' · ')} · +${t.length - 2}` : t.join(' · ');
}

function allowanceCardHtml(ins) {
  const { A, E, allow } = ins;
  if (!E.length) return '';
  if (!allow) {
    return `<div class="card"><h2>Quanto posso gastar nos próximos dias</h2>
      <p class="hint" style="margin:0">Ainda não há histórico para calcular. Lance os gastos dos dias que já passaram: o app aprende quanto vocês costumam gastar em cada tipo de dia (parque, compras, jogo, descanso…) e mostra aqui o valor de cada dia futuro.</p></div>`;
  }
  const pct = Math.round(allow.ratio * 100);
  const msg = allow.ratio < 1
    ? `<p class="hint neg" style="margin:6px 0 0"><strong>No ritmo atual o saldo não chega até o fim.</strong> Para fechar a viagem, gastem cerca de <strong>${pct}%</strong> do que costumam.</p>`
    : `<p class="hint pos" style="margin:6px 0 0">Há folga: o saldo permite gastar até cerca de <strong>${pct}%</strong> do que costumam.</p>`;
  const shown = allowAll ? E : E.slice(0, 7);
  const rows = shown.map((e) => {
    const v = allow.byDate[e.date];
    return `<div class="arow"><div class="ar-top"><strong>${esc(formatDateLong(e.date))}</strong><span>${esc(typeIcon(e.type))} ${esc(typeLabel(e.type))}</span></div>
      ${eventsOf(e.date) ? `<div class="ar-ev">${esc(eventsOf(e.date))}</div>` : ''}
      <div class="ar-nums"><div><span>Costuma gastar</span><b>${e.est === null ? '—' : fmt(e.est)}</b></div>
        <div class="ar-main"><span>Pode gastar</span><b>${v === undefined ? '—' : fmt(v)}</b></div></div>
      ${(allow.catsByDate[e.date] ?? []).length ? `<div class="ar-cats">${allow.catsByDate[e.date].slice(0, 4).map((c) => `${esc(categoryLabel(c.category))} <strong>${fmt(c.cents)}</strong>`).join(' · ')}</div>` : ''}
      ${e.fallback ? '<div class="ar-ev">Sem dia parecido ainda: usei a média geral.</div>' : ''}</div>`;
  }).join('');
  return `<div class="card"><h2>Quanto posso gastar nos próximos dias</h2>
    <div class="kv"><span>Disponível (saldo − reserva de ${getPlan().reservePct}%)</span><b>${fmt(allow.available)}</b></div>
    <div class="kv"><span>Costumam gastar nos ${E.length} dia${E.length === 1 ? '' : 's'}</span><b>${fmt(allow.sumEst)}</b></div>
    ${msg}
    <p class="hint">Pelo seu histórico: o disponível é dividido entre os dias na proporção do que vocês costumam gastar em cada tipo de dia. Os valores somam exatamente o disponível.</p>
    ${rows}
    ${E.length > 7 ? `<button class="btn" data-act="allow-all">${allowAll ? 'Mostrar só os próximos 7 dias' : `Mostrar todos os ${E.length} dias`}</button>` : ''}
    <button class="btn" data-act="insights">Ver a análise completa</button></div>`;
}

/* ---------- Revisão diária: fechar o dia e revisar ontem ---------- */
const getReview = () => normalizeReview(S.review);
async function saveReview(r) { S.review = r; try { await db.saveReview(r); } catch { /* é só cache */ } }
const isClosedToday = () => getReview().closed === todayLocal();
const tripOngoing = () => { const t = todayLocal(); return diffDays(t, S.trip.start) >= 0 && diffDays(t, S.trip.end) <= 0; };

/** Foto das estimativas no primeiro acesso do dia: serve para comparar "previsto × real" depois. */
async function ensureDailySnapshot() {
  if (!S.trip) return;
  const today = todayLocal();
  const r = getReview();
  if (r.snapshots[today]) return;
  const ins = getInsights({ includeToday: false });
  if (ins.A.daysCount === 0 || !ins.E.some((e) => e.est !== null)) return;
  r.snapshots = pruneSnapshots({ ...r.snapshots, [today]: buildSnapshot({ estimates: ins.E, allow: ins.allow }) });
  await saveReview(r);
}

const signed = (c) => `${c > 0 ? '+' : c < 0 ? '−' : ''}${fmt(Math.abs(c))}`;
const diffCls = (c) => (c > 0 ? 'neg' : c < 0 ? 'pos' : '');

function reviewHtml({ date, ins, cmp, next }) {
  const label = `${formatDateLong(date)} · ${formatDateBR(date)}`;
  const head = cmp.expected === null
    ? `<div class="kv"><span>Gastou</span><b>${fmt(cmp.actual)}</b></div><p class="hint">Não havia previsão guardada para este dia (a primeira foto das estimativas é tirada no primeiro acesso de cada dia).</p>`
    : `<div class="kv"><span>Gastou</span><b>${fmt(cmp.actual)}</b></div>
       <div class="kv"><span>Estava previsto</span><b>${fmt(cmp.expected)}</b></div>
       <div class="kv pd-total"><span>Diferença</span><b class="${diffCls(cmp.diff)}">${signed(cmp.diff)}</b></div>
       <p class="hint" style="margin:0">${cmp.diff > 0 ? 'Gastaram mais que o previsto.' : cmp.diff < 0 ? 'Gastaram menos que o previsto.' : 'Exatamente o previsto.'}</p>`;
  const cats = cmp.cats.length ? `<h3 class="bulk-day">Por categoria</h3>
    <div class="cmp cmp-h"><span></span><span>Previsto</span><span>Gastou</span><span>Dif.</span></div>
    ${cmp.cats.map((c) => `<div class="cmp"><span>${esc(categoryLabel(c.category))}</span><span>${c.expected ? fmt(c.expected) : '—'}</span><span>${fmt(c.actual)}</span><b class="${diffCls(c.diff)}">${signed(c.diff)}</b></div>`).join('')}` : '';
  const rows = next.slice(0, 7).map((n) => `<div class="arow"><div class="ar-top"><strong>${esc(formatDateLong(n.date))}</strong><span>${esc(typeIcon(n.type))} ${esc(typeLabel(n.type))}</span></div>
      <div class="kv"><span>Costuma gastar</span><b>${n.before === null ? fmt(n.after) : n.delta === 0 ? `${fmt(n.after)} <span class="muted">(igual)</span>` : `${fmt(n.before)} → ${fmt(n.after)} <span class="${diffCls(n.delta)}">(${signed(n.delta)})</span>`}</b></div>
      ${n.allowAfter !== null ? `<div class="kv"><span>Pode gastar</span><b class="est-c">${n.allowBefore === null ? fmt(n.allowAfter) : n.allowDelta === 0 ? `${fmt(n.allowAfter)} <span class="muted">(igual)</span>` : `${fmt(n.allowBefore)} → ${fmt(n.allowAfter)} <span class="${diffCls(-n.allowDelta)}">(${signed(n.allowDelta)})</span>`}</b></div>` : ''}</div>`).join('');
  return `<div class="card"><h2>Gasto de ${esc(label)}</h2>${head}${cats}
      <p class="hint">Hospedagem não entra nesta conta.</p></div>
    <div class="card"><h2>Próximos dias, recalculados</h2>
      <p class="hint" style="margin-top:0">As estimativas foram refeitas com o que aconteceu, tipo de dia por tipo de dia e categoria por categoria.</p>
      ${rows || '<p class="hint">Não há dias seguintes para estimar.</p>'}
      ${next.length > 7 ? `<button class="btn" type="button" data-act="goto" data-view="crono" data-close-sheet>Ver todos os ${next.length} dias</button>` : ''}</div>`;
}

function openReviewSheet(mode) {
  const today = todayLocal();
  const r = getReview();
  const closing = mode === 'close';
  const date = closing ? today : addDays(today, -1);
  const ins = getInsights({ includeToday: closing ? true : isClosedToday() });
  const entry = ins.A.days.find((d) => d.date === date);
  if (!entry) { toast('Ainda não há gastos desse dia para revisar.'); return; }
  const cmp = compareDay({ date, actualByCat: entry.byCat, snaps: r.snapshots });
  const beforeSnap = (latestSnapshot(r.snapshots, date, { inclusive: true }) ?? [null, null])[1];
  const next = compareNext({ before: beforeSnap, estimates: ins.E, allow: ins.allow, after: date });
  const closed = r.closed === today;
  const body = openSheet(closing ? 'Fechamento do dia' : 'Revisão de ontem', `
    ${closing ? (closed ? '<div class="alert ok"><strong>Dia fechado.</strong> Os gastos de hoje já contam no seu histórico. Gastos novos de hoje entram sozinhos.</div>'
      : '<div class="alert info">Veja como foi o dia e como ficam as estimativas dos próximos dias com os gastos de hoje. Ao fechar, o resto do app passa a usar esses números.</div>') : ''}
    ${reviewHtml({ date, ins, cmp, next })}
    <button class="btn primary" type="button" id="rvMain">${closing ? (closed ? 'Reabrir o dia' : '🌙 Fechar o dia') : 'Entendi'}</button>
    <button class="btn" type="button" data-act="insights" data-close-sheet>Ver a análise completa</button>`);
  body.querySelector('#rvMain').onclick = async () => {
    const cur = getReview();
    if (closing) { cur.closed = closed ? null : today; cur.seen = closed ? null : addDays(today, 1); } // reabrir: amanhã a revisão volta a aparecer
    else cur.seen = today;
    await saveReview(cur);
    closeSheet(); render(); toast(closing ? (closed ? 'Dia reaberto' : 'Dia fechado: estimativas atualizadas') : 'Revisão guardada');
  };
}

function reviewCardsHtml() {
  if (!S.trip) return '';
  const today = todayLocal();
  const r = getReview();
  let out = '';
  const yesterday = addDays(today, -1);
  if (r.seen !== today && diffDays(yesterday, S.trip.start) >= 0 && diffDays(yesterday, S.trip.end) <= 0) {
    const ins = getInsights();
    const entry = ins.A.days.find((d) => d.date === yesterday);
    if (entry) {
      const cmp = compareDay({ date: yesterday, actualByCat: entry.byCat, snaps: r.snapshots });
      out += `<div class="card" style="border-color:var(--est)"><h2>Revisão de ontem</h2>
        <div class="kv"><span>${esc(formatDateLong(yesterday))}: gastaram</span><b>${fmt(cmp.actual)}</b></div>
        ${cmp.expected !== null ? `<div class="kv"><span>Estava previsto</span><b>${fmt(cmp.expected)} <span class="${diffCls(cmp.diff)}">(${signed(cmp.diff)})</span></b></div>` : '<p class="hint" style="margin:0">Sem previsão guardada para comparar.</p>'}
        <p class="hint">Já recalculei as estimativas dos próximos dias com o que aconteceu.</p>
        <div class="two"><button class="btn primary" data-act="review-yesterday" style="margin-top:4px">Ver revisão</button><button class="btn" data-act="review-seen" style="margin-top:4px">Entendi</button></div></div>`;
    }
  }
  if (tripOngoing()) {
    out += `<button class="btn" data-act="review-close">${r.closed === today ? '🌙 Dia fechado ✓ (ver ou reabrir)' : '🌙 Fechar o dia'}</button>`;
  }
  return out;
}

/* ---------- Análise do comportamento de gastos ---------- */
function openInsightsSheet() {
  const today = todayLocal();
  const D = dashboard({ trip: S.trip, people: S.people, entries: S.entries, expenses: S.expenses, today });
  const F = computeForecast({ trip: S.trip, people: S.people, activities: S.activities, expenses: S.expenses, today, balance: D.balance });
  const A = analyzeSpending({ trip: S.trip, today, expenses: S.expenses, activities: S.activities, includeToday: isClosedToday() });
  const E = estimateDays({ trip: S.trip, today, activities: S.activities, analysis: A });
  const allow = A.daysCount > 0 ? allowances({ estimates: E, balance: D.balance, reservePct: getPlan().reservePct }) : null;
  const PL = computePlan({ trip: S.trip, today, balance: D.balance, forecast: F, activities: S.activities, plan: getPlan() });
  const tetoBy = Object.fromEntries(PL.days.map((d) => [d.date, d.total]));
  const topCats = (cats) => Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 3);

  if (!A.daysCount) {
    openSheet('Análise de gastos', `<div class="alert info">Ainda não há dias encerrados para analisar. Depois que pelo menos um dia da viagem terminar e você tiver lançado os gastos dele, volte aqui.</div>`);
    return;
  }
  const alerts = [];
  if (A.daysWithoutRecords.length) alerts.push(`<div class="alert warn"><strong>${A.daysWithoutRecords.length} dia${A.daysWithoutRecords.length === 1 ? '' : 's'} sem nenhum gasto lançado</strong> (${A.daysWithoutRecords.slice(0, 4).map(formatDateBR).join(', ')}${A.daysWithoutRecords.length > 4 ? '…' : ''}). Eles entram na conta com zero. Se vocês gastaram e não lançaram, a estimativa fica baixa demais.</div>`);
  if (A.daysCount < 4) alerts.push(`<div class="alert info"><strong>Poucos dias de histórico (${A.daysCount}).</strong> A estimativa melhora a cada dia lançado. Trate os valores como ponto de partida.</div>`);

  const resumo = `<div class="card"><h2>Seu ritmo até agora</h2>
    <div class="kv"><span>Dias analisados</span><b>${A.daysCount}</b></div>
    <div class="kv"><span>Total gasto nesses dias</span><b>${fmt(A.total)}</b></div>
    <div class="kv"><span>Média por dia</span><b>${fmt(A.avgPerDay)}</b></div>
    ${D.dailyLimit !== null ? `<div class="kv"><span>Limite diário para fechar a viagem</span><b class="${D.dailyLimit < A.avgPerDay ? 'neg' : 'pos'}">${fmt(D.dailyLimit)}</b></div>` : ''}
    <p class="hint">Só dias já encerrados (hoje fica de fora). Hospedagem não entra: é um valor único, não um hábito diário.</p></div>`;

  const rows = DAY_TYPES.filter((t) => A.byType[t.id]).map((t) => {
    const s = A.byType[t.id];
    return `<div class="person"><div class="kv"><strong>${esc(t.icon)} ${esc(t.label)}</strong><span>${s.n} dia${s.n === 1 ? '' : 's'}</span></div>
      <div class="kv"><span>Média por dia</span><b>${fmt(s.mean)}</b></div>
      ${s.n >= 2 ? `<div class="kv"><span>Menor e maior dia</span><b>${fmt(s.min)} a ${fmt(s.max)}</b></div>` : '<div class="hint" style="margin:0">Só 1 dia: não dá para medir a variação.</div>'}
      ${s.total > 0 ? `<div class="hint" style="margin:2px 0 0">Onde vai o dinheiro: ${topCats(s.cats).map(([c, v]) => `${esc(categoryLabel(c))} ${Math.round((v / s.total) * 100)}%`).join(' · ')}</div>` : ''}</div>`;
  }).join('');
  const porTipo = `<div class="card"><h2>Por tipo de dia</h2>${rows}</div>`;

  const cal = A.calibration ? `<div class="card"><h2>Gasto × previsto</h2>
    <p style="margin:0">Nas ${A.calibration.n} atividade${A.calibration.n === 1 ? '' : 's'} com valor previsto e gastos vinculados, vocês gastaram <strong>${Math.round(A.calibration.ratio * 100)}%</strong> do valor médio previsto (${fmt(A.calibration.spent)} de ${fmt(A.calibration.forecast)}).</p>
    <p class="hint">Se esse percentual ficar alto de forma repetida, vale subir o mínimo e o máximo das próximas atividades.</p></div>` : '';

  const have = E.filter((e) => e.est !== null);
  const estRows = E.map((e) => {
    const teto = tetoBy[e.date];
    const over = teto !== undefined && e.est !== null && e.est > teto;
    return `<div class="card pday"><div class="pd-head"><strong>${esc(formatDateLong(e.date))} · ${formatDateBR(e.date)}</strong><span aria-hidden="true">${esc(typeIcon(e.type))}</span></div>
      <p class="hint" style="margin:0 0 4px">${esc(typeLabel(e.type))} · ${e.fallback ? 'sem dia parecido: usei a média geral' : `base: ${e.basis} dia${e.basis === 1 ? '' : 's'} parecido${e.basis === 1 ? '' : 's'}`}</p>
      ${allow && allow.byDate[e.date] !== undefined ? `<div class="kv pd-total"><span>Pode gastar</span><b class="est-c">${fmt(allow.byDate[e.date])}</b></div>` : ''}
      <div class="kv ${allow ? '' : 'pd-total'}"><span>Costuma gastar (estimativa)</span><b>${e.est === null ? '—' : fmt(e.est)}</b></div>
      ${e.range ? `<div class="kv"><span>Faixa observada</span><b>${fmt(e.range[0])} a ${fmt(e.range[1])}</b></div>` : ''}
      ${teto !== undefined ? `<div class="kv"><span>Teto do planejamento</span><b class="${over ? 'neg' : ''}">${fmt(teto)}</b></div>${over ? '<p class="hint neg" style="margin:0">A estimativa passa do teto deste dia.</p>' : ''}` : ''}</div>`;
  }).join('');
  const totalEst = projectionTotal(E);
  const fim = D.balance - totalEst;
  const proj = E.length ? `<div class="card"><h2>Se o ritmo continuar</h2>
    <div class="kv"><span>Estimativa dos ${E.length} dia${E.length === 1 ? '' : 's'} que faltam</span><b>${fmt(totalEst)}</b></div>
    <div class="kv"><span>Saldo atual</span><b class="${projCls(D.balance)}">${fmt(D.balance)}</b></div>
    <div class="kv pd-total"><span>${fim >= 0 ? 'Saldo ao fim da viagem' : 'Faltariam'}</span><b class="${fim < 0 ? 'neg' : 'pos'}">${fmt(Math.abs(fim))}</b></div>
    ${fim < 0 ? '<p class="hint neg">No ritmo atual o saldo não chega até o fim. Ajuste o planejamento ou lance mais saldo.</p>' : ''}
    <p class="hint">Não inclui o que já foi comprado antes dos dias (ingressos e hospedagem pagos antes). Estimativa, não garantia.</p></div>` : '<div class="alert info">Não há dias depois de hoje para estimar.</div>';

  openSheet('Análise de gastos', `${alerts.join('')}${resumo}${porTipo}${cal}
    ${E.length ? `<h2 style="margin:16px 0 6px">Estimativa dos próximos dias</h2>${estRows}` : ''}${proj}
    ${have.length ? '<button class="btn" type="button" data-act="plan-from-insights">Abrir o planejamento por dia</button>' : ''}`);
}

/* ---------- Cronograma e previsão ---------- */
const range = (a, b) => (a === b ? fmt(a) : `${fmt(a)} a ${fmt(b)}`);
const isPriced = (a) => a.min !== null && a.min !== undefined;
const iconOf = (a) => a.icon || DEFAULT_ICON;

function getForecast() {
  const D = dashboard({ trip: S.trip, people: S.people, entries: S.entries, expenses: S.expenses, today: todayLocal() });
  return computeForecast({ trip: S.trip, people: S.people, activities: S.activities, expenses: S.expenses, today: todayLocal(), balance: D.balance });
}

function forecastAlerts(F) {
  const out = [];
  if (F.alerts.includes('min_not_covered')) {
    out.push(`<div class="alert danger" role="alert"><strong>O saldo não cobre nem o cenário mínimo.</strong> Saldo ${fmt(F.trip.balance)} para uma previsão restante de, no mínimo, ${fmt(F.trip.remMin)}: faltam ${fmt(-F.trip.projMin)}.</div>`);
  } else if (F.alerts.includes('max_not_covered')) {
    out.push(`<div class="alert warn" role="alert"><strong>O saldo cobre o mínimo, mas não o máximo.</strong> Se as atividades custarem o máximo, faltam ${fmt(-F.trip.projMax)}.</div>`);
  }
  if (F.unpriced.length) {
    out.push(`<div class="alert info"><strong>${F.unpriced.length} atividade${F.unpriced.length === 1 ? '' : 's'} planejada${F.unpriced.length === 1 ? '' : 's'} sem valor previsto.</strong> A previsão e o saldo projetado ainda não incluem esses gastos. Preencha o mínimo e o máximo quando souber. <button class="link" data-act="bulk-price">Definir valores</button></div>`);
  }
  return out;
}

function dayPlanned(ids) {
  const live = ids.map((id) => S.activities.find((a) => a.id === id)).filter((a) => a && a.status !== 'cancelled' && isPriced(a));
  if (!live.length) return '';
  return range(live.reduce((n, a) => n + a.min, 0), live.reduce((n, a) => n + a.max, 0));
}

const projCls = (v) => (v !== null && v < 0 ? 'neg' : '');

/* --- linha do tempo --- */
let tlSelDate = null;
// séries do gráfico por dia que o usuário quer ver (lembrado só neste aparelho)
let tlShow = (() => { try { return { allow: true, teto: true, est: true, ...JSON.parse(localStorage.getItem('tlShow')) }; } catch { return { allow: true, teto: true, est: true }; } })();
let tlAnimate = false;
let tlTimer = null;

function tlDayHtml(T, i) {
  const d = T.days[i];
  const acts = d.activityIds.map((id) => S.activities.find((a) => a.id === id)).filter(Boolean);
  const label = d.date === todayLocal() ? `Hoje · ${formatDateBR(d.date)}` : `${formatDateLong(d.date)} · ${formatDateBR(d.date)}`;
  const over = d.planMax > 0 && d.realSpent > d.planMax;
  const rows = acts.map((a) => `<div class="tl-act ${a.status === 'cancelled' ? 'off' : ''}">
      <span class="ico" aria-hidden="true">${esc(iconOf(a))}</span>
      <button class="link" data-act="edit-activity" data-id="${esc(a.id)}">${esc(a.title)}</button>
      <span class="badge ${a.status}">${esc(STATUS_LABEL[a.status])}</span>
      <span class="tl-act-btns">${a.status === 'planned'
        ? `<button class="mini" data-act="set-status" data-id="${esc(a.id)}" data-status="done" aria-label="Marcar ${esc(a.title)} como concluída">✔</button><button class="mini" data-act="set-status" data-id="${esc(a.id)}" data-status="cancelled" aria-label="Cancelar ${esc(a.title)}">✖</button>`
        : `<button class="mini" data-act="set-status" data-id="${esc(a.id)}" data-status="planned" aria-label="Voltar ${esc(a.title)} para planejada">↺</button>`}</span>
      <div class="s">${isPriced(a) ? `Previsto ${range(a.min, a.max)}` : 'Valor a definir'}</div></div>`).join('');
  return `<h3>${esc(label)}</h3>
    ${d.balReal !== null ? `<div class="kv"><span>Saldo real (fim do dia)</span><b class="${projCls(d.balReal)}">${fmt(d.balReal)}</b></div>` : ''}
    ${d.projMin !== null ? `<div class="kv"><span>Saldo projetado (mín. / máx.)</span><b><span class="${projCls(d.projMin)}">${fmt(d.projMin)}</span> / <span class="${projCls(d.projMax)}">${fmt(d.projMax)}</span></b></div>` : ''}
    <div class="kv"><span>Planejado no dia</span><b>${d.planMax > 0 || d.planMin > 0 ? range(d.planMin, d.planMax) : '—'}</b></div>
    ${d.allow !== null ? `<div class="kv pd-total"><span>Pode gastar (pelo histórico)</span><b class="est-c">${fmt(d.allow)}</b></div>` : ''}
    ${d.est !== null ? `<div class="kv"><span>Costuma gastar (estimativa)</span><b class="est-c">${fmt(d.est)}</b></div>${d.estRange ? `<div class="hint" style="margin:0;text-align:right">dias parecidos: ${fmt(d.estRange[0])} a ${fmt(d.estRange[1])}</div>` : ''}` : ''}
    ${d.teto !== null ? `<div class="kv"><span>Teto do planejamento</span><b>${fmt(d.teto)}</b></div>` : ''}
    ${d.estBal !== null && d.date !== todayLocal() ? `<div class="kv"><span>Saldo no ritmo estimado (fim do dia)</span><b class="${projCls(d.estBal)}">${fmt(d.estBal)}</b></div>` : ''}
    <div class="kv"><span>Gasto real no dia</span><b class="${over ? 'neg' : ''}">${fmt(d.realSpent)}</b></div>
    ${over ? '<p class="hint neg">Gasto acima do máximo planejado para o dia.</p>' : ''}
    ${d.unpriced ? `<p class="hint">${d.unpriced} atividade${d.unpriced === 1 ? '' : 's'} sem valor previsto.</p>` : ''}
    ${rows || '<p class="hint">Nenhuma atividade neste dia.</p>'}
    <div class="two"><button class="btn" data-act="add-activity" data-date="${d.date}">+ Atividade</button><button class="btn" data-act="new-expense" data-date="${d.date}">+ Gasto</button></div>`;
}

function initTimeline(F) {
  clearInterval(tlTimer);
  const card = $('tlCard');
  if (!card) return;
  const ins = getInsights();
  const tetoMap = Object.fromEntries(planData().P.days.map((x) => [x.date, x.total])); // sempre: usa o plano padrão se ainda não foi aberto
  const T = timelineData({ entries: S.entries, expenses: S.expenses, activities: S.activities, forecast: F, today: ins.today,
    estimates: ins.A.daysCount > 0 ? ins.E : [], teto: tetoMap, allow: ins.allow?.byDate ?? {}, balanceNow: F.trip.balance });
  if (!T.days.length) return;
  const hasEst = T.days.some((x) => x.est !== null);
  const hasTeto = T.days.some((x) => x.teto !== null);
  const hasAllow = T.days.some((x) => x.allow !== null);
  const digits = minorDigits(S.trip.currency);
  const nf = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
  const label = (v) => nf.format(v / 10 ** digits);
  let ch = buildTimelineSvg(T, { label, show: tlShow });
  const toggles = [['allow', 'Pode gastar (planejado)', hasAllow], ['teto', 'Teto do plano', hasTeto], ['est', 'Costuma gastar', hasEst]]
    .filter((x) => x[2]).map(([k, lb]) => `<button type="button" class="chip sm ${tlShow[k] ? 'on' : ''}" data-tl="${k}" aria-pressed="${tlShow[k]}">${lb}</button>`).join('');
  const anim = () => (tlAnimate ? 'tl-anim' : '');
  card.innerHTML = `<div class="tl-head"><h2>Linha do tempo</h2><button class="link" data-act="tl-play">▶ Reproduzir</button></div>
    <div class="tl-legend"><span class="lg"><i class="sw real-line"></i>Saldo real</span>
      <span class="lg"><i class="sw best"></i>Se gastar o mínimo</span><span class="lg"><i class="sw worst"></i>Se gastar o máximo</span>
      <span class="lg"><i class="sw plan"></i>Planejado (mín. a máx.)</span><span class="lg"><i class="sw real-bar"></i>Gasto real</span>${hasAllow ? '<span class="lg"><i class="sw plan-line"></i>Gasto planejado (pode gastar)</span>' : ''}${hasTeto ? '<span class="lg"><i class="sw teto"></i>Teto do plano</span>' : ''}${hasEst ? '<span class="lg"><i class="sw est-dot"></i>Costuma gastar</span><span class="lg"><i class="sw est-line"></i>Saldo no ritmo estimado</span>' : ''}</div>
    ${toggles ? `<div class="tl-toggles" role="group" aria-label="O que mostrar nas barras por dia"><span class="hint" style="margin:0 4px 0 0">Por dia, mostrar:</span>${toggles}</div>` : ''}
    <div class="tl-wrap"><div class="tl-axis">${ch.axis}</div><div class="tl-scroll ${anim()}" id="tlScroll">${ch.plot}</div></div>
    <p class="hint">Toque em um dia para ver os detalhes e fazer ajustes. Ponto marrom = atividade sem valor previsto.</p>
    <div id="tlDay" class="tl-day"></div>`;
  const scroll = $('tlScroll');

  let curIdx = 0;
  const select = (i, scrollTo = false) => {
    curIdx = i;
    tlSelDate = T.days[i].date;
    const sel = $('tlSel');
    if (sel) { sel.setAttribute('x', i * COL); sel.setAttribute('visibility', 'visible'); }
    $('tlDay').innerHTML = tlDayHtml(T, i);
    if (scrollTo) scroll.scrollTo({ left: Math.max(0, ch.xOf(i) - scroll.clientWidth / 2), behavior: 'smooth' });
  };
  let idx = T.days.findIndex((d) => d.date === tlSelDate);
  if (idx < 0) idx = T.todayIndex >= 0 ? T.todayIndex : 0;
  select(idx);
  scroll.scrollLeft = Math.max(0, ch.xOf(idx) - scroll.clientWidth / 2);
  tlAnimate = false;

  card.onclick = (ev) => {
    const tg = ev.target.closest('[data-tl]');
    if (tg) {
      tlShow[tg.dataset.tl] = !tlShow[tg.dataset.tl];
      try { localStorage.setItem('tlShow', JSON.stringify(tlShow)); } catch { /* sem armazenamento: vale só nesta tela */ }
      const sc = $('tlScroll'); const left = sc.scrollLeft;
      ch = buildTimelineSvg(T, { label, show: tlShow });
      card.querySelector('.tl-axis').innerHTML = ch.axis;
      sc.classList.remove('tl-anim'); sc.innerHTML = ch.plot; sc.scrollLeft = left;
      tg.classList.toggle('on', tlShow[tg.dataset.tl]); tg.setAttribute('aria-pressed', String(tlShow[tg.dataset.tl]));
      select(curIdx);
      return;
    }
    const hit = ev.target.closest('.tl-hit');
    if (hit) { clearInterval(tlTimer); select(Number(hit.dataset.i)); return; }
    if (ev.target.closest('[data-act="tl-play"]')) {
      clearInterval(tlTimer);
      $('tlScroll').outerHTML = `<div class="tl-scroll tl-anim" id="tlScroll">${ch.plot}</div>`; // reinsere o SVG: reinicia as animações
      const sc = $('tlScroll');
      sc.scrollLeft = 0;
      let i = 0;
      tlTimer = setInterval(() => {
        const sel = $('tlSel');
        if (!sel || i >= T.days.length) { clearInterval(tlTimer); return; }
        sel.setAttribute('x', i * COL); sel.setAttribute('visibility', 'visible');
        $('tlDay').innerHTML = tlDayHtml(T, i);
        tlSelDate = T.days[i].date;
        sc.scrollTo({ left: Math.max(0, ch.xOf(i) - sc.clientWidth / 2), behavior: 'smooth' });
        i += 1;
      }, 320);
    }
  };
}

function renderCronograma() {
  const F = getForecast();
  const today = todayLocal();
  const t = F.trip;
  const parts = [];
  parts.push(...forecastAlerts(F));
  if (F.overdue.length) {
    parts.push(`<div class="alert warn"><strong>${F.overdue.length} atividade${F.overdue.length === 1 ? '' : 's'} de dia passado ainda pendente${F.overdue.length === 1 ? '' : 's'}.</strong> Marque como concluída ou cancelada para tirar da previsão:
      ${F.overdue.map((id) => { const a = S.activities.find((x) => x.id === id); return `<button class="link" data-act="edit-activity" data-id="${esc(id)}">${esc(a.title)} (${formatDateBR(a.date)})</button>`; }).join(' · ')}</div>`);
  }
  if (F.overspent.length) {
    parts.push(`<div class="alert info">Já foi gasto mais que o máximo previsto em: ${F.overspent.map((id) => esc(activityTitle(id))).join(', ')}. Considere revisar a previsão.</div>`);
  }
  if (F.noForecastDays.length) {
    const shown = F.noForecastDays.slice(0, 5).map(formatDateBR).join(', ');
    parts.push(`<div class="alert info"><strong>${F.noForecastDays.length} dia${F.noForecastDays.length === 1 ? '' : 's'} sem previsão</strong> (${shown}${F.noForecastDays.length > 5 ? '…' : ''}). Lembre de incluir refeições e transporte.</div>`);
  }
  parts.push('<button class="btn primary" data-act="plan" style="margin-top:0">📅 Planejar gastos por dia</button><button class="btn" data-act="insights">📈 Analisar meus gastos e estimar</button>' + (tripOngoing() ? `<button class="btn" data-act="review-close">${isClosedToday() ? '🌙 Dia fechado ✓ (ver ou reabrir)' : '🌙 Fechar o dia'}</button>` : ''));
  parts.push('<div class="card tl" id="tlCard"></div>');
  parts.push(allowanceCardHtml(getInsights()));
  parts.push(`<div class="card"><h2>Viagem toda</h2>
    <div class="kv"><span>Saldo atual</span><b class="${projCls(t.balance)}">${fmt(t.balance)}</b></div>
    <div class="kv"><span>Gasto real</span><b>${fmt(t.real)}</b></div>
    <div class="kv"><span>Previsão restante (mín. a máx.)</span><b>${range(t.remMin, t.remMax)}</b></div>
    <div class="kv"><span>Total estimado (real + restante)</span><b>${range(t.estMin, t.estMax)}</b></div>
    <div class="kv"><span>Saldo projetado · cenário mínimo</span><b class="${projCls(t.projMin)}">${fmt(t.projMin)}</b></div>
    <div class="kv"><span>Saldo projetado · cenário máximo</span><b class="${projCls(t.projMax)}">${fmt(t.projMax)}</b></div>
    <p class="hint">A previsão restante já desconta o que foi gasto e vinculado à atividade (nada é contado duas vezes) e só considera atividades com valor previsto. Lembre de incluir refeições e transporte.</p></div>`);

  parts.push(`<div class="card"><h2>Por pessoa</h2>${F.persons.map((p) => `<div class="person">
      <div class="kv"><strong>${esc(p.name)}</strong><span></span></div>
      <div class="kv"><span>Já consumido</span><b>${fmt(p.consumed)}</b></div>
      <div class="kv"><span>Ainda previsto</span><b>${range(p.remMin, p.remMax)}</b></div>
      <div class="kv"><span>Total estimado</span><b>${range(p.estMin, p.estMax)}</b></div></div>`).join('')}
    <p class="hint">Por pessoa, o cálculo usa a parte de cada participante e o que ela mesma consumiu nos gastos vinculados. Por isso a soma das pessoas pode diferir do total da atividade quando o gasto real foi dividido diferente da previsão.</p></div>`);

  parts.push('<button class="btn primary" data-act="new-activity" style="margin-top:0">+ Nova atividade</button><button class="btn" data-act="bulk-price">Definir valores das atividades</button><button class="btn" data-act="import-schedule">Importar cronograma (.json)</button><button class="btn" data-act="paste-schedule">Colar cronograma (texto)</button>');

  const planByDate = S.plan ? Object.fromEntries(planData().P.days.map((x) => [x.date, x])) : {};
  const visible = F.days.filter((d) => d.future || d.activities.length || d.realSpent > 0);
  parts.push(visible.map((d) => {
    const label = d.date === today ? `Hoje · ${formatDateBR(d.date)}` : `${formatDateLong(d.date)} · ${formatDateBR(d.date)}`;
    const items = d.activities.map((id) => {
      const a = S.activities.find((x) => x.id === id);
      const r = F.perActivity[id];
      const who = a.participants.length === S.people.length ? 'Todos' : a.participants.map((pid) => S.people.find((p) => p.id === pid)?.name ?? '?').join(', ');
      return `<button class="item" data-act="edit-activity" data-id="${esc(id)}"><span class="ico big" aria-hidden="true">${esc(iconOf(a))}</span><div style="flex:1">
        <div class="t">${esc(a.title)}</div>
        <div class="s"><span class="badge ${a.status}">${esc(STATUS_LABEL[a.status])}</span> ${esc(who)}</div>
        <div class="s">${isPriced(a) ? `Previsto ${range(a.min, a.max)}${r.spent ? ` · gasto ${fmt(r.spent)}` : ''}${a.status === 'planned' ? ` · resta ${range(r.remMin, r.remMax)}` : ''}` : `Valor a definir${r.spent ? ` · gasto ${fmt(r.spent)}` : ''}`}</div></div></button>`;
    }).join('');
    return `<div class="card day ${d.future ? '' : 'past'}"><h3>${esc(label)}</h3>
      ${d.outOfRange ? '<p class="hint neg">Fora do período da viagem.</p>' : ''}
      <div class="kv"><span>Gasto real</span><b>${fmt(d.realSpent)}</b></div>
      ${dayPlanned(d.activities) ? `<div class="kv"><span>Planejado no dia</span><b>${dayPlanned(d.activities)}</b></div>` : ''}
      ${planByDate[d.date] ? `<div class="kv pd-total"><span>Teto do dia (planejamento)</span><b>${fmt(planByDate[d.date].total)}</b></div>` : ''}
      ${d.future ? `<div class="kv"><span>Previsão restante</span><b>${range(d.remMin, d.remMax)}</b></div>
        <div class="kv"><span>Saldo projetado (mín. / máx.)</span><b><span class="${projCls(d.projMin)}">${fmt(d.projMin)}</span> / <span class="${projCls(d.projMax)}">${fmt(d.projMax)}</span></b></div>` : ''}
      ${d.noForecast ? '<p class="hint">Sem previsão neste dia. Lembre de incluir refeições e transporte.</p>' : ''}
      ${items}
      <button class="link" data-act="add-activity" data-date="${d.date}">+ Atividade neste dia</button></div>`;
  }).join(''));
  $('app').innerHTML = parts.join('');
  initTimeline(F);
}

function openBulkPriceSheet() {
  const cur = S.trip.currency;
  const order = S.people.map((p) => p.id);
  const todo = S.activities.filter((a) => a.status === 'planned' && !isPriced(a))
    .sort((p, q) => p.date.localeCompare(q.date) || (p.createdAt || '').localeCompare(q.createdAt || ''));
  if (!todo.length) { toast('Todas as atividades planejadas já têm valor.'); return; }
  const f = { per: 'total' };
  const groups = new Map();
  todo.forEach((a) => { if (!groups.has(a.date)) groups.set(a.date, []); groups.get(a.date).push(a); });
  const rows = [...groups.entries()].map(([d, list]) => `<h3 class="bulk-day">${esc(formatDateLong(d))} · ${formatDateBR(d)}</h3>${list.map((a) => `<div class="brow" data-id="${esc(a.id)}">
      <div class="t"><span class="ico" aria-hidden="true">${esc(iconOf(a))}</span> ${esc(a.title)} <span class="hint">· ${a.participants.length} pessoa${a.participants.length === 1 ? '' : 's'}</span></div>
      <div class="two"><input data-k="min" inputmode="decimal" autocomplete="off" placeholder="mínimo" aria-label="Mínimo de ${esc(a.title)}">
      <input data-k="max" inputmode="decimal" autocomplete="off" placeholder="máximo" aria-label="Máximo de ${esc(a.title)}"></div></div>`).join('')}`).join('');
  const body = openSheet('Definir valores', `<form id="bulkForm" novalidate>
    <p class="hint">Informe o que você estima gastar em cada atividade (${esc(cur)}). Deixe em branco o que ainda não sabe. O app não inventa preços.</p>
    <div class="seg"><button type="button" data-per="total" class="on">Valor total da atividade</button><button type="button" data-per="person">Valor por pessoa</button></div>
    <p class="hint">Ao preencher uma atividade, as outras com o <strong>mesmo nome</strong> que estiverem vazias recebem os mesmos valores (você pode alterar).</p>
    ${rows}
    <p id="bulkSum" class="hint" style="margin-top:14px"></p>
    <div id="bErr" class="error" role="alert" hidden></div>
    <button class="btn primary" type="submit">Salvar valores preenchidos</button></form>`);
  const form = body.querySelector('form');
  const values = () => Object.fromEntries([...form.querySelectorAll('.brow')].map((r) => [r.dataset.id, {
    min: r.querySelector('[data-k=min]').value, max: r.querySelector('[data-k=max]').value }]));
  const compute = () => applyBulkPrices({ activities: todo, values: values(), per: f.per, order, parse: (t) => parseMoney(t, cur) });
  const updateSum = () => {
    const r = compute();
    $('bulkSum').textContent = r.ok && r.updated.length ? `${r.updated.length} atividade(s) preenchida(s): planejado total de ${range(r.total.min, r.total.max)}.` : '';
  };
  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-per]');
    if (!b) return;
    f.per = b.dataset.per;
    form.querySelectorAll('[data-per]').forEach((x) => x.classList.toggle('on', x === b));
    updateSum();
  });
  form.addEventListener('input', updateSum);
  form.addEventListener('change', (ev) => { // copia para atividades de mesmo nome que ainda estão vazias
    const row = ev.target.closest('.brow');
    if (!row) return;
    const title = (todo.find((a) => a.id === row.dataset.id)?.title ?? '').trim().toLowerCase();
    const mn = row.querySelector('[data-k=min]').value.trim();
    const mx = row.querySelector('[data-k=max]').value.trim();
    if (!mn || !mx) return;
    form.querySelectorAll('.brow').forEach((r) => {
      if (r === row) return;
      const t = (todo.find((a) => a.id === r.dataset.id)?.title ?? '').trim().toLowerCase();
      const i1 = r.querySelector('[data-k=min]'); const i2 = r.querySelector('[data-k=max]');
      if (t === title && !i1.value.trim() && !i2.value.trim()) { i1.value = mn; i2.value = mx; }
    });
    updateSum();
  });
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const r = compute();
    if (!r.ok) { showErrors($('bErr'), r.errors); return; }
    if (!r.updated.length) { showErrors($('bErr'), ['Preencha o mínimo e o máximo de pelo menos uma atividade.']); return; }
    try {
      await db.putActivities(r.updated);
      const byId = new Map(r.updated.map((a) => [a.id, a]));
      S.activities = S.activities.map((a) => byId.get(a.id) ?? a);
      closeSheet(); render(); toast(`${r.updated.length} atividade(s) com valor`);
    } catch { showErrors($('bErr'), ['Não foi possível salvar no aparelho. Tente de novo.']); }
  };
}

async function setActivityStatus(id, status) {
  const a = S.activities.find((x) => x.id === id);
  if (!a || a.status === status) return;
  const obj = { ...a, status };
  try {
    await db.putActivity(obj);
    S.activities = S.activities.map((x) => (x.id === id ? obj : x));
    render(); toast(`Atividade ${STATUS_LABEL[status].toLowerCase()}`);
  } catch { toast('Não foi possível salvar no aparelho.'); }
}

async function handleScheduleFile(file) {
  if (!file) return;
  if (file.size > 1024 * 1024) { await confirmDialog({ title: 'Arquivo grande demais', message: 'O cronograma deve ter menos de 1 MB.', okLabel: 'Ok' }); return; }
  await importScheduleText(await file.text());
}

function openPasteSheet() {
  const body = openSheet('Colar cronograma', `<form id="pasteForm" novalidate>
    <p class="hint">Cole aqui o texto do cronograma (começa com {"app":"gastos-viagem"...). Nada é salvo antes de você confirmar.</p>
    <textarea id="pText" rows="10" spellcheck="false" autocapitalize="off" autocorrect="off" placeholder='{"app":"gastos-viagem","kind":"cronograma",...}'></textarea>
    <div id="pErr" class="error" role="alert" hidden></div>
    <button class="btn primary" type="submit">Continuar</button></form>`);
  body.querySelector('form').onsubmit = async (ev) => {
    ev.preventDefault();
    const text = $('pText').value.trim();
    if (!text) { showErrors($('pErr'), ['Cole o texto do cronograma.']); return; }
    if (text.length > 1024 * 1024) { showErrors($('pErr'), ['O texto deve ter menos de 1 MB.']); return; }
    const r = parseScheduleImport(text, { people: S.people, existing: [], uid, now: new Date() });
    if (!r.ok) { showErrors($('pErr'), r.errors); return; }
    closeSheet();
    await importScheduleText(text);
  };
}

async function importScheduleText(text) {
  const r = parseScheduleImport(text, { people: S.people, existing: S.activities, uid, now: new Date() });
  if (!r.ok) {
    await confirmDialog({ title: 'Cronograma inválido', message: `Nada foi alterado.<ul>${r.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`, okLabel: 'Entendi' });
    return;
  }
  const sm = r.summary;
  if (sm.count === 0) {
    await confirmDialog({ title: 'Nada para importar', message: `As ${sm.skipped} atividade(s) do arquivo já existem (mesma data e título). Nada foi alterado.`, okLabel: 'Ok' });
    return;
  }
  const outside = r.activities.filter((a) => diffDays(a.date, S.trip.start) < 0 || diffDays(a.date, S.trip.end) > 0).length;
  const ok = await confirmDialog({
    title: 'Importar cronograma?',
    message: `<p><strong>${sm.count} atividade(s)</strong>, de ${formatDateBR(sm.first)} a ${formatDateBR(sm.last)}.</p>
      ${sm.skipped ? `<p>${sm.skipped} já existia(m) (mesma data e título) e será(ão) ignorada(s).</p>` : ''}
      ${outside ? `<p><strong>${outside}</strong> ficam fora do período da viagem (${formatDateBR(S.trip.start)} a ${formatDateBR(S.trip.end)}). Ajuste as datas da viagem em Ajustes se necessário.</p>` : ''}
      ${sm.unpriced ? `<p>${sm.unpriced} entram <strong>sem valor previsto</strong>: nada é inventado, você preenche depois.</p>` : ''}
      <p>Nada que já existe será apagado.</p>`,
    okLabel: 'Importar',
  });
  if (!ok) return;
  try {
    await db.putActivities(r.activities);
    S.activities = [...S.activities, ...r.activities];
    view = 'crono'; tlAnimate = true; render(); window.scrollTo(0, 0); toast(`${sm.count} atividades importadas`);
  } catch { await confirmDialog({ title: 'Falha ao importar', message: 'Nada foi alterado. Tente novamente.', okLabel: 'Ok' }); }
}

function openActivitySheet(id, presetDate) {
  const a = id ? S.activities.find((x) => x.id === id) : null;
  const cur = S.trip.currency;
  const order = S.people.map((p) => p.id);
  const dflt = () => { const t = todayLocal(); return diffDays(t, S.trip.start) < 0 ? S.trip.start : (diffDays(t, S.trip.end) > 0 ? S.trip.end : t); };
  const f = {
    mode: a ? a.splitMode : 'equal',
    selected: new Set(a ? a.participants : []),
    custom: a && a.splitMode === 'custom' ? Object.fromEntries(a.shares.map((s) => [s.personId, { min: formatPlain(s.min, cur), max: formatPlain(s.max, cur) }])) : {},
    icon: a?.icon ?? '',
    iconPicked: Boolean(a?.icon),
  };
  const F = a ? getForecast() : null;
  const info = a ? `<div class="card" style="margin-top:14px"><div class="kv"><span>Já gasto (vinculado)</span><b>${fmt(F.perActivity[a.id].spent)}</b></div>
      ${a.status === 'planned' && isPriced(a) ? `<div class="kv"><span>Ainda previsto</span><b>${range(F.perActivity[a.id].remMin, F.perActivity[a.id].remMax)}</b></div>` : ''}
      ${a.status !== 'planned' ? '<div class="hint">Atividade encerrada: sem previsão restante.</div>' : ''}
      <button class="btn" type="button" id="aAddExp">Registrar gasto desta atividade</button></div>` : '';
  const body = openSheet(a ? 'Editar atividade' : 'Nova atividade', `<form id="actForm" novalidate>
    <label>Atividade<input id="aTitle" maxlength="80" autocomplete="off" placeholder="Ex.: Parque, compras, jantar" value="${esc(a?.title ?? '')}"></label>
    <fieldset><legend>Ícone</legend><div id="iconBox" class="icons"></div></fieldset>
    <label>Dia<input id="aDate" type="date" value="${a ? a.date : (presetDate || dflt())}"></label>
    <label>Status<select id="aStatus">${optionsHtml(ACTIVITY_STATUS, a?.status ?? 'planned', 'id', 'label')}</select></label>
    <div class="two"><label>Mínimo (${esc(cur)})<input id="aMin" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${a && isPriced(a) ? esc(formatPlain(a.min, cur)) : ''}"></label>
      <label>Máximo (${esc(cur)})<input id="aMax" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${a && isPriced(a) ? esc(formatPlain(a.max, cur)) : ''}"></label></div>
    <p class="hint">Informe os valores que você estimou. Se ainda não sabe, deixe os dois vazios: a atividade fica "sem valor previsto" e não entra na previsão. O app não inventa preços.</p>
    <fieldset><legend>Quem participa?</legend><div id="splitBox"></div></fieldset>
    <label>Observações (opcional)<textarea id="aNotes" maxlength="600" rows="3">${esc(a?.notes ?? '')}</textarea></label>
    ${info}
    <div id="aErr" class="error" role="alert" hidden></div>
    <button class="btn primary" type="submit">Salvar atividade</button>
    ${a ? '<button class="btn danger" type="button" id="aDel">Excluir atividade</button>' : ''}</form>`);
  const form = body.querySelector('form');
  const box = $('splitBox');

  const customParsed = () => Object.fromEntries(order.map((i) => [i, f.custom[i] ? { min: parseMoney(f.custom[i].min ?? '', cur), max: parseMoney(f.custom[i].max ?? '', cur) } : null]));
  // valores digitados: undefined = erro; null/null = vazio (sem valor previsto)
  const readValues = () => {
    const sMin = $('aMin').value.trim(); const sMax = $('aMax').value.trim();
    if (!sMin && !sMax) return { empty: true, min: null, max: null };
    return { empty: false, min: sMin ? parseMoney(sMin, cur) : null, max: sMax ? parseMoney(sMax, cur) : null };
  };

  function renderIcons() {
    const shown = f.icon || suggestIcon($('aTitle').value);
    $('iconBox').innerHTML = ICON_CHOICES.map((e) => `<button type="button" class="chip ico-btn ${e === shown ? 'on' : ''}" data-icon="${esc(e)}" aria-pressed="${e === shown}" aria-label="Ícone ${esc(e)}">${esc(e)}</button>`).join('')
      + `<p class="hint" style="width:100%">${f.iconPicked ? 'Ícone escolhido por você.' : 'Sugestão automática pelo nome; toque para trocar.'}</p>`;
  }

  function renderSplit() {
    const chips = S.people.map((p) => `<button type="button" class="chip ${f.selected.has(p.id) ? 'on' : ''}" data-pid="${p.id}" aria-pressed="${f.selected.has(p.id)}">${esc(p.name)}</button>`).join('');
    const sel = S.people.filter((p) => f.selected.has(p.id));
    const rows = sel.map((p) => (f.mode === 'equal'
      ? `<div class="row"><span>${esc(p.name)}</span><strong data-prev="${p.id}">—</strong></div>`
      : `<div class="row"><span>${esc(p.name)}</span><span class="pair">
          <input class="cust" data-cid="${p.id}" data-k="min" inputmode="decimal" autocomplete="off" placeholder="mín." value="${esc(f.custom[p.id]?.min ?? '')}" aria-label="Mínimo de ${esc(p.name)}">
          <input class="cust" data-cid="${p.id}" data-k="max" inputmode="decimal" autocomplete="off" placeholder="máx." value="${esc(f.custom[p.id]?.max ?? '')}" aria-label="Máximo de ${esc(p.name)}"></span></div>`)).join('');
    box.innerHTML = `<div class="chips">${chips}<button type="button" class="chip" data-all>Todos</button></div>
      <div class="seg"><button type="button" data-mode="equal" class="${f.mode === 'equal' ? 'on' : ''}">Dividir igualmente</button>
      <button type="button" data-mode="custom" class="${f.mode === 'custom' ? 'on' : ''}">Personalizada</button></div>
      ${sel.length ? rows : '<p class="hint">Toque nas pessoas que participam. Nada é escolhido automaticamente.</p>'}
      <p id="splitSum" class="hint"></p><p id="splitSum2" class="hint"></p>`;
    updatePreview();
  }

  function updatePreview() {
    const v = readValues();
    const s1 = $('splitSum'); const s2 = $('splitSum2');
    if (!s1) return;
    s1.textContent = ''; s2.textContent = ''; s1.className = 'hint'; s2.className = 'hint';
    if (f.mode === 'equal') {
      const r = !v.empty && v.min !== null && v.max !== null ? buildShares({ mode: 'equal', min: v.min, max: v.max, order, selected: f.selected }) : { ok: false };
      box.querySelectorAll('[data-prev]').forEach((el) => {
        const sh = r.ok ? r.shares.find((x) => x.personId === el.dataset.prev) : null;
        el.textContent = sh ? range(sh.min, sh.max) : '—';
      });
    } else if (f.selected.size) {
      const vals = customParsed();
      const ids = order.filter((i) => f.selected.has(i));
      const sMin = ids.reduce((acc, i) => acc + (vals[i]?.min ?? 0), 0);
      const sMax = ids.reduce((acc, i) => acc + (vals[i]?.max ?? 0), 0);
      const line = (el, lb, sumV, total) => {
        if (total === null) { el.textContent = `${lb}: soma ${fmt(sumV)}`; return; }
        const diff = total - sumV;
        el.textContent = diff === 0 ? `${lb}: soma ${fmt(sumV)} = total ✔` : `${lb}: soma ${fmt(sumV)} de ${fmt(total)} · ${diff > 0 ? 'faltam' : 'passou'} ${fmt(Math.abs(diff))}`;
        el.className = diff === 0 ? 'hint pos' : 'hint neg';
      };
      line(s1, 'Mínimo', sMin, v.min); line(s2, 'Máximo', sMax, v.max);
    }
  }

  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.icon) { f.icon = b.dataset.icon; f.iconPicked = true; renderIcons(); }
    else if (b.dataset.pid) { f.selected.has(b.dataset.pid) ? f.selected.delete(b.dataset.pid) : f.selected.add(b.dataset.pid); renderSplit(); }
    else if (b.hasAttribute('data-all')) { order.forEach((i) => f.selected.add(i)); renderSplit(); }
    else if (b.dataset.mode) { f.mode = b.dataset.mode; renderSplit(); }
  });
  form.addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.id === 'aMin' || el.id === 'aMax') updatePreview();
    else if (el.id === 'aTitle') { if (!f.iconPicked) renderIcons(); }
    else if (el.dataset.cid) { (f.custom[el.dataset.cid] ??= {})[el.dataset.k] = el.value; updatePreview(); }
  });

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const errors = [];
    const title = $('aTitle').value.trim();
    const date = $('aDate').value;
    const v = readValues();
    if (!title) errors.push('Informe o nome da atividade.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('Informe o dia.');
    let shares = null;
    if (!v.empty && (v.min === null || v.max === null)) errors.push('Preencha mínimo e máximo, ou deixe os dois vazios (sem valor previsto).');
    else {
      if (v.empty && f.mode === 'custom') errors.push('A divisão personalizada precisa de mínimo e máximo. Use "Dividir igualmente" ou informe os valores.');
      const r = errors.length ? { ok: false, code: 'skip' } : buildShares({ mode: v.empty ? 'equal' : f.mode, min: v.min, max: v.max, order, selected: f.selected, custom: customParsed() });
      const nm = (pid) => S.people.find((p) => p.id === pid)?.name ?? '';
      if (r.ok) shares = r.shares;
      else if (r.code === 'min_gt_max') errors.push('O mínimo não pode ser maior que o máximo.');
      else if (r.code === 'no_participant') errors.push('Escolha quem participa (uma ou mais pessoas).');
      else if (r.code === 'missing_value') errors.push(`Informe mínimo e máximo de ${nm(r.personId)} (pode ser 0,00).`);
      else if (r.code === 'person_min_gt_max') errors.push(`Para ${nm(r.personId)}, o mínimo não pode ser maior que o máximo.`);
      else if (r.code === 'sum_min_mismatch') errors.push(`A soma dos mínimos por pessoa não fecha com ${fmt(v.min)} (${r.diff > 0 ? 'faltam' : 'passou'} ${fmt(Math.abs(r.diff))}).`);
      else if (r.code === 'sum_max_mismatch') errors.push(`A soma dos máximos por pessoa não fecha com ${fmt(v.max)} (${r.diff > 0 ? 'faltam' : 'passou'} ${fmt(Math.abs(r.diff))}).`);
      else if (r.code === 'bad_values') errors.push('Mínimo e máximo inválidos.');
    }
    showErrors($('aErr'), errors);
    if (errors.length) return;
    const obj = {
      id: a?.id ?? uid(), date, title, status: $('aStatus').value, min: v.min, max: v.max, splitMode: v.empty ? 'equal' : f.mode,
      icon: f.icon || suggestIcon(title), notes: $('aNotes').value.trim(),
      participants: order.filter((i) => f.selected.has(i)), shares, createdAt: a?.createdAt ?? localTimestamp(),
    };
    try {
      await db.putActivity(obj);
      S.activities = a ? S.activities.map((x) => (x.id === obj.id ? obj : x)) : [...S.activities, obj];
      closeSheet(); render(); toast('Atividade salva');
    } catch { showErrors($('aErr'), ['Não foi possível salvar no aparelho. Tente de novo.']); }
  };
  const addExp = $('aAddExp');
  if (addExp) addExp.onclick = () => { closeSheet(); openExpenseSheet(null, { activityId: a.id }); };
  const del = $('aDel');
  if (del) del.onclick = async () => {
    const linked = S.expenses.filter((x) => x.activityId === a.id);
    const msg = linked.length
      ? `Os ${linked.length} gasto(s) vinculado(s) <strong>continuam lançados</strong> (o saldo não muda); só perdem o vínculo com a atividade.`
      : 'A atividade e a previsão dela serão removidas.';
    if (!await confirmDialog({ title: `Excluir "${a.title}"?`, message: msg, okLabel: 'Excluir', danger: true })) return;
    const unlinked = linked.map((x) => ({ ...x, activityId: null }));
    await db.deleteActivity(a.id, unlinked);
    S.activities = S.activities.filter((x) => x.id !== a.id);
    S.expenses = S.expenses.map((x) => (x.activityId === a.id ? { ...x, activityId: null } : x));
    closeSheet(); render(); toast('Atividade excluída');
  };
  renderIcons();
  renderSplit();
}

/* ---------- Formulário de entrada ---------- */
function openEntrySheet(id) {
  const en = id ? S.entries.find((e) => e.id === id) : null;
  const cur = S.trip.currency;
  const body = openSheet(en ? 'Editar entrada' : 'Nova entrada', `<form id="entForm" novalidate>
    <label>Valor (${esc(cur)})<input id="eAmount" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${en ? esc(formatPlain(en.cents, cur)) : ''}"></label>
    <label>Data<input id="eDate" type="date" value="${en ? en.date : todayLocal()}"></label>
    <label>Descrição (opcional)<input id="eDesc" maxlength="200" value="${esc(en?.description ?? '')}" placeholder="Ex.: dinheiro para a viagem"></label>
    <div id="eErr" class="error" role="alert" hidden></div>
    <button class="btn primary" type="submit">Salvar</button>
    ${en ? '<button class="btn danger" type="button" id="eDel">Excluir entrada</button>' : ''}</form>`);
  const form = body.querySelector('form');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const errors = [];
    const cents = parseMoney($('eAmount').value, cur);
    const date = $('eDate').value;
    if (cents === null || cents <= 0) errors.push('Informe um valor maior que zero (ex.: 150,00).');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('Informe a data.');
    showErrors($('eErr'), errors);
    if (errors.length) return;
    const obj = { id: en?.id ?? uid(), date, cents, description: $('eDesc').value.trim(), createdAt: en?.createdAt ?? localTimestamp() };
    try {
      await db.putEntry(obj);
      S.entries = en ? S.entries.map((e) => (e.id === obj.id ? obj : e)) : [...S.entries, obj];
      closeSheet(); render(); toast('Entrada salva');
    } catch { showErrors($('eErr'), ['Não foi possível salvar no aparelho. Tente de novo.']); }
  };
  const del = $('eDel');
  if (del) del.onclick = async () => {
    if (!await confirmDialog({ title: 'Excluir entrada?', message: `Remove <strong>${fmt(en.cents)}</strong> do caixa. O saldo diminui nesse valor.`, okLabel: 'Excluir', danger: true })) return;
    await db.deleteEntry(en.id);
    S.entries = S.entries.filter((e) => e.id !== en.id);
    closeSheet(); render(); toast('Entrada excluída');
  };
}

/* ---------- Formulário de gasto ---------- */
function openExpenseSheet(id, preset = {}) {
  const ex = id ? S.expenses.find((e) => e.id === id) : null;
  if (ex?.receiptId) { openReceiptSheet(ex.receiptId); return; }
  const cur = S.trip.currency;
  const order = S.people.map((p) => p.id);
  const f = {
    mode: ex ? ex.splitMode : 'equal',
    selected: new Set(ex ? ex.consumers.map((c) => c.personId) : []),
    custom: ex && ex.splitMode === 'custom' ? Object.fromEntries(ex.consumers.map((c) => [c.personId, formatPlain(c.cents, cur)])) : {},
  };
  const linkedId = ex ? (ex.activityId ?? '') : (preset.activityId ?? '');
  const actOptions = [...S.activities].filter((x) => x.status !== 'cancelled' || x.id === linkedId)
    .sort((p, q) => p.date.localeCompare(q.date) || p.title.localeCompare(q.title))
    .map((x) => `<option value="${esc(x.id)}" ${x.id === linkedId ? 'selected' : ''}>${esc(formatDateBR(x.date))} · ${esc(x.title)}${x.status === 'done' ? ' (concluída)' : ''}</option>`).join('');
  const actField = S.activities.length ? `<label>Atividade (opcional)<select id="fAct"><option value="">Sem atividade</option>${actOptions}</select></label>
    <p class="hint">Vinculado a uma atividade, o gasto reduz o que ainda resta da previsão dela (sem contar duas vezes).</p>` : '';
  const body = openSheet(ex ? 'Editar gasto' : 'Novo gasto', `<form id="expForm" novalidate>
    <label>Valor (${esc(cur)})<input id="fAmount" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${ex ? esc(formatPlain(ex.cents, cur)) : ''}"></label>
    <label>Data<input id="fDate" type="date" value="${ex ? ex.date : (preset.date || todayLocal())}"></label>
    <label>Loja / local (opcional)<input id="fStore" maxlength="80" autocomplete="off" value="${esc(ex?.store ?? '')}"></label>
    <label>Categoria<select id="fCat">${optionsHtml(CATEGORIES, ex?.category ?? 'alimentacao', 'id', 'label')}</select></label>
    <label>Descrição (opcional)<input id="fDesc" maxlength="200" autocomplete="off" value="${esc(ex?.description ?? '')}"></label>
    ${actField}
    <fieldset><legend>Quem consumiu?</legend><div id="splitBox"></div></fieldset>
    <div id="fErr" class="error" role="alert" hidden></div>
    <button class="btn primary" type="submit">Salvar gasto</button>
    ${ex ? '<button class="btn danger" type="button" id="fDel">Excluir gasto</button>' : ''}</form>`);
  const form = body.querySelector('form');
  const box = $('splitBox');

  const customParsed = () => Object.fromEntries(order.map((id2) => [id2, parseMoney(f.custom[id2] ?? '', cur)]));

  function renderSplit() {
    const chips = S.people.map((p) => `<button type="button" class="chip ${f.selected.has(p.id) ? 'on' : ''}" data-pid="${p.id}" aria-pressed="${f.selected.has(p.id)}">${esc(p.name)}</button>`).join('');
    const sel = S.people.filter((p) => f.selected.has(p.id));
    const rows = sel.map((p) => (f.mode === 'equal'
      ? `<div class="row"><span>${esc(p.name)}</span><strong data-prev="${p.id}">—</strong></div>`
      : `<div class="row"><span>${esc(p.name)}</span><input class="cust" data-cid="${p.id}" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(f.custom[p.id] ?? '')}" aria-label="Valor de ${esc(p.name)}"></div>`)).join('');
    box.innerHTML = `<div class="chips">${chips}<button type="button" class="chip" data-all>Todos</button></div>
      <div class="seg"><button type="button" data-mode="equal" class="${f.mode === 'equal' ? 'on' : ''}">Dividir igualmente</button>
      <button type="button" data-mode="custom" class="${f.mode === 'custom' ? 'on' : ''}">Por valores</button></div>
      ${sel.length ? rows : '<p class="hint">Toque nas pessoas que consumiram. Nada é escolhido automaticamente.</p>'}
      <p id="splitSum" class="hint"></p>`;
    updatePreview();
  }

  function updatePreview() {
    const total = parseMoney($('fAmount').value, cur);
    const sum = $('splitSum');
    if (!sum) return;
    if (f.mode === 'equal') {
      const ids = order.filter((i) => f.selected.has(i));
      const parts = total && total > 0 ? splitEqual(total, ids) : [];
      box.querySelectorAll('[data-prev]').forEach((el) => {
        const part = parts.find((p) => p.personId === el.dataset.prev);
        el.textContent = part ? fmt(part.cents) : '—';
      });
      sum.textContent = ids.length > 1 && total > 0 ? 'Centavos que sobram na divisão ficam com as primeiras pessoas da lista.' : '';
      sum.className = 'hint';
    } else if (f.selected.size) {
      const vals = customParsed();
      const s = order.filter((i) => f.selected.has(i)).reduce((a, i) => a + (vals[i] ?? 0), 0);
      if (total && total > 0) {
        const diff = total - s;
        sum.textContent = diff === 0 ? `Soma ${fmt(s)} = total ✔` : `Soma ${fmt(s)} de ${fmt(total)} · ${diff > 0 ? 'faltam' : 'passou'} ${fmt(Math.abs(diff))}`;
        sum.className = diff === 0 ? 'hint pos' : 'hint neg';
      } else { sum.textContent = `Soma das partes: ${fmt(s)}`; sum.className = 'hint'; }
    }
  }

  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.pid) { f.selected.has(b.dataset.pid) ? f.selected.delete(b.dataset.pid) : f.selected.add(b.dataset.pid); renderSplit(); }
    else if (b.hasAttribute('data-all')) { order.forEach((i) => f.selected.add(i)); renderSplit(); }
    else if (b.dataset.mode) { f.mode = b.dataset.mode; renderSplit(); }
  });
  form.addEventListener('input', (ev) => {
    if (ev.target.id === 'fAmount') updatePreview();
    else if (ev.target.dataset.cid) { f.custom[ev.target.dataset.cid] = ev.target.value; updatePreview(); }
  });

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const errors = [];
    const total = parseMoney($('fAmount').value, cur);
    const date = $('fDate').value;
    if (total === null || total <= 0) errors.push('Informe um valor maior que zero (ex.: 25,90).');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('Informe a data.');
    let consumers = null;
    if (total !== null && total > 0) {
      const r = buildConsumers({ mode: f.mode, total, order, selected: f.selected, custom: customParsed() });
      if (r.ok) consumers = r.consumers;
      else if (r.code === 'no_consumer') errors.push('Escolha quem consumiu (uma ou mais pessoas).');
      else if (r.code === 'missing_value') errors.push(`Informe o valor de ${S.people.find((p) => p.id === r.personId).name} (maior que zero).`);
      else if (r.code === 'sum_mismatch') errors.push(`As partes somam ${fmt(r.sum)}, mas o gasto é ${fmt(total)} (${r.diff > 0 ? 'faltam' : 'passou'} ${fmt(Math.abs(r.diff))}). Ajuste até fechar.`);
    } else if (f.selected.size === 0) errors.push('Escolha quem consumiu (uma ou mais pessoas).');
    showErrors($('fErr'), errors);
    if (errors.length) return;
    const obj = {
      id: ex?.id ?? uid(), date, cents: total, store: $('fStore').value.trim(), category: $('fCat').value,
      description: $('fDesc').value.trim(), splitMode: f.mode, consumers, createdAt: ex?.createdAt ?? localTimestamp(), checked: ex?.checked ?? false,
      activityId: $('fAct') ? ($('fAct').value || null) : (ex?.activityId ?? null), receiptId: null,
    };
    try {
      await db.putExpense(obj);
      S.expenses = ex ? S.expenses.map((x) => (x.id === obj.id ? obj : x)) : [...S.expenses, obj];
      closeSheet(); render(); toast('Gasto salvo');
    } catch { showErrors($('fErr'), ['Não foi possível salvar no aparelho. Tente de novo.']); }
  };
  const del = $('fDel');
  if (del) del.onclick = async () => {
    if (!await confirmDialog({ title: 'Excluir gasto?', message: `Remove <strong>${esc(ex.store || categoryLabel(ex.category))}</strong> (${fmt(ex.cents)}). O valor volta para o saldo.`, okLabel: 'Excluir', danger: true })) return;
    await db.deleteExpense(ex.id);
    S.expenses = S.expenses.filter((x) => x.id !== ex.id);
    closeSheet(); render(); toast('Gasto excluído');
  };
  renderSplit();
}

/* ---------- Calculadora de gorjeta ---------- */
const TIP_KEY = 'tipPcts';
function loadTipPcts() {
  try { const v = normalizePcts(JSON.parse(localStorage.getItem(TIP_KEY))); if (v) return v; } catch { /* sem armazenamento: usa o padrão */ }
  return [...DEFAULT_TIP_PCTS];
}
function saveTipPcts(p) { try { localStorage.setItem(TIP_KEY, JSON.stringify(p)); } catch { /* ignora */ } }

/**
 * Monta a calculadora dentro de `root`. actions(sel, ctx) devolve os botões mostrados depois de escolher uma opção:
 * [{ label, primary?, fn }]. sel = { pct, tipCents, totalCents }; ctx = { billCents, taxCents, base, cur }.
 */
function mountTipCalc(root, { cur, bill = '', tax = '', actions }) {
  const st = { bill, tax, pre: true, sel: null, pcts: loadTipPcts() };
  root.innerHTML = `<div class="tipcalc">
    <label>Valor da conta (total que entregaram, com imposto)<input class="tc-bill" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(st.bill)}"></label>
    <label>Imposto da conta (opcional)<input class="tc-tax" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(st.tax)}"></label>
    <label class="check"><input type="checkbox" class="tc-pre" checked> Calcular sobre o valor antes do imposto</label>
    <div class="tc-opts" aria-live="polite"></div>
    <div class="tc-actions"></div>
    <details class="tc-edit"><summary>Mudar os percentuais</summary>
      <div class="three">${st.pcts.map((v, i) => `<label>Opção ${i + 1} (%)<input class="tc-pct" data-i="${i}" inputmode="numeric" value="${v}"></label>`).join('')}</div>
      <p class="tc-pcterr error" hidden>Use 3 números inteiros de 0 a 100.</p></details>
    <p class="hint">Nos EUA a gorjeta não é obrigatória; para mesa com garçom é comum de 18% a 20% (18 / 20 / 25 são sugestões). <strong>Confira se a conta já inclui "gratuity" ou "service charge"</strong> (comum para grupos grandes) para não pagar duas vezes.</p></div>`;
  const q = (c) => root.querySelector(c);

  const compute = () => {
    const b = parseVal(st.bill, cur); const t = parseVal(st.tax, cur);
    if (b.bad || t.bad) return { ok: false, code: 'format' };
    return { ...tipOptions({ billCents: b.cents ?? 0, taxCents: t.cents ?? 0, preTax: st.pre, pcts: st.pcts }), billCents: b.cents ?? 0, taxCents: t.cents ?? 0 };
  };
  function render() {
    const r = compute();
    const box = q('.tc-opts'); const act = q('.tc-actions');
    act.innerHTML = '';
    if (!r.ok) {
      st.sel = null;
      box.innerHTML = `<p class="hint">${{ no_bill: 'Digite o valor da conta para ver as opções.', format: 'Valor inválido: use números, por exemplo 87,40.', bad_tax: 'Imposto inválido.', tax_too_high: 'O imposto não pode ser maior ou igual ao valor da conta.' }[r.code] ?? ''}</p>`;
      return;
    }
    if (st.sel !== null && st.sel >= r.options.length) st.sel = null;
    box.innerHTML = `<p class="hint">Gorjeta sobre ${fmtIn(r.base, cur)}${r.base !== r.billCents ? ' (conta sem o imposto)' : ''}:</p>
      <div class="tc-grid">${r.options.map((o, i) => `<button type="button" class="tc-opt ${st.sel === i ? 'on' : ''}" data-i="${i}" aria-pressed="${st.sel === i}">
        <span class="tc-pct-l">${o.pct}%</span><strong>${fmtIn(o.tipCents, cur)}</strong><span class="tc-tot">total ${fmtIn(o.totalCents, cur)}</span></button>`).join('')}</div>`;
    if (st.sel !== null) {
      const o = r.options[st.sel];
      const ctx = { billCents: r.billCents, taxCents: r.taxCents, base: r.base, cur };
      act.innerHTML = `<p class="tc-pick">Escolhida: <strong>${o.pct}%</strong> = gorjeta <strong>${fmtIn(o.tipCents, cur)}</strong>, você paga <strong>${fmtIn(o.totalCents, cur)}</strong>.</p>`;
      (actions?.(o, ctx) ?? []).forEach((a, k) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = `btn ${a.primary ? 'primary' : ''}`; b.textContent = a.label;
        b.onclick = a.fn; act.appendChild(b);
        if (k === 0) b.dataset.first = '1';
      });
    }
  }
  root.addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.classList.contains('tc-bill')) st.bill = el.value;
    else if (el.classList.contains('tc-tax')) st.tax = el.value;
    else if (el.classList.contains('tc-pct')) {
      const vals = [...root.querySelectorAll('.tc-pct')].map((x) => x.value);
      const n = normalizePcts(vals);
      q('.tc-pcterr').hidden = Boolean(n);
      if (!n) return;
      st.pcts = n; saveTipPcts(n);
    } else return;
    render();
  });
  root.addEventListener('change', (ev) => { if (ev.target.classList.contains('tc-pre')) { st.pre = ev.target.checked; render(); } });
  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('.tc-opt');
    if (!b) return;
    st.sel = Number(b.dataset.i);
    render();
  });
  render();
}

function openTipSheet() {
  const body = openSheet('Gorjeta', '<div id="tipRoot"></div>');
  mountTipCalc(body.querySelector('#tipRoot'), {
    cur: S.trip.currency,
    actions: (o, ctx) => [
      { label: 'Criar nota com esta gorjeta', primary: true, fn: async () => {
        const r = await createReceipt(null, {
          tipCents: o.tipCents, printedTotalCents: o.totalCents,
          taxes: ctx.taxCents ? [{ name: 'Imposto', cents: ctx.taxCents, included: false }] : [],
        });
        closeSheet(); render(); openReceiptSheet(r.id);
      } },
      { label: 'Copiar o valor da gorjeta', fn: async () => {
        try { await navigator.clipboard.writeText(formatPlain(o.tipCents, S.trip.currency)); toast(`Copiado: ${formatPlain(o.tipCents, S.trip.currency)}`); }
        catch { toast('Não foi possível copiar. Digite o valor.'); }
      } },
    ],
  });
}

/* ---------- Notas fiscais (lançamento manual, foto só como referência) ---------- */
const fmtIn = (c, cur) => formatMoney(c, cur);
const parseVal = (text, cur) => {
  const t = (text ?? '').trim();
  if (!t) return { empty: true, cents: null };
  const c = parseMoney(t, cur);
  return c === null ? { bad: true, cents: null } : { cents: c };
};

function openNoteSourceSheet() {
  const body = openSheet('Nota fiscal', `<p class="hint">A foto fica só neste aparelho (comprimida) e serve de referência para você digitar a nota. Nada é enviado a lugar nenhum e <strong>nada entra no saldo até você confirmar</strong>.</p>
    <button class="btn primary" type="button" id="nCam">📷 Tirar foto</button>
    <button class="btn" type="button" id="nGal">🖼️ Escolher da galeria</button>
    <button class="btn" type="button" id="nNone">✍️ Lançar sem foto</button>`);
  body.querySelector('#nCam').onclick = () => { $('camPicker').value = ''; $('camPicker').click(); };
  body.querySelector('#nGal').onclick = () => { $('galPicker').value = ''; $('galPicker').click(); };
  body.querySelector('#nNone').onclick = async () => { const r = await createReceipt(null); closeSheet(); render(); openReceiptSheet(r.id); };
}

async function createReceipt(photo, initial = {}) {
  const r = {
    id: uid(), status: 'pending', createdAt: localTimestamp(), store: '', date: todayLocal(), currency: S.trip.currency, category: 'compras',
    activityId: null, expenseId: null, hasPhoto: Boolean(photo), tipCents: null, printedTotalCents: null, convertedTotalCents: null,
    items: [], taxes: [], discounts: [], ...initial,
  };
  if (photo) await db.putPhoto({ id: r.id, type: photo.type, bytes: photo.bytes });
  await db.putReceipt(r);
  S.receipts = [...S.receipts, r];
  return r;
}

async function handleNoteFile(file) {
  if (!file) return;
  toast('Comprimindo a foto…');
  try {
    const photo = await compressImage(file);
    const r = await createReceipt(photo);
    closeSheet(); render(); openReceiptSheet(r.id);
  } catch (e) {
    await confirmDialog({ title: 'Não foi possível usar a foto', message: esc(e?.message || 'Tente outra foto.'), okLabel: 'Ok' });
  }
}

function showPhotoViewer(url) {
  const el = $('dialog');
  el.innerHTML = `<div class="viewer"><button class="btn primary" type="button" id="vClose" style="margin:0 0 8px">Fechar foto</button>
    <div class="vscroll"><img id="vImg" src="${url}" alt="Foto da nota fiscal"></div><p class="hint" style="color:#fff">Toque na foto para ampliar ou reduzir.</p></div>`;
  el.hidden = false;
  let big = false;
  $('vImg').onclick = () => { big = !big; $('vImg').style.width = big ? '240%' : '100%'; };
  $('vClose').onclick = () => { el.hidden = true; el.innerHTML = ''; };
}

function openReceiptSheet(id) {
  const rc = S.receipts.find((r) => r.id === id);
  if (!rc) return;
  const tripCur = S.trip.currency;
  const order = S.people.map((p) => p.id);
  const isConfirmed = rc.status === 'confirmed';
  const f = {
    store: rc.store, date: rc.date || todayLocal(), currency: rc.currency, category: rc.category, activityId: rc.activityId ?? '',
    items: rc.items.map((it) => ({
      name: it.name, qty: String(it.qty), price: it.cents !== null ? formatPlain(it.cents, rc.currency) : '', personIds: new Set(it.personIds),
      qtyMode: Boolean(it.qtyBy), qtyBy: Object.fromEntries(Object.entries(it.qtyBy ?? {}).map(([k, v]) => [k, String(v)])),
    })),
    taxes: rc.taxes.map((t) => ({ name: t.name, text: t.cents !== null ? formatPlain(t.cents, rc.currency) : '', included: t.included })),
    discounts: rc.discounts.map((d) => ({ name: d.name, text: d.cents !== null ? formatPlain(d.cents, rc.currency) : '' })),
    tip: rc.tipCents !== null ? formatPlain(rc.tipCents, rc.currency) : '',
    total: rc.printedTotalCents !== null ? formatPlain(rc.printedTotalCents, rc.currency) : '',
    conv: rc.convertedTotalCents !== null ? formatPlain(rc.convertedTotalCents, tripCur) : '',
  };
  const actOptions = [...S.activities].filter((x) => x.status !== 'cancelled' || x.id === f.activityId)
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
    .map((x) => `<option value="${esc(x.id)}" ${x.id === f.activityId ? 'selected' : ''}>${esc(formatDateBR(x.date))} · ${esc(x.title)}</option>`).join('');
  const body = openSheet(isConfirmed ? 'Nota fiscal' : 'Revisar nota', `<form id="rcForm" novalidate>
    ${isConfirmed ? '<div class="alert ok">Nota confirmada: gera <strong>um único gasto</strong> no saldo. Ao salvar alterações, esse gasto é atualizado.</div>'
      : '<div class="alert warn"><strong>Pendente: ainda não entra no saldo.</strong> Digite os dados olhando a foto e confirme no final.</div>'}
    <div id="rcPhoto"></div>
    <label>Loja<input id="rcStore" maxlength="80" autocomplete="off" value="${esc(f.store)}"></label>
    <div class="two"><label>Data da nota<input id="rcDate" type="date" value="${esc(f.date)}"></label>
      <label>Moeda da nota<select id="rcCur">${CURRENCIES.map((c) => `<option value="${c.code}" ${c.code === f.currency ? 'selected' : ''}>${c.code}</option>`).join('')}</select></label></div>
    <label>Categoria<select id="rcCat">${optionsHtml(CATEGORIES, f.category, 'id', 'label')}</select></label>
    ${S.activities.length ? `<label>Atividade (opcional)<select id="rcAct"><option value="">Sem atividade</option>${actOptions}</select></label>` : ''}
    <fieldset><legend>Itens da nota</legend><div id="rcItems"></div><button class="btn" type="button" data-add-item>+ Adicionar item</button></fieldset>
    <fieldset><legend>Impostos</legend><div id="rcTaxes"></div><button class="btn" type="button" data-add-tax>+ Imposto</button>
      <p class="hint">Marque "já incluído no preço" quando o imposto já está dentro do valor dos itens: assim ele não é somado de novo.</p></fieldset>
    <fieldset><legend>Descontos</legend><div id="rcDiscs"></div><button class="btn" type="button" data-add-disc>+ Desconto</button></fieldset>
    <label>Gorjeta (opcional)<input id="rcTip" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(f.tip)}"></label>
    <button class="link" type="button" id="rcTipCalc">🧮 Calcular gorjeta</button>
    <div id="rcTipBox" hidden></div>
    <label>Total impresso na nota<input id="rcTotal" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(f.total)}"></label>
    <div id="rcConvBox"></div>
    <div id="rcSummary" class="card" style="margin-top:14px"></div>
    <div id="rcErr" class="error" role="alert" hidden></div>
    <button class="btn primary" type="submit">${isConfirmed ? 'Salvar alterações' : 'Confirmar e lançar no saldo'}</button>
    ${isConfirmed ? '' : '<button class="btn" type="button" id="rcDraft">Salvar como pendente</button>'}
    <button class="btn danger" type="button" id="rcDel">Excluir nota${isConfirmed ? ' e o gasto' : ''}</button></form>`);
  const form = body.querySelector('form');

  // foto de referência
  if (rc.hasPhoto) {
    db.getPhoto(rc.id).then((ph) => {
      if (!ph || !$('rcPhoto')) return;
      if (photoUrl) URL.revokeObjectURL(photoUrl);
      photoUrl = URL.createObjectURL(new Blob([ph.bytes], { type: ph.type }));
      $('rcPhoto').innerHTML = `<img class="rc-thumb" src="${photoUrl}" alt="Foto da nota" data-view-photo><button class="link" type="button" data-view-photo>Ver foto grande</button>`;
    }).catch(() => {});
  } else $('rcPhoto').innerHTML = '<p class="hint">Sem foto (a foto não entra no backup).</p>';

  const person = (p, cls, attr, on) => `<button type="button" class="chip ${on ? 'on' : ''}" ${attr} aria-pressed="${on}">${esc(p.name)}</button>`;
  function renderItems() {
    $('rcItems').innerHTML = f.items.map((it, i) => {
      const q = /^\d+$/.test(it.qty.trim()) ? Number(it.qty) : 0;
      const sel = S.people.filter((p) => it.personIds.has(p.id));
      const canQty = q > 1 && sel.length > 1;
      return `<div class="rc-item" data-i="${i}">
        <div class="two"><label>Item<input class="it-name" maxlength="80" autocomplete="off" value="${esc(it.name)}" placeholder="Ex.: Camiseta"></label>
          <label>Valor da linha<input class="it-price" inputmode="decimal" autocomplete="off" value="${esc(it.price)}" placeholder="0,00"></label></div>
        <div class="two"><label>Quantidade<input class="it-qty" inputmode="numeric" autocomplete="off" value="${esc(it.qty)}"></label>
          <div style="display:flex;align-items:flex-end"><button type="button" class="link" data-rm-item>Remover item</button></div></div>
        <div class="hint"><strong>Para quem é?</strong> Escolha; o app não adivinha.</div>
        <div class="chips">${S.people.map((p) => person(p, '', `data-p="${p.id}"`, it.personIds.has(p.id))).join('')}<button type="button" class="chip" data-all-p>Todos</button></div>
        ${canQty ? `<button type="button" class="chip ${it.qtyMode ? 'on' : ''}" data-qtymode>Dividir por quantidade</button>` : ''}
        ${canQty && it.qtyMode ? sel.map((p) => `<div class="row"><span>${esc(p.name)}</span><input class="it-qtyby" data-pid="${p.id}" inputmode="numeric" autocomplete="off" placeholder="qtd." value="${esc(it.qtyBy[p.id] ?? '')}" aria-label="Quantidade de ${esc(p.name)}"></div>`).join('') : ''}
      </div>`;
    }).join('') || '<p class="hint">Nenhum item ainda. Adicione os itens que aparecem na nota.</p>';
  }
  function renderLines() {
    $('rcTaxes').innerHTML = f.taxes.map((t, i) => `<div class="rc-line" data-i="${i}"><div class="two"><input class="tx-name" maxlength="40" placeholder="Nome (ex.: Sales tax)" value="${esc(t.name)}" aria-label="Nome do imposto">
      <input class="tx-val" inputmode="decimal" placeholder="0,00" value="${esc(t.text)}" aria-label="Valor do imposto"></div>
      <label class="check"><input type="checkbox" class="tx-inc" ${t.included ? 'checked' : ''}> já incluído no preço dos itens</label><button type="button" class="link" data-rm-tax>Remover</button></div>`).join('');
    $('rcDiscs').innerHTML = f.discounts.map((d, i) => `<div class="rc-line" data-i="${i}"><div class="two"><input class="ds-name" maxlength="40" placeholder="Nome (ex.: Cupom)" value="${esc(d.name)}" aria-label="Nome do desconto">
      <input class="ds-val" inputmode="decimal" placeholder="0,00" value="${esc(d.text)}" aria-label="Valor do desconto"></div><button type="button" class="link" data-rm-disc>Remover</button></div>`).join('');
  }
  function renderConv() {
    $('rcConvBox').innerHTML = f.currency !== tripCur
      ? `<label>Valor convertido em ${esc(tripCur)} (obrigatório: moeda da nota ≠ moeda da viagem)<input id="rcConv" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(f.conv)}"></label>
         <p class="hint">Digite quanto essa nota custou de fato em ${esc(tripCur)} (valor do cartão/câmbio). O app não consulta cotação.</p>` : '';
  }

  // lê o formulário -> entrada de computeReceipt (+ problemas de formato)
  function buildInput() {
    const cur = f.currency;
    const issues = [];
    const val = (t, label) => { const r = parseVal(t, cur); if (r.bad) issues.push(`${label}: valor inválido.`); return r.cents; };
    const intOrNaN = (t) => (/^\d+$/.test(String(t ?? '').trim()) ? Number(t) : NaN);
    const items = f.items.map((it, i) => {
      const qty = intOrNaN(it.qty);
      const useQty = it.qtyMode && qty > 1 && it.personIds.size > 1;
      return { cents: val(it.price, it.name || `Item ${i + 1}`), qty, personIds: [...it.personIds],
        qtyBy: useQty ? Object.fromEntries([...it.personIds].map((pid) => [pid, intOrNaN(it.qtyBy[pid])])) : null };
    });
    const taxes = f.taxes.map((t, i) => ({ cents: val(t.text, `Imposto ${i + 1}`), included: t.included }));
    const discounts = f.discounts.map((d, i) => ({ cents: val(d.text, `Desconto ${i + 1}`) }));
    const tipCents = val(f.tip, 'Gorjeta');
    const printedTotalCents = val(f.total, 'Total impresso');
    const cv = parseVal(f.conv, tripCur);
    if (cv.bad) issues.push('Valor convertido: valor inválido.');
    return { issues, input: { items, taxes, discounts, tipCents, printedTotalCents, convertedTotalCents: cv.cents, foreign: f.currency !== tripCur, order } };
  }
  const nameOf = (i) => f.items[i]?.name || `Item ${i + 1}`;
  function errText(e, c) {
    const cur = f.currency;
    switch (e.code) {
      case 'no_items': return 'Adicione ao menos um item.';
      case 'item_price': return `${nameOf(e.index)}: informe o valor da linha (maior que zero).`;
      case 'item_qty': return `${nameOf(e.index)}: quantidade inválida (de 1 a 999).`;
      case 'item_unassigned': return `${nameOf(e.index)}: escolha para quem é.`;
      case 'item_qty_value': return `${nameOf(e.index)}: informe a quantidade de cada pessoa (mínimo 1).`;
      case 'item_qty_sum': return `${nameOf(e.index)}: as quantidades somam ${e.a}, mas o item tem ${e.b}.`;
      case 'line_value': return `${e.kind === 'tax' ? 'Imposto' : 'Desconto'} ${e.index + 1}: informe o valor.`;
      case 'discount_exceeds': return 'Os descontos passam do subtotal dos itens.';
      case 'no_printed_total': return 'Informe o total impresso na nota.';
      case 'total_mismatch': return `As partes somam ${fmtIn(c.computedTotal, cur)}, mas o total da nota é ${fmtIn(c.computedTotal + e.diff, cur)} (${e.diff > 0 ? 'faltam' : 'sobram'} ${fmtIn(Math.abs(e.diff), cur)}). Confira itens, impostos, descontos e gorjeta.`;
      case 'no_converted': return `Informe o valor convertido em ${tripCur}.`;
      default: return 'Dado inválido.';
    }
  }
  function evaluate() {
    const { issues, input } = buildInput();
    const c = computeReceipt(input);
    const msgs = [...issues, ...c.errors.map((e) => errText(e, c))];
    return { c, msgs };
  }
  function updateSummary() {
    showErrors($('rcErr'), []); // o aviso antigo some assim que algo muda
    const { c, msgs } = evaluate();
    const cur = f.currency;
    const names = Object.fromEntries(S.people.map((p) => [p.id, p.name]));
    const rows = c.personShares ? order.filter((id) => c.personShares[id] > 0).map((id) => `<div class="kv"><span>${esc(names[id])}</span><b>${fmtIn(c.personShares[id], cur)}</b></div>`).join('') : '';
    const finalRows = c.consumers && f.currency !== tripCur ? `<p class="hint">Em ${esc(tripCur)}:</p>${c.consumers.map((x) => `<div class="kv"><span>${esc(names[x.personId])}</span><b>${fmt(x.cents)}</b></div>`).join('')}` : '';
    $('rcSummary').innerHTML = `<h2>Conferência</h2>
      <div class="kv"><span>Subtotal dos itens</span><b>${fmtIn(c.subtotal, cur)}</b></div>
      ${c.taxAdded ? `<div class="kv"><span>+ Impostos adicionados</span><b>${fmtIn(c.taxAdded, cur)}</b></div>` : ''}
      ${c.taxIncluded ? `<div class="kv"><span>Impostos já incluídos (não somam)</span><b>${fmtIn(c.taxIncluded, cur)}</b></div>` : ''}
      ${c.discount ? `<div class="kv"><span>− Descontos</span><b>${fmtIn(c.discount, cur)}</b></div>` : ''}
      ${c.tip ? `<div class="kv"><span>+ Gorjeta</span><b>${fmtIn(c.tip, cur)}</b></div>` : ''}
      <div class="kv"><span>Total calculado</span><b>${fmtIn(c.computedTotal, cur)}</b></div>
      ${c.diff === null ? '' : `<div class="kv"><span>Diferença para o total da nota</span><b class="${c.diff === 0 ? 'pos' : 'neg'}">${c.diff === 0 ? 'fecha ✔' : fmtIn(c.diff, cur)}</b></div>`}
      ${rows ? `<h3 class="bulk-day">Por pessoa (rateio proporcional)</h3>${rows}${finalRows}` : ''}
      ${msgs.length ? `<div class="error"><strong>Para confirmar, falta:</strong><ul>${msgs.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : '<div class="alert ok" style="margin:10px 0 0">Tudo fecha. Pode confirmar.</div>'}`;
  }

  // eventos
  const itemIdx = (el) => Number(el.closest('.rc-item')?.dataset.i);
  const lineIdx = (el) => Number(el.closest('.rc-line')?.dataset.i);
  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('button, img');
    if (!b) return;
    if (b.hasAttribute('data-view-photo')) { if (photoUrl) showPhotoViewer(photoUrl); return; }
    if (b.hasAttribute('data-add-item')) { f.items.push({ name: '', qty: '1', price: '', personIds: new Set(), qtyMode: false, qtyBy: {} }); renderItems(); updateSummary(); return; }
    if (b.hasAttribute('data-add-tax')) { f.taxes.push({ name: '', text: '', included: false }); renderLines(); updateSummary(); return; }
    if (b.hasAttribute('data-add-disc')) { f.discounts.push({ name: '', text: '' }); renderLines(); updateSummary(); return; }
    if (b.hasAttribute('data-rm-tax')) { f.taxes.splice(lineIdx(b), 1); renderLines(); updateSummary(); return; }
    if (b.hasAttribute('data-rm-disc')) { f.discounts.splice(lineIdx(b), 1); renderLines(); updateSummary(); return; }
    const i = itemIdx(b);
    if (!Number.isInteger(i)) return;
    const it = f.items[i];
    if (b.hasAttribute('data-rm-item')) f.items.splice(i, 1);
    else if (b.dataset.p) it.personIds.has(b.dataset.p) ? it.personIds.delete(b.dataset.p) : it.personIds.add(b.dataset.p);
    else if (b.hasAttribute('data-all-p')) order.forEach((id) => it.personIds.add(id));
    else if (b.hasAttribute('data-qtymode')) it.qtyMode = !it.qtyMode;
    else return;
    renderItems(); updateSummary();
  });
  form.addEventListener('input', (ev) => {
    const el = ev.target;
    const cl = el.classList;
    if (cl.contains('it-name')) f.items[itemIdx(el)].name = el.value;
    else if (cl.contains('it-price')) f.items[itemIdx(el)].price = el.value;
    else if (cl.contains('it-qty')) f.items[itemIdx(el)].qty = el.value;
    else if (cl.contains('it-qtyby')) f.items[itemIdx(el)].qtyBy[el.dataset.pid] = el.value;
    else if (cl.contains('tx-name')) f.taxes[lineIdx(el)].name = el.value;
    else if (cl.contains('tx-val')) f.taxes[lineIdx(el)].text = el.value;
    else if (cl.contains('ds-name')) f.discounts[lineIdx(el)].name = el.value;
    else if (cl.contains('ds-val')) f.discounts[lineIdx(el)].text = el.value;
    else if (el.id === 'rcTip') f.tip = el.value;
    else if (el.id === 'rcTotal') f.total = el.value;
    else if (el.id === 'rcConv') f.conv = el.value;
    else if (el.id === 'rcStore') f.store = el.value;
    else if (el.id === 'rcDate') f.date = el.value;
    else return;
    updateSummary();
  });
  form.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.classList.contains('tx-inc')) { f.taxes[lineIdx(el)].included = el.checked; updateSummary(); }
    else if (el.classList.contains('it-qty')) { renderItems(); updateSummary(); } // a quantidade muda as opções de divisão
    else if (el.id === 'rcCur') { f.currency = el.value; renderConv(); updateSummary(); }
    else if (el.id === 'rcCat') f.category = el.value;
    else if (el.id === 'rcAct') f.activityId = el.value;
  });

  const toRecord = (status, c, expenseId) => {
    const { input } = buildInput();
    return {
      ...rc, status, store: f.store.trim(), date: /^\d{4}-\d{2}-\d{2}$/.test(f.date) ? f.date : '', currency: f.currency, category: f.category,
      activityId: f.activityId || null, expenseId, tipCents: input.tipCents, printedTotalCents: input.printedTotalCents, convertedTotalCents: input.convertedTotalCents,
      items: f.items.map((it, i) => ({
        id: rc.items[i]?.id ?? uid(), name: it.name.trim(), qty: Number.isInteger(input.items[i].qty) && input.items[i].qty >= 1 ? input.items[i].qty : 1,
        cents: input.items[i].cents, personIds: order.filter((id) => it.personIds.has(id)),
        qtyBy: input.items[i].qtyBy && Object.values(input.items[i].qtyBy).every((n) => Number.isInteger(n)) ? input.items[i].qtyBy : null,
      })),
      taxes: f.taxes.map((t, i) => ({ name: t.name.trim(), cents: input.taxes[i].cents, included: t.included })),
      discounts: f.discounts.map((d, i) => ({ name: d.name.trim(), cents: input.discounts[i].cents })),
    };
  };

  $('rcTipCalc').onclick = () => {
    const box = $('rcTipBox');
    if (!box.hidden) { box.hidden = true; box.innerHTML = ''; return; }
    const { c } = evaluate();
    const billBefore = c.subtotal + c.taxAdded - c.discount; // conta sem gorjeta, a partir dos itens digitados
    box.hidden = false;
    mountTipCalc(box, {
      cur: f.currency,
      bill: billBefore > 0 ? formatPlain(billBefore, f.currency) : '',
      tax: c.taxAdded > 0 ? formatPlain(c.taxAdded, f.currency) : '',
      actions: (o) => [{ label: 'Usar esta gorjeta na nota', primary: true, fn: () => {
        f.tip = formatPlain(o.tipCents, f.currency); $('rcTip').value = f.tip;
        box.hidden = true; box.innerHTML = ''; updateSummary(); toast(`Gorjeta ${o.pct}%: ${fmtIn(o.tipCents, f.currency)}`);
      } }],
    });
  };

  $('rcDraft')?.addEventListener('click', async () => {
    const { issues } = buildInput();
    showErrors($('rcErr'), issues);
    if (issues.length) return;
    try {
      const rec = toRecord('pending', null, null);
      await db.putReceipt(rec);
      S.receipts = S.receipts.map((r) => (r.id === rec.id ? rec : r));
      closeSheet(); render(); toast('Nota salva como pendente (não entra no saldo)');
    } catch { showErrors($('rcErr'), ['Não foi possível salvar no aparelho.']); }
  });

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const { c, msgs } = evaluate();
    const errors = [...msgs];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) errors.push('Informe a data da nota.');
    showErrors($('rcErr'), errors);
    if (errors.length) { $('rcSummary').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const existing = rc.expenseId ? S.expenses.find((x) => x.id === rc.expenseId) : null;
    const dups = findDuplicates(S.expenses, { date: f.date, cents: c.finalTotal, excludeId: rc.expenseId });
    if (dups.length) {
      const ok = await confirmDialog({
        title: 'Possível nota duplicada',
        message: `Já ${dups.length === 1 ? 'existe 1 gasto' : `existem ${dups.length} gastos`} em ${formatDateBR(f.date)} no mesmo valor (${fmt(c.finalTotal)}): ${dups.map((x) => `<strong>${esc(x.store || categoryLabel(x.category))}</strong>`).join(', ')}.<br>Lançar mesmo assim?`,
        okLabel: 'Lançar mesmo assim',
      });
      if (!ok) return;
    }
    const expenseId = rc.expenseId ?? uid();
    const receipt = toRecord('confirmed', c, expenseId);
    const expense = {
      id: expenseId, date: f.date, cents: c.finalTotal, store: f.store.trim(), category: f.category,
      description: `Nota fiscal · ${f.items.length} item(ns)${f.currency !== tripCur ? ` · em ${f.currency}` : ''}`, splitMode: 'custom',
      consumers: c.consumers, createdAt: existing?.createdAt ?? localTimestamp(), activityId: f.activityId || null, receiptId: rc.id, checked: existing?.checked ?? false,
    };
    try {
      await db.putReceiptAndExpense(receipt, expense); // nota + ÚNICO gasto, juntos
      S.receipts = S.receipts.map((r) => (r.id === receipt.id ? receipt : r));
      S.expenses = existing ? S.expenses.map((x) => (x.id === expenseId ? expense : x)) : [...S.expenses, expense];
      closeSheet(); render(); toast(`Nota lançada: ${fmt(c.finalTotal)}`);
    } catch { showErrors($('rcErr'), ['Não foi possível salvar no aparelho. Tente de novo.']); }
  };

  $('rcDel').onclick = async () => {
    const msg = isConfirmed ? `Remove a nota <strong>e o gasto de ${fmt(S.expenses.find((x) => x.id === rc.expenseId)?.cents ?? 0)}</strong> dela. O valor volta para o saldo.` : 'Remove a nota pendente e a foto dela deste aparelho.';
    if (!await confirmDialog({ title: 'Excluir nota?', message: msg, okLabel: 'Excluir', danger: true })) return;
    await db.deleteReceipt(rc.id, rc.expenseId);
    S.receipts = S.receipts.filter((r) => r.id !== rc.id);
    S.expenses = S.expenses.filter((x) => x.id !== rc.expenseId);
    closeSheet(); render(); toast('Nota excluída');
  };

  renderItems(); renderLines(); renderConv(); updateSummary();
}

/* ---------- Viagem / pessoas (configuração e primeira execução) ---------- */
function tripFormHtml(t, people, lockCurrency) {
  return `<label>Nome da viagem<input name="name" maxlength="80" autocomplete="off" value="${esc(t?.name ?? '')}" placeholder="Ex.: Viagem em família"></label>
    <div class="two"><label>Início<input name="start" type="date" value="${esc(t?.start ?? '')}"></label>
    <label>Fim<input name="end" type="date" value="${esc(t?.end ?? '')}"></label></div>
    <label>Moeda da viagem<select name="currency" ${lockCurrency ? 'disabled' : ''}>${optionsHtml(CURRENCIES.map((c) => ({ code: c.code, label: `${c.code} — ${c.name}` })), t?.currency ?? 'USD', 'code', 'label')}</select></label>
    ${lockCurrency ? '<p class="hint">A moeda não pode mudar depois que existem lançamentos (os valores ficariam errados).</p>' : ''}
    <fieldset><legend>As 3 pessoas</legend>${[0, 1, 2].map((i) => `<label>Pessoa ${i + 1}<input name="p${i}" maxlength="30" autocomplete="off" value="${esc(people[i]?.name ?? '')}"></label>`).join('')}</fieldset>`;
}

function readTripForm(form, lockedCurrency) {
  const v = (n) => form.elements[n].value;
  const trip = { name: v('name').trim(), start: v('start'), end: v('end'), currency: lockedCurrency ?? v('currency') };
  const names = [0, 1, 2].map((i) => v(`p${i}`).trim());
  const errors = [...validateTrip(trip), ...validatePeopleNames(names)];
  return { errors, trip, people: PERSON_IDS.map((id, i) => ({ id, name: names[i] })) };
}

function renderSetup() {
  $('app').innerHTML = `<p class="muted">Configure a viagem para começar. A moeda é única para toda a viagem.</p>
    <form id="setupForm" novalidate>${tripFormHtml(null, [], false)}
    <div id="setupErr" class="error" role="alert" hidden></div>
    <button class="btn primary" type="submit">Criar viagem</button></form>
    <button class="btn" data-act="restore">Restaurar de um backup (.json)</button>`;
  const form = $('setupForm');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const r = readTripForm(form, null);
    showErrors($('setupErr'), r.errors);
    if (r.errors.length) return;
    try { await db.saveTrip(r.trip, r.people); S.trip = r.trip; S.people = r.people; view = 'painel'; render(); }
    catch { showErrors($('setupErr'), ['Não foi possível salvar no aparelho.']); }
  };
}

/* ---------- Ajustes ---------- */
let persistStatus = 'verificando…';
function renderAjustes() {
  const lock = hasData();
  $('app').innerHTML = `<div class="card"><h2>Viagem</h2><form id="tripForm" novalidate>${tripFormHtml(S.trip, S.people, lock)}
      <div id="tripErr" class="error" role="alert" hidden></div>
      <button class="btn primary" type="submit">Salvar alterações</button></form></div>
    <div class="card"><h2>Backup</h2>
      <p class="hint">Seus dados ficam só neste aparelho. Exporte um backup de vez em quando e guarde em Arquivos/iCloud.</p>
      <p class="hint"><strong>O backup não inclui as fotos das notas fiscais</strong>, só os dados lançados. As fotos ficam apenas neste aparelho.</p>
      <button class="btn" data-act="export">Exportar backup (.json)</button>
      <button class="btn" data-act="restore">Restaurar backup…</button></div>
    <div class="card"><h2>Sobre</h2>
      <p class="hint">Versão ${esc(APP_VERSION)} · armazenamento persistente: ${esc(persistStatus)}</p>
      <p class="hint"><strong>Use sempre o app instalado na Tela de Início.</strong> Os dados do Safari e do app instalado são separados.</p></div>`;
  $('tripForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const r = readTripForm(ev.target, lock ? S.trip.currency : null);
    showErrors($('tripErr'), r.errors);
    if (r.errors.length) return;
    try { await db.saveTrip(r.trip, r.people); S.trip = r.trip; S.people = r.people; toast('Alterações salvas'); render(); }
    catch { showErrors($('tripErr'), ['Não foi possível salvar no aparelho.']); }
  };
}

/* ---------- Backup ---------- */
async function exportBackup() {
  const text = JSON.stringify(buildBackup(S), null, 2);
  const name = `gastos-viagem-${todayLocal()}.json`;
  try {
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      toast(S.receipts.some((r) => r.hasPhoto) ? 'Backup pronto (sem as fotos das notas)' : 'Backup pronto — salve em Arquivos'); return;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast(S.receipts.some((r) => r.hasPhoto) ? 'Backup exportado (sem as fotos das notas)' : 'Backup exportado');
}

async function handleRestoreFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { await confirmDialog({ title: 'Arquivo grande demais', message: 'O backup deve ter menos de 5 MB.', okLabel: 'Ok' }); return; }
  const result = validateBackup(await file.text());
  if (!result.ok) {
    await confirmDialog({ title: 'Backup inválido', message: `Nada foi alterado.<ul>${result.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`, okLabel: 'Entendi' });
    return;
  }
  const s = result.summary;
  const atual = S.trip ? `<p>Dados atuais que serão <strong>apagados</strong>: ${esc(S.trip.name)} — ${S.entries.length} entrada(s), ${S.expenses.length} gasto(s), ${S.activities.length} atividade(s), ${S.receipts.length} nota(s).</p>` : '';
  const fotos = S.receipts.filter((r) => r.hasPhoto).length;
  const avisoFotos = `<p>O backup <strong>não inclui fotos</strong>${fotos ? `: as ${fotos} foto(s) de notas guardadas neste aparelho serão apagadas` : ''}.</p>`;
  const ok = await confirmDialog({
    title: 'Restaurar este backup?',
    message: `${atual}<p>Backup: <strong>${esc(s.tripName)}</strong> (${formatDateBR(s.start)} a ${formatDateBR(s.end)}, ${esc(s.currency)}) — ${s.entries} entrada(s), ${s.expenses} gasto(s), ${s.activities} atividade(s), ${s.receipts} nota(s)${s.exportedAt ? `, exportado em ${esc(s.exportedAt.replace('T', ' '))}` : ''}.</p><p>Isso <strong>sobrescreve tudo</strong> o que está no app agora.</p>${avisoFotos}`,
    okLabel: 'Sobrescrever e restaurar', danger: true,
  });
  if (!ok) return;
  try {
    await db.replaceAll(result.data);
    S = await db.loadAll(); view = 'painel'; closeSheet(); render(); toast('Backup restaurado');
  } catch { await confirmDialog({ title: 'Falha ao restaurar', message: 'Nada foi alterado. Tente novamente.', okLabel: 'Ok' }); }
}

/* ---------- Eventos globais ---------- */
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-tab],[data-act]');
  if (!el) return;
  if (el.hasAttribute('data-close-sheet') && sheetOpen()) closeSheet();
  if (el.dataset.tab) { view = el.dataset.tab; tlAnimate = view === 'crono'; render(); window.scrollTo(0, 0); return; }
  const act = el.dataset.act;
  if (act === 'new-expense') openExpenseSheet(null, { date: el.dataset.date });
  else if (act === 'edit-expense') openExpenseSheet(el.dataset.id);
  else if (act === 'new-entry') openEntrySheet(null);
  else if (act === 'edit-entry') openEntrySheet(el.dataset.id);
  else if (act === 'new-activity') openActivitySheet(null);
  else if (act === 'import-schedule') { $('schedPicker').value = ''; $('schedPicker').click(); }
  else if (act === 'paste-schedule') openPasteSheet();
  else if (act === 'new-note') openNoteSourceSheet();
  else if (act === 'tip-calc') openTipSheet();
  else if (act === 'toggle-check') toggleChecked(el.dataset.id);
  else if (act === 'plan') openPlanSheet();
  else if (act === 'report') openReportSheet();
  else if (act === 'report-share') shareReportText();
  else if (act === 'report-csv') exportReportCsv();
  else if (act === 'insights') openInsightsSheet();
  else if (act === 'allow-all') { allowAll = !allowAll; render(); }
  else if (act === 'review-close') openReviewSheet('close');
  else if (act === 'review-yesterday') openReviewSheet('yesterday');
  else if (act === 'review-seen') { const r = getReview(); r.seen = todayLocal(); saveReview(r).then(render); }
  else if (act === 'plan-from-insights') { closeSheet(); openPlanSheet(); }
  else if (act === 'open-receipt') openReceiptSheet(el.dataset.id);
  else if (act === 'bulk-price') openBulkPriceSheet();
  else if (act === 'set-status') setActivityStatus(el.dataset.id, el.dataset.status);
  else if (act === 'add-activity') openActivitySheet(null, el.dataset.date);
  else if (act === 'edit-activity') openActivitySheet(el.dataset.id);
  else if (act === 'goto') { view = el.dataset.view; tlAnimate = view === 'crono'; render(); window.scrollTo(0, 0); }
  else if (act === 'export') exportBackup();
  else if (act === 'restore') { $('filePicker').value = ''; $('filePicker').click(); }
});
$('filePicker').addEventListener('change', (ev) => handleRestoreFile(ev.target.files[0]));
$('schedPicker').addEventListener('change', (ev) => handleScheduleFile(ev.target.files[0]));
$('camPicker').addEventListener('change', (ev) => handleNoteFile(ev.target.files[0]));
$('galPicker').addEventListener('change', (ev) => handleNoteFile(ev.target.files[0]));
document.addEventListener('visibilitychange', () => {
  // Ao voltar para o app (ex.: virou o dia), atualiza só o Painel e só se não houver formulário aberto.
  if (!document.hidden && S.trip) {
    ensureDailySnapshot().then(() => { if (view === 'painel' && !sheetOpen()) render(); });
  }
});

/* ---------- Service worker e atualização ---------- */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  let userAsked = false;
  const banner = $('banner');
  const offer = (worker) => {
    banner.innerHTML = '<span>Nova versão disponível</span><button type="button">Atualizar</button>';
    banner.hidden = false;
    banner.querySelector('button').onclick = () => { userAsked = true; worker.postMessage('SKIP_WAITING'); };
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (userAsked && !reloading) { reloading = true; location.reload(); }
  });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}

/* ---------- Início ---------- */
async function boot() {
  try {
    await db.openDB();
    S = await db.loadAll();
  } catch {
    $('app').innerHTML = '<div class="alert danger">Não foi possível abrir o armazenamento do aparelho. Feche e abra o app de novo. Se persistir, verifique o espaço disponível no iPhone.</div>';
    return;
  }
  if (navigator.storage?.persist) {
    navigator.storage.persist().then((ok) => { persistStatus = ok ? 'sim' : 'não garantido'; }).catch(() => { persistStatus = 'indisponível'; });
  } else persistStatus = 'indisponível';
  registerSW();
  await ensureDailySnapshot();
  render();
}
boot();
