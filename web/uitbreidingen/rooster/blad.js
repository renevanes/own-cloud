import { weeknummer } from "/features/agendalijst.js";
import { icoon } from "/shared/iconen.js";

/** Hoe het rooster eruitziet: per dag een lijst op de telefoon, de hele week naast elkaar op de computer en op papier. */
const datum = (d) => new Date(`${d}T12:00:00`);
export const plus = (d, n) => { const x = datum(d); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
export const maandag = (d) => plus(d, -((datum(d).getDay() + 6) % 7));
export const dagNaam = (d, o = { weekday: "short", day: "numeric", month: "short" }) => datum(d).toLocaleDateString("nl-NL", o);
export const nummer = (week) => weeknummer(datum(plus(week, 3)));
export const klok = (m) => `${Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, "0")}`;
/** Voor een veld met een tijd, en weer terug. */
export const veld = (m) => klok(m).padStart(5, "0");
export const minuten = (s) => { const [u, m] = s.split(":").map(Number); return u * 60 + m; };
export const uren = (m) => `${(m / 60).toLocaleString("nl-NL", { maximumFractionDigits: 2 })} uur`;
export const van = (d) => `${klok(d.begin)} – ${klok(d.eind)}`;
export const netto = (d) => d.eind - d.begin - d.pauze;
const past = (w, dag) => w.van <= dag && w.tot >= dag;

export function weekbalk(week) {
  const tot = plus(week, 6), zelfde = week.slice(0, 7) === tot.slice(0, 7);
  return `<div class="ro-week"><button type="button" class="ghost icoonknop" data-week="-7" aria-label="Vorige week">${icoon("links")}</button><button type="button" class="ro-nummer" data-week="nu" title="Naar deze week"><b>${`Week ${nummer(week)}`}</b><small>${dagNaam(week, zelfde ? { day: "numeric" } : { day: "numeric", month: "short" })} – ${dagNaam(tot, { day: "numeric", month: "short", year: "numeric" })}</small></button><button type="button" class="ghost icoonknop" data-week="7" aria-label="Volgende week">${icoon("rechts")}</button></div>`;
}
/** De zeven dagen naast elkaar; een stip als er iemand werkt, een andere als er iets aandacht vraagt. */
export const dagstrook = (r, dag, let_ = () => false) => `<div class="ro-dagen" role="group" aria-label="Dag" data-geen-icoon>${r.dagen.map((d) => { const l = r.diensten.filter((x) => x.dag === d.dag); return `<button type="button" data-dag="${d.dag}" aria-pressed="${d.dag === dag}"${d.dicht ? ` title="${d.dicht.replace(/"/g, "&quot;")}"` : ""}><small>${dagNaam(d.dag, { weekday: "short" })}</small><b>${Number(d.dag.slice(8))}</b><i class="${l.some(let_) ? "let" : l.length ? "vol" : ""}"></i></button>`; }).join("")}</div>`;

/** De hele week. `plan`: met een plusje in elk vak en met wat er aandacht vraagt; anders alleen om te lezen. */
export function raster({ r, mensen, esc, vandaag, plan = null, papier = false }) {
  const chip = (d) => { const l = plan?.let(d), tekst = `<b>${van(d)}</b>${d.taak ? `<small>${esc(d.taak)}</small>` : ""}`; return papier || !plan ? `<span class="ro-dienst">${tekst}</span>` : `<button type="button" class="ro-dienst" data-dienst="${d.id}" ${l ? `data-let title="${esc(l)}"` : ""} ${d.nieuw ? "data-nieuw" : ""}>${l ? icoon("let-op") : ""}<span>${tekst}</span></button>`; };
  const vak = (m, d) => { const weg = m.id === null ? null : plan ? m.weg.find((w) => past(w, d.dag)) : r.weg.find((w) => w.wie === m.id && past(w, d.dag)), l = r.diensten.filter((x) => x.wie === m.id && x.dag === d.dag);
    return `<td class="${[d.dag === vandaag ? "nu" : "", weg && !weg.half ? "weg" : ""].filter(Boolean).join(" ")}">${weg ? `<em>${plan ? plan.weg(weg) : "Afwezig"}</em>` : ""}${l.map(chip).join("")}${plan && !papier ? `<button type="button" class="ro-plus" data-zet="${m.id ?? ""}" data-op="${d.dag}" aria-label="${m.id === null ? `Open dienst op ${dagNaam(d.dag)}` : `Dienst voor ${esc(m.naam)} op ${dagNaam(d.dag)}`}">${icoon("plus")}</button>` : ""}</td>`; };
  const open = r.diensten.some((d) => d.wie === null) || plan;
  return `<div class="ro-raster"><table><thead><tr><td></td>${r.dagen.map((d) => `<th scope="col" class="${d.dag === vandaag ? "nu" : ""}">${dagNaam(d.dag, { weekday: "short", day: "numeric" })}${d.dicht ? `<small>${esc(d.dicht)}</small>` : ""}</th>`).join("")}</tr></thead>
    <tbody>${[...(open ? [{ id: null, naam: "Open diensten" }] : []), ...mensen].map((m) => `<tr${m.id === null ? ' class="open"' : ""}><th scope="row">${m.id === null ? "Open diensten" : plan && !papier ? `<button type="button" data-mens="${m.id}"><b>${esc(m.naam)}</b><small>${plan.uren(m)}</small></button>` : `<b>${esc(m.naam)}</b>`}</th>${r.dagen.map((d) => vak(m, d)).join("")}</tr>`).join("")}</tbody></table></div>`;
}
export const PAPIER = `@page { size: A4 landscape; margin: 12mm; } table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 11px; } th, td { border: 1px solid #999; padding: 4px; text-align: left; vertical-align: top; overflow-wrap: anywhere; } thead th small { display: block; font-weight: 400; } .ro-dienst { display: block; margin-bottom: 3px; } .ro-dienst small { display: block; } em { color: #555; } tr { break-inside: avoid; }`;
