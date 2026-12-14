// =============================================================================
// NIH Funding Behind Retracted Articles: dashboard
// -----------------------------------------------------------------------------
// Reads data/dashboard.json (written every week by R/build_site_data.R from the
// same code as the article) and draws every chart as plain SVG. No libraries,
// so the page has no external dependencies.
// =============================================================================
import { css, el, html, fmtInt, fmtDollar, fmtDollarShort, fmtPct, fmtSignedPct, fmtP, minus,
         fmtLongDate, loadData, setLastUpdated } from "./common.js";

const STATUS = ["Not NIH Funded", "NIH Funded"];             // stack order: bottom -> top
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
    node.replaceChildren(legendItem("--pre", "Pre-retraction (years −3 to −1)"),
                         legendItem("--year0", "Retraction (year 0)"),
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

  xs.forEach((x) => {                                             // one plain stacked column per x value
    const counts = byX.get(x);
    let base = 0;
    STATUS.filter((s) => counts[s] > 0).forEach((s, i) => {
      const y0 = y(base), y1 = y(base + counts[s]);
      const gap = i > 0 ? 2 : 0;                                    // 2px surface gap between segments
      el("rect", { x: xCenter(x) - barW / 2, y: y1, width: barW, height: Math.max(0, y0 - y1 - gap), fill: css(STATUS_VAR[s]) }, svg);
      base += counts[s];
    });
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
function groupedBars(container, rows) {
  const cats = [...new Set(rows.map((r) => r.label))];
  const get = (c, s) => rows.find((r) => r.label === c && r.status === s) || { n: 0, pct: 0 };
  cats.sort((a, b) => (get(b, "NIH Funded").pct + get(b, "Not NIH Funded").pct) - (get(a, "NIH Funded").pct + get(a, "Not NIH Funded").pct));
  const width = container.clientWidth || 700;
  const barH = 10, pairGap = 2, labelH = 18, rowPad = 12, rowH = labelH + 2 * barH + pairGap + rowPad;
  const m = { top: 22, right: 52, bottom: 6, left: 0 };            // right margin keeps room for the % labels
  const height = m.top + cats.length * rowH + m.bottom;
  const { ticks } = niceTicks(0, Math.max(...rows.map((r) => r.pct), 1), width < 500 ? 3 : 5);
  const x = scale(0, ticks[ticks.length - 1], m.left, width - m.right);

  const svg = newSvg(container, width, height, "Grouped bars comparing NIH-funded and other retracted articles");
  ticks.forEach((t) => {                                          // vertical hairline grid + % labels on top
    el("line", { x1: x(t), x2: x(t), y1: m.top - 4, y2: height - m.bottom, stroke: t === 0 ? css("--axis") : css("--grid"), "stroke-width": 1 }, svg);
    el("text", { x: x(t), y: 12, "text-anchor": t === 0 ? "start" : "middle" }, svg, `${t}%`);
  });
  cats.forEach((c, i) => {
    const top = m.top + i * rowH;
    el("text", { x: m.left, y: top + 13, class: "value-label" }, svg, c);   // category name above its bars
    ["NIH Funded", "Not NIH Funded"].forEach((s, j) => {
      const v = get(c, s), yb = top + labelH + j * (barH + pairGap);
      const w = Math.max(0, x(v.pct) - x(0));
      if (w > 0) el("rect", { x: x(0), y: yb, width: w, height: barH, fill: css(STATUS_VAR[s]) }, svg);
      el("text", { x: x(0) + w + 6, y: yb + barH - 1 }, svg, fmtPct(v.pct));  // value at the end of each bar
    });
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
    el("rect", { x: cx - boxW / 2, y: y(r.p75), width: boxW, height: boxH, fill: css(r.year < 0 ? "--pre" : r.year > 0 ? "--post" : "--year0") }, g);  // IQR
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
// CHART 4: dots, share still funded after retraction vs similar investigators
// =============================================================================
const fmtPoints = (v) => (Math.abs(v) < 0.05 ? "0.0" : minus((v > 0 ? "+" : "") + v.toFixed(1)));  // "+2.8" / "−1.7" / "0.0"
const fmtCI = (r) => `${minus(r.low.toFixed(1))} to ${minus(r.high.toFixed(1))}`;
function comparisonDots(container, rows, labels) {
  const width = container.clientWidth || 700, narrow = width < 560;
  const labelH = 18, dotH = 16, rowPad = 12, rowH = labelH + dotH + rowPad;
  const m = { top: 22, right: 14, bottom: 26, left: 8 };
  const height = m.top + rows.length * rowH + m.bottom;
  const values = rows.flatMap((r) => [r.kept, r.comparable]);
  const lo = Math.floor((Math.min(...values) - 2) / 5) * 5;               // a little room on both sides
  const hi = Math.ceil((Math.max(...values) + 2) / 5) * 5;
  const { ticks } = niceTicks(lo, hi, narrow ? 3 : 4);
  const x = scale(ticks[0], ticks[ticks.length - 1], m.left, width - m.right);
  const peers = css("--peers"), authors = css("--nih");

  const svg = newSvg(container, width, height, "Share of authors still funded after retraction, next to similar NIH investigators");
  ticks.forEach((t) => {                                                    // vertical hairlines, % labels below
    el("line", { x1: x(t), x2: x(t), y1: m.top, y2: height - m.bottom, stroke: css("--grid"), "stroke-width": 1 }, svg);
    el("text", { x: x(t), y: height - 8, "text-anchor": "middle" }, svg, `${t}%`);
  });
  el("text", { x: width - m.right, y: 12, "text-anchor": "end" }, svg,      // header of the right-hand column
     narrow ? "Difference (95% CI)" : "Difference, percentage points (95% CI)");

  rows.forEach((r, i) => {
    const top = m.top + i * rowH, cy = top + labelH + dotH / 2;
    el("text", { x: m.left, y: top + 13, class: "value-label" }, svg,     // group name and size
       `${narrow ? labels[r.id].short : labels[r.id].long} (${fmtInt(r.n)})`);
    el("text", { x: width - m.right, y: top + 13, "text-anchor": "end", class: "value-label" }, svg,
       `${fmtPoints(r.diff)} (${fmtCI(r)})`);
    const g = el("g", { class: "mark" }, svg);
    el("line", { x1: x(r.comparable), x2: x(r.kept), y1: cy, y2: cy, stroke: css("--axis"), "stroke-width": 2 }, g);
    el("circle", { cx: x(r.comparable), cy, r: 5, fill: css("--card"), stroke: peers, "stroke-width": 2 }, g);   // similar investigators
    el("circle", { cx: x(r.kept), cy, r: 5.5, fill: authors, stroke: css("--card"), "stroke-width": 1.5 }, g);   // authors
    const hit = el("rect", { class: "hit", x: 0, y: top, width, height: rowH }, svg);
    hover(hit, g, (e) => showTip(e, `${labels[r.id].long} (${fmtInt(r.n)} authors)`, [
      { color: authors, label: "authors still funded", value: fmtPct(r.kept) },
      { color: peers, label: "similar investigators still funded", value: fmtPct(r.comparable) },
      { label: "difference, points (95% CI)", value: `${fmtPoints(r.diff)} (${fmtCI(r)})` },
      { label: "similar investigators per author (median)", value: fmtInt(r.n_comp) },
    ]));
  });
}

// =============================================================================
// SECTIONS
// =============================================================================
function renderHeadline() {
  const h = DATA.headline;
  document.getElementById("data-date").textContent =
    `Data as of ${fmtLongDate(h.data_date)} · Sources: Retraction Watch Database, NIH ExPORTER and PubMed`;
  // The two headline counts, written as a sentence with large numerals.
  document.getElementById("hero-figures").replaceChildren(
    html("strong", "", fmtInt(h.total_articles)), " U.S. papers retracted, ",
    html("strong", "", fmtInt(h.nih_articles)), ` of them (${fmtPct(h.percent_funded)}) funded by the NIH`);

  document.getElementById("cost-text").textContent =
    `As of ${h.month_year}, ${fmtInt(h.nih_articles)} of the ${fmtInt(h.total_articles)} U.S. retracted articles (${fmtPct(h.percent_funded)}) were linked to at least one NIH grant. ` +
    `Each grant's award is shared among all the publications that PubMed lists under it, and each retracted article receives its share of every grant it cites. ` +
    `Summed over these articles, the attributed funding is ${fmtDollarShort(h.total_cost_nominal)} in nominal dollars (${fmtDollarShort(h.total_cost)} in ${h.cpi_year} dollars), about ${h.pct_of_nih_funding.toFixed(2)}% of the $${fmtInt(Math.round(h.nih_total_funding / 1e9))} billion awarded by the NIH in fiscal years ${h.nih_first_fy}–${h.nih_last_fy} (nominal dollars). ` +
    `These amounts reflect funding that supported the research, not a cost of its retraction.`;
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

function renderYears() {
  const key = state.years, rows = DATA.articles[key].map((r) => ({ x: r.year, status: r.status, n: r.n }));
  const label = key === "publication_year" ? "Publication year" : "Retraction year";
  document.getElementById("years-title").textContent = `Retracted articles by ${label.toLowerCase()}`;
  const years = rows.map((r) => r.x);
  stackedColumns(document.getElementById("chart-years"), rows,
    { xMin: Math.min(...years), xMax: Math.max(...years), xLabel: label, tickEvery: 10 });
}

function renderLag() {
  const h = DATA.headline, cap = 25;
  const rows = DATA.articles.lag.map((r) => ({ x: r.lag, status: r.status, n: r.n }));
  stackedColumns(document.getElementById("chart-lag"), rows.filter((r) => r.x <= cap), {
    xMin: 0, xMax: cap, xLabel: "Years between publication and retraction", tickEvery: 5,
    refLines: [
      { value: h.oth_median_lag, label: `${h.oth_median_lag} yr`, color: css("--text-secondary") },
      { value: h.nih_median_lag, label: `${h.nih_median_lag} yr`, color: css("--nih") },
    ],
  });
  const legend = document.getElementById("lag-legend");           // keys for the two median lines
  legend.append(legendItem("--nih", "NIH-funded median", "line"), legendItem("--text-secondary", "Not NIH-funded median", "line"));
  const over = rows.filter((r) => r.x > cap).reduce((s, r) => s + r.n, 0);
  document.getElementById("lag-caption").textContent =
    `Note: the axis stops at ${cap} years; ${fmtInt(over)} articles with longer lags are not drawn but are included in the medians.`;
  document.getElementById("lag-text").textContent =
    `NIH-funded articles took a median of ${h.nih_median_lag} years to be retracted, compared with ${h.oth_median_lag} years for other U.S. retracted articles (Mann-Whitney ${fmtP(h.lag_test_p)}). ` +
    `Part of the gap reflects the reasons for retraction: NIH-funded articles are more often retracted after image-integrity problems and formal misconduct investigations, which take years to resolve.`;
}

function renderShare() {
  const key = state.share, g = DATA.articles.group_sizes;
  let rows = DATA.articles[key];
  if (key === "publishers") rows = rows.map((r) => ({ ...r, pct: (r.n / g[r.status]) * 100 }));  // counts -> shares
  groupedBars(document.getElementById("chart-share"), rows);
  const titles = { reasons: "Top Reasons for Retraction", domains: "Scientific Domains", publishers: "Top Retracted Publishers" };
  document.getElementById("share-title").textContent = titles[key];
  const captions = {
    reasons: "Note: the percentages are the share of papers in each funding group whose retraction notice lists a reason in that category. Because a paper can list several reasons, the categories are not mutually exclusive and the percentages do not sum to 100%.",
    domains: "Note: the percentages are the share of papers in each funding group classified in that scientific domain. A paper can span several domains, so the percentages do not sum to 100%.",
    publishers: "Note: the 20 publisher groups with most retractions. Publishers were grouped by parent companies where possible ('Springer Nature' includes Springer, Nature, BMC, Palgrave; 'Elsevier' includes Cell Press, Lancet; 'Hindawi' is shown apart from 'Wiley'; 'Taylor & Francis' includes Routledge, Dove Medical Press).",
  };
  document.getElementById("share-caption").textContent =
    `${captions[key]} Groups: ${fmtInt(g["NIH Funded"])} NIH-funded and ${fmtInt(g["Not NIH Funded"])} other articles.`;
}

// Section text and the comparison with similar NIH investigators (all groups at once).
const GROUP_LABELS = {
  all:    { long: "First and last authors, all",                    short: "First/last, all" },
  single: { long: "First and last authors, 1 retracted article",    short: "First/last, 1 retracted" },
  multi:  { long: "First and last authors, >1 retracted articles",  short: "First/last, >1 retracted" },
  middle: { long: "Middle authors only",                            short: "Middle authors only" },
};
function renderComparison() {
  const a = DATA.authors, w = a.window, rows = a.comparison;
  const get = (id) => rows.find((r) => r.id === id);
  const all = get("all"), multi = get("multi"), mid = get("middle");
  const often = (r) => (r.kept < r.comparable ? "less often" : "more often");   // wording follows the data

  document.getElementById("authors-text").textContent =
    `NIH funding of the authors of retracted articles in the three years before and after their first retraction (year 0). ` +
    `The main analysis covers first and last authors, who are usually the principal investigators. ` +
    `To observe both windows, it includes authors whose first retraction happened between ${w.first} and ${w.last} (NIH ExPORTER covers fiscal years ${w.first_fy} to ${w.latest_fy}). ` +
    `For the ${fmtInt(a.n_collision_authors)} names shared by several NIH investigators, only the grants of the investigator at the institution of the retracted article are kept. Amounts are in ${DATA.headline.cpi_year} dollars.`;

  document.getElementById("comparison-text").textContent =
    `Of the ${fmtInt(all.n)} first and last authors with NIH funding in the three years before their first retraction, ${fmtPct(all.kept)} still had it in the three years after, ` +
    `compared with ${fmtPct(all.comparable)} of NIH investigators without retracted articles who had been funded in the same years, had received a similar amount and had a similar time since their first NIH award (median, ${fmtInt(all.n_comp)} investigators per author). ` +
    `Authors with more than one retracted article kept their funding ${often(multi)} than their comparison group (${fmtPct(multi.kept)} vs ${fmtPct(multi.comparable)}). ` +
    `Investigators who appeared only as middle authors of retracted articles kept it ${often(mid)} than theirs (${fmtPct(mid.kept)} vs ${fmtPct(mid.comparable)}); ` +
    `the difference between first/last and middle authors was ${fmtPoints(all.diff - mid.diff)} percentage points (${fmtP(a.middle_p)}).`;

  const legend = document.getElementById("comparison-legend");
  const dotItem = (fill, stroke, text) => {
    const item = html("span"), key = html("i", "dot");
    key.style.background = fill; key.style.borderColor = stroke;
    item.append(key, document.createTextNode(text));
    return item;
  };
  legend.replaceChildren(dotItem(css("--nih"), css("--nih"), "Authors of retracted articles"),
                         dotItem(css("--card"), css("--peers"), "Similar NIH investigators without retracted articles"));
  comparisonDots(document.getElementById("chart-comparison"), rows, GROUP_LABELS);
  document.getElementById("comparison-caption").textContent =
    `Note: each row shows the share of authors funded before the retraction who were still funded in the three years after, next to the share among their comparison investigators. ` +
    `On the right, the difference in percentage points with its 95% confidence interval. Middle authors are investigators who appear only as middle authors of retracted articles and whose name belongs to a single NIH investigator. ` +
    `The comparison is exploratory and does not account for research field or institution.`;
  table(document.getElementById("table-comparison"),
    ["Authors", "Authors compared", "Still funded", "Similar investigators still funded", "Difference, points (95% CI)", "p-value"],
    rows.map((r) => [GROUP_LABELS[r.id].long, fmtInt(r.n), fmtPct(r.kept), fmtPct(r.comparable),
                     `${fmtPoints(r.diff)} (${fmtCI(r)})`, fmtP(r.p).replace("p = ", "").replace("p ", "")]),
    [1, 2, 3, 4, 5]);
}

// First and last authors: funding before and after, for the selected group.
function renderAuthors() {
  const c = DATA.authors.cohorts[state.cohort];
  const share = html("p", "lead",
    `${fmtPct(c.pct_funded_pre)} of the ${fmtInt(c.n_authors)} authors had NIH funding in the three years before their first retraction and ${fmtPct(c.pct_funded_post)} in the three years after (McNemar's test, ${fmtP(c.funded_p)}): ` +
    `${fmtInt(c.n_lost_all)} of the ${fmtInt(c.n_funded_pre)} funded authors had none after, and ${fmtInt(c.n_gained)} authors without funding before had some after. ` +
    `Mean annual NIH funding per author went from ${fmtDollar(c.mean_pre)} to ${fmtDollar(c.mean_post)}, and the mean number of active grants from ${c.mean_grants_pre.toFixed(2)} to ${c.mean_grants_post.toFixed(2)} (paired Wilcoxon test, ${fmtP(c.grants_p)}).`);
  const median = html("p", "lead",
    `The median annual funding fell from ${fmtDollar(c.median_pre)} to ${fmtDollar(c.median_post)} (paired Wilcoxon test, ${fmtP(c.funding_p)}), but it should be read with caution: ` +
    `${fmtPct(100 - c.pct_funded_post)} of the authors had no NIH funding after retraction, so the median lies close to $0 and small changes in the number of funded authors shift it considerably. ` +
    `Among the ${fmtInt(c.n_both)} authors funded in both periods, the median went from ${fmtDollar(c.median_both_pre)} to ${fmtDollar(c.median_both_post)}.`);
  document.getElementById("cohort-text").replaceChildren(share, median);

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
  drawLegends(); renderHeadline(); renderYears(); renderLag(); renderShare(); renderComparison(); renderAuthors();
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
