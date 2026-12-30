/**
 * Bestanden: mappen en documenten, zoals Google Drive.
 *
 * Eén tabel (files) met mappen en bestanden. De inhoud staat op schijf onder haar eigen SHA-256 (files/ab/abc…), net als
 * foto's: daardoor gaan de versleutelde back-up, het kopiëren naar andere servers en de tijdmachine vanzelf goed.
 * Weggooien zet een item met alles erin in de prullenbak (trash_root = het item waarop je op Verwijderen tikte).
 */
import { bestandBinnen } from "../virus/bij.js";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { db } from "../db.js";
import { config, paths } from "../config.js";
import { blobWritten, relData } from "../blobs.js";
import { fsyncFile } from "../work.js";
import { doetMee, removeUnreferencedFiles } from "../users.js";
import { runtime } from "../cluster/runtime.js";
import { vervang } from "./versies.js"; import { bestandNa } from "../ineens/tellen.js";
import { eersteGrens, verlopen } from "../prullenbak.js";
import { magVerhuizen } from "../bewaartermijn/vast.js";
import { magWeg } from "./bewaard.js";
import { omgevingen, plekVan, zetPlek } from "../omgevingen/index.js";
import { type FileRow, fail, blocked, getFile } from "./basis.js";
import { isVertrouwelijk, labelMee, labelsVan } from "../lekken/label.js";

const MAX_DEPTH = 40;

export const childByName = (owner: number, parent: number | null, name: string) =>
  db.prepare("SELECT * FROM files WHERE user_id = ? AND COALESCE(parent_id, 0) = ? AND name = ? AND deleted_at IS NULL").get(owner, parent ?? 0, name.normalize("NFC")) as FileRow | undefined;

/** Een naam die op elke computer een geldige bestandsnaam is; anders een duidelijke fout. */
export function cleanName(input: string): string {
  const name = String(input ?? "").normalize("NFC").trim();
  if (!name || name === "." || name === "..") throw fail(400, "Geef een naam op");
  if (/[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)) throw fail(400, "In een naam mag geen / of \\ staan");
  if (Buffer.byteLength(name) > 240) throw fail(400, "Deze naam is te lang");
  return name;
}

/** "verslag.pdf" bestaat al: "verslag (2).pdf". */
export function freeName(owner: number, parent: number | null, name: string, folder = false, self?: number): string {
  const ext = folder ? "" : path.extname(name), base = name.slice(0, name.length - ext.length);
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? name : `${base} (${i})${ext}`;
    const taken = childByName(owner, parent, candidate);
    if (!taken || taken.id === self) return candidate;
  }
}

/** Van het bovenste niveau tot en met het item zelf. */
export function pathOf(source: Database.Database, id: number | null): { id: number; name: string }[] {
  const out: { id: number; name: string }[] = [], get = source.prepare("SELECT id, name, parent_id FROM files WHERE id = ?");
  for (let at = id; at !== null && out.length <= MAX_DEPTH * 2;) {
    const row = get.get(at) as { id: number; name: string; parent_id: number | null } | undefined;
    if (!row) break;
    out.unshift({ id: row.id, name: row.name }); at = row.parent_id;
  }
  return out;
}

/** Een item met alles wat erin zit (UNION, zodat zelfs beschadigde gegevens nooit een eindeloze lus geven). */
const TREE = "WITH RECURSIVE tree(id) AS (SELECT ? UNION SELECT f.id FROM files f JOIN tree t ON f.parent_id = t.id)";
export function treeIds(id: number): number[] {
  return (db.prepare(`${TREE} SELECT id FROM tree`).all(id) as { id: number }[]).map((r) => r.id);
}

/** Hoeveel lagen er onder dit item zitten, het item zelf meegeteld. */
const height = (id: number) => db.prepare("WITH RECURSIVE t(id, d) AS (SELECT ?, 1 UNION SELECT f.id, t.d + 1 FROM files f JOIN t ON f.parent_id = t.id WHERE t.d < 100) SELECT MAX(d) FROM t").pluck().get(id) as number;

