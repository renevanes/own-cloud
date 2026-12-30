/**
 * Wat de assistent bij een vraag te lezen krijgt: een handvol regels uit je eigen agenda, taken, mail (met bijlagen), notities,
 * contacten, bestanden en foto's die bij de vraag passen, en waar je iets in de app vindt (src/wegwijzer). Het zoeken gaat via dezelfde bronnen als de zoekbalk (src/zoeken.ts), dus hij ziet
 * nooit iets wat je zelf niet kunt openen. Het model leest alleen; het kan niets wijzigen of versturen.
 */
import { db } from "../db.js";
import { eindVan, expand, utcToWall, wallToUtc, type EventRow } from "../calendar/recurrence.js";
import { onderdeelAan } from "../gebruik/index.js";
import { formatDay, parseDay } from "../taken/store.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { herkendeTekst } from "../bestanden/scannen.js";
import { kijker, zetKlaar, zoekWijzer } from "../wegwijzer/index.js";
import { inOmgevingSql, omgevingen } from "../omgevingen/index.js";
import { mailHierSql } from "../omgevingen/gesprek.js";
import { inZaak } from "../omgevingen/zaken.js";
import { bijlageBij, fotoHier, plat, zoekIn, type Zoekresultaat } from "../zoeken.js";
import { vertaalBericht } from "../taal/berichten.js";
import { werkRegels } from "./werk.js";
import { streek } from "../taal/index.js";
import { calendarAccessSql, notitieAccessSql, photoAccessSql, takenAccessSql } from "../delen/toegang.js";

export const EXTRA = ["wiki", "tickets", "apparaten", "papieren"] as const;
export const SOORTEN = ["agenda", "taken", "mail", "notities", "contacten", "bestanden", "fotos", "werk", ...EXTRA] as const;
export type Soort = (typeof SOORTEN)[number];
/** "app" is de weg naar een scherm of instelling: geen gegevens van jou, dus daar is geen schakelaar voor. */
type Plek = Soort | "app";
export interface Bron extends Zoekresultaat { soort: Plek }
interface Regel { soort: Plek; tekst: string; gewicht: number; volgorde: number; bron: Bron }

const DAG = 864e5;
const KOP: Record<Plek, string> = { agenda: "Agenda", taken: "Taken", mail: "Mail", notities: "Notities", contacten: "Contacten", bestanden: "Bestanden", fotos: "Foto's", werk: "Klanten, uren en facturen", wiki: "Wiki", tickets: "Tickets", apparaten: "Apparaten", papieren: "Papieren", app: "Waar je dit in de app vindt" };
const DAGEN = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];
// Woorden die in bijna elke vraag staan en dus niets zeggen over waar het antwoord te vinden is.
const LEEG = new Set(`de het een en of maar want dus dat die dit deze er hier daar is was zijn waren ben bent wordt worden werd heb hebt heeft had hebben ik je jij jouw u uw mij mijn me we wij ons onze ze zij hun hem haar hij
  wat wie waar wanneer welke welk hoe waarom hoeveel laat lang vaak kan kun kunt kunnen kon moet moeten moest mag mogen wil wilt willen zal zou zullen ga gaat gaan ging doe doet doen deed staat staan stond komt komen kwam
  in op aan van voor met naar bij uit om over tot door onder tussen na te als dan ook nog al wel niet geen iets niets alles alle veel meer meest eerste laatste volgende nieuwe nieuw
  geef zoek vind vertel zeg laat zien toon maak schrijf lees weet kijk help graag even eens misschien alsjeblieft
  vandaag morgen gisteren overmorgen week weekend maand jaar dag dagen uur tijd datum ochtend middag avond maandag dinsdag woensdag donderdag vrijdag zaterdag zondag
  agenda afspraak afspraken taak taken mail mails mailtje mailtjes bericht berichten notitie notities contact contacten bestand bestanden document documenten foto fotos album instelling instellingen app the and what when where who how my is are to of for
  have has had did does can could will would should you your this that with from about there any all find show tell give look know need was were at on in it do me an`.split(/\s+/));

