/**
 * Het werk op de achtergrond: ClamAV langs wat er binnenkwam, alles een keer nakijken als de eigenaar dat vraagt, en wat er gebeurt als er iets gevonden is.
 * Het bestand gaat op slot (stand.ts), mail van een onbekende gaat naar Spam, en het staat in de lijst met meldingen. Er wordt nooit iets weggegooid.
 */
import fs from "node:fs";
import zlib from "node:zlib";
import type { Readable } from "node:stream";
import { mailVast } from "../bewaartermijn/vast.js";
import { absData, ensureLocal } from "../blobs.js";
import { noteer } from "../centraallog/vang.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { adem } from "../druk.js";
import { kijkHier, leesHier, openStil } from "../ingepakt.js";
import { bekend, bewaarOordeel } from "../mail/spam/nieuw.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { door } from "../stroom.js";
import { OWNER_ID } from "../users.js";
import { metClamav } from "./bij.js";
import { kijkNa, MAX_BESTAND, lijst, ruimOp, werkLijstBij } from "./clamav.js";
import { licht, proef, stukkenVan, type Soort } from "./licht.js";
import { dicht, inRij, keuze, noteerVondst, OP_SLOT_SQL, shaVan } from "./stand.js";

const MIN = 60_000;
registreerSoort({ id: "veilig.virus", onderdeel: "cloud", naam: "Een bestand staat op slot", uitleg: "In een bijlage of een bestand zit een virus.", standaard: { telefoon: false, computer: false, belang: "stil" },
  doen: ["Je hoeft niets te doen. Het bestand staat op slot en kan geen kwaad.", "Opende je het eerder al op je computer? Laat die computer dan nakijken."], knop: "Laat zien" });

interface Plek { user_id: number; naam: string; mail: number | null }
/** Bij wie dit bestand staat: als bijlage, en in Bestanden. */
export const plekken = (sha: string): Plek[] => db.prepare(`SELECT m.user_id, COALESCE(a.filename, 'bijlage') AS naam, m.id AS mail FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.path = ?
  UNION ALL SELECT user_id, name, NULL FROM files WHERE path = ? LIMIT 500`).all(`mail/attachments/${sha.slice(0, 2)}/${sha}`, `files/${sha.slice(0, 2)}/${sha}`) as Plek[];

/** Een bestand dat op slot gaat: mail van een onbekende naar Spam, en een regel in de lijst met meldingen van wie het heeft. */
async function vervolg(sha: string, now = Date.now()) {
  const waar = plekken(sha), post = db.prepare("SELECT id, user_id, folder, from_addr FROM messages WHERE id=?");
  for (const w of waar) {
    const m = w.mail === null ? undefined : post.get(w.mail) as { id: number; user_id: number; folder: string; from_addr: string | null } | undefined;
    if (m?.folder !== "inbox" || mailVast(m.user_id, [m.id]).size || await bekend(m.user_id, (m.from_addr ?? "").toLowerCase())) continue;
    if (db.prepare("UPDATE messages SET folder='spam' WHERE id=? AND folder='inbox'").run(m.id).changes) bewaarOordeel(m.id, m.user_id, { spam: true, punten: 10, kans: null, redenen: ["Een bijlage staat op slot"] }, now);
  }
  noteer("warn", "taak", "virusscanner: er staat een bestand op slot, omdat er een virus in zit of omdat het zich voordoet als iets anders");
  for (const id of new Set(waar.map((w) => w.user_id))) meld(id, "veilig.virus", { titel: "Er staat een bestand op slot", tekst: "Er zit een virus in, of het doet zich voor als iets anders.", link: id === OWNER_ID ? "instellingen/virusscanner" : waar.find((w) => w.user_id === id && w.mail !== null) ? `mail/${waar.find((w) => w.user_id === id && w.mail !== null)!.mail}` : "bestanden", sleutel: `virus:${sha.slice(0, 16)}` });
}

/** Wat op slot ging, bij het binnenkomen of door ClamAV, krijgt hier één keer zijn vervolg. */
async function meldNieuw() {
  for (const sha of db.prepare(`SELECT sha FROM virus_vondst WHERE gemeld = 0 AND ${OP_SLOT_SQL} ORDER BY at LIMIT 50`).pluck().all() as string[]) {
    db.prepare("UPDATE virus_vondst SET gemeld=1 WHERE sha=?").run(sha); await vervolg(sha);
  }
}

/** De inhoud zoals die is, ook als het bestand ingepakt op de schijf staat; het blijft ingepakt. */
function stroom(pad: string): { size: number; open: () => Readable } | null {
  const hier = kijkHier(absData(pad)); if (!hier) return null;
  return { size: hier.size, open: () => { const r = fs.createReadStream(hier.file, { fd: openStil(hier.file) }); return hier.file.endsWith(".gz") && !pad.endsWith(".gz") ? door(r, zlib.createGunzip()) : r; } };
}

