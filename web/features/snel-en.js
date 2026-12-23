// taal: niet vertalen (een zin lezen gaat per taal anders)
/** Snel toevoegen in het Engels: "Tomorrow 3 pm dentist", "every Monday bins". Geeft hetzelfde als lees() in snel.js. */
import { maakPlan } from "./snel.js";

const MONTHS = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?", "sept?(?:ember)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const SHORT = ["sun", "mon", "tues?", "wed", "thu(?:rs?)?", "fri", "sat"];
const NUMBER = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, quarter: 15, twenty: 20 };
const number = (s) => NUMBER[s.toLowerCase()] ?? Number(s);
const WORD = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";
const DAY = DAYS.join("|"), PART = "morning|afternoon|evening|night";
const PARTS = { morning: "ochtend", afternoon: "middag", evening: "avond", night: "nacht" };
const AMPM = "\\s*(?:a\\.?m\\.?|p\\.?m\\.?)";
// Een tijd met cijfers, en dezelfde waaraan je ziet dat het een tijd is (3 pm, 15:00, 3 o'clock).
const TIME = `\\d{1,2}(?:[:.]\\d{2})?(?:${AMPM}|\\s*o'clock)?`, SURE = `\\d{1,2}(?:(?:[:.]\\d{2})(?:${AMPM})?|${AMPM}|\\s*o'clock)`;
const find = (bron) => new RegExp(`(?<![\\p{L}\\p{N}€£$.:/-])(?:${bron})(?![\\p{L}\\p{N}]|[:/-]\\d|\\.\\d)`, "iu");

function readTime(s) {
  const [, uu, mm] = /^(\d{1,2})(?:[:.](\d{2}))?/.exec(s), half = /([ap])\.?m/i.exec(s)?.[1].toLowerCase(), m = Number(mm ?? 0);
  let u = Number(uu);
  if (u > 24 || m > 59 || (u === 24 && m) || (half && (u < 1 || u > 12))) return null;
  if (half) u = (u % 12) + (half === "p" ? 12 : 0);
  return { u, m, open: !half && u >= 1 && u <= 11 && !uu.startsWith("0"), vast: !!half };
}

