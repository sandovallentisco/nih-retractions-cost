// =============================================================================
// NIH Retraction Cost Dashboard
// -----------------------------------------------------------------------------
// Reads data/dashboard.json (written every week by R/build_site_data.R from the
// same code as the article) and draws every chart as plain SVG. No libraries,
// so the page has no external dependencies.
// =============================================================================
import { css, el, html, fmtInt, fmtDollar, fmtDollarShort, fmtPct, fmtSignedPct, fmtP, minus,
         fmtLongDate, loadData, setLastUpdated } from "./common.js";

const STATUS = ["Not NIH Funded", "NIH Funded"];             // stack order: bottom -> top
const STATUS_LABEL = { "NIH Funded": "NIH-funded", "Not NIH Funded": "Not NIH-funded" };
const STATUS_VAR = { "NIH Funded": "--nih", "Not NIH Funded": "--other" };

let DATA = null;                                             // dashboard.json
const state = { years: "publication_year", share: "reasons", cohort: "all" };

// ---------------------------------------------------------------- chart helpers
function niceTicks(min, max, count = 5) {                   // round tick values covering [min, max]
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
  const ticks = [];                                         // from just below min to just above max
  const first = Math.floor(min / step + 1e-9) * step, last = Math.ceil(max / step - 1e-9) * step;
  for (let t = first; t <= last + step * 1e-9; t += step) ticks.push(+t.toFixed(10));
  return { ticks, step };
}
const scale = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
// Bar path: 4px rounded data end, square at the baseline. dir = "up" or "right".
function barPath(x, y, w, h, dir) {
  const r = Math.max(0, Math.min(4, w / 2, h / 2));
  if (dir === "up") return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}
function newSvg(container, width, height, label) {
  container.replaceChildren();
  return el("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": label }, container);
}
function table(container, headers, rows, numeric = []) {
  const t = html("table", "data-table");
  const head = t.createTHead().insertRow();
  headers.forEach((h, i) => { const th = html("th", numeric.includes(i) ? "num" : "", h); th.scope = "col"; head.appendChild(th); });
  const body = t.createTBody();
  rows.forEach((r) => {
    const tr = body.insertRow();
    r.forEach((c, i) => { const td = tr.insertCell(); td.textContent = c; if (numeric.includes(i)) td.className = "num"; });
  });
  container.replaceChildren(t);
}

