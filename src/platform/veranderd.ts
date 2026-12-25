// taal: niet vertalen (alleen SQL)
/**
 * Wat er verandert, voor de seintjes naar andere programma's (seintjes.ts). Triggers op deze databaseverbinding zetten een seintje klaar in
 * dezelfde transactie als de wijziging: geen seintje voor iets wat niet doorging, en geen wijziging zonder seintje, ook niet via een
 * mailprogramma of telefoon. Iets nieuws erbij: een regel in BRONNEN.
 */
import crypto from "node:crypto";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import type { Recht } from "./sleutels.js";

type Actie = "created" | "updated" | "deleted" | "completed" | "received";
interface Bron { tabel: string; wat: string; recht: Recht; /** Kolommen waarvan een wijziging telt. */ velden: string[]; prullenbak: boolean; extra?: { actie: Actie; op: string; als: string }[]; alleen?: Actie[] }
const VANDAAG = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) - 86400000";
const BRONNEN: Bron[] = [
  { tabel: "events", wat: "event", recht: "calendar:read", velden: ["calendar_id", "title", "description", "location", "start", "end", "all_day", "tz", "rrule", "exdates", "reminder_min"], prullenbak: false },
  { tabel: "tasks", wat: "task", recht: "tasks:read", velden: ["title", "note", "due", "remind_at", "repeat", "list_id"], prullenbak: true, extra: [{ actie: "completed", op: "UPDATE", als: "NEW.done_at IS NOT NULL AND OLD.done_at IS NULL" }] },
  { tabel: "user_notes", wat: "note", recht: "notes:read", velden: ["title", "body"], prullenbak: true },
  { tabel: "contacts", wat: "contact", recht: "contacts:read", velden: ["vcard", "name"], prullenbak: false },
  { tabel: "files", wat: "file", recht: "files:read", velden: ["name", "parent_id", "sha256"], prullenbak: true },
  { tabel: "photos", wat: "photo", recht: "photos:read", velden: ["description", "taken_at", "is_favorite"], prullenbak: true },
  { tabel: "klanten", wat: "client", recht: "work:read", velden: ["naam", "status", "adressen", "telefoon", "plaats", "kvk", "btw", "nummer", "tarief", "notitie"], prullenbak: false },
  { tabel: "uren", wat: "time_entry", recht: "work:read", velden: ["klant_id", "project_id", "dag", "minuten", "tekst", "declarabel", "tarief", "gefactureerd"], prullenbak: false },
  { tabel: "facturen", wat: "invoice", recht: "work:read", velden: ["nummer", "datum", "vervalt", "incl", "definitief", "verstuurd"], prullenbak: false },
  { tabel: "inkoop", wat: "supplier_invoice", recht: "work:read", velden: ["status", "leverancier", "nummer", "datum", "vervalt", "incl", "btw", "betaald"], prullenbak: false },
  // Alleen wat nu binnenkomt: oude mail kopiëren uit een ander postvak geeft geen duizenden seintjes.
  { tabel: "messages", wat: "message", recht: "mail:read", velden: [], prullenbak: false, alleen: [], extra: [{ actie: "received", op: "INSERT", als: "NEW.folder = 'inbox' AND NEW.date > " + VANDAAG }] },
];
const acties = (b: Bron): Actie[] => [...(b.alleen ?? ["created", "updated", "deleted"] as Actie[]), ...(b.extra ?? []).map((e) => e.actie)];
/** Alles waarvoor een programma een seintje kan krijgen, met het recht dat erbij hoort. */
export const SOORTEN: Record<string, Recht> = Object.fromEntries(BRONNEN.flatMap((b) => acties(b).map((a) => [`${b.wat}.${a}`, b.recht])));

let klaar = false;
export function installSeintjes() {
  if (klaar) return;
  klaar = true;
  db.function("_seintje_id", () => `msg_${crypto.randomUUID().replaceAll("-", "")}`);
  // Een volger past alleen toe wat de leider al deed; die zette het seintje zelf al klaar.
  db.function("_seintje_nu", () => (runtime.enabled && !runtime.isLeader() ? null : Date.now()));
  const zet = (b: Bron, actie: Actie, rij: "NEW" | "OLD") => {
    const soort = `${b.wat}.${actie}`;
    // Staat hetzelfde seintje al klaar, dan is een tweede overbodig: het programma haalt straks toch de laatste stand op.
    return `INSERT INTO seintjes_rij (id, seintje_id, user_id, soort, over, tijd, volgende) SELECT _seintje_id(), s.id, s.user_id, '${soort}', ${rij}.id, _seintje_nu(), 0 FROM seintjes s
      WHERE s.user_id = ${rij}.user_id AND s.aan = 1 AND instr(s.soorten, '"${soort}"') AND _seintje_nu() IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM seintjes_rij r WHERE r.seintje_id = s.id AND r.soort = '${soort}' AND r.over = CAST(${rij}.id AS TEXT) AND r.poging = 0);`;
  };
  const trigger = (b: Bron, actie: Actie, op: string, als: string, rij: "NEW" | "OLD" = "NEW") =>
    db.exec(`CREATE TEMP TRIGGER "_seintje_${b.tabel}_${actie}_${op.split(" ")[0]}" AFTER ${op} ON main."${b.tabel}" WHEN ${als || "1"} BEGIN ${zet(b, actie, rij)} END`);
  for (const b of BRONNEN) {
    const weg = b.prullenbak ? "deleted_at IS NOT NULL" : "0", mag = (a: Actie) => !b.alleen || b.alleen.includes(a);
    if (mag("created")) { trigger(b, "created", "INSERT", b.prullenbak ? "NEW.deleted_at IS NULL" : ""); if (b.prullenbak) trigger(b, "created", "UPDATE", "NEW.deleted_at IS NULL AND OLD.deleted_at IS NOT NULL"); }
    if (mag("updated")) trigger(b, "updated", "UPDATE", `(${b.velden.map((v) => ["NEW", "OLD"].map((r) => `${r}."${v}"`).join(" IS NOT ")).join(" OR ")})${b.prullenbak ? " AND NEW.deleted_at IS NULL AND OLD.deleted_at IS NULL" : ""}`);
    if (mag("deleted")) { trigger(b, "deleted", "DELETE", b.prullenbak ? "OLD.deleted_at IS NULL" : "", "OLD"); if (b.prullenbak) trigger(b, "deleted", "UPDATE", `NEW.${weg} AND OLD.deleted_at IS NULL`); }
    for (const e of b.extra ?? []) trigger(b, e.actie, e.op, e.als);
  }
}
