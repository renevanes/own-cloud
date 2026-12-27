/**
 * Wat er in een agenda of takenlijst staat, zoals het tussen twee clouds heen en weer gaat. Eén regel per soort: lezen, nakijken en opslaan.
 *
 * Alles wat van buiten komt gaat eerst door `nagekeken`. Een veld dat de ander niet meestuurt (een oudere versie kent het nog niet) blijft zoals
 * het was. Wie een taak doet, reacties en gasten van een afspraak gaan niet mee: die gaan over mensen die de andere cloud niet kent.
 */
import crypto from "node:crypto";
import { validateRecurrence, type EventRow } from "../calendar/recurrence.js";
import { eisRuimteVrij } from "../calendar/samen.js";
import { db } from "../db.js";
import { resourceOwner } from "../delen/toegang.js";
import { REPEATS, type TaskRow } from "../taken/basis.js";
import { wisTeam } from "../taken/team.js";
import type { Kopie as Soort } from "./schaduw.js";

/** Zoveel mag er in één gedeelde agenda of lijst staan. */
export const MAX_DINGEN = 20_000;
export type Inhoud = Record<string, unknown>;
/** Een afspraak of taak hier: `naam` = hoe hij bij beide clouds heet als dat nergens anders vastligt. */
export interface Hier { ding: number; naam: string; hash: string; updated: number }
interface Werk {
  tabel: string; velden: readonly string[];
  rijen: (plek: number) => Rij[]; rij: (plek: number, ding: number) => Rij | undefined;
  nagekeken: (x: Record<string, unknown>) => Inhoud | null;
  nieuw: (plek: number, naam: string, x: Inhoud) => number; wijzig: (ding: number, x: Inhoud) => void; weg: (ding: number) => void;
}
type Rij = Record<string, unknown> & { id: number; updated: number };

const MIN = -2_208_988_800_000, MAX = 7_258_118_400_000;
const tijd = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= MIN && (v as number) <= MAX;
const tekst = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !v.includes("\0");
const leeg = (v: unknown, goed: (v: unknown) => boolean) => v === null || goed(v);
const zone = (v: unknown) => { if (typeof v !== "string" || v.length > 100) return false; try { new Intl.DateTimeFormat("nl-NL", { timeZone: v }); return true; } catch { return false; } };
/** Houdt alleen de velden over die er zijn en kloppen. Is er één fout, dan nemen we het hele ding niet aan. */
function pak(x: Record<string, unknown>, regels: Record<string, (v: unknown) => boolean>): Inhoud | null {
  const uit: Inhoud = {};
  for (const [veld, goed] of Object.entries(regels)) if (Object.hasOwn(x, veld)) { if (!goed(x[veld])) return null; uit[veld] = x[veld]; }
  return uit;
}
const zetten = (x: Inhoud) => Object.keys(x).map((k) => `"${k}" = @${k}`).join(", ");

const AFSPRAAK = ["title", "description", "location", "start", "end", "all_day", "tz", "rrule", "exdates", "reminder_min"] as const;
const TAAK = ["title", "note", "due", "remind_at", "repeat", "repeat_day", "tz", "done_at"] as const;
const DAG = /^\d{4}-\d{2}-\d{2}$/;
const dag = (v: unknown) => typeof v === "string" && DAG.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
/** Een herinnering die al voorbij is gaat niet alsnog af. */
const alGehad = (x: Inhoud, nu: number) => ("remind_at" in x ? { reminded_at: typeof x.remind_at === "number" && x.remind_at <= nu ? nu : null } : {});

