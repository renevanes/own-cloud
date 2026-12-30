/** Pagina's maken, wijzigen, verplaatsen en weggooien. Zonder routes (index.ts); wie iets mag, is daar al nagekeken. */
import { getFile } from "../bestanden/basis.js";
import { trash } from "../bestanden/store.js";
import { db } from "../db.js";
import { stopDelen } from "../delen/stoppen.js";
import { bewaarNu } from "../samen/index.js";
import { fout, KOP, LANGST, paginaRij, ruimteRij, TITEL, type Kop, type Pagina, type Ruimte } from "./basis.js";
import { adressenIn, bijlagenIn, dingVan, kaleTekst } from "./tekst.js";
import { onthoudVersie } from "./versies.js";

const MEEST = 10_000, DIEPST = 20, MAX_LABELS = 12;
/** Een pagina met alles eronder, van boven naar beneden. */
const BOOM = "WITH RECURSIVE t(id, d) AS (SELECT ?, 0 UNION SELECT p.id, t.d + 1 FROM wiki_paginas p JOIN t ON p.boven = t.id WHERE t.d < 100 AND p.deleted_at IS NULL)";
export const metOnder = (id: number) => db.prepare(`${BOOM} SELECT id FROM t ORDER BY d, id`).pluck().all(id) as number[];
const hoogte = (id: number) => db.prepare(`${BOOM} SELECT MAX(d) + 1 FROM t`).pluck().get(id) as number;
/** De pagina's erboven, de bovenste eerst. */
export function pad(id: number | null): { id: number; titel: string }[] {
  const uit: { id: number; titel: string }[] = [], lees = db.prepare("SELECT id, titel, boven FROM wiki_paginas WHERE id = ? AND deleted_at IS NULL");
  for (let nu = id; nu !== null && uit.length < 100;) { const r = lees.get(nu) as { id: number; titel: string; boven: number | null } | undefined; if (!r) break; uit.unshift({ id: r.id, titel: r.titel }); nu = r.boven; }
  return uit;
}
/** Wat er direct onder een pagina staat (null = bovenaan in de ruimte), op volgorde. */
export const onder = (ruimte: number, boven: number | null) => db.prepare(`SELECT ${KOP} FROM wiki_paginas p WHERE p.ruimte_id = ? AND p.boven IS ? AND p.deleted_at IS NULL AND p.sjabloon = 0 ORDER BY p.plek, p.id`).all(ruimte, boven) as Kop[];

