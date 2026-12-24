/** Vergelijkt wat er in het archief zat met wat er in de cloud staat; geeft alles wat niet klopt (leeg = niets kwijt). */
import path from "node:path";
import { leesLokaal } from "../../src/blobs.js";
import { db } from "../../src/db.js";
import { sha, type Foto, type Mailtje } from "./archief.js";

const eerste = (mis: string[], totaal: number) => (mis.length > 20 ? [...mis.slice(0, 20), `… en nog ${mis.length - 20} van ${totaal}`] : mis);

export async function controleerMail(uniek: Map<string, Mailtje & { nr: number }>): Promise<string[]> {
  const mis: string[] = [], rij = db.prepare("SELECT id, date, body_text, folder, is_read, labels FROM messages WHERE raw_path LIKE ?");
  const paden = new Map((db.prepare("SELECT raw_path, id FROM messages WHERE raw_path IS NOT NULL").all() as { raw_path: string; id: number }[]).map((r) => [path.basename(r.raw_path, ".eml"), r]));
  const bijlage = db.prepare("SELECT COUNT(*) FROM attachments WHERE message_id=?").pluck();
  for (const [hash, m] of uniek) {
    const r = paden.get(hash);
    if (!r) { mis.push(`bericht ${m.nr} (${m.soort}) ontbreekt`); continue; }
    const inhoud = await leesLokaal(r.raw_path);
    if (!inhoud || sha(inhoud) !== hash) { mis.push(`bericht ${m.nr} (${m.soort}): inhoud niet gelijk`); continue; }
    const v = rij.get(r.raw_path) as { date: number; folder: string; is_read: number; labels: string };
    const map = m.labels.includes("Inbox") ? "inbox" : m.labels.includes("Sent") ? "sent" : "archive";
    if (v.folder !== map || v.is_read !== (m.labels.includes("Unread") ? 0 : 1)) mis.push(`bericht ${m.nr}: map ${v.folder} in plaats van ${map}, gelezen ${v.is_read}`);
    // Zonder (leesbare) datum telt de datum uit het archief, op de seconde.
    if (Math.abs(v.date - (Date.UTC(2009, 0, 1) + m.nr * 97 * 60_000)) > 1000) mis.push(`bericht ${m.nr} (${m.soort}): datum ${new Date(v.date).toISOString()}`);
    if (m.soort === "bijlage" && bijlage.get(r.id) !== 1) mis.push(`bericht ${m.nr}: bijlage ontbreekt`);
  }
  return eerste(mis, uniek.size);
}

export async function controleerFotos(fotos: Map<string, Foto>): Promise<string[]> {
  const mis: string[] = [], rij = db.prepare("SELECT * FROM photos WHERE sha256=?"), albums = db.prepare("SELECT a.name FROM albums a JOIN album_photos ap ON ap.album_id=a.id WHERE ap.photo_id=? ORDER BY a.name").pluck();
  for (const [hash, f] of fotos) {
    const r = rij.get(hash) as { id: number; path: string; thumb_path: string | null; taken_at: number; is_favorite: number; description: string | null } | undefined, wie = `${f.map}/${f.naam}`;
    if (!r) { mis.push(`${wie} ontbreekt`); continue; }
    const inhoud = await leesLokaal(r.path);
    if (!inhoud || sha(inhoud) !== hash) mis.push(`${wie}: inhoud niet gelijk`);
    if (r.taken_at !== f.takenAt) mis.push(`${wie}: datum ${new Date(r.taken_at).toISOString()} in plaats van ${new Date(f.takenAt).toISOString()}`);
    if (!!r.is_favorite !== f.favoriet || (r.description ?? undefined) !== f.omschrijving) mis.push(`${wie}: ster of omschrijving klopt niet`);
    if (JSON.stringify(albums.all(r.id)) !== JSON.stringify(f.albums)) mis.push(`${wie}: albums ${JSON.stringify(albums.all(r.id))} in plaats van ${JSON.stringify(f.albums)}`);
    if (!r.thumb_path) mis.push(`${wie}: geen klein plaatje`);
  }
  return eerste(mis, fotos.size);
}