const WERK: Record<Soort, Werk> = {
  calendar: {
    tabel: "events", velden: AFSPRAAK,
    rijen: (plek) => db.prepare("SELECT * FROM events WHERE calendar_id = ? ORDER BY id LIMIT ?").all(plek, MAX_DINGEN + 1) as Rij[],
    rij: (plek, ding) => db.prepare("SELECT * FROM events WHERE id = ? AND calendar_id = ?").get(ding, plek) as Rij | undefined,
    nagekeken: (x) => {
      const r = pak(x, { title: (v) => tekst(v, 1000), description: (v) => leeg(v, (w) => tekst(w, 64_000)), location: (v) => leeg(v, (w) => tekst(w, 64_000)), start: tijd, end: tijd, all_day: (v) => v === 0 || v === 1, tz: (v) => leeg(v, zone), rrule: (v) => leeg(v, (w) => tekst(w, 2000)),
        exdates: (v) => { try { const l = JSON.parse(v as string) as unknown; return typeof v === "string" && Array.isArray(l) && l.length <= 10_000 && l.every(tijd); } catch { return false; } }, reminder_min: (v) => leeg(v, (w) => Number.isSafeInteger(w) && (w as number) >= -525_600 && (w as number) <= 525_600) });
      return r;
    },
    nieuw: (plek, naam, x) => {
      const eigenaar = resourceOwner("calendar", plek)!, bezet = db.prepare("SELECT 1 FROM events WHERE user_id = ? AND uid = ?"), vol = { description: null, location: null, all_day: 0, tz: null, rrule: null, exdates: "[]", reminder_min: null, ...x };
      // Staat dezelfde afspraak al in een andere agenda van deze persoon, dan blijft die met rust. Een losse keer hoort bij zijn reeks.
      const [reeks, keer] = naam.split("#"), eigen = db.prepare("SELECT 1 FROM events WHERE uid = ? AND calendar_id = ?").get(reeks, plek);
      const uid = !bezet.get(eigenaar, naam) && (!keer || eigen || !bezet.get(eigenaar, reeks)) ? naam : `${plek}-${crypto.randomUUID()}`;
      return Number(db.prepare(`INSERT INTO events (uid, calendar_id, user_id, updated, ${AFSPRAAK.map((k) => `"${k}"`).join(", ")}) VALUES (@uid, @plek, @eigenaar, @nu, ${AFSPRAAK.map((k) => `@${k}`).join(", ")})`).run({ ...vol, uid, plek, eigenaar, nu: Date.now() }).lastInsertRowid);
    },
    wijzig: (ding, x) => { if (Object.keys(x).length) db.prepare(`UPDATE events SET ${zetten(x)}, updated = MAX(@_nu, updated + 1) WHERE id = @_id`).run({ ...x, _nu: Date.now(), _id: ding }); eisRuimteVrij(ding); },
    weg: (ding) => {
      const e = db.prepare("SELECT uid, user_id FROM events WHERE id = ?").get(ding) as { uid: string; user_id: number } | undefined; if (!e) return;
      if (e.uid.includes("#")) db.prepare("UPDATE events SET updated = MAX(?, updated + 1) WHERE user_id = ? AND uid = ?").run(Date.now(), e.user_id, e.uid.split("#")[0]); // zo merkt een telefoon het bij de reeks
      db.prepare("DELETE FROM events WHERE id = ?").run(ding);
    },
  },
  tasklist: {
    tabel: "tasks", velden: TAAK,
    rijen: (plek) => db.prepare("SELECT * FROM tasks WHERE list_id = ? AND deleted_at IS NULL ORDER BY id LIMIT ?").all(plek, MAX_DINGEN + 1) as Rij[],
    rij: (plek, ding) => db.prepare("SELECT * FROM tasks WHERE id = ? AND list_id = ? AND deleted_at IS NULL").get(ding, plek) as Rij | undefined,
    nagekeken: (x) => pak(x, { title: (v) => tekst(v, 1000) && !!(v as string).trim(), note: (v) => tekst(v, 64_000), due: (v) => leeg(v, dag), remind_at: (v) => leeg(v, tijd), repeat: (v) => (REPEATS as readonly unknown[]).includes(v), repeat_day: (v) => leeg(v, (w) => Number.isSafeInteger(w) && (w as number) >= 1 && (w as number) <= 31), tz: zone, done_at: (v) => leeg(v, tijd) }),
    nieuw: (plek, _naam, x) => {
      const nu = Date.now(), vol = { note: "", due: null, remind_at: null, repeat: "", repeat_day: null, tz: "Europe/Amsterdam", done_at: null, ...x };
      return Number(db.prepare(`INSERT INTO tasks (user_id, list_id, created, updated, reminded_at, ${TAAK.join(", ")}) VALUES (@eigenaar, @plek, @nu, @nu, @reminded_at, ${TAAK.map((k) => `@${k}`).join(", ")})`).run({ ...vol, reminded_at: null, ...alGehad(vol, nu), plek, eigenaar: resourceOwner("tasklist", plek), nu }).lastInsertRowid);
    },
    wijzig: (ding, x) => { const nu = Date.now(), alles = { ...x, ...alGehad(x, nu) }; if (Object.keys(x).length) db.prepare(`UPDATE tasks SET ${zetten(alles)}, updated = MAX(@_nu, updated + 1) WHERE id = @_id`).run({ ...alles, _nu: nu, _id: ding }); },
    // Naar de prullenbak van wie de lijst is, net als met iemand in dezelfde cloud.
    weg: (ding) => void db.prepare("UPDATE tasks SET deleted_at = ?, updated = MAX(?, updated + 1) WHERE id = ? AND deleted_at IS NULL").run(Date.now(), Date.now(), ding),
  },
};
const inhoudVan = (soort: Soort, r: Rij): Inhoud => Object.fromEntries(WERK[soort].velden.map((v) => [v, r[v] ?? null]));
const hash = (soort: Soort, r: Rij) => crypto.createHash("sha256").update(JSON.stringify(WERK[soort].velden.map((v) => r[v] ?? null))).digest("base64url").slice(0, 22);
const naamVan = (soort: Soort, r: Rij) => (soort === "calendar" ? String((r as unknown as EventRow).uid) : `taak-${(r as unknown as TaskRow).id}`);