/** Bestaat de map, is hij van deze gebruiker en ligt hij niet in de prullenbak? null = bovenste niveau. */
export function liveFolder(owner: number, id: number | null): FileRow | null {
  if (id === null) return null;
  const f = getFile(id);
  if (!f || f.user_id !== owner || !f.is_folder || f.deleted_at) throw fail(404, "Deze map bestaat niet meer");
  return f;
}

/** Met omgevingen zie je soms niet wat er in de weg staat: zeg dan ook waar het staat. */
function naamBezet(owner: number, er: FileRow) {
  const plek = er.parent_id === null && omgevingen(owner).length > 1 ? plekVan(owner, "bestand", er.id, owner) : undefined;
  return fail(409, plek ? `Er staat al iets met deze naam, in ${plek.naam}. Kies een andere naam.` : "Er staat hier al iets met deze naam");
}

export function createFolder(owner: number, parent: number | null, input: string): FileRow {
  liveFolder(owner, parent);
  const name = cleanName(input);
  if (childByName(owner, parent, name)) throw naamBezet(owner, childByName(owner, parent, name)!);
  if (pathOf(db, parent).length >= MAX_DEPTH) throw fail(400, "Zo diep kunnen mappen niet in elkaar");
  const now = Date.now();
  return getFile(Number(db.prepare("INSERT INTO files (user_id, parent_id, is_folder, name, created, updated) VALUES (?,?,1,?,?,?)").run(owner, parent, name, now, now).lastInsertRowid))!;
}

/**
 * Zet een ontvangen bestand (al op schijf, met bekende hash) in een map. Staat er al iets met die naam:
 * dezelfde inhoud = niets doen; anders krijgt het nieuwe een volgnummer, of (replace) komt de inhoud ervoor in de plaats en wordt
 * de vorige een oude versie (versies.ts). Met "zelfde" niet: dan is het hetzelfde, alleen beter doorzoekbaar.
 * Alles hierin gebeurt in één keer, zodat opruimen nooit tussen het bestand en zijn rij door kan komen.
 */
export function addFile(tmp: string, meta: { owner: number; parent: number | null; name: string; size: number; sha256: string; updated?: number; /** Van iemand buiten je cloud. */ buiten?: boolean }, replace: boolean | "zelfde" = false): { file: FileRow; duplicate: boolean; replaced: boolean } {
  const { owner, parent, size, sha256 } = meta;
  // Wie nog niet inlogde kan al bestanden hebben: die komen dan mee van het oude bedrijf (bedrijfover).
  if (!doetMee(owner, true)) throw fail(401, "Dit account is niet meer actief");
  liveFolder(owner, parent);
  const name = cleanName(meta.name), existing = childByName(owner, parent, name);
  if (existing && !existing.is_folder && existing.sha256 === sha256 && existing.size === size) { fs.rmSync(tmp, { force: true }); return { file: existing, duplicate: true, replaced: false }; }
  if (replace && existing?.is_folder) throw fail(409, "Er staat hier al een map met deze naam");

  const dest = path.join(paths.files, sha256.slice(0, 2), sha256), rel = relData(dest);
  // Zelfde grootte = zelfde inhoud (de naam is de hash); een half bestand na een stroomstoring wordt zo ook hersteld.
  if (fs.existsSync(dest) && fs.statSync(dest).size === size) fs.rmSync(tmp, { force: true });
  else { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.renameSync(tmp, dest); }
  fsyncFile(dest);
  const now = Date.now(), updated = meta.updated && meta.updated > 0 && meta.updated <= now ? Math.round(meta.updated) : now;
  let weg: string[] = [];
  const id = db.transaction(() => {
    blobWritten(rel);
    if (existing && replace) {
      weg = vervang(existing, () => db.prepare("UPDATE files SET size=?, sha256=?, path=?, updated=? WHERE id=?").run(size, sha256, rel, updated, existing.id), replace === true);
      return existing.id;
    }
    return Number(db.prepare("INSERT INTO files (user_id, parent_id, name, size, sha256, path, created, updated) VALUES (?,?,?,?,?,?,?,?)")
      .run(owner, parent, freeName(owner, parent, name), size, sha256, rel, now, updated).lastInsertRowid);
  })();
  if (replace !== "zelfde") bestandNa({ id, eigenaar: owner, map: parent, naam: name, pad: rel, ...(existing && replace ? { was: existing.path } : {}) });
  removeUnreferencedFiles(weg); bestandBinnen(rel, name, !!meta.buiten);
  return { file: getFile(id)!, duplicate: false, replaced: !!existing && !!replace };
}