/** Een vraag in het Engels: dezelfde woorden voor tijd en onderdelen er in het Nederlands bij, zodat de rest van dit bestand ze herkent. */
const IN_HET_NEDERLANDS: [RegExp, string][] = [
  [/\bday after tomorrow\b/, "overmorgen"], [/\btomorrow\b/, "morgen"], [/\byesterday\b/, "gisteren"], [/\b(today|tonight|this (morning|afternoon|evening))\b/, "vandaag"],
  [/\bnext week\b/, "volgende week"], [/\blast week\b/, "vorige week"], [/\b(this|coming) week\b/, "deze week"], [/\bweekend\b/, "weekend"], [/\b(this|next|coming) month\b/, "deze maand"],
  ...["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((d, i): [RegExp, string] => [new RegExp(`\\b${d}\\b`), DAGEN[i]]),
  [/\b(calendar|appointments?|schedule|planned|busy|free|when|what time|birthdays?|holidays?|meetings?)\b/, "agenda"], [/\b(tasks?|to-?dos?|to do|must i|i have to)\b/, "taken"],
  [/\b(e?-?mails?|messages?|inbox)\b/, "mail"], [/\bunread\b/, "ongelezen"], [/\b(new|latest|recent)\b/, "nieuwe"],
  [/\b(owes? me|still (has|have|need) to pay|unpaid|outstanding|overdue|invoices?)\b/, "facturen betalen mij"], [/\b(i|we) (still )?(owe|(have|need) to pay)\b|\bbills?\b/, "te betalen"], [/\b(hours?|worked|timer)\b/, "uren"],
  [/\b(revenue|turnover|profit|earned|income)\b/, "omzet"], [/\bvat\b/, "btw"], [/\bquotes?\b/, "offertes"], [/\b(clients?|customers?)\b/, "klant"], [/\blast year\b/, "vorig jaar"],
];
const ENGELSE_WOORDEN = /\b(day after tomorrow|tomorrow|yesterday|today|tonight|morning|afternoon|evening|next|last|coming|week|weekend|month|(?:sun|mon|tues|wednes|thurs|fri|satur)day|calendar|appointments?|schedule|planned|busy|free|time|meetings?|tasks?|to-?dos?|must|e?-?mails?|messages?|inbox|unread|new|latest|recent|notes?|files?|contacts?)\b/gi;
const metNederlands = (vraag: string) => `${vraag.replace(ENGELSE_WOORDEN, " ")} ${IN_HET_NEDERLANDS.filter(([r]) => r.test(vraag.toLowerCase())).map(([, w]) => w).join(" ")}`;

export function zoekwoorden(vraag: string): string[] {
  const uit = plat(vraag).split(/[^\p{L}\p{N}@.-]+/u).map((w) => w.replace(/^[.-]+/, "").replace(/(?<![.-])[.-]+$/, "")).filter((w) => w.length >= 3 && !LEEG.has(w));
  return [...new Set(uit)].slice(0, 6);
}

/** Over welke dagen gaat de vraag? Geeft dagen ten opzichte van vandaag [van, tot), of null. */
export function periode(vraag: string, weekdag: number): [number, number] | null {
  const v = plat(vraag), heeft = (r: RegExp) => r.test(v), totMaandag = ((8 - weekdag) % 7) || 7;
  if (heeft(/\bovermorgen\b/)) return [2, 3];
  if (heeft(/\bgisteren\b/)) return [-1, 0];
  if (heeft(/\bmorgen(ochtend|middag|avond)?\b/) && !heeft(/\b(goede|goeie)\s?morgen\b/)) return heeft(/\bvandaag\b/) ? [0, 2] : [1, 2];
  if (heeft(/\b(vandaag|vanmorgen|vanochtend|vanmiddag|vanavond|vannacht)\b/)) return [0, 1];
  if (heeft(/\bvolgende week\b/)) return [totMaandag, totMaandag + 7];
  if (heeft(/\b(vorige|afgelopen) week\b/)) return [totMaandag - 14, totMaandag - 7];
  if (heeft(/\b(deze|komende) week\b/)) return [0, 8];
  if (heeft(/\bweekend\b/)) { const za = (6 - weekdag + 7) % 7; return weekdag === 0 ? [0, 1] : [za, za + 2]; }
  const d = DAGEN.findIndex((n) => new RegExp(`\\b${n}(ochtend|middag|avond)?\\b`).test(v));
  if (d >= 0) { const n = (d - weekdag + 7) % 7; return [n, n + 1]; }
  if (heeft(/\b(deze|komende|volgende) maand\b/)) return [0, 45];
  return null;
}

/** Een kort stuk van een lange tekst: rond de gezochte woorden, zonder links en witregels. */
export function stuk(tekst: string, woorden: string[], lengte: number): string {
  const t = tekst.slice(0, 200_000).replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  if (t.length <= lengte) return t;
  const p = plat(t), plekken = woorden.map((w) => p.indexOf(w)).filter((i) => i >= 0);
  const begin = plekken.length ? Math.max(0, Math.min(...plekken) - Math.floor(lengte / 4)) : 0;
  return `${begin ? "… " : ""}${t.slice(begin, begin + lengte).trim()}${begin + lengte < t.length ? " …" : ""}`;
}

/** Vraagt iemand hoe of waar iets in de app moet? "Hoe laat" en "waar is de tandarts" gaan over je gegevens. */
const OVER_APP = /\b(hoe (kan|kun|zet|stel|maak|deel|pas|verander|wijzig|werkt|krijg|haal|verwijder|voeg|stuur|verstuur|koppel|scan|zoek|log|moet)|waar (zet|stel|vind|kan|kun|zit|pas|verander|wijzig|staat|staan|regel)|kan ik|kun je|instell\w*|(aan|uit) ?(te )?zetten|zet ik|in de app|welke? (scherm|knop)|how (do|can|to)|where (do|can|is|are)|can i|settings?|turn (on|off))\b/;

export async function verzamel(me: number, vraag: string, o: { tz: string; ruimte: number; soorten: Soort[]; nu?: number; taal?: string; app?: boolean; /** Alleen wat in deze omgeving hoort. */ omgeving?: number; /** Notities die er in andere woorden over gaan, de beste eerst (src/betekenis). */ over?: number[] }): Promise<{ tekst: string; bronnen: Bron[] }> {
  const gevraagd = vraag, taal = o.taal ?? "nl", zeg = (s: string) => vertaalBericht(taal, s, { los: true });
  if (taal === "en") vraag = metNederlands(vraag);
  const nu = o.nu ?? Date.now(), wand = utcToWall(nu, o.tz), dag0 = Math.floor(wand / DAG) * DAG, weekdag = new Date(wand).getUTCDay();
  const v = plat(vraag), woorden = zoekwoorden(vraag), vak = periode(vraag, weekdag), mag = new Set(o.soorten), regels: Regel[] = [], gezien = new Set<string>();
  const erbij = (soort: Plek, id: number | string, regel: () => Omit<Regel, "soort"> | null) => {
    const sleutel = `${soort}:${id}`; if (gezien.has(sleutel)) return;
    const r = regel(); if (!r) return;
    gezien.add(sleutel); regels.push({ soort, ...r });
  };
  const datum = (ms: number, tz = o.tz) => {
    const w = utcToWall(ms, tz), n = Math.floor(w / DAG) - dag0 / DAG, d = new Date(w);
    const naam = n === 0 ? "vandaag, " : n === 1 ? "morgen, " : n === -1 ? "gisteren, " : "";
    return `${taal === "nl" ? naam : naam && `${zeg(naam.slice(0, -2))}, `}${d.toLocaleDateString(streek(taal), { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", ...(d.getUTCFullYear() === new Date(wand).getUTCFullYear() ? {} : { year: "numeric" }) })}`;
  };
  const klok = (ms: number) => new Date(utcToWall(ms, o.tz)).toISOString().slice(11, 16);
  const kalender = (dag: string) => datum(parseDay(dag), "UTC");

  // ───────── Agenda ─────────
  const afspraak = (e: EventRow & { agenda: string }, start: number, gewicht: number) => {
    const eind = start + (eindVan(e) - e.start), hele = !!e.all_day;
    const wanneer = hele ? `${datum(start, "UTC")}${eind - start > DAG ? ` ${zeg("tot en met")} ${datum(eind - DAG, "UTC")}` : ""}, ${zeg("hele dag")}` : `${datum(start)} ${klok(start)} ${zeg("tot")} ${eind - start > DAG ? `${datum(eind)} ` : ""}${klok(eind)}`;
    const extra = [e.location, e.description && stuk(e.description, woorden, 160)].filter(Boolean).join(", ");
    return { tekst: `${wanneer}: ${e.title}${extra ? ` (${extra})` : ""}`, gewicht, volgorde: start, bron: { soort: "agenda" as const, id: e.id, titel: e.title, datum: start, heleDag: hele } };
  };
  const overAgenda = /\b(agenda|afspra\w*|programma|planning|gepland|plannen|druk|vrij|wanneer|hoe laat|verjaardag\w*|vakanties?)\b/.test(v);
  if (mag.has("agenda") && (vak || overAgenda)) {
    const [van, tot] = vak ?? [0, 14], a = wallToUtc(dag0 + van * DAG, o.tz), b = wallToUtc(dag0 + tot * DAG, o.tz);
    const rijen = db.prepare(`SELECT e.*, c.name AS agenda FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE ${calendarAccessSql("e")} AND ${inOmgevingSql(me, o.omgeving, "agenda", "c.id", "c.user_id")} AND e.start < ? AND (e.end > ? OR e.rrule IS NOT NULL) ORDER BY e.start DESC LIMIT 1000`)
      .all(me, me, b + DAG, a - DAG) as (EventRow & { agenda: string })[];
    const keren = rijen.flatMap((e) => {
      // Een hele dag staat in UTC en hoort dus bij de kalenderdag, niet bij het tijdstip.
      const [x, y] = e.all_day ? [dag0 + van * DAG, dag0 + tot * DAG] : [a, b];
      try { return expand(e, x, y).map((k) => ({ e, start: k.occurrence_start })); } catch { return []; }
    }).sort((x, y) => x.start - y.start).slice(0, 25);
    keren.forEach(({ e, start }, i) => erbij("agenda", `${e.id}@${start}`, () => afspraak(e, start, (vak ? 5 : overAgenda ? 3 : 2) - i / 20)));
  }

  // ───────── Taken ─────────
  type Taak = { id: number; title: string; note: string; due: string | null; done_at: number | null };
  const taak = (t: Taak, gewicht: number) => {
    const laat = !t.done_at && t.due && parseDay(t.due) < dag0;
    const wanneer = t.done_at ? `${zeg("klaar sinds")} ${datum(t.done_at)}` : t.due ? `${laat ? `${zeg("te laat")}, ` : ""}${kalender(t.due)}` : zeg("zonder datum");
    return { tekst: `${t.title} (${wanneer})${t.note ? `: ${stuk(t.note, woorden, 200)}` : ""}`, gewicht, volgorde: t.due ? parseDay(t.due) : Infinity, bron: { soort: "taken" as const, id: t.id, titel: t.title, naar: `#taken/${t.id}` } };
  };
  if (mag.has("taken") && (vak || /\b(taak|taken|takenlijst|todo|te doen|doen|moet ik|moeten we|vergeten|programma|planning)\b/.test(v))) {
    const eind = vak ? formatDay(dag0 + (vak[1] - 1) * DAG) : "9999-12-31";
    const rijen = db.prepare(`SELECT id,title,note,due,done_at FROM tasks t WHERE ${takenAccessSql("t", true)} AND ${inOmgevingSql(me, o.omgeving, "takenlijst", "COALESCE(t.list_id, 0)", "t.user_id")} AND deleted_at IS NULL AND done_at IS NULL AND (due <= ? OR (? AND due IS NULL)) ORDER BY due IS NULL, due, id LIMIT 20`).all(me, me, eind, vak ? 0 : 1) as Taak[];
    rijen.forEach((t, i) => erbij("taken", t.id, () => taak(t, 4 - i / 20)));
  }

  // ───────── Mail ─────────
  type Post = { id: number; subject: string | null; from_name: string | null; from_addr: string | null; to_addrs: string | null; folder: string; body_text: string | null; snippet: string | null; date: number; is_read: number };
  const POST = "id,subject,from_name,from_addr,to_addrs,folder,substr(body_text,1,20000) AS body_text,snippet,date,is_read";
  const post = (m: Post, gewicht: number, lengte: number) => {
    const b = woorden.map((w) => bijlageBij(m.id, [w])).find(Boolean);
    let aan = ""; try { aan = (JSON.parse(m.to_addrs || "[]") as { name: string; address: string }[]).map((x) => x.name || x.address).slice(0, 3).join(", "); } catch { /* geen adressen */ }
    const wie = m.folder === "sent" ? `${zeg("door jou gestuurd aan")} ${aan}` : `${zeg("van")} ${m.from_name || m.from_addr || zeg("onbekend")}`;
    return { tekst: `${datum(m.date)} ${klok(m.date)}, ${wie}${m.is_read ? "" : ` (${zeg("ongelezen")})`}, ${zeg("onderwerp")} "${m.subject || zeg("geen onderwerp")}": ${stuk(m.body_text || m.snippet || "", woorden, b ? Math.round(lengte / 2) : lengte)}${b ? `; ${zeg("bijlage")} ${b.naam}: ${stuk(b.tekst, woorden, lengte)}` : ""}`, gewicht, volgorde: -m.date,
      bron: { soort: "mail" as const, id: m.id, titel: m.subject || zeg("(geen onderwerp)"), datum: m.date } };
  };
  if (mag.has("mail") && /\b(e?-?mails?|mailtjes?|berichten|bericht|inbox|postvak|ongelezen|gemaild|gestuurd|geschreven)\b/.test(v) && (!woorden.length || /\b(ongelezen|nieuwe|laatste|vandaag)\b/.test(v))) {
    const rijen = db.prepare(`SELECT ${POST} FROM messages WHERE user_id IN (${(o.omgeving ? mijnPostvakken(me) : [Number(me)]).join(",")}) AND ${mailHierSql(me, o.omgeving, mijnPostvakken(me))} AND folder = 'inbox' ORDER BY is_read, date DESC LIMIT 8`).all() as Post[];
    rijen.forEach((m, i) => erbij("mail", m.id, () => post(m, 4 - i / 10, 140)));
  }

  // ───────── Foto's ─────────
  const foto = (p: Zoekresultaat, gewicht: number) => {
    const id = Number(p.id), rij = (sql: string, ...x: unknown[]) => db.prepare(sql).pluck().all(id, ...x) as string[];
    const wie = rij("SELECT DISTINCT pe.name FROM faces f JOIN face_people pe ON pe.id = f.person_id WHERE f.photo_id = ? AND f.user_id = ? AND pe.user_id = ? AND pe.name <> ''", me, me);
    const tags = rij("SELECT tag FROM photo_tags WHERE photo_id = ?").slice(0, 10), tekst = rij("SELECT text FROM photo_text WHERE photo_id = ?")[0] ?? "";
    const extra = [wie.length ? `${zeg("met")} ${wie.join(", ")}` : "", tags.length ? `${zeg("tags")} ${tags.join(", ")}` : "", tekst.trim() ? `${zeg("tekst op de foto")}: ${stuk(tekst, woorden, 200)}` : ""].filter(Boolean).join("; ");
    return { tekst: `${zeg(p.is_video ? "video" : "foto")} ${p.titel}, ${zeg("gemaakt")} ${datum(p.datum ?? nu)}${extra ? `: ${extra}` : ""}`, gewicht, volgorde: -(p.datum ?? 0), bron: { ...p, soort: "fotos" as const } };
  };
  if (mag.has("fotos") && vak && /\b(foto\w*|video\w*|plaatjes?|photos?)\b/.test(v)) {
    const rijen = db.prepare(`SELECT p.id, p.filename, p.mime, p.taken_at, p.camera, p.description, p.is_video, p.is_favorite, (p.thumb_path IS NOT NULL) AS has_thumb FROM photos p WHERE p.deleted_at IS NULL AND ${fotoHier(me, o.omgeving)} AND ${photoAccessSql("p")} AND p.taken_at >= ? AND p.taken_at < ? ORDER BY p.taken_at DESC LIMIT 5`)
      .all(me, me, me, wallToUtc(dag0 + vak[0] * DAG, o.tz), wallToUtc(dag0 + vak[1] * DAG, o.tz)) as (Zoekresultaat & { filename: string; description: string | null; taken_at: number })[];
    rijen.forEach((p, i) => erbij("fotos", p.id, () => foto({ ...p, titel: p.description || p.filename, datum: p.taken_at }, 4 - i / 10)));
  }

  // ───────── Klanten, uren en facturen ─────────
  if (mag.has("werk") && onderdeelAan("werk", me) && !omgevingen(me).some((x) => x.id === o.omgeving && x.soort !== "bedrijf")) {
    const vandaag = formatDay(dag0), maandag = formatDay(dag0 - ((weekdag + 6) % 7) * DAG);
    for (const r of await inZaak(me, o.omgeving, () => werkRegels(me, v, woorden, { zeg, dag: kalender, vandaag, maandag, vak: vak && [formatDay(dag0 + vak[0] * DAG), formatDay(dag0 + (vak[1] - 1) * DAG)], nu }))) erbij("werk", r.id, () => ({ tekst: r.tekst, gewicht: r.gewicht, volgorde: -r.gewicht, bron: { soort: "werk", id: r.id, titel: r.titel, naar: r.naar } }));
  }

  // ───────── Op woorden, in alles wat aan staat ─────────
  // Tickets en apparaten horen bij de hele organisatie, dus niet in een privéomgeving.
  if (o.omgeving && !omgevingen(me).some((x) => x.id === o.omgeving && x.soort === "bedrijf")) {
    mag.delete("tickets"); mag.delete("apparaten");
  }
  const raak = new Map<string, { soort: Soort; item: Zoekresultaat; punten: number }>();
  for (const w of woorden) for (const soort of SOORTEN) {
    if (soort === "werk" || !mag.has(soort)) continue;
    // Meervoud vindt ook het enkelvoud: "facturen" zoekt ook op "factu".
    const stam = w.length > 6 ? w.replace(/(en|s)$/, "") : w, r = await zoekIn(soort, me, [stam], 12, o.omgeving);
    // Een woord dat bijna overal in staat zegt weinig; een zeldzaam woord juist veel.
    r.items.forEach((item, i) => {
      const k = `${soort}:${item.id}`, oud = raak.get(k), punten = 2 / (1 + Math.log10(r.totaal)) + (plat(item.titel).includes(stam) ? 0.6 : 0) - i / 100;
      if (oud) oud.punten += punten + 1; else raak.set(k, { soort, item, punten });
    });
  }
  const notitie = (id: number, gewicht: number, lengte: number, bron?: Zoekresultaat) => {
    const t = db.prepare(`SELECT title, body FROM user_notes n WHERE id = ? AND ${notitieAccessSql("n")} AND ${inOmgevingSql(me, o.omgeving, "notitie", "n.id", "n.user_id")} AND deleted_at IS NULL`).get(id, me, me) as { title: string; body: string } | undefined;
    return t ? { tekst: `${t.title ? `${t.title}: ` : ""}${stuk(t.body, woorden, lengte)}`, gewicht, volgorde: 0, bron: { ...(bron ?? { id, titel: t.title || stuk(t.body, [], 60), naar: `#notities/${id}` }), soort: "notities" as const } } : null;
  };
  if (mag.has("notities")) (o.over ?? []).slice(0, 3).forEach((id, i) => erbij("notities", id, () => notitie(id, 3 - i / 2, i ? 300 : 700)));
  const beste = [...raak.values()].sort((a, b) => b.punten - a.punten), per = new Map<Soort, number>();
  for (const { soort, item, punten } of beste) {
    const n = per.get(soort) ?? 0; if (n >= 4) continue;
    per.set(soort, n + 1);
    const id = Number(item.id), gewicht = punten + 1, lengte = n ? 300 : 700;
    if (soort === "mail") erbij(soort, id, () => { const m = db.prepare(`SELECT ${POST} FROM messages WHERE id = ? AND user_id IN (${mijnPostvakken(me).map(() => "?").join(",")})`).get(id, ...mijnPostvakken(me)) as Post | undefined; return m ? post(m, gewicht, lengte) : null; });
    if (soort === "notities") erbij(soort, id, () => notitie(id, gewicht, lengte, item));
    if (soort === "taken") erbij(soort, id, () => { const t = db.prepare(`SELECT id,title,note,due,done_at FROM tasks t WHERE id = ? AND ${takenAccessSql("t")} AND deleted_at IS NULL`).get(id, me, me) as Taak | undefined; return t ? taak(t, gewicht) : null; });
    if (soort === "agenda") erbij(soort, `${id}@${item.datum}`, () => { const e = db.prepare(`SELECT e.*, '' AS agenda FROM events e WHERE e.id = ? AND ${calendarAccessSql("e")}`).get(id, me, me) as (EventRow & { agenda: string }) | undefined; return e ? afspraak(e, item.datum ?? e.start, gewicht) : null; });
    if (soort === "wiki" || soort === "tickets" || soort === "apparaten" || soort === "papieren") {
      // Alleen wat de zoekbron met de rechten van deze persoon liet zien. Geen extra detailvragen.
      const tekst = [item.titel, item.sub, typeof item.tekst === "string" ? item.tekst : ""].filter(Boolean).join(" · ");
      erbij(soort, item.id, () => ({ tekst: stuk(tekst, woorden, lengte), gewicht, volgorde: -(item.datum ?? 0), bron: { ...item, soort } }));
    }
    if (soort === "contacten") erbij(soort, item.id, () => ({ tekst: [item.titel, item.sub].filter(Boolean).join(", "), gewicht, volgorde: 0, bron: { ...item, soort } }));
    if (soort === "bestanden") erbij(soort, id, () => {
      const inhoud = item.isMap ? "" : stuk(herkendeTekst(id), woorden, lengte), raakInhoud = woorden.some((w) => plat(inhoud).includes(w.length > 6 ? w.replace(/(en|s)$/, "") : w));
      return { tekst: `${[item.isMap ? `${zeg("map")} ${item.titel}` : item.titel, item.sub].filter(Boolean).join(", ")}${raakInhoud ? `: ${inhoud}` : ""}`, gewicht: raakInhoud ? gewicht : gewicht - 1, volgorde: 0, bron: { ...item, soort } };
    });
    if (soort === "fotos") erbij(soort, id, () => foto(item, gewicht - 0.5));
  }

  // ───────── De weg in de app ─────────
  await zetKlaar(); // net gestart: in stappen, dan staat de rest niet stil
  const k = kijker(me, o), wegen = OVER_APP.test(v) || !regels.length ? zoekWijzer(gevraagd, k, false) : [];
  wegen.filter((x) => x.punten >= 2 && x.punten >= wegen[0].punten * 0.8).slice(0, 3).forEach(({ w, punten }, i) => erbij("app", `${w.naar}|${w.plek.join("|")}|${w.titel}`, () => ({
    tekst: `${w.titel}: ${zeg("ga naar")} ${[...w.pad, w.titel].filter((x, n, alle) => alle.indexOf(x) === n).slice(0, w.soort === "hulp" ? -1 : undefined).join(`, ${zeg("dan")} `)}${w.als.includes("app") && !k.app ? ` (${zeg("alleen in de app op je telefoon")})` : ""}.${w.uitleg ? ` ${stuk(w.uitleg, [], 200)}` : ""}`,
    gewicht: punten + 1 - i / 10, volgorde: i, bron: { soort: "app", id: i, titel: w.titel, sub: w.pad.join(" › "), naar: w.naar, plek: w.plek, ...(w.als.includes("app") && !k.app ? { alleen: "app" } : {}) },
  })));

  // Het belangrijkste eerst, tot de ruimte op is; daarna per onderdeel in een gewone volgorde.
  const mee: Regel[] = []; let over = o.ruimte;
  for (const r of regels.sort((a, b) => b.gewicht - a.gewicht)) { if (r.tekst.length + 4 > over) continue; over -= r.tekst.length + 4; mee.push(r); }
  const tekst = (["app", ...SOORTEN] as const).filter((s) => mee.some((r) => r.soort === s)).map((s) => `[${zeg(KOP[s])}]\n${mee.filter((r) => r.soort === s).sort((a, b) => a.volgorde - b.volgorde).map((r) => `- ${r.tekst}`).join("\n")}`).join("\n");
  return { tekst: `${zeg("Nu")}: ${datum(nu).replace(/^(vandaag|today), /, "")} ${new Date(wand).getUTCFullYear()}, ${klok(nu)}.\n${tekst || zeg("Er is niets gevonden dat bij de vraag past.")}`, bronnen: mee.slice(0, 4).map((r) => r.bron) };
}
