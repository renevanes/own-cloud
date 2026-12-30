import rrulePkg from "rrule";
const { RRule } = rrulePkg as unknown as typeof import("rrule");
/** Een klok per tijdzone. Hem maken kost dertig keer zoveel als hem aflezen, en een grote agenda leest hem tienduizenden keren af. */
const klokken = new Map<string, Intl.DateTimeFormat>();
/** De klok van een tijdzone; een zone die niet bestaat geeft een fout. */
export function klokVan(tz: string): Intl.DateTimeFormat {
  let k = klokken.get(tz);
  if (!k) {
    k = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    if (klokken.size >= 600) klokken.clear(); // namen komen ook uit bestanden van anderen
    klokken.set(tz, k);
  }
  return k;
}

export function validateRecurrence(rrule: string | null | undefined, tz?: string | null) {
  try {
    if (tz) klokVan(tz);
    if (!rrule) return;
    if (rrule.length > 1000) throw new Error();
    const opts = RRule.parseString(rrule.replace(/^RRULE:/, ""));
    if (opts.freq === undefined || !Number.isInteger(opts.freq) || opts.freq < 0 || opts.freq > RRule.SECONDLY || (opts.interval !== undefined && (opts.interval < 1 || opts.interval > 10000))) throw new Error();
    if (opts.freq > RRule.DAILY && !(opts.count && opts.count <= 10000)) throw new Error();
    if (opts.freq > RRule.HOURLY && (opts.interval ?? 1) > 1 && [opts.byhour, opts.byminute, opts.freq > RRule.MINUTELY ? opts.bysecond : null].some((v) => v != null)) throw new Error(); // zie grijpt()
    if (opts.count != null && (!Number.isInteger(opts.count) || opts.count < 1 || opts.count > 100000)) throw new Error();
    for (const [value, maximum] of [[opts.byhour, 23], [opts.byminute, 59], [opts.bysecond, 59]] as const)
      if (value != null && (Array.isArray(value) ? value : [value]).some((n) => !Number.isInteger(n) || n < 0 || n > maximum)) throw new Error();
    const count = (v: unknown) => Array.isArray(v) ? v.length : v == null ? 1 : 1;
    if (count(opts.byhour) * count(opts.byminute) * count(opts.bysecond) > 24) throw new Error();
    new RRule(opts);
  } catch { throw Object.assign(new Error("Controleer de tijdzone en herhaling. Snelle herhalingen hebben een maximum van 10.000 afspraken nodig."), { statusCode: 400 }); }
}

type Regel = InstanceType<typeof RRule>;
/** Hoelang één stap minstens duurt, van jaar tot seconde. */
const STAP = [365 * 864e5, 28 * 864e5, 7 * 864e5, 864e5, 36e5, 6e4, 1e3], MEESTE = 50_000;
/**
 * Een herhaling die nooit voorkomt, zoals elke 30 februari, zoekt anders tot het jaar 9999: dat duurt seconden, elke keer dat iemand zijn agenda opent.
 * Meer stappen dan er tot `tot` passen zijn nooit nodig. rrule stopt als `interval` nul is, en kijkt daar bij elke stap één keer naar; daarna leest
 * het hem nog een keer om verder te tellen, en dan moet hij gewoon kloppen.
 */
function begrens(regel: Regel, tot: number): Regel {
  const o = regel.options, stap = o.interval, over = 3 + Math.min(MEESTE, Math.ceil(Math.max(0, tot - o.dtstart.getTime()) / (STAP[o.freq] * stap))); let keer = 0;
  Object.defineProperty(o, "interval", { get: () => (++keer % 2 === 0 && keer / 2 > over ? 0 : stap) });
  return regel;
}
const deler = (a: number, b: number): number => (b ? deler(b, a % b) : a);
/** Elke twee uur, maar alleen om 13 uur, en begonnen om 10 uur: dat komt nooit uit, en rrule blijft dan eeuwig zoeken. */
const grijpt = (o: { freq?: number; interval?: number; byhour?: number | number[] | null }, uur: number) => o.freq !== RRule.HOURLY || o.byhour == null || [o.byhour].flat().some((u) => (u - uur) % deler(o.interval ?? 1, 24) === 0);

const DAG = 864e5, dagen = new Map<string, number | null>();
/**
 * Offset (ms) van tijdzone tz t.o.v. UTC op moment `utcMs`. Een maand met veel herhalingen vraagt dit honderden keren voor dezelfde dagen, en elke
 * keer de klok aflezen is wat zo'n maand traag maakt: we onthouden het per dag. Alleen een dag waarop de klok verzet wordt, lezen we steeds zelf af.
 */
