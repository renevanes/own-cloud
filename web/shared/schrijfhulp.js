/**
 * Wat een taalmodel schrijft, nakijken voordat het op het scherm komt. Een klein model verzint soms een tijd of zet er toch een groet onder.
 * Alleen rekenen: geen scherm, geen netwerk (test/schrijfhulp.test.ts). De server gebruikt AANHEF en GROET ook (src/assistent/voorstel.ts).
 */
// taal: niet vertalen (dit herkent tekst, het toont niets)
export const AANHEF = /^(?:hoi|hallo|hey|hé|beste|geachte|dag|lieve|goede(?:morgen|middag|navond)|goeiemorgen|hi|hello|dear|good (?:morning|afternoon|evening))(?:\s+\p{L}[\p{L}'’.-]*){0,4}\s*[,!]?(?<!\.)$/iu;
export const GROET = /^(?:(?:(?:met )?(?:vriendelijke|hartelijke|lieve|warme) groet(?:en|jes)?|met (?:de )?groet(?:en|jes)?|groet(?:en|jes)?|mvg|m\.v\.g\.?|(?:kind|best|warm) regards|regards|best wishes|yours (?:sincerely|truly))(?!\p{L}).{0,40}|(?:liefs|best|cheers|sincerely)[,!.]?(?:\s+\p{Lu}[\p{L}'’.-]*){0,3})$/iu;

/** Alleen de tekst zelf: zonder onderwerp, aanhef, groet en naam, want die zet de app er zelf omheen. */
export function kern(tekst) {
  let r = String(tekst ?? "").replace(/\r/g, "").trim().replace(/^["“”']+|["“”']+$/g, "").split("\n").map((x) => x.trim());
  while (r.length && (!r[0] || /^(?:onderwerp|subject|antwoord|reply)\s*:/i.test(r[0]) || AANHEF.test(r[0]))) r.shift();
  // "Hoi Anna, dinsdag is goed." staat op één regel.
  if (r[0]) { const m = /^(?:hoi|hallo|beste|dag|geachte|lieve|hi|hello|dear)(?!\p{L})[^,.!?]{0,40}[,!]\s+(?=\S)/iu.exec(r[0]); if (m) { const rest = r[0].slice(m[0].length); r[0] = rest[0].toUpperCase() + rest.slice(1); } }
  const slot = r.findIndex((x, i) => i > 0 && GROET.test(x)); if (slot > 0) r = r.slice(0, slot);
  return r.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const GETAL = { twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9, tien: 10, elf: 11, twaalf: 12, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const WOORD = new RegExp(`(?<!\\p{L})(?:${Object.keys(GETAL).join("|")}|(?:maan|dins|woens|donder|vrij|zater|zon)dag|overmorgen|morgen|gisteren|(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|yesterday|januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|january|february|march|june|july|august|october)(?=ochtend|middag|avond|(?!\\p{L}))`, "giu");
const ADRES = /https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.]+/gi;
/** Elk gegeven dat vast moet kloppen: getallen en tijden, dagen en maanden, adressen. Als [zoals het er staat, om mee te vergelijken]. */
function gegevens(tekst) {
  const t = String(tekst ?? ""), uit = [...t.matchAll(ADRES)].map((m) => [m[0], m[0].toLowerCase().replace(/[.,;)]+$/, "")]), rest = t.replace(ADRES, " ");
  // "09:30" is ook "9.30" en "9:30"; "14:00" ook "14 uur".
  for (const m of rest.matchAll(/\d+(?:[.:,]\d+)*/g)) uit.push([m[0], ...delen(m[0])]);
  for (const m of rest.matchAll(WOORD)) { const w = m[0].toLowerCase(); uit.push([m[0], String(GETAL[w] ?? w)]); }
  return uit;
}
const delen = (getal) => [getal.split(/[.:,]/).map((x) => String(Number(x))).join(":").replace(/(?::0)+$/, "")];

/**
 * Wat er in `tekst` staat en niet in `bron`: een dag, tijd, bedrag, aantal of adres dat het model zelf bedacht. `bron` is alles wat hij te
 * lezen kreeg, met wat je er zelf bij schreef.
 */
export function vreemd(tekst, bron) {
  const kent = new Set(gegevens(bron).flatMap(([, ...k]) => k)), uit = [];
  for (const [staat, ...k] of gegevens(tekst)) if (!k.some((x) => kent.has(x)) && !uit.includes(staat)) uit.push(staat);
  return uit;
}

/** Het ochtendoverzicht in gewone zinnen, of "" als het niet te vertrouwen is: dan toont de app de feiten zelf. */
export function overzicht(tekst, bron) {
  const t = String(tekst ?? "").replace(/\*\*|^#+ +/gm, "").replace(/^[-*•]\s+/gm, "").replace(/\s+/g, " ").trim().replace(/^["“”]+|["“”]+$/g, "");
  const goed = t.length >= 20 && t.length <= 460 && /[.!?]$/.test(t) && !/\[|\]|\{|\}|</.test(t) && !vreemd(t.replace(/^goede?(?:ie)?morgen/i, ""), bron).length;
  return goed ? t : "";
}
/** Wat jij nog moet invullen voordat het weg kan. */
export const INVULLEN = /\[(?:invullen|fill in)[^\]\n]{0,60}\]/i;
