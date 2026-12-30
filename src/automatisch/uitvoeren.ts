/**
 * Het werk achter Automatisch. Wat er gebeurde staat klaar in automatisch_rij (gebeurd.ts); de leider voert het daarna uit. Wat bij de klok hoort (een afspraak, een vast
 * moment) rekent de ronde zelf uit. Alles wat één regel doet gebeurt in één keer, samen met de regel in automatisch_gedaan: dus nooit half
 * en nooit twee keer.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { addFile, change, childByName, createFolder, freeName, pathOf, uploadDir } from "../bestanden/store.js";
import { ensureLocal } from "../blobs.js";
import { blok, staatErIn } from "../calendar/bezet.js";
import { utcToWall, wallToUtc, type Occurrence } from "../calendar/recurrence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { GEEN_BEELD } from "../mail/beelden.js";
import { bijlageNaam } from "../mail/bijlagen.js";
import { BERICHT_SQL, pastBij } from "../mail/regels.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { lees as instellingen, minuten } from "../meldingen/instellingen.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { gesprek, zetGesprek } from "../omgevingen/gesprek.js";
import { omgevingen } from "../omgevingen/index.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { formatDay, today } from "../taken/store.js";
import { defaultCalendar, getUser } from "../users.js";
import { spoolUpload } from "../work.js";
import { actief, dicht, fout, regelMet, stukken, zet, type Als, type Dan, type Regel } from "./regels.js";
import { zonderGevolg } from "./gebeurd.js";
import { begin as eersteLoket, ticketsAan } from "../tickets/basis.js";
import { maakTicket } from "../tickets/opslag.js";
import { getFile, type FileRow } from "../bestanden/basis.js";

registreerSoort({ id: "automatisch.melding", onderdeel: "automatisch", naam: "Melding uit een regel", uitleg: "Een regel die je zelf maakte bij Automatisch geeft je een melding.", direct: true });
registreerSoort({ id: "automatisch.mislukt", onderdeel: "automatisch", naam: "Een regel lukt niet", uitleg: "Een regel bij Automatisch kon zijn werk niet doen, of is gestopt.",
  doen: ["Open de regel en kijk of alles waar hij iets mee doet nog bestaat, zoals een map of een lijst.", "Pas hem aan en zet hem weer aan als hij gestopt is."], knop: "Naar Automatisch" });

const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR;
/** Vaker per etmaal is bijna zeker een vergissing (of een grote import): dan stopt de regel en hoor je het. */
export const PER_DAG = 200;
const BEWAAR = 60 * DAG, WACHT = [MIN, 10 * MIN, UUR];

// ───────── Waar een regel over gaat ─────────

/** De naam komt in titels, `van` alleen bij mail. */
export interface Feit { sleutel: string; naam: string; van?: string; op: number; link: string; mail?: number; bestand?: FileRow }
const bevat = (tekst: string, deel?: string) => !deel?.trim() || tekst.toLowerCase().includes(deel.trim().toLowerCase());

type Mail = { id: number; folder: string; date: number; from_name: string | null; from_addr: string | null; subject: string | null };
const vanMail = (m: Mail): Feit => ({ sleutel: String(m.id), naam: m.subject || "", van: m.from_name || m.from_addr || "", op: m.date, link: `mail/${m.id}`, mail: m.id });
const mapVan = (f: FileRow) => pathOf(db, f.parent_id).map((p) => p.name).join("/");
const gelijk = (a: string, b: string) => stukken(a).join("/").toLowerCase() === stukken(b).join("/").toLowerCase();
const vanBestand = (f: FileRow): Feit => ({ sleutel: `${f.id}/${f.parent_id ?? 0}`, naam: f.name, op: f.created, link: f.parent_id ? `bestanden/${f.parent_id}` : "bestanden", bestand: f });
type Taak = { id: number; title: string; list_id: number | null; done_at: number };
const vanTaak = (t: Taak): Feit => ({ sleutel: `${t.id}/${t.done_at}`, naam: t.title, op: t.done_at, link: `taken/${t.id}` });
const taakPast = (als: Extract<Als, { soort: "taak" }>, t: Taak) => bevat(t.title, als.naam) && (als.lijst === undefined || t.list_id === als.lijst);
const bestandPast = (als: Extract<Als, { soort: "bestand" }>, f: FileRow) => bevat(f.name, als.naam) && (!als.map?.trim() || gelijk(mapVan(f), als.map));