function tzOffset(utcMs: number, tz: string): number {
  if (utcMs < 0) return leesOffset(utcMs, tz); // vóór 1970 werden klokken soms vreemder verzet
  const dag = Math.floor(utcMs / DAG), sleutel = `${dag} ${tz}`; let vast = dagen.get(sleutel);
  if (vast === undefined) {
    const begin = leesOffset(dag * DAG, tz); vast = begin === leesOffset((dag + 1) * DAG, tz) ? begin : null;
    if (dagen.size >= 20_000) dagen.clear();
    dagen.set(sleutel, vast);
  }
  return vast ?? leesOffset(utcMs, tz);
}
function leesOffset(utcMs: number, tz: string): number {
  const parts = klokVan(tz).formatToParts(new Date(utcMs));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Echte UTC-tijd → "wandklok"-tijd in tz, gecodeerd als UTC-ms. */
export function utcToWall(utcMs: number, tz: string) {
  return utcMs + tzOffset(utcMs, tz);
}
/** Wandklok-tijd in tz (gecodeerd als UTC-ms) → echte UTC-tijd. Houdt rekening met zomer-/wintertijd. */
export function wallToUtc(wallMs: number, tz: string) {
  let guess = wallMs - tzOffset(wallMs, tz);
  guess = wallMs - tzOffset(guess, tz);
  return guess;
}

export interface EventRow {
  updated?: number;
  id: number; uid: string; calendar_id: number; title: string; description: string | null; location: string | null;
  start: number; end: number; all_day: number; tz: string | null; rrule: string | null; exdates: string; reminder_min: number | null;
}

export interface Occurrence extends Omit<EventRow, "exdates"> { occurrence_start: number; occurrence_end: number; recurring: boolean }

/** Zoveel dagen past er hooguit tussen twee keren van een jaarlijkse, maandelijkse, wekelijkse of dagelijkse afspraak. */
const TUSSEN: Record<string, number> = { YEARLY: 366, MONTHLY: 31, WEEKLY: 7, DAILY: 1 };
/**
 * Wanneer één keer klaar is. Andere agenda's leveren soms een einde dat niet kan. Een hele dag die eindigt op de dag dat hij begint, viel hier helemaal
 * weg. En een verjaardag met een einde van jaren later stond op elke dag van het jaar, één keer voor elk jaar dat hij al meeloopt. Een hele dag duurt
 * dus minstens die dag, en een keer die langer duurt dan tot ver in de volgende telt als één dag (met een tijd erbij: één uur).
 */
export function eindVan(e: Pick<EventRow, "start" | "end" | "all_day" | "rrule">): number {
  const duur = e.end - e.start, minst = e.all_day ? DAG : 0; if (!(duur >= minst)) return e.start + minst;
  if (!e.rrule || duur <= 32 * DAG) return e.end;
  const tussen = (TUSSEN[/FREQ=([A-Z]+)/i.exec(e.rrule)?.[1].toUpperCase() ?? ""] ?? 0) * Number(/INTERVAL=(\d+)/i.exec(e.rrule)?.[1] ?? 1);
  return duur <= (tussen + 1) * DAG ? e.end : e.start + (e.all_day ? DAG : 36e5);
}

/**
 * Breidt terugkerende events uit binnen [from, to).
 * Herhaling wordt in lokale wandkloktijd berekend, zodat "elke maandag 09:00"
 * ook na de overgang naar wintertijd om 09:00 blijft.
 */
export function expand(ev: EventRow, from: number, to: number): Occurrence[] {
  const end = eindVan(ev), dur = end - ev.start, zicht = Math.max(dur, 1); // een afspraak zonder duur valt ook op het randje van een dag nog in beeld
  const { exdates, ...rest } = ev, base = { ...rest, end };
  const eens = () => {
    return ev.start < to && Math.max(end, ev.start + 1) > from ? [{ ...base, occurrence_start: ev.start, occurrence_end: end, recurring: false }] : [];
  };
  if (!ev.rrule) return eens();
  const tz = ev.all_day ? "UTC" : ev.tz || "Europe/Amsterdam";
  // Een reeks die al lang voorbij is, hoeft niet uitgerekend of nagekeken te worden.
  const [, j, m, d] = /UNTIL=(\d{4})(\d\d)(\d\d)/.exec(ev.rrule) ?? []; if (j && Date.UTC(+j, +m - 1, +d + 2) + dur < from && Math.max(end, ev.start + 1) <= from) return [];
  // Een afspraak van een ander met een herhaling die niet kan, staat er één keer. Anders gaat je hele agenda niet meer open.
  try { validateRecurrence(ev.rrule, tz); } catch { return eens(); }
  const ex = new Set((JSON.parse(exdates || "[]") as number[]));
  const opts = RRule.parseString(ev.rrule.replace(/^RRULE:/, ""));
  opts.dtstart = new Date(utcToWall(ev.start, tz));
  opts.tzid = null; // de tijdzone staat bij de afspraak zelf
  if (!grijpt(opts, opts.dtstart.getUTCHours())) return eens();
  if (opts.until) opts.until = new Date(utcToWall(opts.until.getTime(), tz));
  const wallFrom = new Date(utcToWall(from - dur, tz) - 864e5);
  const wallTo = new Date(utcToWall(to, tz) + 864e5);
  // Een dagelijkse afspraak van tien jaar oud zou anders bij elke maand die je opent vanaf het begin worden afgelopen. Een heel aantal rondes verder begint hij in
  // dezelfde maat; met een maximum aantal keren (COUNT) kan dat niet.
  const ronde = (opts.interval ?? 1) * (opts.freq === RRule.DAILY ? 1 : opts.freq === RRule.WEEKLY ? 7 : 0) * 864e5, over = ronde && opts.count == null ? Math.floor((wallFrom.getTime() - opts.dtstart.getTime()) / ronde) - 1 : 0;
  if (over > 0) opts.dtstart = new Date(opts.dtstart.getTime() + over * ronde);
  return begrens(new RRule(opts), wallTo.getTime())
    .between(wallFrom, wallTo, true, (_date, count) => count < 10000)
    .map((d) => wallToUtc(d.getTime(), tz))
    .filter((s) => !ex.has(s) && s < to && s + zicht > from)
    .map((s) => ({ ...base, occurrence_start: s, occurrence_end: s + dur, recurring: true }));
}