/** Eén bestand langs ClamAV. false: nu even niet, de scanner of het bestand is er niet. */
async function scan(pad: string, keer: number): Promise<boolean> {
  const klaar = () => db.prepare("DELETE FROM virus_wacht WHERE path=?").run(pad), later = (ms: number) => { db.prepare("UPDATE virus_wacht SET na=?, keer=keer+1 WHERE path=?").run(Date.now() + ms, pad); };
  if (!stroom(pad)) await ensureLocal(pad, { stil: true }).catch(() => null); // staat nog bij een andere server of in de opslag
  const s = stroom(pad); if (!s) { if (keer >= 20) klaar(); else later(30 * MIN); return true; }
  if (!s.size || s.size > MAX_BESTAND) { klaar(); return true; }
  try {
    const naam = await kijkNa(s.open); if (naam) noteerVondst(shaVan(pad)!, "virus", naam);
    klaar(); return true;
  } catch (e) {
    if ((e as { wacht?: boolean }).wacht) { waarop = (e as Error).message; return false; }
    // Dit ene bestand lukt niet (kapot, te diep ingepakt): na drie keer laten we het met rust.
    if (keer >= 2) { klaar(); console.warn("virusscanner: een bestand kon niet worden nagekeken:", (e as Error).message); } else later(10 * MIN);
    return true;
  }
}

/** Waarom ClamAV nu wacht, voor het scherm. */
let waarop: string | null = null;
export const wachtOp = () => waarop;

// ───────── Alles een keer nakijken ─────────

export interface Alles { tabel: "attachments" | "files"; vanaf: number; gezien: number; gevonden: number; start: number; klaar: number | null }
const ALLES = "virus:alles";
export const alles = (): Alles | null => { try { return JSON.parse(getSetting(ALLES) || "null"); } catch { return null; } };
export const begin = (now = Date.now()) => setSetting(ALLES, JSON.stringify({ tabel: "attachments", vanaf: 0, gezien: 0, gevonden: 0, start: now, klaar: null } satisfies Alles));

/** Alleen wat op deze server staat: alles uit de opslag ophalen kost geld en uren. Wat je weer opent of bewaart, is er vanzelf bij. */
async function stukjeAlles(tot: number) {
  let a = alles(); if (!a || a.klaar) return;
  while (Date.now() < tot && runtime.isLeader()) {
    const rijen = db.prepare(a.tabel === "attachments" ? "SELECT id, path, COALESCE(filename,'') AS naam FROM attachments WHERE id>? ORDER BY id LIMIT 100" : "SELECT id, path, name AS naam FROM files WHERE id>? AND is_folder=0 AND path IS NOT NULL ORDER BY id LIMIT 100").all(a.vanaf) as { id: number; path: string; naam: string }[];
    for (const r of rijen) {
      if (Date.now() >= tot) break;
      await adem();
      a.vanaf = r.id; a.gezien++;
      const sha = shaVan(r.path), s = sha ? stroom(r.path) : null; if (!sha || !s || s.size > MAX_BESTAND) continue;
      const inhoud = s.size <= 20e6 ? await leesHier(absData(r.path)) : null, soort: Soort | null = inhoud ? (a.tabel === "attachments" ? licht : proef)(stukkenVan(inhoud), r.naam) : null;
      if (soort && noteerVondst(sha, soort)) a.gevonden++;
      if (soort !== "virus" && metClamav()) inRij(r.path, 0); // achteraan: wat nieuw binnenkomt gaat voor
    }
    if (rijen.length < 100 && (!rijen.length || a.vanaf === rijen.at(-1)!.id)) a = a.tabel === "attachments" ? { ...a, tabel: "files", vanaf: 0 } : { ...a, klaar: Date.now() };
    // Begon de eigenaar intussen opnieuw, dan geldt dat.
    if (alles()?.start !== a.start) return;
    setSetting(ALLES, JSON.stringify(a)); if (a.klaar) return;
  }
}

/** Hoeveel er nog na te kijken is, voor Op de achtergrond. null: er wordt niets op de achtergrond nagekeken. */
export function nogNaTeKijken(): number | null {
  if (dicht() || keuze().hoe === "uit" || (!metClamav() && !(alles() && !alles()!.klaar))) return null;
  return (db.prepare("SELECT COUNT(*) FROM virus_wacht").pluck().get() as number) + (alles() && !alles()!.klaar ? 1 : 0);
}
let laatst = 0;
/** Is er iets te doen? Dan pas gaat de zware ronde in de rij. */
export const teDoen = () => (nogNaTeKijken() ?? 0) > 0;
/** Elke tien seconden, licht: melden wat al gevonden is, en de lijst bijhouden. */
export async function virusRonde(now = Date.now()) {
  if (!runtime.isLeader() || dicht()) return;
  await meldNieuw();
  if (metClamav()) { if (now - laatst > MIN) { laatst = now; void werkLijstBij(now); } }
  else { if (now - laatst > MIN) { laatst = now; db.prepare("DELETE FROM virus_wacht").run(); await ruimOp(); } }
}
export async function drainVirus(budget = 5000): Promise<void> {
  if (!runtime.isLeader() || dicht() || keuze().hoe === "uit") return;
  const tot = Date.now() + budget; waarop = null;
  await stukjeAlles(tot);
  if (!metClamav()) return;
  if (lijst().at === null) { waarop = "de lijst met virussen is er nog niet"; return; }
  for (const r of db.prepare("SELECT path, keer FROM virus_wacht WHERE na<=? ORDER BY at DESC LIMIT 200").all(Date.now()) as { path: string; keer: number }[]) {
    await adem(); if (!(await scan(r.path, r.keer)) || Date.now() > tot || !runtime.isLeader()) return;
  }
}