/** Zoekt op waar een klaargezette gebeurtenis over ging. null = hoort niet bij deze regel, of is er niet meer. */
function feitBij(r: Regel, over: string): Feit | null {
  const [id, rest] = over.split("/"), als = r.als;
  if (als.soort === "mail") {
    const m = db.prepare(`SELECT ${BERICHT_SQL} FROM messages WHERE id = ? AND user_id IN (${mijnPostvakken(r.user_id).join(",")}) AND folder IN ('inbox','archive')`).get(Number(id)) as Mail | undefined;
    return m && pastMail(als, m) ? vanMail(m) : null;
  }
  if (als.soort === "bestand") {
    const f = getFile(Number(id));
    return f && f.user_id === r.user_id && !f.deleted_at && String(f.parent_id ?? 0) === rest && bestandPast(als, f) ? vanBestand(f) : null;
  }
  if (als.soort === "taak") {
    const t = db.prepare("SELECT id, title, list_id, done_at FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL").get(Number(id), r.user_id) as Taak | undefined;
    return t && String(t.done_at) === rest && taakPast(als, t) ? vanTaak(t) : null;
  }
  return null;
}

// ───────── De klok ─────────

/** Het moment waarop een regel bij deze afspraak afgaat. Een hele dag telt van 8 tot 18 uur, anders gaat hij midden in de nacht af. */
function momentVan(als: Extract<Als, { soort: "afspraak" }>, o: Occurrence, tz: string) {
  const [van, tot] = blok(o, tz), [begin, eind] = o.all_day ? [van + 8 * UUR, tot - 6 * UUR] : [van, tot];
  return als.wanneer === "voor" ? begin - als.minuten * MIN : eind + als.minuten * MIN;
}
function afspraken(userId: number, als: Extract<Als, { soort: "afspraak" }>, van: number, tot: number): Feit[] {
  const tz = instellingen(userId).tz, schuif = (als.wanneer === "voor" ? 1 : -1) * als.minuten * MIN;
  return staatErIn(userId, van + schuif, tot + schuif).filter((o) => bevat(o.title, als.naam))
    .map((o) => ({ o, op: momentVan(als, o, tz) })).filter((x) => x.op > van && x.op <= tot).sort((a, b) => a.op - b.op)
    .map(({ o, op }) => ({ sleutel: `${o.id}/${o.occurrence_start}`, naam: o.title, op, link: `agenda/${o.id}/${o.occurrence_start}` }));
}
/** Het laatste (richting -1) of eerstvolgende (1) vaste moment vanaf `nu`. */
export function moment(als: Extract<Als, { soort: "tijd" }>, nu: number, tz: string, richting: 1 | -1): number {
  const wand = Math.floor(utcToWall(nu, tz) / DAG) * DAG;
  for (let i = 0; ; i++) {
    const dag = wand + i * richting * DAG, d = new Date(dag), laatste = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const goed = als.elke === "dag" || (als.elke === "werkdag" ? d.getUTCDay() % 6 !== 0 : als.elke === "week" ? d.getUTCDay() === als.dag : d.getUTCDate() === Math.min(als.dag!, laatste));
    if (!goed) continue;
    const op = wallToUtc(dag + minuten(als.om) * MIN, tz);
    if (richting < 0 ? op <= nu : op > nu) return op;
  }
}