export const labelsNetjes = (l: string[]) => [...new Set(l.map((x) => x.replace(/\s+/g, " ").replace(/^#/, "").trim().toLocaleLowerCase("nl").slice(0, 40)).filter(Boolean))].slice(0, MAX_LABELS).sort((a, b) => a.localeCompare(b));
/** Waar de tekst naar wijst: zo weet een andere pagina, of een ticket, wie erover schrijft. */
function verwijzingen(id: number, tekst: string) {
  db.prepare("DELETE FROM wiki_verwijst WHERE pagina_id = ?").run(id);
  const zet = db.prepare("INSERT OR IGNORE INTO wiki_verwijst (pagina_id, soort, ding) VALUES (?,?,?)"); for (const a of adressenIn(tekst).slice(0, 500)) { const d = dingVan(a); if (d && !(d.soort === "wiki" && d.id === String(id))) zet.run(id, d.soort, d.id); }
}

/** Nieuwe titel, tekst of labels, met een versie ervoor. Loopt in een transactie. Geeft de nieuwe versie. */
export function schrijf(p: Pagina, v: { titel?: string; tekst?: string; labels?: string[] }, door: number[], altijd = false): number {
  const titel = v.titel?.replace(/\s+/g, " ").trim() ?? p.titel, tekst = v.tekst ?? p.tekst, labels = v.labels ? JSON.stringify(labelsNetjes(v.labels)) : p.labels, nu = Math.max(Date.now(), p.gewijzigd + 1);
  // Gaat er in één keer veel weg, dan staat het er altijd als versie bij, ook als het net pas geschreven was.
  if (titel !== p.titel || tekst !== p.tekst) onthoudVersie(p, door, undefined, altijd || p.tekst.length > 200 && tekst.length < p.tekst.length / 2);
  db.prepare("UPDATE wiki_paginas SET titel = ?, tekst = ?, kaal = ?, labels = ?, gewijzigd = ?, door = ? WHERE id = ?").run(titel, tekst, tekst === p.tekst ? p.kaal : kaleTekst(tekst), labels, nu, door.at(-1) ?? p.door, p.id);
  if (tekst !== p.tekst) verwijzingen(p.id, tekst); return nu;
}

/** Mag er hier nog iets onder? Zo blijft een kapotte of te diepe boom onmogelijk. */
function kijkBoven(ruimte: number, boven: number | null, laag = 1) {
  if (boven === null) return; const b = paginaRij(boven); if (!b || b.deleted_at || b.ruimte_id !== ruimte || b.sjabloon) throw fout(404, "De pagina waar dit onder moet is er niet meer");
  if (pad(boven).length + laag > DIEPST) throw fout(400, "Zo diep kunnen pagina's niet onder elkaar");
}
export interface Nieuw { ruimte: number; boven?: number | null; titel: string; tekst?: string; labels?: string[]; sjabloon?: boolean }
export function maak(n: Nieuw, maker: number): number {
  const boven = n.sjabloon ? null : n.boven ?? null, tekst = n.tekst ?? "", nu = Date.now(); kijkBoven(n.ruimte, boven);
  if (tekst.length > LANGST) throw fout(400, "Deze tekst is te lang voor één pagina. Verdeel hem over meer pagina's.");
  if ((db.prepare("SELECT COUNT(*) FROM wiki_paginas WHERE ruimte_id = ?").pluck().get(n.ruimte) as number) >= MEEST) throw fout(400, "Deze ruimte is vol. Maak een nieuwe ruimte, of gooi oude pagina's weg.");
  return db.transaction(() => {
    const plek = db.prepare("SELECT COALESCE(MAX(plek), 0) + 1 FROM wiki_paginas WHERE ruimte_id = ? AND boven IS ?").pluck().get(n.ruimte, boven) as number;
    const id = Number(db.prepare("INSERT INTO wiki_paginas (ruimte_id, boven, plek, titel, tekst, kaal, labels, sjabloon, gemaakt, maker, gewijzigd, door) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(n.ruimte, boven, plek, n.titel.replace(/\s+/g, " ").trim().slice(0, TITEL), tekst, kaleTekst(tekst), JSON.stringify(labelsNetjes(n.labels ?? [])), n.sjabloon ? 1 : 0, nu, maker, nu, maker).lastInsertRowid);
    verwijzingen(id, tekst); return id;
  })();
}

/** Naar een andere plek: onder een andere pagina, in een andere ruimte, of boven of onder een buur (`voor` = de pagina waar hij vóór komt, null = achteraan). */
export function verplaats(p: Kop, naar: { ruimte: number; boven: number | null; voor?: number | null }) {
  const mee = metOnder(p.id); if (naar.boven !== null && mee.includes(naar.boven)) throw fout(400, "Een pagina kan niet onder zichzelf staan");
  kijkBoven(naar.ruimte, naar.boven, hoogte(p.id)); for (const id of mee) bewaarNu("wiki", id);
  db.transaction(() => {
    if (naar.ruimte !== p.ruimte_id) db.prepare("UPDATE wiki_paginas SET ruimte_id = ? WHERE id IN (SELECT value FROM json_each(?))").run(naar.ruimte, JSON.stringify(mee));
    db.prepare("UPDATE wiki_paginas SET boven = ? WHERE id = ?").run(naar.boven, p.id);
    const rij = onder(naar.ruimte, naar.boven).map((x) => x.id).filter((id) => id !== p.id), bij = naar.voor == null ? -1 : rij.indexOf(naar.voor); rij.splice(bij < 0 ? rij.length : bij, 0, p.id);
    const zet = db.prepare("UPDATE wiki_paginas SET plek = ? WHERE id = ? AND plek <> ?"); rij.forEach((id, i) => zet.run(i + 1, id, i + 1));
  })();
}

/** Een kopie, met de bijlagen erbij onder een eigen nummer: wie de kopie ziet, hoeft niet bij de eerste te mogen. */
export function kopieer(p: Pagina, naar: Nieuw, maker: number, mee = false): number {
  return db.transaction(() => {
    const id = maak({ ...naar, tekst: p.tekst, labels: JSON.parse(p.labels) as string[] }, maker), nieuw = new Map<number, number>();
    for (const b of db.prepare("SELECT * FROM wiki_bijlagen WHERE pagina_id = ?").all(p.id) as Bijlage[]) if (bijlagenIn(p.tekst).includes(b.id)) nieuw.set(b.id, zetBijlage(id, b.file_id, b.naam, maker));
    if (nieuw.size) db.prepare("UPDATE wiki_paginas SET tekst = ? WHERE id = ?").run(p.tekst.replace(/\(bijlage:(\d+)(?= (?:klein|breed)\)|\))/g, (heel, n) => (nieuw.has(Number(n)) ? `(bijlage:${nieuw.get(Number(n))}` : heel)), id);
    if (mee) for (const k of onder(p.ruimte_id, p.id)) if (k.id !== id) kopieer(paginaRij(k.id)!, { ruimte: naar.ruimte, boven: id, titel: k.titel }, maker, true);
    return id;
  })();
}

export interface Bijlage { id: number; pagina_id: number; file_id: number; naam: string; maker: number; gemaakt: number }
export const zetBijlage = (pagina: number, file: number, naam: string, maker: number) => Number(db.prepare("INSERT INTO wiki_bijlagen (pagina_id, file_id, naam, maker, gemaakt) VALUES (?,?,?,?,?)").run(pagina, file, naam, maker, Date.now()).lastInsertRowid);
/** Bijlagen weg. Het bestand zelf gaat naar de prullenbak van Bestanden, als er geen andere pagina meer naar wijst. */
export function wisBijlagen(rijen: Bijlage[]) {
  for (const b of rijen) {
    db.prepare("DELETE FROM wiki_bijlagen WHERE id = ?").run(b.id); if (db.prepare("SELECT 1 FROM wiki_bijlagen WHERE file_id = ?").get(b.file_id)) continue;
    const f = getFile(b.file_id); if (f && !f.deleted_at) try { trash(f); } catch { /* staat vast (bewaartermijn): dan blijft het in Bestanden staan */ }
  }
}

// ───────── Weggooien en terug ─────────

/** Naar de prullenbak, met alles eronder. */
export function gooiWeg(p: Kop, nu = Date.now()) {
  const mee = metOnder(p.id); for (const id of mee) bewaarNu("wiki", id);
  db.prepare("UPDATE wiki_paginas SET deleted_at = ?, trash_root = ? WHERE id IN (SELECT value FROM json_each(?))").run(nu, p.id, JSON.stringify(mee)); return mee.length;
}
/** Terug op zijn plek; is wat erboven stond er niet meer, dan bovenaan in de ruimte. */
export function zetTerug(p: Kop) {
  const weg = p.boven !== null && !db.prepare("SELECT 1 FROM wiki_paginas WHERE id = ? AND deleted_at IS NULL AND ruimte_id = ?").get(p.boven, p.ruimte_id);
  db.transaction(() => {
    if (weg) db.prepare("UPDATE wiki_paginas SET boven = NULL WHERE id = ?").run(p.id);
    db.prepare("UPDATE wiki_paginas SET deleted_at = NULL, trash_root = NULL WHERE trash_root = ?").run(p.id);
  })();
}
/** Voorgoed weg. */
export function wis(ids: number[]) {
  if (!ids.length) return; const IN = "IN (SELECT value FROM json_each(?))", j = JSON.stringify(ids);
  db.transaction(() => {
    wisBijlagen(db.prepare(`SELECT * FROM wiki_bijlagen WHERE pagina_id ${IN}`).all(j) as Bijlage[]);
    for (const t of ["wiki_versies", "wiki_samen", "wiki_reacties", "wiki_verwijst", "wiki_ster"]) db.prepare(`DELETE FROM ${t} WHERE pagina_id ${IN}`).run(j);
    db.prepare(`DELETE FROM wiki_paginas WHERE id ${IN}`).run(j);
  })();
}
export function wisRuimte(r: Pick<Ruimte, "id">) {
  db.transaction(() => { wis(db.prepare("SELECT id FROM wiki_paginas WHERE ruimte_id = ?").pluck().all(r.id) as number[]); stopDelen("wiki", r.id); db.prepare("DELETE FROM wiki_ruimtes WHERE id = ?").run(r.id); })();
}
/** Alles van één weggegooid ding. */
export const metWeg = (root: number) => db.prepare("SELECT id FROM wiki_paginas WHERE trash_root = ?").pluck().all(root) as number[];
export const vanRuimte = (p: Kop) => ruimteRij(p.ruimte_id);
