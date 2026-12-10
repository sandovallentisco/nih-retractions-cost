// =============================================================================
// Shared helpers for the dashboard (index.html) and the methods page.
// =============================================================================
const SVG_NS = "http://www.w3.org/2000/svg";

// ---------------------------------------------------------------- formatting
export const fmtInt = (n) => Math.round(n).toLocaleString("en-US");
export const minus = (s) => s.replace(/^-/, "−");                       // typographic minus sign
export const fmtDollar = (v) => minus((v < 0 ? "-" : "") + "$" + fmtInt(Math.abs(v)));
export function fmtDollarShort(v) {                                           // 655457085 -> "$655M"
  const a = Math.abs(v), sign = v < 0 ? "-" : "";
  let s;
  if (a >= 1e9) s = (a / 1e9).toFixed(2) + "B";
  else if (a >= 1e6) s = (a >= 1e7 ? Math.round(a / 1e6) : (a / 1e6).toFixed(1)) + "M";
  else if (a >= 1e3) s = Math.round(a / 1e3) + "K";
  else s = String(Math.round(a));
  return minus(sign + "$" + s);
}
export const fmtPct = (v, d = 1) => minus(v.toFixed(d) + "%");
export const fmtSignedPct = (v) => minus((v > 0 ? "+" : "") + v.toFixed(1) + "%");
export const fmtP = (p) => (p < 0.001 ? "p < 0.001" : "p = " + p.toFixed(3));
export const fmtLongDate = (iso) =>                                           // "2026-12-06" -> "December 6, 2026"
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
export const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// ---------------------------------------------------------------- DOM helpers
export function el(tag, attrs = {}, parent = null, text = null) {            // SVG element
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== null) node.textContent = text;                                 // always text, never HTML
  if (parent) parent.appendChild(node);
  return node;
}
export function html(tag, className, text) {                                  // HTML element
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------------------------------------------------------------- data
export async function loadData() {
  try {
    return await (await fetch("data/dashboard.json", { cache: "no-cache" })).json();
  } catch (err) {
    return null;
  }
}
// "Last updated" in the navbar = the day the weekly pipeline downloaded the data.
export function setLastUpdated(data) {
  const node = document.getElementById("last-updated");
  if (node && data) node.textContent = `Last updated: ${fmtLongDate(data.headline.data_date)}`;
}