/** Wat de regel nu zou pakken: het laatste wat gebeurde, of het eerste wat komt. */
export function proef(userId: number, als: Als, nu = Date.now()): { straks: boolean; items: { naam: string; op: number }[] } {
  const kort = (l: Feit[]) => l.slice(0, 3).map(({ naam, op }) => ({ naam, op })), uit: Feit[] = [];
  if (als.soort === "tijd") return { straks: true, items: [{ naam: "", op: moment(als, nu, instellingen(userId).tz, 1) }] };
  if (als.soort === "afspraak") return { straks: true, items: kort(afspraken(userId, als, nu, nu + 60 * DAG)) };
  const kijk = <T>(rijen: Iterable<T>, past: (x: T) => boolean, maak: (x: T) => Feit) => { for (const x of rijen) if (past(x)) { uit.push(maak(x)); if (uit.length === 3) break; } };
  if (als.soort === "mail") kijk(db.prepare(`SELECT ${BERICHT_SQL} FROM messages WHERE id IN (SELECT id FROM messages WHERE user_id = ? AND folder IN ('inbox','archive') ORDER BY date DESC, id DESC LIMIT 500) ORDER BY date DESC, id DESC`).iterate(userId) as Iterable<Mail>, (m) => pastMail(als, m), vanMail);
  if (als.soort === "bestand") kijk(db.prepare("SELECT * FROM files WHERE user_id = ? AND is_folder = 0 AND deleted_at IS NULL ORDER BY created DESC LIMIT 500").all(userId) as FileRow[], (f) => bestandPast(als, f), vanBestand);
  if (als.soort === "taak") kijk(db.prepare("SELECT id, title, list_id, done_at FROM tasks WHERE user_id = ? AND done_at IS NOT NULL AND deleted_at IS NULL ORDER BY done_at DESC LIMIT 500").all(userId) as Taak[], (t) => taakPast(als, t), vanTaak);
  return { straks: false, items: kort(uit) };
}

// ───────── Doen ─────────

