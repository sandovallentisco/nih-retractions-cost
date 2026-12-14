// =============================================================================
// Methods page: the two-grant explainer and the "Last updated" date.
// =============================================================================
import { fmtInt, fmtDollar, fmtDollarShort, loadData, setLastUpdated } from "./common.js";

const award = (v) => Number((10 ** v).toPrecision(2));            // log slider -> 2 significant digits
const pubs = (v) => Math.max(1, Math.round(10 ** v));             // log slider -> whole publications
const value = (id) => +document.getElementById(id).value;
const show = (id, text) => { document.getElementById(id).textContent = text; };

function update() {
  const aA = award(value("award-a")), pA = pubs(value("pubs-a"));
  const aB = award(value("award-b")), pB = pubs(value("pubs-b"));
  show("award-a-out", fmtDollarShort(aA));
  show("pubs-a-out", fmtInt(pA));
  show("award-b-out", fmtDollarShort(aB));
  show("pubs-b-out", fmtInt(pB));
  show("share-a", `${fmtDollarShort(aA)} / ${fmtInt(pA)} = ${fmtDollar(aA / pA)}`);   // share of grant A
  show("share-b", `${fmtDollarShort(aB)} / ${fmtInt(pB)} = ${fmtDollar(aB / pB)}`);   // share of grant B
  show("share-total", fmtDollar(aA / pA + aB / pB));                                  // the article's attributed funding
}

["award-a", "pubs-a", "award-b", "pubs-b"].forEach((id) =>
  document.getElementById(id).addEventListener("input", update));
update();
loadData().then(setLastUpdated);