// ---------------------------------------------------------------- tooltip
const tip = document.getElementById("tooltip");
function showTip(event, title, rows) {
  tip.replaceChildren(html("div", "tt-title", title));
  rows.forEach(({ color, label, value }) => {
    const row = html("div", "tt-row");
    if (color) { const key = html("span", "tt-key"); key.style.background = color; row.appendChild(key); }
    row.appendChild(html("b", "", value));                  // value first, label second
    row.appendChild(html("span", "", label));
    tip.appendChild(row);
  });
  tip.hidden = false;
  const box = tip.getBoundingClientRect();
  const x = Math.min(event.clientX + 14, window.innerWidth - box.width - 8);
  const y = event.clientY - box.height - 12 < 8 ? event.clientY + 16 : event.clientY - box.height - 12;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
const hideTip = () => { tip.hidden = true; };
// Hover on a transparent hit area: lift the hovered mark(s), dim the rest, show the tooltip.
function hover(hit, marks, onShow) {
  const list = Array.isArray(marks) ? marks : [marks];
  const svg = hit.closest("svg");
  hit.addEventListener("pointermove", (e) => { list.forEach((m) => m.classList.add("on")); svg.classList.add("dim"); onShow(e); });
  hit.addEventListener("pointerleave", () => { list.forEach((m) => m.classList.remove("on")); svg.classList.remove("dim"); hideTip(); });
}

// ---------------------------------------------------------------- legends
function legendItem(colorVar, text, shape = "box") {
  const item = html("span"), key = html("i");
  key.style.background = css(colorVar);
  if (shape === "line") key.style.cssText += ";height:3px;width:18px;border-radius:1px";
  item.append(key, document.createTextNode(text));
  return item;
}
function drawLegends() {
  document.querySelectorAll('[data-legend="status"]').forEach((node) =>
    node.replaceChildren(legendItem("--nih", "NIH-funded"), legendItem("--other", "Not NIH-funded")));
  document.querySelectorAll('[data-legend="period"]').forEach((node) =>
    node.replaceChildren(legendItem("--pre", "Pre-retraction (years −3 to 0)"),
                         legendItem("--post", "Post-retraction (years 1 to 3)"),
                         legendItem("--text-primary", "Mean change", "line"),
                         legendItem("--retraction", "First retraction", "line")));
}

// =============================================================================
// CHART 1: stacked columns (articles per year, or per years-to-retraction)
// =============================================================================
function stackedColumns(container, rows, { xMin, xMax, xLabel, tickEvery, refLines = [] }) {
  const width = container.clientWidth || 700, height = width < 500 ? 240 : 300;
  const m = { top: refLines.length ? 34 : 12, right: 8, bottom: 40, left: 46 };
  const xs = []; for (let x = xMin; x <= xMax; x++) xs.push(x);
  const byX = new Map(xs.map((x) => [x, { "NIH Funded": 0, "Not NIH Funded": 0 }]));
  rows.forEach((r) => { if (byX.has(r.x)) byX.get(r.x)[r.status] = r.n; });
  const maxTotal = Math.max(...xs.map((x) => byX.get(x)["NIH Funded"] + byX.get(x)["Not NIH Funded"]), 1);
  const { ticks } = niceTicks(0, maxTotal, 4);
  const innerW = width - m.left - m.right, innerH = height - m.top - m.bottom;
  const band = innerW / xs.length, barW = Math.max(1, Math.min(24, band - 2));
  const y = scale(0, ticks[ticks.length - 1], m.top + innerH, m.top);
  const xCenter = (x) => m.left + (x - xMin + 0.5) * band;

  const svg = newSvg(container, width, height, `Stacked columns of retracted articles by ${xLabel.toLowerCase()}`);
  ticks.forEach((t) => {                                          // horizontal hairline grid + labels
    el("line", { x1: m.left, x2: width - m.right, y1: y(t), y2: y(t), stroke: t === 0 ? css("--axis") : css("--grid"), "stroke-width": 1 }, svg);
    el("text", { x: m.left - 8, y: y(t) + 4, "text-anchor": "end" }, svg, fmtInt(t));
  });
  xs.filter((x) => x % tickEvery === 0).forEach((x) => {         // x tick labels
    el("text", { x: xCenter(x), y: m.top + innerH + 18, "text-anchor": "middle" }, svg, String(x));
  });
  el("text", { x: m.left + innerW / 2, y: height - 4, "text-anchor": "middle" }, svg, xLabel);

  xs.forEach((x) => {
    const counts = byX.get(x), g = el("g", { class: "mark" }, svg);
    let base = 0;
    const visible = STATUS.filter((s) => counts[s] > 0);
    visible.forEach((s, i) => {
      const y0 = y(base), y1 = y(base + counts[s]);
      const gap = i > 0 ? 2 : 0;                                    // 2px surface gap between segments
      const h = Math.max(0, y0 - y1 - gap);
      const path = i === visible.length - 1 ? barPath(xCenter(x) - barW / 2, y1, barW, h, "up")
                                            : `M${xCenter(x) - barW / 2},${y1}h${barW}v${h}h${-barW}Z`;
      el("path", { d: path, fill: css(STATUS_VAR[s]) }, g);
      base += counts[s];
    });
    const hit = el("rect", { class: "hit", x: xCenter(x) - band / 2, y: m.top, width: band, height: innerH }, svg);
    hover(hit, g, (e) => showTip(e, `${xLabel}: ${x}`, [
      { color: css("--nih"), label: "NIH-funded", value: fmtInt(counts["NIH Funded"]) },
      { color: css("--other"), label: "Not NIH-funded", value: fmtInt(counts["Not NIH Funded"]) },
      { label: "total", value: fmtInt(counts["NIH Funded"] + counts["Not NIH Funded"]) },
    ]));
  });

  // Reference lines (group means): dashed, on a white halo, with a short label on top.
  refLines.forEach(({ value, label, color }) => {
    const x = m.left + (value - xMin + 0.5) * band;
    el("line", { x1: x, x2: x, y1: m.top - 4, y2: m.top + innerH, stroke: css("--card"), "stroke-width": 5 }, svg);
    el("line", { x1: x, x2: x, y1: m.top - 4, y2: m.top + innerH, stroke: color, "stroke-width": 2, "stroke-dasharray": "6 4" }, svg);
    el("text", { x, y: m.top - 10, "text-anchor": "middle", class: "value-label" }, svg, label);
  });
}

// =============================================================================
// CHART 2: grouped horizontal bars (share of each funding group per category)
// =============================================================================
function groupedBars(container, rows, { labelAll }) {
  const cats = [...new Set(rows.map((r) => r.label))];
  const get = (c, s) => rows.find((r) => r.label === c && r.status === s) || { n: 0, pct: 0 };
  cats.sort((a, b) => (get(b, "NIH Funded").pct + get(b, "Not NIH Funded").pct) - (get(a, "NIH Funded").pct + get(a, "Not NIH Funded").pct));
  const width = container.clientWidth || 700;
  const barH = 10, pairGap = 2, labelH = 18, rowPad = 12, rowH = labelH + 2 * barH + pairGap + rowPad;
  const m = { top: 22, right: labelAll ? 52 : 16, bottom: 6, left: 0 };
  const height = m.top + cats.length * rowH + m.bottom;
  const { ticks } = niceTicks(0, Math.max(...rows.map((r) => r.pct), 1), width < 500 ? 3 : 5);
  const x = scale(0, ticks[ticks.length - 1], m.left, width - m.right);

  const svg = newSvg(container, width, height, "Grouped bars comparing NIH-funded and other retracted articles");
  ticks.forEach((t) => {                                          // vertical hairline grid + % labels on top
    el("line", { x1: x(t), x2: x(t), y1: m.top - 4, y2: height - m.bottom, stroke: t === 0 ? css("--axis") : css("--grid"), "stroke-width": 1 }, svg);
    el("text", { x: x(t), y: 12, "text-anchor": t === 0 ? "start" : "middle" }, svg, `${t}%`);
  });
  cats.forEach((c, i) => {
    const top = m.top + i * rowH, g = el("g", { class: "mark" }, svg);
    el("text", { x: m.left, y: top + 13, class: "value-label" }, svg, c);   // category name above its bars
    ["NIH Funded", "Not NIH Funded"].forEach((s, j) => {
      const v = get(c, s), yb = top + labelH + j * (barH + pairGap);
      const w = Math.max(0, x(v.pct) - x(0));
      if (w > 0) el("path", { d: barPath(x(0), yb, w, barH, "right"), fill: css(STATUS_VAR[s]) }, g);
      if (labelAll) el("text", { x: x(0) + w + 6, y: yb + barH - 1 }, g, fmtPct(v.pct));
    });
    const hit = el("rect", { class: "hit", x: 0, y: top, width, height: rowH }, svg);
    hover(hit, g, (e) => showTip(e, c, ["NIH Funded", "Not NIH Funded"].map((s) => ({
      color: css(STATUS_VAR[s]), label: `of ${STATUS_LABEL[s]} articles (${fmtInt(get(c, s).n)})`, value: fmtPct(get(c, s).pct),
    }))));
  });
}

// =============================================================================
// CHART 3: within-author change vs year -3 (box = IQR, whiskers = 10th-90th pct)
// =============================================================================
function changeBoxes(container, rows, { dollars }) {
  const width = container.clientWidth || 700, height = width < 500 ? 250 : 300;
  const m = { top: 12, right: 10, bottom: 40, left: dollars ? 64 : 34 };
  const lo = Math.min(0, ...rows.map((r) => Math.min(r.p10, r.mean)));
  const hi = Math.max(0, ...rows.map((r) => Math.max(r.p90, r.mean)));
  const pad = (hi - lo) * 0.05 || 1;
  let { ticks } = niceTicks(lo - pad, hi + pad, 5);
  if (!dollars) ticks = ticks.filter((t) => Number.isInteger(t));    // whole grants only
  const yMin = Math.min(ticks[0], lo - pad), yMax = Math.max(ticks[ticks.length - 1], hi + pad);
  const innerW = width - m.left - m.right, innerH = height - m.top - m.bottom;
  const band = innerW / rows.length, boxW = Math.min(24, band * 0.5);
  const y = scale(yMin, yMax, m.top + innerH, m.top);
  const xc = (i) => m.left + (i + 0.5) * band;
  const fmt = dollars ? fmtDollarShort : (v) => minus(String(v));

  const svg = newSvg(container, width, height, dollars ? "Change in annual NIH funding by year from first retraction" : "Change in number of funded NIH grants by year from first retraction");
  ticks.forEach((t) => {
    el("line", { x1: m.left, x2: width - m.right, y1: y(t), y2: y(t), stroke: t === 0 ? css("--axis") : css("--grid"), "stroke-width": 1 }, svg);
    el("text", { x: m.left - 8, y: y(t) + 4, "text-anchor": "end" }, svg, fmt(t));
  });
  rows.forEach((r, i) => el("text", { x: xc(i), y: m.top + innerH + 18, "text-anchor": "middle" }, svg, minus(String(r.year))));
  el("text", { x: m.left + innerW / 2, y: height - 4, "text-anchor": "middle" }, svg, "Years from first retraction");
  const zero = rows.findIndex((r) => r.year === 0);                    // dashed red line at the retraction
  el("line", { x1: xc(zero), x2: xc(zero), y1: m.top, y2: m.top + innerH, stroke: css("--retraction"), "stroke-width": 1.5, "stroke-dasharray": "6 4" }, svg);

  const ink = css("--text-primary"), whisker = "#4d4d4d";
  const boxes = rows.map((r, i) => {
    const g = el("g", { class: "mark" }, svg), cx = xc(i);
    el("line", { x1: cx, x2: cx, y1: y(r.p10), y2: y(r.p90), stroke: whisker, "stroke-width": 1 }, g);       // whisker
    [r.p10, r.p90].forEach((v) => el("line", { x1: cx - 5, x2: cx + 5, y1: y(v), y2: y(v), stroke: whisker, "stroke-width": 1 }, g));
    const boxH = Math.max(0, y(r.p25) - y(r.p75));
    el("rect", { x: cx - boxW / 2, y: y(r.p75), width: boxW, height: boxH, rx: 2, fill: css(r.year <= 0 ? "--pre" : "--post") }, g);  // IQR
    el("line", { x1: cx - boxW / 2, x2: cx + boxW / 2, y1: y(r.p50), y2: y(r.p50), stroke: whisker, "stroke-width": 1.5 }, g);  // median
    return g;
  });
  const meanPath = rows.map((r, i) => `${i ? "L" : "M"}${xc(i)},${y(r.mean)}`).join("");
  el("path", { d: meanPath, fill: "none", stroke: ink, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
  rows.forEach((r, i) => {
    const dot = el("circle", { cx: xc(i), cy: y(r.mean), r: 4, fill: ink, stroke: css("--card"), "stroke-width": 2, class: "mark" }, svg);
    const hit = el("rect", { class: "hit", x: xc(i) - band / 2, y: m.top, width: band, height: innerH }, svg);
    const f = dollars ? fmtDollar : (v) => minus(Number.isInteger(v) ? String(v) : v.toFixed(2));
    hover(hit, [boxes[i], dot], (e) => showTip(e, `Year ${minus(String(r.year))}`, [
      { label: "mean", value: f(r.mean) },
      { label: "median", value: f(r.p50) },
      { label: "middle 50%", value: `${f(r.p25)} to ${f(r.p75)}` },
      { label: "10th–90th pct", value: `${f(r.p10)} to ${f(r.p90)}` },
    ]));
  });
}

// =============================================================================
// SECTIONS
// =============================================================================
function renderHeadline() {
  const h = DATA.headline;
  document.getElementById("data-date").textContent =
    `Data as of ${fmtLongDate(h.data_date)} · Alejandro Sandoval-Lentisco & John P.A. Ioannidis`;
  const kpis = document.getElementById("kpis"); kpis.replaceChildren();
  [["U.S. retracted papers", fmtInt(h.total_articles), "Retraction Watch Database"],
   ["NIH funded", fmtInt(h.nih_articles), `${fmtPct(h.percent_funded)} of them`],
   ["Adj. funding lost", fmtDollarShort(h.total_cost), `attributed cost, ${h.cpi_year} dollars`],
   ["Authors' own grants", fmtDollarShort(h.total_cost_personal_pi_adj), `${fmtInt(h.n_grants_personal_pi)} grants, ${h.cpi_year} dollars`],
  ].forEach(([label, value, sub]) => {
    const box = html("div", "kpi-box");
    box.append(html("p", "", label), html("p", "value", value), html("p", "sub", sub));
    kpis.appendChild(box);
  });

  document.getElementById("cost-text").textContent =
    `As of ${h.month_year}, ${fmtInt(h.nih_articles)} of the ${fmtInt(h.total_articles)} U.S. retracted articles (${fmtPct(h.percent_funded)}) were linked to at least one NIH grant. ` +
    `Each grant's award is shared among all the publications that PubMed lists under it, and each retracted article receives its share of every grant it cites. ` +
    `Summed over these articles, the attributed cost is ${fmtDollarShort(h.total_cost_nominal)} in nominal dollars, or ${fmtDollarShort(h.total_cost)} in ${h.cpi_year} dollars, about ${h.pct_of_budget.toFixed(1)}% of one year of the NIH budget.`;
  document.getElementById("cost-table-adj").textContent = `${h.cpi_year} dollars`;
  const body = document.querySelector("#cost-table tbody"); body.replaceChildren();
  DATA.cost_summary.forEach((r) => {
    const tr = body.insertRow();
    [r.metric, fmtDollar(r.nominal), fmtDollar(r.adjusted)].forEach((v, i) => {
      const td = tr.insertCell(); td.textContent = v; if (i) td.className = "num";
    });
  });
  document.getElementById("grants-text").textContent =
    `The retracted publications were associated with a total of ${fmtInt(h.n_unique_grants)} distinct NIH grants, i.e., a total of ${fmtDollarShort(h.total_cost_unique_grants)} in nominal dollars. ` +
    `However, most of this sum (${fmtPct(100 - h.pct_personal_of_grants, 0)}) is institutional center and infrastructure funding rather than money awarded to individual investigators. ` +
    `Considering only investigator-held research, career and fellowship awards (R/K/F-series) for which the first or last author of the retracted article was the principal investigator, a total amount of ` +
    `${fmtDollarShort(h.total_cost_personal_pi)} in nominal dollars (${fmtDollarShort(h.total_cost_personal_pi_adj)} in ${h.cpi_year} dollars) from ${fmtInt(h.n_grants_personal_pi)} grants was associated with retracted papers.`;
}

function countsTable(rows) {                                  // {x, status, n} -> [x, NIH, other] rows
  const byX = new Map();
  rows.forEach((r) => { const v = byX.get(r.x) || { "NIH Funded": 0, "Not NIH Funded": 0 }; v[r.status] = r.n; byX.set(r.x, v); });
  return [...byX.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), fmtInt(v["NIH Funded"]), fmtInt(v["Not NIH Funded"])]);
}

function renderYears() {
  const key = state.years, rows = DATA.articles[key].map((r) => ({ x: r.year, status: r.status, n: r.n }));
  const label = key === "publication_year" ? "Publication year" : "Retraction year";
  document.getElementById("years-title").textContent = `Retracted articles by ${label.toLowerCase()}`;
  const years = rows.map((r) => r.x);
  stackedColumns(document.getElementById("chart-years"), rows,
    { xMin: Math.min(...years), xMax: Math.max(...years), xLabel: label, tickEvery: 10 });
  table(document.getElementById("table-years"), [label, "NIH-funded", "Not NIH-funded"], countsTable(rows), [1, 2]);
}

function renderLag() {
  const h = DATA.headline, cap = 25;
  const rows = DATA.articles.lag.map((r) => ({ x: r.lag, status: r.status, n: r.n }));
  stackedColumns(document.getElementById("chart-lag"), rows.filter((r) => r.x <= cap), {
    xMin: 0, xMax: cap, xLabel: "Years between publication and retraction", tickEvery: 5,
    refLines: [
      { value: h.oth_mean_lag, label: `${h.oth_mean_lag.toFixed(1)} yr`, color: css("--text-secondary") },
      { value: h.nih_mean_lag, label: `${h.nih_mean_lag.toFixed(1)} yr`, color: css("--nih") },
    ],
  });
  const legend = document.getElementById("lag-legend");           // keys for the two mean lines
  legend.append(legendItem("--nih", "NIH-funded mean", "line"), legendItem("--text-secondary", "Not NIH-funded mean", "line"));
  const over = rows.filter((r) => r.x > cap).reduce((s, r) => s + r.n, 0);
  document.getElementById("lag-caption").textContent =
    `Note: the axis stops at ${cap} years; ${fmtInt(over)} articles with longer lags are not drawn but are included in the means.`;
  document.getElementById("lag-text").textContent =
    `NIH-funded articles took ${h.nih_mean_lag.toFixed(1)} years on average to be retracted, compared with ${h.oth_mean_lag.toFixed(1)} years for other U.S. retracted articles (Mann-Whitney ${fmtP(h.lag_test_p)}). ` +
    `Much of the gap reflects the reasons for retraction: NIH-funded articles are more often retracted after image-integrity problems and formal misconduct investigations, which take years to resolve.`;
  table(document.getElementById("table-lag"), ["Years", "NIH-funded", "Not NIH-funded"], countsTable(rows), [1, 2]);
}

function renderShare() {
  const key = state.share, g = DATA.articles.group_sizes;
  let rows = DATA.articles[key];
  if (key === "publishers") rows = rows.map((r) => ({ ...r, pct: (r.n / g[r.status]) * 100 }));  // counts -> shares
  groupedBars(document.getElementById("chart-share"), rows, { labelAll: key !== "publishers" });
  const titles = { reasons: "Top Reasons for Retraction", domains: "Scientific Domains", publishers: "Top Retracted Publishers" };
  document.getElementById("share-title").textContent = titles[key];
  const captions = {
    reasons: "Note: the percentages are the share of papers in each funding group whose retraction notice lists a reason in that category. Because a paper can list several reasons, the categories are not mutually exclusive and the percentages do not sum to 100%.",
    domains: "Note: the percentages are the share of papers in each funding group classified in that scientific domain. A paper can span several domains, so the percentages do not sum to 100%.",
    publishers: "Note: the 20 publisher groups with most retractions. Publishers were grouped by parent companies where possible ('Springer Nature' includes Springer, Nature, BMC, Palgrave; 'Elsevier' includes Cell Press, Lancet; 'Hindawi' is shown apart from 'Wiley'; 'Taylor & Francis' includes Routledge, Dove Medical Press).",
  };
  document.getElementById("share-caption").textContent =
    `${captions[key]} Groups: ${fmtInt(g["NIH Funded"])} NIH-funded and ${fmtInt(g["Not NIH Funded"])} other articles.`;
  const labels = [...new Set(rows.map((r) => r.label))];
  const pick = (l, s) => rows.find((r) => r.label === l && r.status === s) || { n: 0, pct: 0 };
  table(document.getElementById("table-share"), ["Category", "NIH-funded (n)", "NIH-funded (%)", "Not NIH-funded (n)", "Not NIH-funded (%)"],
    labels.map((l) => [l, fmtInt(pick(l, "NIH Funded").n), fmtPct(pick(l, "NIH Funded").pct), fmtInt(pick(l, "Not NIH Funded").n), fmtPct(pick(l, "Not NIH Funded").pct)]),
    [1, 2, 3, 4]);
}

// One statistics panel in the style of the former Shiny app.
function statPanel(title, preLabel, pre, postLabel, post, change, testText, extra) {
  const panel = html("div", "stat-panel");
  panel.appendChild(html("h4", "", title));
  const pp = html("div", "prepost");
  [[preLabel, pre], [postLabel, post]].forEach(([l, v]) => {
    const d = html("div"); d.append(html("div", "lbl", l), html("div", "num", v)); pp.appendChild(d);
  });
  const ch = html("div", "change");
  const num = html("span", "num", change.text); num.style.color = css(change.value < 0 ? "--bad" : "--good");
  ch.append(html("span", "lbl", "Change: "), num, html("div", "test", testText));
  panel.append(pp, ch);
  if (extra) panel.appendChild(extra);
  return panel;
}

function renderAuthors() {
  const a = DATA.authors, c = a.cohorts[state.cohort], w = a.window;
  document.getElementById("authors-text").textContent =
    `NIH funding of the first and last authors of retracted articles in the three years before and after their first retraction (year 0). ` +
    `To observe both windows, the cohort includes authors whose first retraction happened between ${w.first} and ${w.last} (NIH ExPORTER covers fiscal years ${w.first_fy} to ${w.latest_fy}). ` +
    `For the ${fmtInt(a.n_collision_authors)} names shared by several NIH investigators, only the grants of the investigator at the institution of the retracted article are kept. Amounts are in ${DATA.headline.cpi_year} dollars.`;

  const boxes = html("div", "boxes");
  const lost = html("div", "lost"), gained = html("div", "gained");
  lost.append(html("div", "ttl", "LOST ALL FUNDING"), html("div", "", "(had pre, $0 post)"),
              html("div", "big", fmtPct(c.lost_all_pct)), html("div", "", `${fmtInt(c.n_lost_all)} of ${fmtInt(c.n_funded_pre)} funded authors`));
  gained.append(html("div", "ttl", "GAINED FUNDING"), html("div", "", "($0 pre, had post)"),
                html("div", "big", fmtPct(c.gained_pct)), html("div", "", `${fmtInt(c.n_gained)} of ${fmtInt(c.n_authors)} authors`));
  boxes.append(lost, gained);

  const fundingExtra = html("div");
  fundingExtra.append(
    html("div", "extra", `Mean: ${fmtDollar(c.mean_pre)} → ${fmtDollar(c.mean_post)}`),
    html("div", "extra", `Authors with any NIH funding: ${fmtPct(c.pct_funded_pre)} → ${fmtPct(c.pct_funded_post)} (McNemar ${fmtP(c.funded_p)})`),
    boxes);
  const grantsExtra = html("div", "extra",
    `Distinct grants across the cohort: ${fmtInt(c.grants_pooled_pre)} → ${fmtInt(c.grants_pooled_post)} (${fmtSignedPct((c.grants_pooled_post - c.grants_pooled_pre) / c.grants_pooled_pre * 100)})`);

  const stats = document.getElementById("author-stats");
  stats.replaceChildren(
    statPanel(`Per-author annual funding (median, 3-year windows) · ${fmtInt(c.n_authors)} authors`,
      "Median pre-retraction", fmtDollar(c.median_pre), "Median post-retraction", fmtDollar(c.median_post),
      { value: c.pct_change, text: fmtSignedPct(c.pct_change) }, `Paired Wilcoxon signed-rank test: ${fmtP(c.funding_p)}`, fundingExtra),
    statPanel("Active NIH grants per author (3-year windows)",
      "Mean pre-retraction", c.mean_grants_pre.toFixed(2), "Mean post-retraction", c.mean_grants_post.toFixed(2),
      { value: c.mean_grants_post - c.mean_grants_pre,
        text: fmtSignedPct((c.mean_grants_post - c.mean_grants_pre) / c.mean_grants_pre * 100) },
      `Paired Wilcoxon signed-rank test: ${fmtP(c.grants_p)}`, grantsExtra));

  changeBoxes(document.getElementById("chart-funding"), c.funding_box, { dollars: true });
  changeBoxes(document.getElementById("chart-grants"), c.grants_box, { dollars: false });
  document.getElementById("authors-caption").textContent =
    `Note: for the cohort (${fmtInt(c.n_authors)} authors), each box shows the distribution of the within-author change relative to the author's own value in year −3: ` +
    `box = middle 50% of authors, horizontal line = median, whiskers = 10th to 90th percentile, black line and dots = mean change. An active grant is one with NIH funding in that year.`;
  table(document.getElementById("table-authors"),
    ["Year", "Mean funding change", "Median", "25th pct", "75th pct", "Mean grants change"],
    c.funding_box.map((r, i) => [minus(String(r.year)), fmtDollar(r.mean), fmtDollar(r.p50), fmtDollar(r.p25), fmtDollar(r.p75), minus(c.grants_box[i].mean.toFixed(2))]),
    [1, 2, 3, 4, 5]);
}

// =============================================================================
// CONTROLS AND START-UP
// =============================================================================
const renderers = { years: renderYears, share: renderShare, cohort: renderAuthors };
function setupPills() {
  document.querySelectorAll(".pills").forEach((group) => {
    const target = group.dataset.target;
    group.querySelectorAll("button").forEach((btn) => btn.addEventListener("click", () => {
      group.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
      state[target] = btn.dataset.value;
      renderers[target]();
    }));
  });
}
function renderAll() {
  drawLegends(); renderHeadline(); renderYears(); renderLag(); renderShare(); renderAuthors();
}

async function main() {
  setupPills();
  DATA = await loadData();
  if (!DATA) { document.getElementById("data-date").textContent = "The data could not be loaded."; return; }
  setLastUpdated(DATA);
  renderAll();
  let timer = null, lastWidth = document.querySelector("main").clientWidth;
  new ResizeObserver(() => {                                        // redraw when the width changes
    const wNow = document.querySelector("main").clientWidth;
    if (wNow === lastWidth) return;
    lastWidth = wNow; clearTimeout(timer); timer = setTimeout(renderAll, 150);
  }).observe(document.querySelector("main"));
}
main();
