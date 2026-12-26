/**
 * Snel toevoegen: een gewone zin wordt een afspraak of een taak. "Morgen 15 uur tandarts" is een afspraak, "vrijdag vuilnis
 * buiten" een taak. Dit bestand rekent alleen: geen scherm en geen netwerk (getest in test/snel.test.ts).
 *
 * Wat niet met zekerheid een datum of tijd is, blijft gewoon in de titel staan. Het scherm laat altijd eerst zien wat ervan
 * gemaakt wordt, dus bij twijfel ("3 uur") mag hier de waarschijnlijkste keuze staan (15.00).
 */
// taal: niet vertalen (een zin lezen gaat per taal anders)
import { leesEngels } from "./snel-en.js";

const pad = (n) => String(n).padStart(2, "0");
const dagVan = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MAANDEN = ["jan(?:uari)?", "feb(?:ruari)?", "mrt|maart", "apr(?:il)?", "mei", "juni?", "juli?", "aug(?:ustus)?", "sept?(?:ember)?", "okt(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
const DAGEN = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];
const GETAL = { een: 1, "één": 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9, tien: 10, elf: 11, twaalf: 12, kwart: 15, twintig: 20 };
const getal = (s) => GETAL[s.toLowerCase()] ?? Number(s);

const WOORDUUR = "een|één|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf";
const DAG = DAGEN.join("|"), DEEL = "ochtend|middag|avond|nacht";
// Een tijd met cijfers (15:00, 15.30, 15u30, 15 uur, 15), en dezelfde waaraan je ziet dat het een tijd is.
const TIJD = "\\d{1,2}(?:[:.]\\d{2}|u\\d{2})?(?:\\s*(?:uur|u))?", ZEKER = "\\d{1,2}(?:(?:[:.]\\d{2}|u\\d{2})(?:\\s*(?:uur|u))?|\\s*(?:uur|u))";
/** Alleen hele woorden; ook naast letters met een accent. */
const zoek = (bron) => new RegExp(`(?<![\\p{L}\\p{N}€.:/-])(?:${bron})(?![\\p{L}\\p{N}]|[.:/-]\\d|\\s*(?:€|euro))`, "iu");

/** "15u30" → { u, m, open }. open = kan ook twaalf uur later zijn (3 uur is meestal 's middags; 03:00 niet). */
function leesTijd(s) {
  const [, uu, mm] = /^(\d{1,2})(?:[:.u](\d{2}))?/i.exec(s), u = Number(uu), m = Number(mm ?? 0);
  return u > 24 || m > 59 || (u === 24 && m) ? null : { u, m, open: u >= 1 && u <= 11 && !uu.startsWith("0") };
}
function opDagdeel({ u, m, open }, deel) {
  if (deel === "avond") return (u < 12 ? u + 12 : u === 12 ? 24 : u) * 60 + m;
  if (deel === "nacht") return (u === 12 ? 24 : u) * 60 + m;
  if (deel === "middag") return (u < 7 ? u + 12 : u) * 60 + m;
  return (open && u < 7 && deel !== "ochtend" ? u + 12 : u) * 60 + m;
}
const DEELTIJD = { ochtend: 9 * 60, middag: 13 * 60, avond: 19 * 60, nacht: null };

/**
 * Geeft { soort: "afspraak" | "taak", titel, datum, start, eind, herhaal, herinnering }. start en eind zijn momenten (ms) of null;
 * zonder tijd is een afspraak een hele dag. herhaal is "", "dag", "werkdag", "week", "maand" of "jaar".
 */
