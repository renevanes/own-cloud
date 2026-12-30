// taal: niet vertalen (alleen vragen aan de database en kenmerken van bestanden, geen tekst voor mensen)
/**
 * Zet in één keer terug wat er in die tijd wegging, en geeft bestanden die onleesbaar werden hun vorige inhoud. Wat iemand intussen gewoon bewerkte blijft
 * zoals het is. Alles wat hier verdwijnt gaat naar de prullenbak of wordt een oude versie, dus ook dit is terug te draaien.
 *
 * Was er een rem, dan gaan eerst de programma's los die toen schreven: anders zetten ze dezelfde bestanden meteen weer neer. Kan veilig nog een keer
 * lopen: wat al terug is, telt dan niet meer mee.
 */
import { ensureLocal } from "../blobs.js";
import { getFile, type FileRow } from "../bestanden/basis.js";
import { change, childByName, restore, trash } from "../bestanden/store.js";
import { zetVersieTerug, type VersieRow } from "../bestanden/versies.js";
import { computersVan, koppelLos } from "../computers/basis.js";
import { db } from "../db.js";
import { adem } from "../druk.js";
import type { Programma } from "./door.js";
import type { Rij } from "./index.js";
import { kernNaam, naastElkaar, onleesbaar, pastNiet } from "./kern.js";
import { kopVan, naast } from "./tellen.js";

/** Tabellen met een prullenbak waar een veld leegmaken genoeg is. */
const GEWOON = ["photos", "user_notes", "tasks", "kluis_items"], STUK = 200;

function maakLos(user: number, door: Programma[]) {
  for (const p of door) {
    if (p.user !== user) continue; // van een ander: die krijgt zelf de vraag
    if (p.soort === "computer") { const c = computersVan(user).find((x) => x.id === p.id); if (c) koppelLos(c); } else db.prepare("DELETE FROM app_credentials WHERE id = ? AND user_id = ?").run(p.id, user);
  }
}
async function kop(rel: string | null) { if (rel) await ensureLocal(rel, { stil: true }).catch(() => null); return kopVan(rel); }

export async function zetTerug(r: Rij, erbij: (n: number) => void) {
  const { user_id: u, van, tot } = r, waar = [u, van, tot]; let n = 0;
  const klaar = async (bij = 1) => { n += bij; if (n >= STUK) { erbij(n); n = 0; } await adem(); };
  const stuk = !!(JSON.parse(r.wat) as { stuk: Record<string, number> }).stuk.bestanden, mis = stuk ? pastNiet : onleesbaar; if (stuk) maakLos(u, JSON.parse(r.door) as Programma[]);

  // Eerst onthouden wat er in de prullenbak zat: hieronder komen daar de onleesbare kopieën bij.
  const bak = db.prepare("SELECT id FROM files WHERE user_id = ? AND trash_root = id AND deleted_at BETWEEN ? AND ? ORDER BY id").pluck().all(...waar) as number[];
  for (const id of db.prepare("SELECT id FROM files WHERE user_id = ? AND created BETWEEN ? AND ? AND is_folder = 0 AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM file_versions v WHERE v.file_id = files.id) ORDER BY id").pluck().all(...waar) as number[]) {
    const f = getFile(id), echt = f && !f.deleted_at && kernNaam(f.name); if (echt && naast(u, f.parent_id, echt, id, van + 3600e3) && naastElkaar(f.name, await kop(f.path))) probeer(() => trash(f)); await adem();
  }
  for (const id of bak) { const f = getFile(id); if (f?.deleted_at && f.trash_root === f.id && !naastElkaar(f.name, await kop(f.path))) { probeer(() => restore(f)); await klaar(); } }

  for (const id of db.prepare("SELECT DISTINCT file_id FROM file_versions WHERE user_id = ? AND vervangen BETWEEN ? AND ? ORDER BY file_id").pluck().all(...waar) as number[]) {
    const f = getFile(id); if (!f || f.deleted_at || !mis(f.name, await kop(f.path))) { await adem(); continue; }
    const goed = await leesbaar(f, van, mis); if (!goed) continue;
    probeer(() => { const nu = zetVersieTerug(getFile(id)!, goed), naam = kernNaam(f.name); if (naam && !childByName(u, nu.parent_id, naam)) change(nu, { name: naam }); }); await klaar(); // `foto.jpg.xyz` heet weer `foto.jpg`
  }
  for (const tabel of GEWOON) {
    const l = db.prepare(`SELECT id FROM "${tabel}" WHERE user_id = ? AND deleted_at BETWEEN ? AND ?`).pluck().all(...waar), zet = db.prepare(`UPDATE "${tabel}" SET deleted_at = NULL${tabel === "tasks" ? ", updated = MAX(updated + 1, ?)" : ""} WHERE id = ?`);
    for (let i = 0; i < l.length; i += STUK) { const deel = l.slice(i, i + STUK); db.transaction(() => { for (const id of deel) if (tabel === "tasks") zet.run(Date.now(), id); else zet.run(id); })(); await klaar(deel.length); }
  }
  const mail = db.prepare("SELECT message_id, folder FROM ineens_mail WHERE ineens_id = ?").all(r.id) as { message_id: number; folder: string }[], uit = db.prepare("UPDATE messages SET folder = ? WHERE id = ? AND user_id = ? AND folder = 'trash'");
  for (let i = 0; i < mail.length; i += STUK) { let m = 0; db.transaction(() => { for (const x of mail.slice(i, i + STUK)) m += uit.run(x.folder, x.message_id, u).changes; })(); await klaar(m); }
  if (n) erbij(n);
}
/** De laatste versie die nog te lezen was, van vlak voordat het misging. */
async function leesbaar(f: FileRow, van: number, mis: typeof onleesbaar): Promise<VersieRow | null> {
  for (const v of db.prepare("SELECT * FROM file_versions WHERE file_id = ? AND vervangen >= ? ORDER BY vervangen DESC, id DESC").all(f.id, van) as VersieRow[]) { const k = await kop(v.path); if (k.length && !mis(f.name, k)) return v; }
  return null;
}
/** Lukt er één niet, bijvoorbeeld omdat de map vastgezet is, dan gaat de rest gewoon door. */
function probeer(doe: () => unknown) { try { doe(); } catch (e) { console.error("ineens veel, één bestand:", (e as Error).message); } }
