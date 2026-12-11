// Gráfico do relatório: gasto POR DIA (barras empilhadas por pessoa) e EVOLUÇÃO ACUMULADA (linhas por pessoa + total).
// Cores vêm do CSS (rp-b1..3, rp-l1..3, rp-ltot). Reaproveita as classes de grade e rótulos da linha do tempo.
import { axisScale } from './chart.js';

export const RCOL = 40;
const P1 = { top: 24, h: 150 };
const P2 = { top: P1.top + P1.h + 44, h: 150 };
const XL = { top: P2.top + P2.h + 14 };
export const RCHART_H = XL.top + 46;
export const RAXIS_W = 54;
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WEEKDAY = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const f1 = (n) => Math.round(n * 10) / 10;

/** R = saída de buildReport; ids = pessoas na ordem; label(v) formata centavos de forma compacta. Retorna { axis, plot, width, xOf }. */
export function buildReportChart(R, { label, ids }) {
  const n = R.days.length;
  const W = Math.max(1, n) * RCOL;
  const xOf = (i) => (i + 0.5) * RCOL;
  const g = [];

  // ---- painel 1: gasto por dia, empilhado por pessoa ----
  const s1 = axisScale(0, Math.max(1, ...R.days.map((d) => d.total)));
  const y1 = (v) => f1(P1.top + P1.h - (v / s1.hi) * P1.h);
  const base1 = P1.top + P1.h;
  const ticks = (s) => { const t = []; for (let v = s.lo; v <= s.hi + s.step / 2; v += s.step) t.push(v); return t; };
  const t1 = ticks(s1);
  for (const v of t1) g.push(`<line class="tl-grid" x1="0" x2="${W}" y1="${y1(v)}" y2="${y1(v)}"/>`);
  g.push(`<rect class="tl-sel" id="rpSel" x="0" y="0" width="${RCOL}" height="${RCHART_H}" visibility="hidden"/>`);
  const bw = RCOL * 0.62;
  R.days.forEach((d, i) => {
    const x = xOf(i);
    let acc = 0;
    ids.forEach((id, k) => {
      const v = d.byPerson[id];
      if (v <= 0) return;
      const yTop = y1(acc + v); const yBot = y1(acc);
      g.push(`<rect class="tl-bar rp-b${k + 1}" style="--i:${i}" x="${f1(x - bw / 2)}" y="${yTop}" width="${f1(bw)}" height="${f1(yBot - yTop)}"/>`);
      acc += v;
    });
    if (d.total > 0 && y1(d.total) - 12 > P1.top - 14) g.push(`<text class="rp-lbl" x="${x}" y="${f1(y1(d.total) - 4)}" text-anchor="middle">${label(d.total)}</text>`);
  });

  // ---- painel 2: acumulado ----
  const maxC = Math.max(1, R.cum.total[n - 1] ?? 0);
  const s2 = axisScale(0, maxC);
  const y2 = (v) => f1(P2.top + P2.h - (v / s2.hi) * P2.h);
  const t2 = ticks(s2);
  for (const v of t2) g.push(`<line class="tl-grid" x1="0" x2="${W}" y1="${y2(v)}" y2="${y2(v)}"/>`);
  const line = (arr, cls) => {
    const pts = arr.map((v, i) => `${xOf(i)},${y2(v)}`);
    return pts.length > 1 ? `<polyline class="${cls}" points="${pts.join(' ')}"/>` : '';
  };
  ids.forEach((id, k) => g.push(line(R.cum[id], `rp-l rp-l${k + 1}`)));
  g.push(line(R.cum.total, 'rp-l rp-ltot'));
  if (n > 0) {
    const last = n - 1;
    g.push(`<circle class="rp-dot-tot" cx="${xOf(last)}" cy="${y2(R.cum.total[last])}" r="4.5"/>`);
    g.push(`<text class="rp-lbl" x="${f1(xOf(last))}" y="${f1(y2(R.cum.total[last]) - 9)}" text-anchor="end">${label(R.cum.total[last])}</text>`);
  }

  // ---- rótulos dos dias e áreas de toque ----
  R.days.forEach((d, i) => {
    const x = xOf(i);
    const [y, m, dd] = d.date.split('-').map(Number);
    g.push(`<text class="tl-wd" x="${x}" y="${XL.top + 6}" text-anchor="middle">${WEEKDAY[new Date(y, m - 1, dd).getDay()]}</text>`);
    g.push(`<text class="tl-dn" x="${x}" y="${XL.top + 22}" text-anchor="middle">${dd}</text>`);
    if (i === 0 || dd === 1) g.push(`<text class="tl-mo" x="${x}" y="${XL.top + 36}" text-anchor="middle">${MONTHS[m - 1]}</text>`);
  });
  R.days.forEach((d, i) => g.push(`<rect class="rp-hit tl-hit" data-i="${i}" x="${i * RCOL}" y="0" width="${RCOL}" height="${RCHART_H}"><title>${d.date.slice(8)}/${d.date.slice(5, 7)}</title></rect>`));

  const plot = `<svg class="tl-svg rp-svg" width="${W}" height="${RCHART_H}" viewBox="0 0 ${W} ${RCHART_H}" role="img" aria-label="Gastos por dia e evolução acumulada">${g.join('')}</svg>`;

  const ax = [];
  for (const v of t1) ax.push(`<text x="${RAXIS_W - 6}" y="${y1(v) + 3}" text-anchor="end">${v === 0 ? '0' : label(v)}</text>`);
  for (const v of t2) ax.push(`<text x="${RAXIS_W - 6}" y="${y2(v) + 3}" text-anchor="end">${v === 0 ? '0' : label(v)}</text>`);
  ax.push(`<text class="tl-axis-title" x="${RAXIS_W - 6}" y="${P1.top - 10}" text-anchor="end">por dia</text>`);
  ax.push(`<text class="tl-axis-title" x="${RAXIS_W - 6}" y="${P2.top - 10}" text-anchor="end">acum.</text>`);
  const axis = `<svg width="${RAXIS_W}" height="${RCHART_H}" viewBox="0 0 ${RAXIS_W} ${RCHART_H}" aria-hidden="true">${ax.join('')}</svg>`;
  return { axis, plot, width: W, xOf };
}
