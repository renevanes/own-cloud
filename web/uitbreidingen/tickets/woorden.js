/** Wat er in Tickets staat, in gewone woorden. Eén plek, zodat elk scherm hetzelfde zegt. */
export const SOORT = { storing: "Storing", vraag: "Vraag", probleem: "Probleem", wijziging: "Wijziging" };
export const UITLEG = { storing: "Iets doet het niet", vraag: "Iemand heeft iets nodig", probleem: "De oorzaak achter meer storingen", wijziging: "Iets veranderen, met een plan" };
export const TEKEN = { storing: "let-op", vraag: "vraag", probleem: "zoek", wijziging: "gereedschap" };
export const VOORRANG = { 1: "Direct", 2: "Hoog", 3: "Gewoon", 4: "Laag" };
export const HAAST = { 1: "Ik kan niet verder", 2: "Het lukt met moeite", 3: "Het kan wachten" };
export const GEVOLG = { 3: "Alleen ik", 2: "Een paar mensen", 1: "Iedereen" };
export const RISICO = { 1: "Klein", 2: "Gemiddeld", 3: "Groot" };
/** Hoe het ervoor staat, gezien door wie het meldde en door wie het oplost. */
export const STAND = { nieuw: "Nieuw", bezig: "In behandeling", wacht: "Wacht op de melder", extern: "Wacht op een ander", opgelost: "Opgelost", dicht: "Dicht" };
export const VOORMIJ = { nieuw: "Nog niet opgepakt", bezig: "Ze zijn ermee bezig", wacht: "Wacht op jouw antwoord", extern: "Wacht op een ander", opgelost: "Opgelost", dicht: "Dicht" };
export const DUUR = { "15m": "15 minuten", "30m": "30 minuten", "1u": "1 uur", "2u": "2 uur", "4u": "4 uur", "1d": "1 werkdag", "2d": "2 werkdagen", "3d": "3 werkdagen", "5d": "5 werkdagen", "10d": "10 werkdagen", "20d": "20 werkdagen" };
/** Dezelfde tijden, kort genoeg voor in een smalle kolom. */
export const KORT = { "15m": "15 min", "30m": "30 min", "1u": "1 uur", "2u": "2 uur", "4u": "4 uur", "1d": "1 dag", "2d": "2 dagen", "3d": "3 dagen", "5d": "5 dagen", "10d": "10 dagen", "20d": "20 dagen" };
export const DAGEN = ["Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag", "Zaterdag", "Zondag"];

export const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
/** Werkminuten: "3 uur" of "2 werkdagen" (van acht uur). */
export function werktijd(min) {
  if (min < 60) return min === 1 ? "1 minuut" : `${min} minuten`; const uur = Math.round(min / 60); if (uur < 16) return `${uur} uur`; return `${Math.round(uur / 8)} werkdagen`;
}
/** Hoe lang iets nog heeft, kort genoeg voor in een lijst. */
export function nog(ms, nu = Date.now()) {
  const m = Math.round(Math.abs(ms - nu) / 6e4), over = ms < nu, [n, wat] = m < 60 ? [Math.max(1, m), "m"] : m < 2880 ? [Math.round(m / 60), "u"] : [Math.round(m / 1440), "d"];
  if (wat === "m") return over ? `${n} min te laat` : `Nog ${n} min`; if (wat === "u") return over ? `${n} uur te laat` : `Nog ${n} uur`; return over ? `${n} dagen te laat` : `Nog ${n} dagen`;
}

/** Een stap in het verloop als zin. `wie` is al veilig voor op het scherm, net als de namen erin. */
export function stapZin(wie, { veld, van, naar, reden, zelf, heropend, wie: aan = [] }, esc) {
  const v = esc(String(van ?? "")), n = esc(String(naar ?? ""));
  if (veld === "stand") {
    if (zelf) return `${wie} heeft het niet meer nodig`; if (heropend) return `${wie} zet het weer open`; if (naar === "dicht" && van === "opgelost") return "Vanzelf gesloten"; if (naar === "opgelost") return `${wie} heeft het opgelost`; if (van === "opgelost" || van === "dicht") return `${wie} zet het weer open`;
    return { nieuw: `${wie} legt het weer open voor iedereen`, bezig: `${wie} gaat verder`, wacht: `${wie} wacht op de melder`, extern: `${wie} wacht op een ander`, dicht: `${wie} sluit het` }[naar] ?? "";
  }
  if (veld === "wie") return naar === null ? `${wie} geeft het terug aan het loket` : naar && n === wie ? `${wie} pakt het op` : `${wie} geeft het aan ${n}`;
  if (veld === "oproep") return naar === null ? "Oproep aan iedereen achter het loket" : `Oproep van de storingsdienst aan ${n}`;
  if (veld === "loket") return `${wie} zet het bij loket ${n}`;
  if (veld === "voorrang") return { 1: `${wie} zet de voorrang op direct`, 2: `${wie} zet de voorrang op hoog`, 3: `${wie} zet de voorrang op gewoon`, 4: `${wie} zet de voorrang op laag` }[naar];
  if (veld === "soort") return { storing: `${wie} maakt er een storing van`, vraag: `${wie} maakt er een vraag van`, probleem: `${wie} maakt er een probleem van`, wijziging: `${wie} maakt er een wijziging van` }[naar];
  if (veld === "titel") return `${wie} verandert de titel`;
  if (veld === "hoort_bij") return naar === null ? `${wie} haalt het los van ticket ${v}` : `${wie} zet het onder ticket ${n}`;
  if (veld === "plan_van") return naar === null ? `${wie} haalt het moment weg` : `${wie} plant het op ${dag(Number(naar))}`;
  if (veld === "akkoord") {
    if (naar === "gevraagd") return `Akkoord gevraagd aan ${esc(aan.join(" of "))}`; if (naar === "goed") return reden ? `${wie} geeft akkoord: ${esc(reden)}` : `${wie} geeft akkoord`;
    return naar === "nee" ? `${wie} vindt het niet goed: ${esc(reden ?? "")}` : `${wie} trekt de vraag om akkoord in`;
  }
  return "";
}
