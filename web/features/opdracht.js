import { planVan } from "./snel.js";

const PLEK = /\s*\b(?:in|op|aan|bij|naar)\s+(?:de|mijn|m'n|het)\s+(agenda|kalender|taken|takenlijst|to-?do(?:-?lijst)?|lijstje|lijst|notities)\b/i;
/**
 * Is dit een opdracht ("zet morgen 15 uur tandarts in mijn agenda") in plaats van een vraag? Dat herkennen we zelf, zonder het
 * taalmodel: zo weet je zeker wat er gebeurt, en het gebeurt pas na een tik. Geeft { soort: "notitie", tekst }, een plan
 * (snel.js) of null als het een gewone vraag is.
 */
export function opdracht(invoer) {
  const kan = /^(?:kun|kan|wil|zou) (?:je|jij) /i.test(invoer.trim());
  const zin = invoer.trim().replace(/\s+/g, " ").replace(/^(?:kun|kan|wil|zou) (?:je|jij) (.*?)\??$/i, "$1").replace(/[.!?]$/, "")
    .replace(/^(?!(?:zet|voeg|plan|noteer|maak|hoe)\b)(.+) (?:zetten|toevoegen)$/i, kan ? "zet $1" : "$&");
  let m = /^(?:noteer|onthoud|schrijf op)(?: dat)?\s*:?\s+(.+)/i.exec(zin);
  if (m) return { soort: "notitie", tekst: m[1][0].toUpperCase() + m[1].slice(1) };
  let rest = null, soort = null;
  if ((m = /^maak (?:een )?(?:nieuwe )?(afspraak|taak)\s*:?\s+(?:(?:voor|om te|om|van|met)\s+)?(.+)/i.exec(zin))) { soort = m[1].toLowerCase(); rest = m[2]; }
  else if (/^herinner (?:me|mij)\b/i.test(zin)) rest = zin;
  else if ((m = /^(?:zet|plan|voeg)\s+(.+)/i.exec(zin))) {
    const plek = PLEK.exec(` ${m[1]}`);
    // "Zet dit om naar het Engels" is een vraag; alleen met een plek erbij, of met "plan", is het een opdracht.
    if (!plek && !/^plan\b/i.test(zin)) return null;
    rest = ` ${m[1]}`.replace(PLEK, " ").replace(/\s+(?:toe|erbij|in)\s*$/i, "");
    if (/notitie/i.test(plek?.[1] ?? "")) return { soort: "notitie", tekst: rest.trim() };
    if (plek) soort = /agenda|kalender/i.test(plek[1]) ? "afspraak" : "taak";
  }
  if (rest === null) return null;
  const p = planVan(rest.trim(), soort);
  return p.titel ? p : null;
}
