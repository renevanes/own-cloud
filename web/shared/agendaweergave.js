/** De weergaven van de agenda: welke dagen je ziet, hoe ver een pijl bladert en wat erboven staat. Zonder scherm te testen. */
export const WEERGAVEN = {
  dag: { naam: "Dag", uitleg: "Eén dag, per uur", icoon: "zon", stap: 1, vorige: "Vorige dag", volgende: "Volgende dag" },
  drie: { naam: "3 dagen", uitleg: "Drie dagen naast elkaar", icoon: "bord", stap: 3, vorige: "Vorige drie dagen", volgende: "Volgende drie dagen" },
  werkweek: { naam: "Werkweek", uitleg: "Maandag tot en met vrijdag", icoon: "bedrijf", stap: 7, vorige: "Vorige week", volgende: "Volgende week" },
  week: { naam: "Week", uitleg: "Zeven dagen naast elkaar", icoon: "tabel", stap: 7, vorige: "Vorige week", volgende: "Volgende week" },
  maand: { naam: "Maand", uitleg: "De hele maand, met de dag eronder", icoon: "agenda", vorige: "Vorige maand", volgende: "Volgende maand" },
  jaar: { naam: "Jaar", uitleg: "Twaalf maanden, met kleur waar iets staat", icoon: "overzicht", vorige: "Vorig jaar", volgende: "Volgend jaar" },
  lijst: { naam: "Lijst", uitleg: "Wat er de komende twee weken aankomt", icoon: "taken", stap: 14, vorige: "Vorige twee weken", volgende: "Volgende twee weken" },
};
/** De weergaven met uren naar beneden en dagen naast elkaar. */
export const PER_UUR = ["dag", "drie", "werkweek", "week"];

const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const zelfdeMaand = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
/** De eerste dag van de week met deze dag; `week` = 1 als hij op maandag begint, 0 bij zondag. */
export const weekBegin = (d, week) => plus(d, -((d.getDay() - week + 7) % 7));

/** Welke dagen erop staan. `selected` is de gekozen dag, `month` de maand die je bekijkt (bij maand en jaar). */
export function periodeVan(soort, { selected, month }, week) {
  if (soort === "jaar") { const start = new Date(month.getFullYear(), 0, 1); return { start, dagen: Math.round((new Date(month.getFullYear() + 1, 0, 1) - start) / 864e5) }; }
  if (soort === "maand") {
    // Geen laatste week die helemaal van de volgende maand is.
    const start = weekBegin(month, week), laatste = new Date(month.getFullYear(), month.getMonth() + 1, 0); return { start, dagen: plus(start, 35) > laatste ? 35 : 42 };
  }
  if (soort === "week") return { start: weekBegin(selected, week), dagen: 7 };
  if (soort === "werkweek") return { start: plus(weekBegin(selected, week), 1 - week), dagen: 5 };
  return { start: plus(selected, 0), dagen: soort === "dag" ? 1 : soort === "drie" ? 3 : 14 };
}
/** Eén keer op een pijl: `n` is 1 of -1. */
export function verder(soort, { selected, month }, n) {
  if (soort === "maand" || soort === "jaar") return { selected, month: new Date(month.getFullYear(), month.getMonth() + (soort === "jaar" ? 12 : 1) * n, 1) };
  return { selected: plus(selected, WEERGAVEN[soort].stap * n), month };
}
/** Naar een andere weergave: je blijft bij de dagen die je bekeek. Bladerde je naar een andere maand, dan telt die, en niet de dag die je eerder koos. */
export function wissel(van, naar, { selected, month }, nu = new Date()) {
  const inBeeld = van === "maand" ? (d) => zelfdeMaand(d, month) : van === "jaar" ? (d) => d.getFullYear() === month.getFullYear() : () => true;
  if (van === "jaar" && naar === "maand" && !inBeeld(selected)) return { selected, month };
  const dag = inBeeld(selected) ? selected : inBeeld(nu) ? nu : month;
  return { selected: dag, month: van === "maand" && naar === "jaar" ? month : new Date(dag.getFullYear(), dag.getMonth(), 1) };
}
/** Wat er boven de agenda staat. `smal` = op de telefoon, daar is weinig plek. */
export function titelVan(soort, { start, dagen, month }, smal, nu = new Date()) {
  const jaar = (d) => (d.getFullYear() === nu.getFullYear() ? {} : { year: "numeric" }), kort = (d) => d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
  if (soort === "jaar") return String(month.getFullYear());
  if (soort === "maand") return month.toLocaleDateString("nl-NL", { month: "long", ...(smal ? jaar(month) : { year: "numeric" }) });
  if (soort === "dag") return start.toLocaleDateString("nl-NL", smal ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "long", day: "numeric", month: "long", ...jaar(start) });
  const eind = plus(start, dagen - 1); return zelfdeMaand(start, eind) ? `${start.getDate()} – ${kort(eind)}` : `${kort(start)} – ${kort(eind)}`;
}
