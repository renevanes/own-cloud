/** De agenda als lijst: wat er de komende twee weken aankomt, per dag onder elkaar. Dagen zonder iets staan er niet bij. */
export const DAGEN = 14;

/** Het weeknummer (ISO, zoals op Nederlandse kalenders) van de week met deze dag. Een week hoort bij het jaar van zijn donderdag. */
export function weeknummer(datum) {
  const d = new Date(Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}
/** Het nummer van de week waarin deze dag op je scherm staat; `week` = 1 als die op maandag begint, 0 bij zondag. Dan hoort de zondag bij de week erna. */
export const weekVan = (d, week) => weeknummer(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() - week + 7) % 7 + 3));

/**
 * `afspraak(e)` en `taak(t)` tekenen één regel, net als onder de maand. Een afspraak van meer dagen staat op elke dag, met een eigen kopje.
 * `week` = 1 of 0 (de week begint op maandag of zondag): dan staat het weeknummer bij de eerste dag van elke week. null = geen weeknummers.
 */
export function lijstHtml({ start, events, bounds, tasks, dag, afspraak, taak, week = null }) {
  let vorige = null;
  const uit = [], vandaag = new Date(); vandaag.setHours(0, 0, 0, 0);
  for (let i = 0; i < DAGEN; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i); const eind = new Date(d); eind.setDate(d.getDate() + 1);
    const hier = events.filter((e) => bounds(e)[0] < eind.getTime() && bounds(e)[1] > d.getTime()), doen = tasks.filter((t) => t.datum === dag(d));
    if (!hier.length && !doen.length) continue;
    const over = Math.round((d - vandaag) / 864e5), naam = d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
    const nr = week === null ? null : weekVan(d, week), kop = over === 0 ? `Vandaag, ${naam}` : over === 1 ? `Morgen, ${naam}` : naam;
    const erbij = nr === vorige ? "" : `<small class="week-vlag">Week ${nr}</small>`; vorige = nr;
    uit.push(`<h3 class="dag"><span>${kop}</span>${erbij}</h3>${hier.map(afspraak).join("")}${doen.map(taak).join("")}`);
  }
  return uit.join("") || `<p class="muted">Niets gepland in deze twee weken.</p>`;
}