/** Vult {naam}, {van}, {datum}, {jaar} en {maand} in, ook in het Engels. */
function vul(tekst: string, f: Feit, tz: string, taal: string, inMap = false) {
  const dag = formatDay(utcToWall(f.op, tz)), naam = f.naam || vertaalBericht(taal, f.mail ? "(geen onderwerp)" : "Zonder titel", { los: true });
  const wat: Record<string, string> = { naam, name: naam, van: f.van ?? "", from: f.van ?? "", datum: dag, date: dag, jaar: dag.slice(0, 4), year: dag.slice(0, 4), maand: dag.slice(5, 7), month: dag.slice(5, 7) };
  return tekst.replace(/\{([a-z]+)\}/gi, (heel, w: string) => {
    const x = wat[w.toLowerCase()]; if (x === undefined) return heel;
    // Een afzender kiest zelf zijn naam: die mag geen extra mappen maken.
    return inMap ? x.replace(/[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/^[\s.]+/, "").slice(0, 80).trim() || "-" : x;
  });
}
/** De map met dit pad; wat er nog niet is, wordt gemaakt. */
function mapMet(userId: number, pad: string): number {
  let plek: number | null = null;
  for (const naam of stukken(pad)) {
    const er = db.prepare("SELECT id FROM files WHERE user_id = ? AND COALESCE(parent_id, 0) = ? AND is_folder = 1 AND deleted_at IS NULL AND (name = ? OR LOWER(name) = LOWER(?)) ORDER BY name = ? DESC LIMIT 1").pluck().get(userId, plek ?? 0, naam, naam, naam) as number | undefined;
    if (er === undefined && childByName(userId, plek, naam)) throw fout("Er staat al een bestand met de naam van deze map");
    plek = er ?? createFolder(userId, plek, naam).id;
  }
  if (plek === null) throw fout("Kies een map");
  return plek;
}

interface Los { tmp: string; naam: string; size: number; sha256: string; release: () => void }
interface Gemaakt { soort: Dan["soort"]; naam: string; link: string }
function doe(r: Regel, d: Dan, f: Feit, bijlagen: Los[], nu: number): Gemaakt[] {
  const me = r.user_id, tz = instellingen(me).tz, taal = taalVoor(me), t = (s: string, max = 300) => vul(s, f, tz, taal).replace(/\s+/g, " ").trim().slice(0, max);
  const over = (dagen: number) => formatDay(Date.parse(`${today(tz, nu)}T00:00:00Z`) + dagen * DAG);
  if (d.soort === "taak") {
    if ((db.prepare("SELECT COUNT(*) FROM tasks WHERE user_id = ?").pluck().get(me) as number) >= 20_000) throw fout("Je hebt te veel taken. Verwijder eerst wat oude taken.");
    const lijst = d.lijst && db.prepare("SELECT id FROM task_lists WHERE id = ? AND user_id = ?").pluck().get(d.lijst, me), titel = t(d.titel);
    const id = db.prepare("INSERT INTO tasks (user_id, list_id, title, note, due, repeat, tz, created, updated) VALUES (?,?,?,'',?,'',?,?,?)").run(me, lijst || null, titel, d.dagen == null ? null : over(d.dagen), tz, nu, nu).lastInsertRowid;
    return [{ soort: d.soort, naam: titel, link: `taken/${id}` }];
  }
  if (d.soort === "notitie") {
    const titel = t(d.titel), tekst = vul(d.tekst, f, tz, taal), er = d.erbij ? db.prepare("SELECT id, body, updated FROM user_notes WHERE user_id = ? AND title = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1").get(me, titel) as { id: number; body: string; updated: number } | undefined : undefined;
    if (er) {
      const body = er.body ? `${er.body.replace(/\n+$/, "")}\n${tekst}` : tekst;
      if (body.length > 200_000) throw fout("De notitie is vol. Geef hem een andere naam, dan begint er een nieuwe.");
      db.prepare("UPDATE user_notes SET body = ?, updated = ? WHERE id = ?").run(body, Math.max(nu, er.updated + 1), er.id);
      return [{ soort: d.soort, naam: titel, link: `notities/${er.id}` }];
    }
    if ((db.prepare("SELECT COUNT(*) FROM user_notes WHERE user_id = ?").pluck().get(me) as number) >= 10_000) throw fout("Je hebt te veel notities. Verwijder eerst wat oude notities.");
    return [{ soort: d.soort, naam: titel, link: `notities/${db.prepare("INSERT INTO user_notes (user_id, title, body, created, updated) VALUES (?,?,?,?,?)").run(me, titel, tekst, nu, nu).lastInsertRowid}` }];
  }
  if (d.soort === "agenda") {
    const titel = t(d.titel), start = Date.parse(`${over(d.dagen)}T00:00:00Z`);
    const id = db.prepare("INSERT INTO events (uid, calendar_id, title, start, end, all_day, updated, user_id) VALUES (?,?,?,?,?,1,?,?)").run(crypto.randomUUID(), defaultCalendar(me), titel, start, start + DAG, nu, me).lastInsertRowid;
    return [{ soort: d.soort, naam: titel, link: `agenda/${id}/${start}` }];
  }
  if (d.soort === "ticket") {
    if (!ticketsAan(me)) throw fout("Tickets staat uit. Zet het weer aan, of haal dit uit de regel.", 409); eersteLoket();
    const titel = t(d.titel, 200), m = f.mail ? db.prepare("SELECT body_text FROM messages WHERE id = ?").pluck().get(f.mail) as string | null : null;
    const id = maakTicket(me, { titel, tekst: [f.van ? `${f.van}: ${f.naam}` : "", m ?? ""].filter(Boolean).join("\n\n"), ...(d.loket ? { loket: d.loket } : {}), dingen: f.mail ? [{ soort: "mail", id: String(f.mail) }] : [] }, { bron: "regel" }, nu).id;
    return [{ soort: d.soort, naam: titel, link: `deel/tickets/${id}` }];
  }
  if (d.soort === "melding") {
    const titel = t(d.titel, 200);
    meld(me, "automatisch.melding", { titel, tekst: r.naam, link: f.link, vertaald: true, altijd: d.altijd, sleutel: `automatisch:${r.id}:${f.sleutel}:${titel}` }, nu);
    return [{ soort: d.soort, naam: titel, link: f.link }];
  }
  if (d.soort === "omgeving") {
    const o = omgevingen(me).find((x) => x.id === d.omgeving), m = db.prepare("SELECT user_id, thread_key FROM messages WHERE id = ?").get(f.mail) as { user_id: number; thread_key: string | null }; if (!o) throw fout("Deze omgeving bestaat niet meer. Kies een andere.");
    // Eén keer per gesprek: heeft het al een plek, of zette iemand het daarna zelf ergens anders neer, dan blijft dat zo.
    if (db.prepare("SELECT 1 FROM omgeving_plek WHERE user_id = ? AND soort = 'gesprek' AND ding = ?").get(me, gesprek(m.user_id, m.thread_key)) || db.prepare("SELECT 1 FROM messages m JOIN automatisch_gedaan g ON g.id = ? || m.id WHERE m.user_id = ? AND m.thread_key = ? AND m.id <> ? LIMIT 1").get(gedaan(r, ""), m.user_id, m.thread_key, f.mail)) return [];
    zetGesprek(me, m.user_id, m.thread_key, o.id); return [{ soort: d.soort, naam: o.naam, link: f.link }];
  }
  const map = mapMet(me, vul(d.map, f, tz, taal, true)), link = `bestanden/${map}`;
  if (d.soort === "verplaats") {
    const b = getFile(f.bestand!.id)!;
    if (b.parent_id !== map) change(b, { parent: map, name: freeName(me, map, b.name) });
    return [{ soort: d.soort, naam: b.name, link }];
  }
  return bijlagen.filter((b) => !d.pdf || /\.pdf$/i.test(b.naam)).map((b) => {
    // Twee keer bewaren in één regel: het eerste kopje op schijf is dan al verhuisd.
    const tmp = `${b.tmp}.${crypto.randomUUID()}`; fs.copyFileSync(b.tmp, tmp);
    return { soort: d.soort, naam: addFile(tmp, { owner: me, parent: map, name: b.naam, size: b.size, sha256: b.sha256 }).file.name, link };
  });
}

const gedaan = (r: Regel, sleutel: string) => `${r.id}:${sleutel}`;
/** Voert één regel uit voor één gebeurtenis. Gooit een fout als er iets misging; dan is er niets veranderd. */
async function voerUit(r: Regel, f: Feit, nu: number) {
  if (db.prepare("SELECT 1 FROM automatisch_gedaan WHERE id = ?").get(gedaan(r, f.sleutel))) return;
  const wil = r.dan.filter((d) => d.soort === "bijlagen"), los: Los[] = [], dir = wil.length ? uploadDir() : null;
  try {
    if (dir) for (const a of db.prepare(`SELECT a.filename, a.path FROM attachments a WHERE a.message_id = ? AND ${GEEN_BEELD} ORDER BY a.id LIMIT 50`).all(f.mail) as { filename: string | null; path: string }[]) {
      const naam = bijlageNaam(a.filename); if (wil.every((d) => d.soort === "bijlagen" && d.pdf) && !/\.pdf$/i.test(naam)) continue;
      const bron = await ensureLocal(a.path, { stil: true }); if (!bron) throw fout("Een bijlage is nu niet beschikbaar", 503);
      const tmp = path.join(dir, String(los.length)); los.push({ tmp, naam, ...await spoolUpload(fs.createReadStream(bron), tmp, r.user_id) });
    }
    // Intussen uitgezet, gewijzigd of geen leider meer: dan niet.
    const nog = regelMet(r.id); if (!nog?.aan || nog.sinds !== r.sinds || !runtime.isLeader()) return;
    zonderGevolg(db.transaction(() => {
      schrijf(r, f, r.dan.flatMap((d) => doe(r, d, f, los, nu)), null, nu);
      if (r.fout) db.prepare("UPDATE automatisch SET fout = NULL WHERE id = ?").run(r.id);
    }));
  } finally { for (const b of los) b.release(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); }
}
const schrijf = (r: Regel, f: Feit, gemaakt: Gemaakt[], mis: string | null, nu: number) =>
  db.prepare("INSERT OR IGNORE INTO automatisch_gedaan (id, regel_id, user_id, op, naam, gemaakt, fout) VALUES (?,?,?,?,?,?,?)").run(gedaan(r, f.sleutel), r.id, r.user_id, nu, f.naam.slice(0, 300), JSON.stringify(gemaakt.slice(0, 20)), mis);

function mislukt(r: Regel, f: Feit, mis: string, nu: number) {
  db.transaction(() => { schrijf(r, f, [], mis, nu); db.prepare("UPDATE automatisch SET fout = ? WHERE id = ?").run(mis, r.id); })();
  meld(r.user_id, "automatisch.mislukt", { titel: r.naam, tekst: vertaalBericht(taalVoor(r.user_id), mis, { los: true }), vertaald: true, link: "instellingen/automatisch", sleutel: `automatisch:${r.id}:${formatDay(nu)}` }, nu);
}
/** Mag deze regel vandaag nog? Anders gaat hij uit en hoor je het. */
function teVaak(r: Regel, nu: number): boolean {
  if (r.dan.every((d) => d.soort === "omgeving")) return false; // mail op de goede plek zetten maakt niets aan: dat mag zo vaak als nodig is
  if ((db.prepare("SELECT COUNT(*) FROM automatisch_gedaan WHERE regel_id = ? AND op > ?").pluck().get(r.id, nu - DAG) as number) < PER_DAG) return false;
  const mis = `Gestopt: dit gebeurde meer dan ${PER_DAG} keer op één dag`;
  zet(r.id, false, mis);
  meld(r.user_id, "automatisch.mislukt", { titel: r.naam, tekst: vertaalBericht(taalVoor(r.user_id), mis, { los: true }), vertaald: true, link: "instellingen/automatisch", sleutel: `automatisch:${r.id}:stop:${nu}` }, nu);
  return true;
}
const uit = (r: Regel) => getUser(r.user_id)?.status !== "active";
const boodschap = (e: unknown) => ((e as { statusCode?: number }).statusCode ? (e as Error).message : "Er ging iets mis. Probeer het later opnieuw.");

let lopend = false;
// Dezelfde wachtrij overleeft een herstart. Een goedkeuring geldt voor precies één bestaande rij.
// Bij wijzigen of uitzetten van de regel verdwijnen openstaande aanvragen automatisch.
const AKKOORD_NODIG = Number.MAX_SAFE_INTEGER, TOEGESTAAN = 0;
export function terBeslissing(r: Regel) {
  if (r.als.soort !== "mail" || !r.als.akkoord || !r.aan || uit(r)) return [];
  const lijst = db.prepare("SELECT id, over, tijd FROM automatisch_rij WHERE regel_id = ? AND volgende = ? ORDER BY tijd LIMIT 20").all(r.id, AKKOORD_NODIG) as { id: string; over: string; tijd: number }[];
  return lijst.map((b) => {
    const f = feitBij(r, b.over);
    return { id: b.id, tijd: b.tijd, naam: f?.naam ?? null, van: f?.van };
  });
}
export function beslis(r: Regel, id: string, ja: boolean) {
  const why = dicht(); if (why) throw fout(why, 409);
  if (r.als.soort !== "mail" || !r.als.akkoord || !r.aan || uit(r)) throw fout("Deze regel staat uit", 409);
  const w = "WHERE id = ? AND regel_id = ? AND user_id = ? AND volgende = ? AND tijd >= ?";
  const sql = ja ? `UPDATE automatisch_rij SET volgende = ${TOEGESTAAN} ${w}` : `DELETE FROM automatisch_rij ${w}`;
  if (!db.prepare(sql).run(id, r.id, r.user_id, AKKOORD_NODIG, Date.now() - 7 * DAG).changes) throw fout("Deze aanvraag is niet meer in behandeling.", 409);
}
export async function automatischRonde(nu = Date.now()) {
  if (lopend || !runtime.isLeader() || dicht()) return;
  lopend = true;
  try {
    db.prepare("DELETE FROM automatisch_rij WHERE volgende = ? AND tijd < ?").run(AKKOORD_NODIG, nu - 7 * DAG);
    for (const b of db.prepare("SELECT * FROM automatisch_rij WHERE volgende <= ? ORDER BY tijd, rowid LIMIT 100").all(nu) as { id: string; regel_id: string; over: string; poging: number; tijd: number; volgende: number }[]) {
      if (!runtime.isLeader()) return;
      const weg = () => db.prepare("DELETE FROM automatisch_rij WHERE id = ?").run(b.id), r = regelMet(b.regel_id), f = r?.aan && !uit(r) ? feitBij(r, b.over) : null;
      if (!r || !f) { weg(); continue; }
      if (r.als.soort === "mail" && !b.poging && b.volgende !== TOEGESTAAN) {
        const na = b.tijd + (r.als.wacht ?? 0) * MIN;
        if (nu < na || r.als.akkoord) {
          db.prepare("UPDATE automatisch_rij SET volgende = ? WHERE id = ?").run(nu < na ? na : AKKOORD_NODIG, b.id);
          if (nu >= na) meld(r.user_id, "automatisch.melding", { titel: r.naam, tekst: "Een mail wacht op je akkoord.", link: "instellingen/automatisch", sleutel: `akkoord:${r.id}` });
          continue;
        }
      }
      if (teVaak(r, nu)) continue;
      try { await voerUit(r, f, nu); weg(); } catch (e) {
        if (!runtime.isLeader()) return;
        console.error("automatisch:", (e as Error).message);
        if (b.poging < WACHT.length) db.prepare("UPDATE automatisch_rij SET poging = poging + 1, volgende = ? WHERE id = ?").run(nu + WACHT[b.poging], b.id);
        else { weg(); mislukt(r, f, boodschap(e), nu); }
      }
    }
    // Een paar uur terug: na een herstart of storing gaat er niets verloren, en wat al gedaan is gebeurt niet nog eens.
    for (const r of [...actief("afspraak"), ...actief("tijd")]) {
      if (uit(r)) continue;
      const feiten = r.als.soort === "afspraak" ? afspraken(r.user_id, r.als, Math.max(r.sinds, nu - 6 * UUR), nu) : r.als.soort === "tijd" ? vastMoment(r, r.als, nu) : [];
      for (const f of feiten) {
        if (!runtime.isLeader()) return;
        if (db.prepare("SELECT 1 FROM automatisch_gedaan WHERE id = ?").get(gedaan(r, f.sleutel))) continue;
        if (teVaak(r, nu)) break;
        try { await voerUit(r, f, nu); } catch (e) { if (!runtime.isLeader()) return; console.error("automatisch:", (e as Error).message); mislukt(r, f, boodschap(e), nu); }
      }
    }
    if (nu - geruimd > UUR) { geruimd = nu; db.prepare("DELETE FROM automatisch_gedaan WHERE op < ?").run(nu - BEWAAR); }
  } finally { lopend = false; }
}
let geruimd = 0;
function vastMoment(r: Regel, als: Extract<Als, { soort: "tijd" }>, nu: number): Feit[] {
  const op = moment(als, nu, instellingen(r.user_id).tz, -1);
  return op > r.sinds && nu - op < 12 * UUR ? [{ sleutel: String(op), naam: r.naam, op, link: "instellingen/automatisch" }] : [];
}

/** De proef en de uitvoering gebruiken dezelfde voorwaarden. */
function pastMail(als: Extract<Als, { soort: "mail" }>, m: Mail) {
  return als.eenVan ? als.voorwaarden.some((v) => pastBij([v], m)) : pastBij(als.voorwaarden, m);
}
