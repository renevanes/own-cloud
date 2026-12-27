/** De agenda op papier: een week, een maand of een lijst, als html voor het afdrukvel (web/features/afdrukken.js). Zonder scherm te testen. */
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const kort = (d) => d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
const LIGGEND = "@page{size:A4 landscape;margin:10mm}";
const STIJL = `h1{font-size:20px;margin:0 0 8px}table{width:100%;border-collapse:collapse;table-layout:fixed}th{font-size:11px;font-weight:600;padding:3px;border-bottom:1px solid #888;text-align:left}td{border:1px solid #bbb;padding:3px;vertical-align:top;overflow-wrap:anywhere}tr{break-inside:avoid}thead{display:table-header-group}
.nr{font-size:12px;font-weight:600}.ander{color:#999}.wk{width:9mm;text-align:center;font-size:12px;font-weight:600;color:#333;background:#eee;print-color-adjust:exact;-webkit-print-color-adjust:exact}.e{font-size:10px;line-height:1.25;border-left:3px solid #888;padding-left:4px;margin-top:3px;break-inside:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact}.e small{color:#444}.t{border-left-style:dotted}
.uitleg{margin-top:6px;font-size:10px;color:#333}.uitleg .e{display:inline-block;margin-right:12px}h2{font-size:14px;margin:14px 0 4px;break-after:avoid}.lijst .e{font-size:13px;margin-top:5px}`;

/** Welke dagen erop komen. `week` = 1 als de week op maandag begint, 0 bij zondag. */
export function periode(soort, { dag, week, lijstDagen = 14 }) {
  if (soort === "lijst") return { van: plus(dag, 0), dagen: lijstDagen };
  const eerste = soort === "maand" ? new Date(dag.getFullYear(), dag.getMonth(), 1) : plus(dag, 0), van = plus(eerste, -((eerste.getDay() - week + 7) % 7));
  if (soort === "week") return { van, dagen: 7 };
  const laatste = new Date(dag.getFullYear(), dag.getMonth() + 1, 0); let dagen = 28; while (plus(van, dagen) <= laatste) dagen += 7;
  return { van, dagen };
}
export function titelVan(soort, { van, dagen, dag, weeknummer }) {
  if (soort === "maand") return dag.toLocaleDateString("nl-NL", { month: "long", year: "numeric" });
  const bereik = `${kort(van)} – ${kort(plus(van, dagen - 1))}`;
  return soort === "week" ? `Week ${weeknummer(plus(van, 3))}, ${bereik} ${plus(van, 3).getFullYear()}` : `${bereik} ${plus(van, dagen - 1).getFullYear()}`;
}

/** `grens(e)` geeft begin en eind op de klok hier; `datum(d)` geeft JJJJ-MM-DD zoals bij een taak; `agendas` zijn alle agenda's met naam en kleur. */
export function agendaBlad(soort, { van, dagen, dag, afspraken, taken, agendas, grens, datum, tijd, esc, weeknummer, weeknummers = true }) {
  const kleur = (e) => esc(agendas.find((c) => c.id === e.calendar_id)?.color ?? "#888"), lijst = soort === "lijst";
  const opDag = (d) => {
    const begin = d.getTime(), eind = plus(d, 1).getTime();
    const hier = afspraken.filter((e) => grens(e)[0] < eind && grens(e)[1] > begin).sort((a, b) => Number(!!b.all_day) - Number(!!a.all_day) || a.occurrence_start - b.occurrence_start);
    return hier.map((e) => {
      const [a, b] = grens(e), wanneer = e.all_day || a <= begin && b >= eind ? "" : a < begin ? `tot ${tijd(b)}` : lijst && b <= eind ? `${tijd(a)} – ${tijd(b)}` : tijd(a);
      return `<div class="e" style="border-left-color:${kleur(e)}">${wanneer ? `${wanneer} ` : ""}<b>${esc(e.title)}</b>${e.location && soort !== "maand" ? ` <small>${esc(e.location)}</small>` : ""}</div>`;
    }).join("") + taken.filter((t) => t.datum === datum(d)).map((t) => `<div class="e t">☐ ${esc(t.titel)}</div>`).join("");
  };
  const alle = Array.from({ length: dagen }, (_, i) => plus(van, i)), titel = titelVan(soort, { van, dagen, dag, weeknummer }), gebruikt = agendas.filter((c) => afspraken.some((e) => e.calendar_id === c.id));
  const uitleg = gebruikt.length > 1 ? `<div class="uitleg">${gebruikt.map((c) => `<span class="e" style="border-left-color:${esc(c.color ?? "#888")}">${esc(c.name)}</span>`).join("")}</div>` : "";
  let blad;
  if (lijst) blad = `<div class="lijst">${alle.map((d) => { const r = opDag(d); return r && `<h2>${d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" })}</h2>${r}`; }).join("") || "<p>Niets gepland in deze twee weken.</p>"}</div>`;
  else {
    const rijen = Array.from({ length: dagen / 7 }, (_, i) => alle.slice(i * 7, i * 7 + 7)), hoog = Math.floor(158 / rijen.length);
    const wk = weeknummers && soort === "maand";
    blad = `<table><thead><tr>${wk ? `<th class="wk">wk</th>` : ""}${rijen[0].map((d) => `<th>${d.toLocaleDateString("nl-NL", { weekday: "long" })}</th>`).join("")}</tr></thead><tbody>${rijen.map((r) => `<tr>${wk ? `<th class="wk">${weeknummer(plus(r[0], 3))}</th>` : ""}${r.map((d) => `<td class="${soort === "maand" && d.getMonth() !== dag.getMonth() ? "ander" : ""}" style="height:${hoog}mm"><span class="nr">${soort === "week" ? kort(d) : d.getDate()}</span>${opDag(d)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }
  return { titel, html: `<h1>${esc(titel)}</h1>${blad}${uitleg}`, stijl: STIJL + (lijst ? "" : LIGGEND) };
}