export function leesEngels(invoer, nu = new Date()) {
  let rest = ` ${String(invoer).normalize("NFC").replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim()} `;
  const day = (plus) => new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() + plus);
  let datum = null, deel = null, tijd = null, eind = null, duur = null, moment = null, herhaal = "", soort = null, herinner = false, weekdag = null;
  const take = (bron, doe) => {
    const m = find(bron).exec(rest);
    if (!m || doe(...m.slice(1)) === false) return false;
    rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`; return true;
  };
  const part = (d) => PARTS[d.toLowerCase()];

  rest = rest.replace(/^ (task|appointment)\s*: */i, (_, s) => { soort = /^t/i.test(s) ? "taak" : "afspraak"; return " "; });
  rest = rest.replace(/^ remind me(?= )/i, () => { herinner = true; return " "; });

  take(`(?:every|each)\\s+(?:(weekday|workday|day|week|month|year)|(${PART})|(?:(${DAY})(?:\\s+(${PART}))?))`, (unit, p1, wd, p2) => {
    herhaal = unit ? { weekday: "werkdag", workday: "werkdag", day: "dag", week: "week", month: "maand", year: "jaar" }[unit.toLowerCase()] : wd ? "week" : "dag";
    if (p1 ?? p2) deel = part(p1 ?? p2);
    if (wd) weekdag = DAYS.indexOf(wd.toLowerCase());
  }) || take("(daily|weekly|monthly|yearly)", (w) => { herhaal = { daily: "dag", weekly: "week", monthly: "maand", yearly: "jaar" }[w.toLowerCase()]; });
  take("in the (morning|afternoon|evening)|at (night)", (a, b) => { deel = part(a ?? b); });

  const real = (j, m, d) => { const x = new Date(j, m - 1, d); return x.getMonth() === m - 1 && x.getDate() === d ? x : null; };
  const set = (d, m, j) => {
    let x = real(j ? (j < 100 ? 2000 + j : j) : nu.getFullYear(), m, d);
    if (!j && (!x || x < day(0))) x = real(nu.getFullYear() + 1, m, d);
    if (!x) return false;
    datum = x;
  };
  const PRE = `(?:(?:on|by|before)\\s+)?`, FRONT = `${PRE}(?:(?:${DAY}|${SHORT.join("|")}),?\\s+)?`, MONTH = MONTHS.map((m) => `(${m})`).join("|"), index = (r) => r.slice(0, 12).findIndex(Boolean) + 1;
  take(`${FRONT}(\\d{4})-(\\d{1,2})-(\\d{1,2})`, (j, m, d) => set(Number(d), Number(m), Number(j)))
    || take(`${FRONT}(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH})\\.?(?:,?\\s+(20\\d{2}))?`, (d, ...r) => set(Number(d), index(r), r[12] && Number(r[12])))
    || take(`${FRONT}(?:${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?`, (...r) => set(Number(r[12]), index(r), r[13] && Number(r[13])))
    // Dag eerst, zoals in Europa; kan dat niet, dan is het de Amerikaanse volgorde.
    || take(`${FRONT}(\\d{1,2})/(\\d{1,2})(?:/(20\\d{2}|\\d{2}))?`, (a, b, j) => set(...(Number(b) > 12 ? [Number(b), Number(a)] : [Number(a), Number(b)]), j && Number(j)));

  if (!datum) {
    take(`in\\s+(\\d{1,3}|an?|${WORD}|half an)\\s*(minutes?|min|hours?|days?|weeks?|months?)`, (n, unit) => {
      const a = /^half/i.test(n) ? 0.5 : number(n), e = unit.toLowerCase();
      if (e.startsWith("min")) moment = a * 6e4; else if (e.startsWith("hour")) moment = a * 36e5;
      else if (a % 1) return false;
      else if (e.startsWith("day")) datum = day(a); else if (e.startsWith("week")) datum = day(a * 7);
      else { const l = new Date(nu.getFullYear(), nu.getMonth() + a + 1, 0).getDate(); datum = new Date(nu.getFullYear(), nu.getMonth() + a, Math.min(nu.getDate(), l)); }
    })
    || take(`${PRE}(?:(${DAY})\\s+next week|next week\\s+(?:on\\s+)?(${DAY}))(?:\\s+(${PART}))?`, (a, b, d) => {
      datum = day(7 - ((nu.getDay() + 6) % 7) + (DAYS.indexOf((a ?? b).toLowerCase()) + 6) % 7); if (d) deel ??= part(d);
    })
    || take(`${PRE}(?:(?:next|this|coming)\\s+)?(${DAY})(?:\\s+(${PART}))?`, (wd, d) => { weekdag = DAYS.indexOf(wd.toLowerCase()); if (d) deel ??= part(d); })
    || take("next week", () => { datum = day(7); })
    || take(`${PRE}(?:the )?day after tomorrow`, () => { datum = day(2); })
    || take(`${PRE}tomorrow(?:\\s+(${PART}))?`, (d) => { datum = day(1); if (d) deel = part(d); })
    || take("tonight", () => { datum = day(0); deel = "avond"; })
    || take("today", () => { datum = day(0); })
    || take(`this (morning|afternoon|evening)`, (d) => { datum = day(0); deel = part(d); })
    // Een afkorting alleen vlak voor een tijd: "sun" en "wed" zijn ook gewone woorden.
    || take(`(?:on\\s+)?(${SHORT.join("|")})(?=,?\\s+(?:at\\s+\\d|${SURE}))`, (d) => { weekdag = SHORT.findIndex((x) => new RegExp(`^${x}$`, "i").test(d)); });
  }

  take(`for\\s+(\\d{1,2}|an?|${WORD}|half an)\\s*(hours?|minutes?|min)`, (n, e) => { duur = (/^half/i.test(n) ? 0.5 : number(n)) * (/^hour/i.test(e) ? 60 : 1); });
  const range = (a, b) => {
    const x = readTime(a), y = readTime(b); if (!x || !y) return false;
    // "3-5 pm": pm geldt voor allebei.
    if (y.vast && !x.vast && x.open) { if (y.u >= 12 && x.u + 12 <= y.u) x.u += 12; x.open = false; }
    tijd = x; eind = y;
  };
  if (moment === null) {
    take(`(?:from|between)\\s+(${TIME})\\s*(?:-|–|to|until|till|and)\\s*(${TIME})`, range)
      || take(`(?:at\\s+)?(${SURE})\\s*(?:-|–|to|until|till)\\s*(${TIME})`, range) || take(`(?:at\\s+)?(${TIME})\\s*(?:-|–|to|until|till)\\s*(${SURE})`, range)
      || take(`(?:at\\s+|around\\s+)?(?:(half)|(5|10|20|five|ten|twenty|(?:a\\s+)?quarter))\\s+(past|to)\\s+(\\d{1,2}|${WORD})(${AMPM})?`, (half, min, side, u, ap) => {
        u = number(u); if (!u || u > 12 || (half && /to/i.test(side))) return false;
        const extra = half ? 30 : number(min.replace(/^a\s+/i, "")), op = ((u % 12) * 60 + (/to/i.test(side) ? -extra : extra) + 720) % 720;
        tijd = { u: Math.floor(op / 60) || 12, m: op % 60, open: op >= 60, vast: false };
        if (ap) tijd = { u: Math.floor(op / 60) + (/p/i.test(ap) ? 12 : 0), m: op % 60, open: false, vast: true };
      })
      || take(`(?:(?:at|from|around)\\s+(${TIME})|(${SURE}))`, (a, b) => (tijd = readTime(a ?? b)) !== null)
      || take("(?:at\\s+)?(noon|midday|midnight)", (w) => { tijd = /^mid?night/i.test(w) ? { u: 24, m: 0, open: false, vast: true } : { u: 12, m: 0, open: false, vast: true }; })
      || take(`(?:at\\s+(${WORD})(?:\\s*o'clock)?|(${WORD})\\s*o'clock)`, (a, b) => { const u = number(a ?? b); tijd = { u, m: 0, open: u < 12, vast: false }; });
  }
  // Met am of pm staat de tijd vast; dan zegt "evening" er niets meer over.
  if (tijd?.vast) deel = null;
  return maakPlan({ rest, datum, deel, tijd, eind, duur, moment, herhaal, soort, herinner, weekdag, echtVandaag: /\b(today|tonight|this (?:morning|afternoon|evening))\b/i.test(invoer) }, nu);
}