export function change(file: FileRow, to: { name?: string; parent?: number | null }): FileRow {
  const parent = to.parent === undefined ? file.parent_id : to.parent, name = to.name === undefined ? file.name : cleanName(to.name);
  if (parent !== file.parent_id) {
    liveFolder(file.user_id, parent); magVerhuizen(file, parent);
    if (file.is_folder && parent !== null && treeIds(file.id).includes(parent)) throw fail(400, "Een map kan niet in zichzelf");
    if (pathOf(db, parent).length + height(file.id) > MAX_DEPTH) throw fail(400, "Zo diep kunnen mappen niet in elkaar");
  }
  const taken = childByName(file.user_id, parent, name);
  if (taken && taken.id !== file.id) throw naamBezet(file.user_id, taken);
  // Uit een map naar het bovenste niveau: het blijft in de omgeving van die map.
  const plek = parent === null && file.parent_id !== null ? plekVan(file.user_id, "bestand", pathOf(db, file.parent_id)[0].id, file.user_id) : undefined;
  const label = parent !== file.parent_id && isVertrouwelijk(file.id);
  db.transaction(() => { db.prepare("UPDATE files SET parent_id=?, name=? WHERE id=?").run(parent, name, file.id); labelMee(file, label); if (plek) zetPlek(file.user_id, "bestand", file.id, plek.id); })();
  return getFile(file.id)!;
}

/** Nieuwe inhoud in een bestaand bestand: het nummer blijft, en daarmee delen, links en offline kopieën. */
export function overwrite(file: FileRow, from: FileRow) {
  removeUnreferencedFiles(vervang(file, () => db.prepare("UPDATE files SET size=?, sha256=?, path=?, updated=? WHERE id=?").run(from.size, from.sha256, from.path, from.updated, file.id), file.sha256 !== from.sha256));
}

/** Kopie met alles erin (depth 0 = alleen de map zelf). De inhoud op schijf wordt gedeeld, die staat er al. */
export function copyTree(file: FileRow, owner: number, parent: number | null, name: string, depth = Infinity) {
  if (pathOf(db, parent).length + height(file.id) > MAX_DEPTH) throw fail(400, "Zo diep kunnen mappen niet in elkaar");
  const now = Date.now(), children = db.prepare("SELECT * FROM files WHERE parent_id=? AND deleted_at IS NULL");
  const add = db.prepare("INSERT INTO files (user_id, parent_id, is_folder, name, size, sha256, path, created, updated) VALUES (?,?,?,?,?,?,?,?,?)");
  const label = labelsVan(file.user_id).size > 0;
  const copy = (f: FileRow, to: number | null, as: string, left: number) => {
    const inside = f.is_folder && left > 0 ? children.all(f.id) as FileRow[] : [];
    const id = Number(add.run(owner, to, f.is_folder, as, f.size, f.sha256, f.path, now, f.updated).lastInsertRowid);
    labelMee({ id, user_id: owner }, label && isVertrouwelijk(f.id));
    for (const c of inside) copy(c, id, c.name, left - 1);
  };
  copy(file, parent, cleanName(name), depth);
}
export const treeSize = (id: number) => db.prepare(`${TREE} SELECT COALESCE(SUM(size), 0) FROM files WHERE deleted_at IS NULL AND id IN (SELECT id FROM tree)`).pluck().get(id) as number;

export function trash(file: FileRow) {
  magWeg(file);
  db.prepare(`${TREE} UPDATE files SET deleted_at=?, trash_root=? WHERE deleted_at IS NULL AND id IN (SELECT id FROM tree)`).run(file.id, Date.now(), file.id);
}