export function lees(invoer, nu = new Date()) {
  let rest = ` ${String(invoer).normalize("NFC").replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim()} `;
  const dag = (plus) => new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() + plus);
  let datum = null, deel = null, tijd = null, eind = null, duur = null, moment = null, herhaal = "", soort = null, herinner = false, weekdag = null;
  /** Haalt een herkend stuk uit de zin. Geeft `doe` false terug, dan was het toch iets anders en blijft het staan. */
  const pak = (bron, doe) => {
    const m = zoek(bron).exec(rest);
    if (!m || doe(...m.slice(1)) === false) return false;
    rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`; return true;
  };
  const eerstvolgende = (n, vandaagMag = false) => { const plus = (n - nu.getDay() + 7) % 7; return dag(plus || (vandaagMag ? 0 : 7)); };

  rest = rest.replace(/^ (taak|afspraak)\s*: */i, (_, s) => { soort = s.toLowerCase(); return " "; });
  rest = rest.replace(/^ herinner (?:me|mij)(?: er ?aan)?(?= )/i, () => { herinner = true; return " "; });

  // Herhalen
  pak(`(?:elke|elk|iedere|ieder)\\s+(?:(werkdag|dag|week|maand|jaar)|(${DEEL})|(${DAG})(${DEEL})?)`, (eenheid, d1, wd, d2) => {
    herhaal = eenheid?.toLowerCase() ?? (wd ? "week" : "dag"); deel = (d1 ?? d2)?.toLowerCase() ?? null;
    if (wd) weekdag = DAGEN.indexOf(wd.toLowerCase());
  }) || pak("(dagelijks|wekelijks|maandelijks|jaarlijks)", (w) => { herhaal = { dagelijks: "dag", wekelijks: "week", maandelijks: "maand", jaarlijks: "jaar" }[w.toLowerCase()]; });

  // Dagdeel: "'s avonds", "in de middag"
  pak(`'s\\s?(morgen|ochtend|middag|avond|nacht)s`, (d) => { deel = d.toLowerCase().replace("morgen", "ochtend"); }) || pak(`in de (${DEEL})`, (d) => { deel = d.toLowerCase(); });

  // Een datum voluit: "vrijdag 25 december (2026)", "25-12", "2026-12-25"
  const echt = (j, m, d) => { const x = new Date(j, m - 1, d); return x.getMonth() === m - 1 && x.getDate() === d ? x : null; };
  const zet = (d, m, j) => {
    let x = echt(j ? (j < 100 ? 2000 + j : j) : nu.getFullYear(), m, d);
    if (!j && (!x || x < dag(0))) x = echt(nu.getFullYear() + 1, m, d);
    if (!x) return false;
    datum = x;
  };
  const VZ = "(?:(?:op|voor|vóór|uiterlijk)\\s+)?", VOOR = `${VZ}(?:(?:${DAG}|ma|di|wo|do|vr|za|zo)\\s+)?`;
  pak(`${VOOR}(\\d{4})-(\\d{1,2})-(\\d{1,2})`, (j, m, d) => zet(Number(d), Number(m), Number(j)))
    || pak(`${VOOR}(\\d{1,2})\\s+(?:${MAANDEN.map((m) => `(${m})`).join("|")})\\.?(?:\\s+(20\\d{2}))?`, (d, ...r) => zet(Number(d), r.slice(0, 12).findIndex(Boolean) + 1, r[12] && Number(r[12])))
    || pak(`${VOOR}(\\d{1,2})[-/](\\d{1,2})(?:[-/](20\\d{2}|\\d{2}))?(?!\\s*(?:uur|u)(?!\\p{L}))`, (d, m, j) => zet(Number(d), Number(m), j && Number(j)));

  // Een dag in woorden
  if (!datum) {
    pak(`over\\s+(\\d{1,3}|${WOORDUUR}|een half|anderhalf)\\s*(minuten|minuut|min|kwartier|uur|dagen|dag|weken|week|maanden|maand)`, (n, eenheid) => {
      const a = /half$/i.test(n) ? (/^een/i.test(n) ? 0.5 : 1.5) : getal(n), e = eenheid.toLowerCase();
      if (/^min/.test(e)) moment = a * 6e4; else if (e === "kwartier") moment = a * 9e5; else if (e === "uur") moment = a * 36e5;
      else if (a % 1) return false;
      else if (e.startsWith("dag")) datum = dag(a); else if (e.startsWith("we")) datum = dag(a * 7);
      else { const l = new Date(nu.getFullYear(), nu.getMonth() + a + 1, 0).getDate(); datum = new Date(nu.getFullYear(), nu.getMonth() + a, Math.min(nu.getDate(), l)); }
    })
    || pak(`(?:op\\s+)?(?:volgende week\\s+(?:op\\s+)?(${DAG})(${DEEL})?|(${DAG})(${DEEL})?\\s+volgende week)`, (a, d1, b, d2) => {
      datum = dag(7 - ((nu.getDay() + 6) % 7) + (DAGEN.indexOf((a ?? b).toLowerCase()) + 6) % 7); deel ??= (d1 ?? d2)?.toLowerCase() ?? null;
    })
    || pak(`${VZ}(?:(?:volgende|komende|aanstaande|aankomende|deze)\\s+)?(${DAG})(${DEEL})?(\\s+over een week)?`, (wd, d, week) => {
      weekdag = DAGEN.indexOf(wd.toLowerCase()); deel ??= d?.toLowerCase() ?? null;
      if (week) { const x = eerstvolgende(weekdag); datum = new Date(x.getFullYear(), x.getMonth(), x.getDate() + 7); }
    })
    || pak("volgende week", () => { datum = dag(7); })
    || pak(`${VZ}overmorgen`, () => { datum = dag(2); })
    || pak(`${VZ}(?:morgen\\s?(vroeg|${DEEL})|morgen)`, (d) => { datum = dag(1); if (d) deel = /vroeg/i.test(d) ? "ochtend" : d.toLowerCase(); })
    || pak("vandaag", () => { datum = dag(0); })
    || pak("van(ochtend|morgen|middag|avond|nacht)", (d) => { deel = d.toLowerCase().replace("morgen", "ochtend"); datum = dag(deel === "nacht" ? 1 : 0); })
    // Een afkorting alleen vlak voor een tijd: "do" en "zo" zijn ook gewone woorden.
    || pak(`(?:op\\s+)?(ma|di|wo|do|vr|za|zo)(?=\\s+(?:om\\s+\\d|${ZEKER}))`, (d) => { weekdag = ["zo", "ma", "di", "wo", "do", "vr", "za"].indexOf(d.toLowerCase()); });
  }

  // Een tijd
  pak(`(\\d{1,2}|${WOORDUUR}|een half|anderhalf)\\s*(uur|minuten) lang`, (n, e) => { duur = (/half$/i.test(n) ? (/^een/i.test(n) ? 0.5 : 1.5) : getal(n)) * (/^uur/i.test(e) ? 60 : 1); });
  const bereik = (a, b) => { a = leesTijd(a); b = leesTijd(b); if (!a || !b) return false; tijd = a; eind = b; };
  if (moment === null) {
    pak(`(?:van|tussen)\\s+(${TIJD})\\s*(?:-|–|tot|en)\\s*(${TIJD})`, bereik)
      || pak(`(?:om\\s+)?(${ZEKER})\\s*(?:-|–|tot)\\s*(${TIJD})`, bereik) || pak(`(?:om\\s+)?(${TIJD})\\s*(?:-|–|tot)\\s*(${ZEKER})`, bereik)
      || pak(`(?:om\\s+|rond\\s+)?(?:(5|10|20|vijf|tien|kwart|twintig)\\s+(voor|over)\\s+)?(half\\s+)?(\\d{1,2}|${WOORDUUR})(?:\\s*uur)?`, (min, kant, half, u) => {
        if (!min && !half) return false; // gewone uren hieronder
        u = getal(u); if (!u || u > 12) return false;
        const t = (u % 12) * 60 - (half ? 30 : 0) + (min ? getal(min) * (/voor/i.test(kant) ? -1 : 1) : 0), op = (t + 720) % 720;
        tijd = { u: Math.floor(op / 60) || 12, m: op % 60, open: op >= 60 };
      })
      || pak(`(?:(?:om|vanaf|rond)\\s+(${TIJD})|(${ZEKER}))`, (a, b) => (tijd = leesTijd(a ?? b)) !== null)
      || pak(`(?:om\\s+(${WOORDUUR})(?:\\s*uur)?|(${WOORDUUR.replace("een|één|", "")})\\s*uur)`, (a, b) => { const u = getal(a ?? b); tijd = { u, m: 0, open: u < 12 }; });
  }

  return maakPlan({ rest, datum, deel, tijd, eind, duur, moment, herhaal, soort, herinner, weekdag, echtVandaag: /vandaag|van(?:ochtend|morgen|middag|avond)/i.test(invoer) }, nu);
}

