/**
 * Wie elke keuze over bijwerken en onderhoud maakte, wanneer en waarom (src/onderhoud/herkomst.ts). Staat een keuze op de standaard, dan
 * staat er waarom dat de standaard is. Gebruikt door Wanneer bijwerken (bijwerktijd.js) en Wat je cloud zelf doet (vanzelf.js).
 */
const DAGEN = ["ma", "di", "wo", "do", "vr", "za", "zo"];
const moment = (t) => new Date(t).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
/** Een aantal minuten in gewone taal. */
export function duur(min) {
  if (min < 60) return min === 1 ? "1 minuut" : `${min} minuten`;
  if (min < 1440) return min === 60 ? "1 uur" : `${Math.round(min / 60)} uur`;
  return min === 1440 ? "1 dag" : min === 10080 ? "1 week" : `${Math.round(min / 1440)} dagen`;
}
const dagen = (n) => (n === 1 ? "1 dag" : `${n} dagen`);
const minuten = (x) => duur(Number(x));
function tijd(x) {
  const [d, u] = x.split(" "), [van, tot] = u.split("-"), altijd = tot - van >= 24, wie = d.length === 7 ? "Elke dag" : `Op ${[...d].map((i) => DAGEN[i - 1]).join(", ")}`;
  return altijd ? (d.length === 7 ? "Meteen, dag en nacht" : wie) : `${wie}, van ${van}:00 tot ${tot}:00`;
}
const WIJZE = { stil: "Vanzelf", bericht: "Vanzelf, met bericht", vraag: "Eerst vragen" };
const handeling = (x) => { const [w, na] = x.split(" "); return na > 0 ? `Eerst vragen, na ${na} uur toch doen` : WIJZE[w]; };

/** Per keuze: hoe hij heet, hoe een waarde eruitziet, en waarom de standaard zo is. */
const KEUZES = {
  "update.tijd": ["Wanneer", tijd, "Zo zijn fouten het snelst hersteld."],
  "update.wacht": ["Eerst aankijken", (x) => (Number(x) ? dagen(Number(x)) : "Niet"), "Elke versie is al getest voordat hij uitkomt."],
  "update.dringend": ["Dringende herstelversies meteen", (x) => (x === "true" ? "Ja" : "Nee"), "Een lek moet zo snel mogelijk dicht."],
  "update.extra": ["Extra server", (x) => ({ zelfde: "In hetzelfde datacenter", ander: "Bij een andere cloud" })[x] ?? "Geen", "Een extra server kost geld. Dat kies je zelf."],
  "update.extraElke": ["Extra server hooguit", (x) => `Eens per ${dagen(Number(x))}`, "Een nieuwe server heeft een certificaat nodig, en daarvan zijn er maar een paar per week."],
  "update.proef": ["Eerst proefdraaien", (x) => (Number(x) ? minuten(x) : "Niet"), "Zonder proefdraaien is een update sneller klaar."],
  "update.rust": ["Wachten na elke server", minuten, "Lang genoeg om te zien of alles weer meedoet."],
  "update.alleen": ["Wachten op een stille server", minuten, "Daarna gaat de update zonder hem verder. Misschien lost de nieuwe versie het op."],
  "update.pauze": ["Pauze", (x) => (Number(x) ? `Tot ${moment(Number(x))}` : "Geen"), ""],
  "update.keer": ["Eigen moment", (x) => (Number(x) ? moment(Number(x)) : "Geen"), ""],
  "onderhoud.stand": ["Hoeveel je cloud zelf doet", (x) => ({ regel: "Regel het voor mij", ingrepen: "Vraag bij ingrepen", alles: "Vraag alles" })[x] ?? x, "Dit past bij je profiel."],
  "onderhoud.bijwerken": ["Bijwerken", handeling, "Volgt uit je keuze bovenaan."],
  "onderhoud.herstarten": ["Opnieuw starten", handeling, "Volgt uit je keuze bovenaan."],
  "onderhoud.schoonmaken": ["Schone schijf", handeling, "Volgt uit je keuze bovenaan."],
  "onderhoud.vervangen": ["Vervangen", handeling, "Volgt uit je keuze bovenaan."],
  "grens.meld": ["Bericht na", minuten, "Een korte hapering lost zich vaak vanzelf op."],
  "grens.herstart": ["Opnieuw starten na", minuten, "Bij het bijwerken is een server soms ook een paar minuten weg."],
  "grens.keren": ["Opnieuw starten hooguit", (x) => (Number(x) === 1 ? "1 keer per dag" : `${x} keer per dag`), "Helpt drie keer niet, dan is er iets anders mis."],
  "grens.vervang": ["Vervangen na", minuten, "Een nieuwe server kost geld en werk; de meeste storingen zijn eerder voorbij."],
};

/** Wie dit koos, in één zin. `anders`: het wijkt af van de standaard. */
export function wie(h, sleutel, anders) {
  const van = h?.wie?.[sleutel];
  if (van) return `${van.door === "claude" ? "Door Claude ingesteld" : "Door jou gekozen"} op ${moment(van.at)}.`;
  return anders ? "Al eerder zo ingesteld." : `Standaard. ${KEUZES[sleutel]?.[2] ?? ""}`;
}

/** De lijst met keuzes en wie ze maakte, met daaronder wat er het laatst veranderde. `nu` en `standaard`: per keuze de waarde. */
export function lijst(esc, h, nu, standaard) {
  const rij = (k) => { const x = String(nu[k]), van = h?.wie?.[k]; return `<li data-keuze="${k}"><b>${KEUZES[k][0]}: ${esc(KEUZES[k][1](x))}</b><small>${esc(wie(h, k, x !== String(standaard[k])))}${van?.reden ? ` ${esc(van.reden)}` : ""}</small></li>`; };
  const laatst = (h?.laatst ?? []).filter((w) => w.wat in nu && KEUZES[w.wat]).slice(0, 5);
  return `<ul class="keuze-lijst">${Object.keys(nu).filter((k) => KEUZES[k]).map(rij).join("")}</ul>${laatst.length ? `<h4>Laatst veranderd</h4><ul class="keuze-lijst">${laatst.map((w) =>
    `<li><b>${KEUZES[w.wat][0]}</b><small>${esc(moment(w.at))}, ${w.door === "claude" ? "door Claude" : "door jou"}. Was: ${esc(KEUZES[w.wat][1](w.was))}. Nu: ${esc(KEUZES[w.wat][1](w.nu))}.${w.reden ? ` ${esc(w.reden)}` : ""}</small></li>`).join("")}</ul>` : ""}`;
}
