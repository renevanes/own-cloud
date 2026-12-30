/**
 * Agenda's, contacten en taken bijhouden: eenrichting, van een andere dienst naar je cloud. Aanmelden gaat via Koppelingen. Hoe we elke dienst lezen staat in google.ts en dav.ts; lezer.ts zegt wat zo'n lezer moet kunnen.
 *
 * Eerst kijken we alleen welke agenda's, adresboeken en takenlijsten er zijn. Pas als iemand kiest wat er mee moet, halen we iets op. Daarna
 * kijken we elke tien minuten of er iets veranderde, en eens per dag vergelijken we alles.
 *
 *  - Een agenda wordt hier een agenda die je volgt (calendar/volgen.ts): je kunt er niets in wijzigen en je krijgt er geen herinneringen van,
 *    want die geeft de dienst zelf al. `overnemen` maakt er een gewone agenda van, met herinneringen; dan stopt het bijhouden.
 *  - Een takenlijst wordt een gewone lijst. Wat daar verandert, verandert hier ook, behalve wat iemand hier zelf al wijzigde.
 *  - Contacten gaan via contacten/bijhouden.ts, met dezelfde regels.
 *  - Hier weggegooid komt niet terug. Daar weggegooid blijft hier, tenzij iemand koos dat het mee weg moet (`wissen`).
 */
import { importIcs } from "../calendar/ics.js";
import { dienstAgenda } from "../calendar/volgen.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { neemOver, rondAf, standVanBron } from "../contacten/bijhouden.js";
import { db } from "../db.js";
import { stopDelen } from "../delen/stoppen.js";
import { adem, zwaarRonde } from "../druk.js";
import { DaarWeg, Later } from "../gdrive/lezer.js";
import type { Koppeling } from "../koppelingen/basis.js";
import { koppeling } from "../koppelingen/index.js";
import { binnenIn } from "../omgevingen/binnen.js";
import { omgevingenBlocked, zetPlek } from "../omgevingen/index.js";
import { blocked as takenDicht } from "../taken/store.js";
import type { EventRow } from "../calendar/recurrence.js";
import { STANDAARD } from "../calendar/tijdzone.js";
import type { TaskRow } from "../taken/basis.js";
import { doetMee } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { alleLezers, bijToegang, lezer, type Lezer, type Plek, type Soort, type Stuk, type TaakDaar } from "./lezer.js";

const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR;
/** Zo vaak kijken we of er iets veranderde, en zo vaak of er een agenda of lijst bij kwam. */
export const ELKE = 10 * MIN;
const LIJST_ELKE = UUR;
/** Zoveel agenda's, adresboeken en lijsten kan iemand bijhouden, en zoveel mag er in één staan. */
export const MAX_AAN = 60;
const MAX_DINGEN = 20_000, MAX_TAKEN = 20_000, MAX_LIJSTEN = 100;
/** Staat een agenda zo lang niet meer in de lijst van de dienst, dan is hij daar echt weg. */
const ECHT_WEG = 3 * DAG;
/** Hoort een agenda bij een telefoon die zo lang niets stuurde, dan mag een andere telefoon hem overnemen. */
const STIL = 7 * DAG;
const NOOIT = 9e15;
export const FUNCTIE = "bijhouden-v1";
/** Staat als merk bij een agenda die iemand overneemt, tot de telefoon hem nog één keer heeft gestuurd (telefoon.ts). */
export const OVERNEMEN = "overnemen";

registreerVertrek({ id: "bijhouden", naam: "Agenda's, contacten en taken bijhouden", eigen: true, tabellen: ["bijhouden_ding", "bijhouden_plek", "bijhouden_bron"] });

export interface Bron { koppeling_id: string; user_id: number; dienst: string; naam: string; kfout: string | null; omgeving: number | null; wissen: number; gekozen: number; gekeken: number | null; wacht: number; fout: string | null }
export interface PlekRij {
  id: number; koppeling_id: string; user_id: number; soort: Soort; extern: string; adres: string | null; naam: string; kleur: string | null; eigen: number; voorstel: number; gewoon: number; aan: number;
  doel: number | null; merk: string | null; vol: number | null; gekeken: number | null; gelukt: number | null; mis: number; fout: string | null; dubbel: number | null; weg: number | null;
}
export interface Ding { extern: string; versie: string; hier: string | null; daar: string | null; weg: number }