/** Zo lang duurt een afspraak als de zin er niets over zegt, in minuten (agendagedrag.js). */
let gewoonlijk = 60;
export const zetDuur = (minuten) => { gewoonlijk = minuten; };
/** Wat er in de zin stond, samengevoegd tot een dag en een moment. Voor elke taal hetzelfde (snel-en.js). */
export function maakPlan({ rest, datum, deel, tijd, eind, duur, moment, herhaal, soort, herinner, weekdag, echtVandaag }, nu) {
  const dag = (plus) => new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() + plus);
  const eerstvolgende = (n, vandaagMag = false) => { const plus = (n - nu.getDay() + 7) % 7; return dag(plus || (vandaagMag ? 0 : 7)); };
  const op = (d, min) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime();
  if (weekdag !== null && !datum) datum = eerstvolgende(weekdag, !!tijd || !!herhaal);
  let start = null, minuten = tijd && opDagdeel(tijd, deel);
  if (moment !== null) { start = Math.ceil((nu.getTime() + moment) / 6e4) * 6e4; datum = new Date(start); datum.setHours(0, 0, 0, 0); }
  else if (tijd) {
    const basis = datum ?? dag(0), isNu = basis.getTime() === dag(0).getTime();
    if (isNu && weekdag === null && op(basis, minuten) <= nu && tijd.open && !deel && minuten < 720 && op(basis, minuten + 720) > nu) minuten += 720;
    datum = basis; start = op(basis, minuten);
    if (start <= nu && isNu && (weekdag !== null || !echtVandaag)) { datum = weekdag !== null ? dag(7) : dag(1); start = op(datum, minuten); }
  } else if (herhaal && !datum) datum = dag(0);
  if (herhaal === "werkdag") while ([0, 6].includes(datum.getDay())) { datum = new Date(datum.getFullYear(), datum.getMonth(), datum.getDate() + 1); if (start !== null) start = op(datum, minuten); }

  let tot = null;
  if (start !== null) {
    let lengte = duur ?? gewoonlijk;
    if (eind) { lengte = opDagdeel(eind, deel) - minuten; if (lengte <= 0 && lengte + 720 > 0 && eind.open) lengte += 720; if (lengte <= 0) lengte += 1440; }
    tot = start + lengte * 6e4;
  }
  // "Vanavond" zonder tijd: een taak met een herinnering op een gewone tijd in dat dagdeel.
  let herinnering = start;
  if (start === null && (deel || herinner) && datum) { const m = DEELTIJD[deel ?? "ochtend"]; if (m !== null && op(datum, m) > nu) herinnering = op(datum, m); }
  soort ??= tijd && !herinner ? "afspraak" : "taak";

  let titel = rest.replace(/\s+/g, " ").replace(/\s+([,.;:!?])/g, "$1").trim().replace(/^[,;:.\s-]+|[,;:\s-]+$/g, "");
  if (herinner) titel = titel.replace(/^(?:om te|aan|om|dat ik|dat|to|about|that I|that)\s+/i, "");
  if (/^\p{Ll}(?!\p{Lu})/u.test(titel)) titel = titel[0].toUpperCase() + titel.slice(1);
  return { soort, titel, datum: datum ? dagVan(datum) : null, start, eind: tot, herhaal, herinnering: herinnering !== null && herinnering > nu.getTime() ? herinnering : null };
}

/** Van een zin een taak of afspraak; een afspraak zonder dag is er een van vandaag. */
export function planVan(zin, andere = null) {
  const p = (globalThis.document?.documentElement.lang === "en" ? leesEngels : lees)(zin), soort = andere ?? p.soort;
  return { ...p, soort, datum: p.datum ?? (soort === "afspraak" ? dagVan(new Date()) : null) };
}