const alsHier = (soort: Soort, r: Rij): Hier => ({ ding: r.id, naam: naamVan(soort, r), hash: hash(soort, r), updated: r.updated });
export const allesIn = (soort: Soort, plek: number): Hier[] => WERK[soort].rijen(plek).map((r) => alsHier(soort, r));
export const eenIn = (soort: Soort, plek: number, ding: number): (Hier & { inhoud: Inhoud }) | undefined => { const r = WERK[soort].rij(plek, ding); return r && { ...alsHier(soort, r), inhoud: inhoudVan(soort, r) }; };
/** Mag dit zo de database in? Bij een nieuw ding moeten titel en tijd erbij zijn. */
export function nagekeken(soort: Soort, x: unknown, was?: Inhoud): Inhoud | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const r = WERK[soort].nagekeken(x as Record<string, unknown>); if (!r) return null;
  const alles = { ...was, ...r } as Record<string, any>;
  if (typeof alles.title !== "string") return null;
  if (soort === "calendar") {
    if (!tijd(alles.start) || !tijd(alles.end) || alles.end < alles.start) return null;
    try { validateRecurrence(alles.rrule, alles.tz); } catch { return null; }
  } else if (typeof (alles.tz ?? "") !== "string") return null;
  return r;
}
export const maak = (soort: Soort, plek: number, naam: string, x: Inhoud) => WERK[soort].nieuw(plek, naam, x);
export const pasAan = (soort: Soort, ding: number, x: Inhoud) => WERK[soort].wijzig(ding, x);
export const gooiWeg = (soort: Soort, ding: number) => WERK[soort].weg(ding);
/** Weg zonder prullenbak: hier stond alleen een kopie van wat de ander wegdeed. */
export function wisKopie(soort: Soort, ding: number) { if (soort === "tasklist") { wisTeam([ding]); db.prepare("DELETE FROM tasks WHERE id = ?").run(ding); } else WERK[soort].weg(ding); }
/** Staan er gasten bij deze afspraak, dan wijzigt alleen deze cloud hem: de gasten horen het van hier. */
export const metGasten = (soort: Soort, ding: number) => soort === "calendar" && !!db.prepare("SELECT 1 FROM event_guests WHERE event_id = ?").get(ding);