/** Terug naar de oude map, of naar het bovenste niveau als die map er niet meer is. */
export function restore(file: FileRow): FileRow {
  if (!file.deleted_at || file.trash_root !== file.id) throw fail(404, "Dit ligt niet in de prullenbak");
  const parent = file.parent_id === null ? undefined : getFile(file.parent_id);
  const target = parent && !parent.deleted_at && parent.is_folder ? parent.id : null, label = isVertrouwelijk(file.id);
  db.transaction(() => {
    db.prepare("UPDATE files SET parent_id=?, name=? WHERE id=?").run(target, freeName(file.user_id, target, file.name, !!file.is_folder), file.id); labelMee(file, label);
    db.prepare("UPDATE files SET deleted_at=NULL, trash_root=NULL WHERE trash_root=?").run(file.id);
  })();
  return getFile(file.id)!;
}

/** Definitief weg. In de back-upopslag blijft de inhoud nog bewaard zolang de tijdmachine terug kan. */
export function destroy(roots: number[]) {
  const gone: string[] = [];
  db.transaction(() => {
    for (const root of roots) {
      const ids = treeIds(root);
      const drop = db.prepare("DELETE FROM files WHERE id=?"), links = db.prepare("DELETE FROM file_links WHERE file_id=?"), ontvang = db.prepare("DELETE FROM ontvang_links WHERE file_id=?"), shares = db.prepare("DELETE FROM resource_shares WHERE kind='file' AND resource_id=?"), groepen = db.prepare("DELETE FROM groep_delingen WHERE kind='file' AND resource_id=?"), get = db.prepare("SELECT path FROM files WHERE id=?"), plek = db.prepare("DELETE FROM omgeving_plek WHERE soort='bestand' AND ding=?"), label = db.prepare("DELETE FROM file_labels WHERE file_id=?");
      const oud = db.prepare("SELECT path FROM file_versions WHERE file_id=?").pluck(), versies = db.prepare("DELETE FROM file_versions WHERE file_id=?");
      for (const id of ids) { const p = (get.get(id) as { path: string | null } | undefined)?.path; if (p) gone.push(p); gone.push(...oud.all(id) as string[]); versies.run(id); links.run(id); ontvang.run(id); shares.run(id); groepen.run(id); plek.run(String(id)); label.run(id); drop.run(id); }
    }
  })();
  removeUnreferencedFiles(gone);
}

export function purgeTrash(now = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  destroy(verlopen(db.prepare("SELECT id, user_id, deleted_at FROM files WHERE trash_root = id AND deleted_at < ?").all(eersteGrens(now)) as { id: number; user_id: number; deleted_at: number }[], now).map((r) => r.id));
}

/** Tijdelijke map op dezelfde schijf, zodat een groot bestand daarna alleen van naam verandert. */
export function uploadDir() {
  const base = path.join(config.dataDir, "tmp");
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, "bestand-"));
}
/** Na een herstart: half ontvangen bestanden van vóór de herstart weghalen. */
export function cleanUploads() {
  const base = path.join(config.dataDir, "tmp");
  if (fs.existsSync(base)) for (const d of fs.readdirSync(base)) if (d.startsWith("bestand-")) fs.rmSync(path.join(base, d), { recursive: true, force: true });
}

// ───────── Soorten ─────────

const MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", oga: "audio/ogg", wav: "audio/wav", flac: "audio/flac", opus: "audio/ogg",
  pdf: "application/pdf",
  txt: "text/plain", md: "text/plain", csv: "text/plain", log: "text/plain", ini: "text/plain", json: "text/plain", yml: "text/plain", yaml: "text/plain",
};
/**
 * Wat de browser zelf mag tonen. Alleen soorten die geen eigen code kunnen uitvoeren: een webpagina of SVG die iemand in
 * Bestanden zet, wordt altijd gedownload en nooit binnen je cloud geopend.
 */
export function viewType(name: string): string | null {
  return MIME[path.extname(name).slice(1).toLowerCase()] ?? null;
}
