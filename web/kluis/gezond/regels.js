// taal: niet vertalen, hier staat alleen rekenwerk.
/** Check-in: op welke dagen een vraag komt, welke periode daarbij hoort en hoe lang je reeks is. Overgenomen uit René Tools, zonder tijden. */
const dagVan = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const datum = (dag) => new Date(`${dag}T12:00`);
export const verder = (dag, n) => { const d = datum(dag); d.setDate(d.getDate() + n); return dagVan(d); };

/** Komt deze vraag op deze dag? 31 is in een korte maand de laatste dag. */
export function valtOp(v, dag) {
  const d = datum(dag); if (!v.maanddag) return v.dagen.includes(d.getDay() || 7);
  return d.getDate() === Math.min(v.maanddag, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate());
}
/** De periode waar een antwoord bij hoort: een dag, of de hele maand. */
export const periode = (v, dag) => (v.maanddag ? dag.slice(0, 7) : dag);
export const sleutel = (v, dag) => `${periode(v, dag)}|${v.id}`;

/** Hoeveel keer achter elkaar ingevuld, terug vanaf vandaag. Wat vandaag nog open staat breekt de reeks niet. */
export function reeks(v, antwoorden, vandaag) {
  let n = 0;
  for (let dag = vandaag, i = 0; i < 4000; dag = verder(dag, -1), i++) {
    if (!valtOp(v, dag)) continue;
    if (antwoorden[sleutel(v, dag)]) n++; else if (dag !== vandaag) break;
  }
  return n;
}
/** De weken van een maand, van maandag tot zondag; null = een dag van een andere maand. */
export function weken(maand) {
  const [j, m] = maand.split("-").map(Number), voor = (new Date(j, m - 1, 1).getDay() + 6) % 7, laatste = new Date(j, m, 0).getDate();
  const cellen = [...Array(voor).fill(null), ...Array.from({ length: laatste }, (_, i) => `${maand}-${String(i + 1).padStart(2, "0")}`)]; while (cellen.length % 7) cellen.push(null);
  return Array.from({ length: cellen.length / 7 }, (_, i) => cellen.slice(i * 7, i * 7 + 7));
}

// ───────── CPAP ─────────

const HOOGST = { seal: 20, leak95: 999, leak: 999, ahi: 999, usage: 1440, off: 999, score: 100, sessions: 999 };
/** Eén nacht, nagekeken; null als er niets bruikbaars in staat. */
export function nacht(n) {
  const uit = {}; for (const [veld, max] of Object.entries(HOOGST)) { const x = n[veld]; if (typeof x === "number" && x >= 0 && x <= max) uit[veld] = Math.round(x * 100) / 100; }
  if (!Object.keys(uit).length) return null;
  const mask = String(n.mask ?? "").trim().slice(0, 64); return mask ? { mask, ...uit } : uit;
}
const DAG = /^[12]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
function regels(tekst) {
  const uit = [[]], t = tekst.replace(/^\ufeff/, ""), kop = t.slice(0, t.indexOf("\n")), scheiding = kop.split(";").length > kop.split(",").length ? ";" : ","; let cel = "", dicht = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (dicht) { if (c === '"') { if (t[i + 1] === '"') { cel += c; i++; } else dicht = false; } else cel += c; }
    else if (c === '"') dicht = true; else if (c === scheiding) { uit.at(-1).push(cel); cel = ""; }
    else if (c === "\n") { uit.at(-1).push(cel); cel = ""; uit.push([]); } else if (c !== "\r") cel += c;
  }
  uit.at(-1).push(cel); return uit.filter((r) => r.some((x) => x.trim()));
}
/** SLEEP_RECORD.csv uit een export van myAir: { dag: nacht }. null als het dat bestand niet is. */
export function leesMyAir(tekst) {
  const [kop, ...rijen] = regels(tekst); if (!kop) return null;
  const kolom = new Map(kop.map((k, i) => [k.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_"), i])), uit = {};
  if (!kolom.has("session_date") || !(kolom.has("gebruiksuren") || kolom.has("usage_hours"))) return null;
  for (const r of rijen) {
    const lees = (...namen) => { for (const n of namen) if (kolom.has(n)) return (r[kolom.get(n)] ?? "").trim(); return ""; }, getal = (...namen) => { const s = lees(...namen).replace(",", "."); return s && Number.isFinite(Number(s)) ? Number(s) : undefined; };
    const dag = lees("session_date"), uren = getal("gebruiksuren", "usage_hours"); if (lees("record_delete_ind").toUpperCase() === "Y" || !DAG.test(dag) || uren === undefined || uren < 0 || uren > 24) continue;
    const n = nacht({ usage: Math.round(uren * 60), score: getal("slaapscore", "sleep_score"), ...(uren > 0 ? { seal: getal("leak_score"), leak95: getal("leak_95_percentile"), ahi: getal("ahi"), sessions: getal("mask_session_count") } : {}) }); if (n) uit[dag] = n;
  }
  return Object.keys(uit).length ? uit : null;
}