export const blocked = () => takenDicht()
  ?? (runtime.featureMissing(FUNCTIE) || runtime.featureMissing("telefooncontacten-v1") ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
const BRON = "SELECT b.*, k.dienst, k.naam, k.fout AS kfout FROM bijhouden_bron b JOIN koppelingen k ON k.id = b.koppeling_id";
export const bron = (id: string) => db.prepare(`${BRON} WHERE b.koppeling_id = ?`).get(id) as Bron | undefined;
export const bronnenVan = (userId: number) => db.prepare(`${BRON} WHERE b.user_id = ? ORDER BY b.gemaakt, b.koppeling_id`).all(userId) as Bron[];
export const plekkenVan = (id: string) => db.prepare("SELECT * FROM bijhouden_plek WHERE koppeling_id = ? ORDER BY soort, eigen DESC, gewoon DESC, naam COLLATE NOCASE, id").all(id) as PlekRij[];
export const plek = (id: number) => db.prepare("SELECT * FROM bijhouden_plek WHERE id = ?").get(id) as PlekRij | undefined;
const lezerVan = (b: Pick<Bron, "dienst">): Lezer => { const l = lezer(b.dienst); if (!l) throw new Error(`Onbekende dienst: ${b.dienst}`); return l; };
const zet = (tabel: "bijhouden_bron" | "bijhouden_plek", id: string | number, v: Record<string, unknown>) => { const n = Object.keys(v); db.prepare(`UPDATE ${tabel} SET ${n.map((x) => `${x} = ?`).join(", ")} WHERE ${tabel === "bijhouden_bron" ? "koppeling_id" : "id"} = ?`).run(...Object.values(v), id); };
export const zetBron = (id: string, v: Partial<Bron>) => zet("bijhouden_bron", id, v);
export const zetRij = (p: PlekRij, v: Partial<PlekRij>) => { zet("bijhouden_plek", p.id, v); Object.assign(p, v); };
/** Zo heet deze plek als bron van contacten. */
export const toestel = (p: Pick<PlekRij, "id">) => `bijhouden:${p.id}`;

/** Vanaf nu kijken we bij dit account. Ophalen begint pas als iemand kiest wat er mee moet. */
export function begin(userId: number, id: string) {
  db.prepare("INSERT INTO bijhouden_bron (koppeling_id, user_id, gemaakt) VALUES (?,?,?) ON CONFLICT(koppeling_id) DO UPDATE SET gekeken = NULL, wacht = 0, fout = NULL").run(id, userId, Date.now());
}
/** Een dienst waar je zelf inlogt (dav.ts) doet mee zodra de koppeling er is. */
export function zorg(userId?: number): boolean {
  const zelf = alleLezers().filter((d) => d.startsWith("dav-"));
  const nieuw = db.prepare(`SELECT id, user_id FROM koppelingen WHERE gelukt IS NOT NULL AND dienst IN (${zelf.map(() => "?").join()}) AND id NOT IN (SELECT koppeling_id FROM bijhouden_bron) ${userId ? "AND user_id = ?" : ""}`).all(...zelf, ...(userId ? [userId] : [])) as { id: string; user_id: number }[];
  for (const k of nieuw) begin(k.user_id, k.id);
  return !!nieuw.length;
}
bijToegang.klaar = (userId, id) => { if (!blocked()) { begin(userId, id); gauw(); } };
/** Niet wachten op de volgende ronde. */
export function gauw() { setTimeout(() => void bijhoudenRonde().catch((e) => console.error("bijhouden:", (e as Error).message)), 50).unref(); }

// ───────── Kiezen ─────────

const LEEG_PLEK = { merk: null, vol: null, gekeken: null, gelukt: null, mis: 0, fout: null, dubbel: null } as const;
const KLEUR = /^#[0-9a-f]{6}$/i;
const wisDingen = (p: PlekRij) => db.prepare("DELETE FROM bijhouden_ding WHERE plek_id = ?").run(p.id);

function nieuweAgenda(b: Bron, p: PlekRij): number {
  const id = Number(db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?,?,?)").run(p.naam, KLEUR.test(p.kleur ?? "") ? p.kleur : "#2f6db3", b.user_id).lastInsertRowid);
  // Een nummer kan opnieuw gebruikt worden: wat er nog naar een weggegooide agenda wees, hoort niet bij deze.
  db.prepare("UPDATE bijhouden_plek SET aan = 0, doel = NULL WHERE soort = 'agenda' AND doel = ?").run(id);
  // De ronde van volgen.ts blijft er van af (`volgende`); `bron` zegt of het je eigen agenda is, voor wanneer je bezet bent.
  db.prepare("INSERT INTO agenda_volgen (calendar_id, user_id, soort, bron, volgende, gemaakt) VALUES (?,?,'dienst',?,?,?)").run(id, b.user_id, p.eigen ? "eigen" : "", NOOIT, Date.now());
  if (b.omgeving && !omgevingenBlocked()) zetPlek(b.user_id, "agenda", id, b.omgeving);
  return id;
}
/** De gewone lijst van het account komt in Mijn taken, een andere in de lijst met dezelfde naam. Zo sluit het aan op wat eerder geïmporteerd is. */
function nieuweLijst(b: Bron, p: PlekRij): number {
  const binnen = binnenIn(b.user_id, b.omgeving ?? undefined), vast = binnen.lijst(), bezet = new Set(db.prepare("SELECT doel FROM bijhouden_plek WHERE user_id = ? AND soort = 'taken' AND doel IS NOT NULL").pluck().all(b.user_id) as number[]);
  if (p.gewoon && !bezet.has(vast ?? 0)) return vast ?? 0;
  const er = (db.prepare("SELECT id FROM task_lists WHERE user_id = ? AND name = ? ORDER BY id").pluck().all(b.user_id, p.naam) as number[]).find((id) => !bezet.has(id));
  if (er) return er;
  if ((db.prepare("SELECT COUNT(*) FROM task_lists WHERE user_id = ?").pluck().get(b.user_id) as number) >= MAX_LIJSTEN) throw Object.assign(new Error(`Je kunt hooguit ${MAX_LIJSTEN} lijsten maken`), { statusCode: 400 });
  const id = Number(db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(b.user_id, p.naam.slice(0, 100), Date.now()).lastInsertRowid);
  binnen.zet("takenlijst", id); return id;
}
function aanzetten(b: Bron, p: PlekRij) {
  if (p.soort === "agenda") { wisDingen(p); zetRij(p, { ...LEEG_PLEK, aan: 1, doel: nieuweAgenda(b, p) }); return; }
  const lijst = p.soort === "contacten" ? null : p.doel !== null && (p.doel === 0 || db.prepare("SELECT 1 FROM task_lists WHERE id = ? AND user_id = ?").get(p.doel, b.user_id)) ? p.doel : nieuweLijst(b, p);
  zetRij(p, { ...LEEG_PLEK, aan: 1, doel: lijst });
}
/** Een agenda die je niet meer bijhoudt gaat hier weg: hij was een kopie waar je niets in kon wijzigen. Taken en contacten blijven, die kun je hier gewijzigd hebben. */
function uitzetten(p: PlekRij) {
  if (p.soort === "agenda" && p.doel !== null) {
    db.prepare("DELETE FROM calendars WHERE id = ? AND user_id = ? AND id IN (SELECT calendar_id FROM agenda_volgen WHERE soort = 'dienst')").run(p.doel, p.user_id); stopDelen("calendar", p.doel); wisDingen(p);
  }
  if (p.soort === "contacten") rondAf(p.user_id, toestel(p), []);
  zetRij(p, { ...LEEG_PLEK, aan: 0, doel: p.soort === "agenda" ? null : p.doel });
}
export function kies(b: Bron, o: { aan?: number[]; wissen?: boolean; omgeving?: number }) {
  db.transaction(() => {
    if (o.omgeving !== undefined) { zetBron(b.koppeling_id, { omgeving: o.omgeving || null }); b.omgeving = o.omgeving || null; }
    if (o.wissen !== undefined) zetBron(b.koppeling_id, { wissen: o.wissen ? 1 : 0 });
    if (!o.aan) return;
    const wil = new Set(o.aan), elders = db.prepare("SELECT COUNT(*) FROM bijhouden_plek WHERE user_id = ? AND aan = 1 AND koppeling_id <> ?").pluck().get(b.user_id, b.koppeling_id) as number;
    if (elders + wil.size > MAX_AAN) throw Object.assign(new Error(`Je kunt hooguit ${MAX_AAN} agenda's, adresboeken en lijsten bijhouden`), { statusCode: 400 });
    for (const p of plekkenVan(b.koppeling_id)) if (wil.has(p.id) && !p.aan) aanzetten(b, p); else if (!wil.has(p.id) && p.aan) uitzetten(p);
    zetBron(b.koppeling_id, { gekozen: 1 });
  })();
}

// ───────── Wat er daar is ─────────

const leesPlekken = async (b: Bron, k: Koppeling) => zetPlekken(b, await lezerVan(b).plekken(k));
/** `van`: de telefoon die dit stuurt (telefoon.ts). Een agenda hoort bij één telefoon; een andere neemt hem pas over als hij daar weg is, of als die lang niets stuurde. */
export function zetPlekken(b: Bron, daar: Plek[], van?: string) {
  const nu = Date.now(), bezet = (p: PlekRij) => !!van && !!p.aan && p.adres !== van && !p.weg && nu - (p.gekeken ?? 0) < STIL;
  db.transaction(() => {
    if (!bron(b.koppeling_id)) return;
    const er = new Map(plekkenVan(b.koppeling_id).filter((p) => !bezet(p)).map((p) => [`${p.soort} ${p.extern}`, p])), gezien = new Set<number>();
    for (const d of daar.slice(0, 500)) {
      const p = er.get(`${d.soort} ${d.extern}`), v = { naam: d.naam.replace(/\s+/g, " ").trim().slice(0, 120) || "Zonder naam", kleur: d.kleur ?? null, adres: d.adres ?? null, eigen: d.vanAnder ? 0 : 1, voorstel: d.voorstel ? 1 : 0, gewoon: d.gewoon ? 1 : 0 };
      if (!p) { db.prepare("INSERT OR IGNORE INTO bijhouden_plek (koppeling_id, user_id, soort, extern, naam, kleur, adres, eigen, voorstel, gewoon, gemaakt) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(b.koppeling_id, b.user_id, d.soort, d.extern, ...Object.values(v), nu); continue; }
      gezien.add(p.id);
      // Daar een andere naam: hier ook, als hij hier nog zo heette.
      if (v.naam !== p.naam && p.aan && p.doel) db.prepare(`UPDATE ${p.soort === "agenda" ? "calendars" : "task_lists"} SET name = ? WHERE id = ? AND user_id = ? AND name = ?`).run(v.naam, p.doel, p.user_id, p.naam);
      if (Object.entries(v).some(([n, w]) => p[n as "naam"] !== w) || p.weg) zetRij(p, { ...v, weg: null });
    }
    for (const p of er.values()) if (!gezien.has(p.id) && (!van || p.adres === van)) {
      if (!p.weg) zetRij(p, { weg: nu });
      // Echt weg: wat hier staat blijft, en een agenda is dan gewoon van jou.
      else if (nu - p.weg > ECHT_WEG) { if (p.aan && p.soort === "contacten") rondAf(p.user_id, toestel(p), []); if (p.aan && p.soort === "agenda" && p.doel) wordtEigen(p.doel); wisDingen(p); db.prepare("DELETE FROM bijhouden_plek WHERE id = ?").run(p.id); }
    }
    zetBron(b.koppeling_id, { gekeken: nu });
  })();
}

// ───────── Neerzetten ─────────

const bewaarDing = (p: PlekRij, s: Stuk, hier: string | null, daar: string | null) => db.prepare(`INSERT INTO bijhouden_ding (plek_id, extern, user_id, versie, hier, daar, weg) VALUES (?,?,?,?,?,?,0)
  ON CONFLICT(plek_id, extern) DO UPDATE SET versie = excluded.versie, hier = excluded.hier, daar = excluded.daar, weg = 0`).run(p.id, s.id, p.user_id, s.versie, hier, daar);
const dingVan = (p: PlekRij, extern: string) => db.prepare("SELECT extern, versie, hier, daar, weg FROM bijhouden_ding WHERE plek_id = ? AND extern = ?").get(p.id, extern) as Ding | undefined;
/** Staat er in plaats van wat daar stond, als we iets niet konden lezen. */
const MIS = "mis";
/** Een afspraak met alle keren die apart gewijzigd zijn (daar staat "#" en het moment achter, zie ics.ts). */
const REEKS = "user_id = ? AND calendar_id = ? AND (uid = ? OR (uid >= ? AND uid < ?))";
const reeks = (p: PlekRij, uid: string) => [p.user_id, p.doel, uid, `${uid}#`, `${uid}$`] as const;
/** Hiermee begint het nummer van een afspraak in een agenda die je volgt, net als in volgen.ts. */
const voorUid = (agenda: number) => ["volg", agenda, ":"].join("");
const uids = (d?: Ding) => (d?.hier ? JSON.parse(d.hier) as string[] : []);

export function zetAfspraak(p: PlekRij, s: Stuk, herinnering: boolean) {
  const gezien = new Set<string>(); let mis = !!s.mis;
  if (s.ics) try { mis = importIcs(s.ics, p.doel!, p.user_id, { volgt: { voor: voorUid(p.doel!), gezien, herinnering } }).skipped > 0 && !gezien.size; } catch (e) { if (!(e as { statusCode?: number }).statusCode) throw e; mis = true; }
  const nu = [...new Set([...gezien].map((u) => u.split("#")[0]))];
  for (const u of new Set([...uids(dingVan(p, s.id)), ...nu])) for (const e of db.prepare(`SELECT id, uid FROM events WHERE ${REEKS}`).all(...reeks(p, u)) as { id: number; uid: string }[]) if (!gezien.has(e.uid)) db.prepare("DELETE FROM events WHERE id = ?").run(e.id);
  bewaarDing(p, s, JSON.stringify(nu), mis ? MIS : null);
}

/** De afspraken die hier bij een afspraak daar horen, ook de keren van een reeks die apart gewijzigd zijn. */
export const afsprakenVan = (p: PlekRij, d: Ding) => uids(d).flatMap((u) => db.prepare(`SELECT * FROM events WHERE ${REEKS}`).all(...reeks(p, u)) as EventRow[]);
export function afspraakWeg(p: PlekRij, d: Ding) {
  for (const e of afsprakenVan(p, d)) db.prepare("DELETE FROM events WHERE id = ?").run(e.id);
  db.prepare("DELETE FROM bijhouden_ding WHERE plek_id = ? AND extern = ?").run(p.id, d.extern);
}
export const dingenVan = (p: PlekRij) => db.prepare("SELECT extern, versie, hier, daar, weg FROM bijhouden_ding WHERE plek_id = ?").all(p.id) as Ding[];

const taakVan = (d?: Ding) => (d?.daar && d.daar !== MIS ? JSON.parse(d.daar) as TaakDaar : null);
const taakHier = (id: string | null) => (id === null ? undefined : db.prepare("SELECT * FROM tasks WHERE id = ?").get(Number(id)) as TaskRow | undefined);
function zetTaak(p: PlekRij, s: Stuk) {
  const er = dingVan(p, s.id), t = s.taak, nu = Date.now(); if (!t?.titel) return bewaarDing(p, s, er?.hier ?? null, s.mis || t ? MIS : null);
  const daar = JSON.stringify(t), lijst = p.doel || null;
  if (er?.hier) {
    const h = taakHier(er.hier), toen = taakVan(er);
    if (h && !h.deleted_at && toen) {
      // Alleen wat daar veranderde, en alleen als het hier nog was zoals toen.
      const v = { ...(t.titel !== toen.titel && h.title === toen.titel ? { title: t.titel } : {}), ...(t.notitie !== toen.notitie && h.note === toen.notitie ? { note: t.notitie } : {}), ...(t.datum !== toen.datum && h.due === toen.datum ? { due: t.datum } : {}),
        ...(!!t.klaar !== !!toen.klaar && !!h.done_at === !!toen.klaar ? { done_at: t.klaar } : {}) };
      if (Object.keys(v).length) db.prepare(`UPDATE tasks SET ${Object.keys(v).map((x) => `${x} = ?`).join(", ")}, updated = ? WHERE id = ?`).run(...Object.values(v), nu, h.id);
    }
    // Hier in de prullenbak: onthouden wat er stond, dan komt de wijziging mee als hij terugkomt.
    return bewaarDing(p, s, er.hier, h?.deleted_at ? er.daar : daar);
  }
  // Stond hij er al, bijvoorbeeld uit een import? Dan komt hij niet dubbel.
  const al = db.prepare(`SELECT id FROM tasks WHERE user_id = ? AND list_id IS ? AND title = ? AND due IS ? AND (done_at IS NULL) = ? AND deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM bijhouden_ding d WHERE d.user_id = tasks.user_id AND d.hier = CAST(tasks.id AS TEXT)) ORDER BY id LIMIT 1`).pluck().get(p.user_id, lijst, t.titel, t.datum, t.klaar ? 0 : 1) as number | undefined;
  if (al) return bewaarDing(p, s, String(al), daar);
  if ((db.prepare("SELECT COUNT(*) FROM tasks WHERE user_id = ?").pluck().get(p.user_id) as number) >= MAX_TAKEN) return bewaarDing(p, s, null, MIS);
  const r = db.prepare("INSERT INTO tasks (user_id, list_id, title, note, due, repeat, tz, done_at, created, updated) VALUES (?,?,?,?,?,'',?,?,?,?)").run(p.user_id, lijst, t.titel, t.notitie, t.datum, STANDAARD, t.klaar, nu, nu);
  bewaarDing(p, s, String(r.lastInsertRowid), daar);
}
/** Daar weggegooid. Hier ook, als iemand dat koos en er hier niets aan gewijzigd is; dan staat hij nog in de prullenbak. */
function taakWeg(p: PlekRij, d: Ding, wissen: boolean) {
  const h = wissen ? taakHier(d.hier) : undefined, toen = taakVan(d);
  if (h && !h.deleted_at && toen && h.title === toen.titel && h.note === toen.notitie && h.due === toen.datum && !!h.done_at === !!toen.klaar) {
    db.prepare("UPDATE tasks SET deleted_at = ?, updated = ? WHERE id = ?").run(Date.now(), Date.now(), h.id); db.prepare("DELETE FROM bijhouden_ding WHERE plek_id = ? AND extern = ?").run(p.id, d.extern);
  } else db.prepare("UPDATE bijhouden_ding SET weg = 1 WHERE plek_id = ? AND extern = ?").run(p.id, d.extern);
}
/** Zelf ooit geïmporteerd? Dan staan dezelfde afspraken ook in een eigen agenda. */
function dubbel(p: PlekRij): number | null {
  const n = db.prepare("SELECT COUNT(*) FROM events WHERE calendar_id = ?").pluck().get(p.doel) as number;
  const r = db.prepare(`SELECT e.calendar_id AS id, COUNT(*) AS n FROM events e JOIN events f ON f.user_id = e.user_id AND f.uid = ? || e.uid WHERE e.user_id = ? AND e.calendar_id IN (SELECT id FROM calendars WHERE user_id = ? AND id NOT IN (SELECT calendar_id FROM agenda_volgen))
    GROUP BY e.calendar_id ORDER BY n DESC LIMIT 1`).get(voorUid(p.doel!), p.user_id, p.user_id) as { id: number; n: number } | undefined;
  return r && r.n >= Math.max(3, n / 4) ? r.id : null;
}
/** Haalt uit die eigen agenda weg wat precies zo in de bijgehouden agenda staat. Wat iemand hier wijzigde of zelf toevoegde blijft. */
export function ontdubbel(p: PlekRij): number {
  if (!p.dubbel || !p.doel) return 0;
  const n = db.prepare(`DELETE FROM events WHERE calendar_id = ? AND user_id = ? AND EXISTS (SELECT 1 FROM events f WHERE f.user_id = events.user_id AND f.calendar_id = ? AND f.uid = ? || events.uid
    AND f.title = events.title AND f.start = events.start AND f.all_day = events.all_day AND (f.end = events.end OR (f.all_day = 1 AND MAX(f.end, f.start + 86400000) = MAX(events.end, events.start + 86400000))) AND f.rrule IS events.rrule AND COALESCE(f.location, '') = COALESCE(events.location, ''))`).run(p.dubbel, p.user_id, p.doel, voorUid(p.doel!)).changes;
  zetRij(p, { dubbel: null }); return n;
}

// ───────── Kijken wat er veranderde ─────────

/** Bijwerken van één agenda, lijst of adresboek. Eens per dag vergelijken we alles: dan komt ook goed wat een dienst niet als verandering meldde. */
async function kijk(b: Bron, p: PlekRij, k: Koppeling, o: { herinnering?: boolean } = {}) {
  const nu = Date.now(), alles = o.herinnering || !p.vol || nu - p.vol > DAG, aan = () => { const r = plek(p.id); return !!r?.aan && r.doel === p.doel; };
  const stand = await lezerVan(b).lees(k, p, alles ? null : p.merk);
  if (!aan()) return;
  if (!stand) return zetRij(p, { gekeken: nu, gelukt: nu, fout: null });
  if (stand.alles.size > MAX_DINGEN) throw Object.assign(new Error("Hier staat te veel in om bij te houden"), { statusCode: 400 });
  const dingen = new Map(dingenVan(p).map((d) => [d.extern, d])), contact = p.soort === "contacten";
  const bekend = new Map([...dingen.values()].map((d) => [d.extern, d.versie])); if (contact) for (const r of standVanBron(p.user_id, toestel(p)).rijen) bekend.set(r.sleutel, r.hash);
  const nieuw = [...stand.alles].filter(([id, versie]) => o.herinnering || bekend.get(id) !== versie || dingen.get(id)?.weg).map(([id]) => id);
  const rekening = lezerVan(b).rekening?.(k) || `dav|${p.id}`;
  for await (const stapel of nieuw.length ? stand.haal(nieuw) : []) {
    if (!aan()) return;
    db.transaction(() => {
      if (!contact) { for (const s of stapel) if (p.soort === "agenda") zetAfspraak(p, s, !!o.herinnering); else zetTaak(p, s); return; }
      const wel = stapel.filter((s) => s.contact);
      if (wel.length) neemOver(p.user_id, { toestel: toestel(p), rekening, omgeving: b.omgeving ?? undefined }, wel.map((s) => ({ sleutel: s.id, hash: s.versie, naam: s.contact!.naam, details: s.contact!.details, foto: s.contact!.foto })));
      const er = new Map(standVanBron(p.user_id, toestel(p)).rijen.map((r) => [r.sleutel, r.hash]));
      for (const s of stapel) if (er.get(s.id) === s.versie) db.prepare("DELETE FROM bijhouden_ding WHERE plek_id = ? AND extern = ?").run(p.id, s.id); else bewaarDing(p, s, null, s.mis || s.contact ? MIS : null);
    })();
    await adem();
  }
  if (!aan()) return;
  db.transaction(() => {
    const weg = [...dingen.values()].filter((d) => !d.weg && !stand.alles.has(d.extern)), wissen = !!bron(b.koppeling_id)?.wissen && stand.alles.size > 0;
    for (const d of weg) if (p.soort === "taken") taakWeg(p, d, wissen); else afspraakWeg(p, d);
    if (contact) rondAf(p.user_id, toestel(p), [{ rekening, sleutels: [...stand.alles.keys()] }], wissen);
    klaarMet(p, { merk: stand.merk, ...(alles ? { vol: nu } : {}) });
  })();
}
/** Alles is vergeleken: dit is de nieuwe stand. */
export function klaarMet(p: PlekRij, v: Partial<PlekRij>) {
  const nu = Date.now(), mis = db.prepare("SELECT COUNT(*) FROM bijhouden_ding WHERE plek_id = ? AND daar = ? AND weg = 0").pluck().get(p.id, MIS) as number;
  zetRij(p, { ...v, gekeken: nu, gelukt: nu, fout: null, mis, ...(p.soort === "agenda" ? { dubbel: dubbel(p) } : {}) });
}

/** De zin voor wie het leest. Zonder eigen zin is het een fout van ons: die komt in het logboek. */
function zin(e: unknown): string {
  if ((e as { statusCode?: number }).statusCode) return (e as Error).message;
  console.error("bijhouden:", (e as { code?: string }).code ?? (e as Error).message); return "Er ging iets mis. We proberen het vanzelf opnieuw.";
}
/** Ligt het aan het hele account (geen verbinding, wachtwoord klopt niet, even te druk), of alleen aan deze agenda of lijst? */
const helemaal = (e: unknown) => e instanceof Later || [401, 502, 503].includes((e as { statusCode?: number }).statusCode ?? 0);
async function eenPlek(b: Bron, p: PlekRij, k: Koppeling, o = {}) {
  try { await kijk(b, p, k, o); } catch (e) {
    if (isNotLeader(e) || helemaal(e)) throw e;
    zetRij(p, { gekeken: Date.now(), fout: e instanceof DaarWeg ? "Dit staat daar niet meer. Wat hier al is, blijft staan." : zin(e) });
  }
  if (p.soort === "agenda") db.prepare("UPDATE agenda_volgen SET gelukt = ?, fout = ? WHERE calendar_id = ? AND soort = 'dienst'").run(p.gelukt, p.fout, p.doel);
}
const tijdVoor = (p: PlekRij, nu: number) => !!p.aan && nu - (p.gekeken ?? 0) >= ELKE;
async function eenBron(b: Bron) {
  try {
    const k = koppeling(b.user_id, b.koppeling_id);
    if (Date.now() - (b.gekeken ?? 0) >= LIJST_ELKE) await leesPlekken(b, k);
    for (const { id } of plekkenVan(b.koppeling_id)) { const p = plek(id); if (p && tijdVoor(p, Date.now())) { await eenPlek(b, p, k); await adem(); } if (!runtime.isLeader()) return; }
    if (b.fout) zetBron(b.koppeling_id, { fout: null });
  } catch (e) {
    if (isNotLeader(e) || !bron(b.koppeling_id)) return;
    // Een aanmelding die niet meer geldt staat bij de koppeling zelf, met een melding.
    zetBron(b.koppeling_id, { wacht: Date.now() + (e instanceof Later ? e.seconden * 1000 : ELKE), ...((e as { statusCode?: number }).statusCode === 401 ? {} : { fout: zin(e) }) });
  }
}

/** Ontkoppeld, of hier zelf een agenda of lijst weggegooid: dan houden we die niet meer bij. Wat er staat blijft, en is gewoon van jou. */
function ruimOp() {
  db.transaction(() => {
    const los = db.prepare("SELECT * FROM bijhouden_plek WHERE koppeling_id NOT IN (SELECT id FROM koppelingen)").all() as PlekRij[];
    for (const p of los) { if (p.soort === "contacten") rondAf(p.user_id, toestel(p), []); wisDingen(p); db.prepare("DELETE FROM bijhouden_plek WHERE id = ?").run(p.id); }
    if (db.prepare("SELECT 1 FROM bijhouden_bron WHERE koppeling_id NOT IN (SELECT id FROM koppelingen) LIMIT 1").get()) db.prepare("DELETE FROM bijhouden_bron WHERE koppeling_id NOT IN (SELECT id FROM koppelingen)").run();
    const weg = db.prepare(`SELECT * FROM bijhouden_plek WHERE aan = 1 AND ((soort = 'agenda' AND doel NOT IN (SELECT calendar_id FROM agenda_volgen WHERE soort = 'dienst')) OR (soort = 'taken' AND doel <> 0 AND doel NOT IN (SELECT id FROM task_lists)))`).all() as PlekRij[];
    for (const p of weg) { if (p.soort === "agenda") wisDingen(p); zetRij(p, { ...LEEG_PLEK, aan: 0, doel: null }); }
    for (const p of db.prepare("SELECT * FROM bijhouden_plek WHERE aan = 1 AND merk = ? AND gekeken < ?").all(OVERNEMEN, Date.now() - DAG) as PlekRij[]) wordtVanJou(p);
    const vrij = db.prepare("SELECT calendar_id FROM agenda_volgen WHERE soort = 'dienst' AND calendar_id NOT IN (SELECT doel FROM bijhouden_plek WHERE soort = 'agenda' AND aan = 1 AND doel IS NOT NULL)").pluck().all() as number[];
    for (const id of vrij) wordtEigen(id);
  })();
}
/** De agenda is vanaf nu een gewone agenda. De afspraken krijgen hun eigen nummer terug, zodat een latere import ze herkent. */
function wordtEigen(agenda: number) {
  const voor = voorUid(agenda), terug = db.prepare("UPDATE OR IGNORE events SET uid = ? || substr(uid, ?) WHERE calendar_id = ? AND uid LIKE ? || '%'");
  // Staat een afspraak ook in een andere agenda, dan is zijn nummer al bezet.
  terug.run("", voor.length + 1, agenda, voor); terug.run(["kopie", agenda, "-", Date.now(), ":"].join(""), voor.length + 1, agenda, voor);
  db.prepare("DELETE FROM agenda_volgen WHERE calendar_id = ? AND soort = 'dienst'").run(agenda);
}
/** Wat hier weggegooid is toch weer ophalen. Een taak die nog in de prullenbak ligt, komt daaruit terug zoals hij was. */
export function terughalen(p: PlekRij, weg: string) {
  db.transaction(() => {
    if (p.soort === "taken") {
      db.prepare(`UPDATE bijhouden_ding SET versie = '' WHERE plek_id = ? AND ${weg}`).run(p.id);
      db.prepare(`UPDATE tasks SET deleted_at = NULL, updated = ? WHERE user_id = ? AND deleted_at IS NOT NULL AND id IN (SELECT CAST(hier AS INTEGER) FROM bijhouden_ding WHERE plek_id = ? AND ${weg})`).run(Date.now(), p.user_id, p.id);
      db.prepare(`DELETE FROM bijhouden_ding WHERE plek_id = ? AND ${weg}`).run(p.id);
    }
    zetRij(p, { merk: null, vol: null, gekeken: null });
  })();
}
/** Voortaan hier bijhouden: nog één keer alles ophalen, nu met de herinneringen, en daarna is het een gewone agenda. */
export async function neemAgendaOver(p: PlekRij) {
  const b = bron(p.koppeling_id)!, l = lezerVan(b);
  if (l.neemOver) return l.neemOver(p.id);
  await kijk(b, p, koppeling(p.user_id, p.koppeling_id), { herinnering: true }); wordtVanJou(p);
}
export function wordtVanJou(p: PlekRij) {
  const doel = p.doel; db.transaction(() => { if (doel === null || !plek(p.id)?.aan) return; wisDingen(p); zetRij(p, { ...LEEG_PLEK, aan: 0, doel: null }); wordtEigen(doel); })();
}
// "Nu bijwerken" bij de agenda zelf.
dienstAgenda.werkBij = async (agenda) => {
  const p = db.prepare("SELECT * FROM bijhouden_plek WHERE soort = 'agenda' AND aan = 1 AND doel = ?").get(agenda) as PlekRij | undefined, b = p && bron(p.koppeling_id); if (!p || !b || blocked() || lezerVan(b).stuurt) return;
  try { await eenPlek(b, p, koppeling(b.user_id, b.koppeling_id)); } catch (e) { if (!isNotLeader(e)) db.prepare("UPDATE agenda_volgen SET fout = ? WHERE calendar_id = ? AND soort = 'dienst'").run(zin(e), agenda); }
};

let loopt: Promise<void> | null = null, nogEens = false;
/** Eén ronde tegelijk. Loopt er al een, dan komt er meteen nog een achteraan, en is dit klaar als die ook klaar is. */
export function bijhoudenRonde(): Promise<void> {
  if (loopt) { nogEens = true; return loopt; }
  return (loopt = (async () => { try { do { nogEens = false; await ronde(); } while (nogEens); } finally { loopt = null; } })());
}
async function ronde() {
  if (!runtime.isLeader() || blocked()) return;
  zorg(); ruimOp();
  const nu = Date.now(), kan = (db.prepare(`${BRON} WHERE k.fout IS NULL AND b.wacht <= ? ORDER BY COALESCE(b.gekeken, 0)`).all(nu) as Bron[])
    .filter((b) => lezer(b.dienst) && !lezer(b.dienst)!.stuurt && doetMee(b.user_id, lezer(b.dienst)!.vooraf) && (nu - (b.gekeken ?? 0) >= LIJST_ELKE || plekkenVan(b.koppeling_id).some((p) => tijdVoor(p, nu))));
  if (kan.length) await zwaarRonde("bijhouden", async () => { for (const { koppeling_id } of kan) { const b = bron(koppeling_id); if (b && !b.kfout) await eenBron(b); await adem(); } });
}
/** Meteen kijken: bij dit account, of bij allemaal. */
export function kijkNu(id?: string) {
  const zelf = alleLezers().filter((d) => !lezer(d)!.stuurt), waar = `koppeling_id IN (SELECT id FROM koppelingen WHERE dienst IN (${zelf.map(() => "?").join()})) ${id ? "AND koppeling_id = ?" : ""}`, w = [...zelf, ...(id ? [id] : [])];
  db.prepare(`UPDATE bijhouden_bron SET gekeken = NULL, wacht = 0 WHERE ${waar}`).run(...w); db.prepare(`UPDATE bijhouden_plek SET gekeken = NULL WHERE aan = 1 AND ${waar}`).run(...w); gauw();
}
