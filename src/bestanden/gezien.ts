/**
 * Wie een gedeeld bestand opende of downloadde: iemand in je cloud, iemand met een link, of een klant op zijn klantpagina. Alleen de eigenaar ziet het.
 *
 * - Eén rij per bestand, per persoon of link, per dag. Binnen tien minuten telt als één keer, dus een film kijken is geen honderd keer openen.
 * - Bij een link weten we niet wie het was, alleen welke link. Geen internetadres, geen toestel.
 * - Wie opent krijgt het vooraf te horen: onder een link staat het op de pagina, en bij wat met je gedeeld is boven de map.
 * - Wat van een groep is houden we niet bij: dat is van iedereen in die groep, en collega's volgen is iets anders dan zien of iets aankwam.
 * - Uit te zetten bij Regels, met hoe lang het blijft. Er komt nooit een melding van.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { blobSlot } from "../blobs.js";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { groep } from "../groepen/index.js";
import { registreerVertrek } from "../vertrek/index.js";
import { getUser } from "../users.js";
import { fail, getFile, type FileRow } from "./basis.js";
import { pathOf } from "./store.js";

export const GEZIEN_FEATURE = "bestand-gezien-v1";
FEATURES.push(GEZIEN_FEATURE);
registreerInstelling({ id: "gezien-bijhouden", naam: "Zien wie iets opent wat je deelt", icoon: "oog", uitleg: "Bij Delen zie je wie een bestand opende of downloadde, en wanneer. Wie het opent, ziet dat erbij staan. Bij een link zie je alleen welke link het was.",
  soort: "aan", vak: "delen", standaard: true, strengst: (a: boolean, b: boolean) => a && b });
registreerInstelling({ id: "gezien-bewaren", naam: "Hoe lang je ziet wie iets opende", icoon: "klok", uitleg: "Daarna verdwijnt het vanzelf.",
  soort: "getal", vak: "bewaren", standaard: 90, strengst: (a: number, b: number) => Math.min(a, b), keuzes: [[30, "30 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });
registreerVertrek({ id: "gezien", naam: "Wie iets opende wat je deelt", eigen: true, tabellen: ["bestand_gezien", "link_voor"], wissen: (u) => { db.prepare("DELETE FROM bestand_gezien WHERE hoe='mens' AND wie=?").run(String(u)); } });

const RUST = 10 * 60_000, DAG = 864e5, MAX = 200;
const kan = () => !runtime.featureMissing(GEZIEN_FEATURE);
/** Houdt de eigenaar dit bij? Dan hoort wie het opent dat te weten. */
export const houdtBij = (eigenaar: number) => kan() && geldt("gezien-bijhouden", eigenaar).waarde === true && !groep(eigenaar);
export const ZEG = "Wie dit met je deelt, ziet dat en wanneer je het opent.";

export type Wie = { mens: number } | { link: string; sinds: number } | { klant: string; naam: string };
/** Onthoud dat iemand dit opende. Gaat nooit mis: het bestand komt altijd, ook als dit niet lukt. */
export function gezien(f: Pick<FileRow, "id" | "user_id"> & Partial<FileRow>, wie: Wie, opgehaald = false, nu = Date.now()) {
  try {
    if (("mens" in wie && wie.mens === f.user_id) || !f.id || (runtime.enabled && !runtime.isLeader()) || runtime.featuresBlocked() || !houdtBij(f.user_id)) return;
    if (f.path && blobSlot.waarom?.(f.path)) return; // op slot door de virusscanner: het ging niet open
    const [hoe, id, naam, sinds] = "mens" in wie ? ["mens", String(wie.mens), "", null] : "link" in wie ? ["link", wie.link, linkNaam(wie.link), wie.sinds] : ["klant", wie.klant, wie.naam, null];
    const dag = dagHier(nu), er = db.prepare("SELECT laatst, keer, opgehaald FROM bestand_gezien WHERE file_id=? AND hoe=? AND wie=? AND dag=?").get(f.id, hoe, id, dag) as { laatst: number; keer: number; opgehaald: number } | undefined;
    if (er && nu - er.laatst < RUST && (opgehaald ? er.opgehaald : er.keer || er.opgehaald)) return; // hoort nog bij dezelfde keer
    db.prepare(`INSERT INTO bestand_gezien (file_id, user_id, hoe, wie, dag, naam, sinds, keer, opgehaald, laatst) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(file_id, hoe, wie, dag) DO UPDATE SET keer = keer + excluded.keer, opgehaald = opgehaald + excluded.opgehaald, laatst = excluded.laatst, naam = excluded.naam`).run(f.id, f.user_id, hoe, id, dag, naam, sinds, opgehaald ? 0 : 1, opgehaald ? 1 : 0, nu);
  } catch (e) { console.warn("bijhouden wie een bestand opende:", (e as Error).message); }
}
/** Een hele map gedownload. Bleef er iets vertrouwelijks uit (`dicht`, src/lekken/labellink.ts), dan telt alleen wat er echt in zat. */
export function gezienMap(map: Pick<FileRow, "id" | "user_id">, wie: Wie, dicht: ReadonlySet<number> = new Set()) {
  const erboven = new Set([...dicht].flatMap((id) => pathOf(db, id).map((p) => p.id).filter((p) => p !== id)));
  const ga = (f: Pick<FileRow, "id" | "user_id">) => {
    if (!erboven.has(f.id)) return gezien(f, wie, true);
    for (const kind of db.prepare("SELECT id, user_id, path FROM files WHERE parent_id=? AND deleted_at IS NULL").all(f.id) as Pick<FileRow, "id" | "user_id" | "path">[]) if (!dicht.has(kind.id)) ga(kind);
  };
  ga(map);
}
/** Voor wie de maker zei dat een link is, of "". */
export const linkNaam = (id: string) => (kan() ? (db.prepare("SELECT naam FROM link_voor WHERE link_id=?").pluck().get(id) as string | undefined) ?? "" : "");
/** Voor wie een link is: alleen voor jezelf, het staat niet op de pagina. */
export const linkVoor = (id: string, user: number, naam: string) => { if (naam && kan()) db.prepare("INSERT OR REPLACE INTO link_voor (link_id, user_id, naam) VALUES (?,?,?)").run(id, user, naam); };

export function ruimGezien(nu = Date.now()) {
  if ((runtime.enabled && !runtime.isLeader()) || runtime.featuresBlocked() || !kan()) return;
  for (const u of db.prepare("SELECT DISTINCT user_id FROM bestand_gezien").pluck().all() as number[])
    db.prepare("DELETE FROM bestand_gezien WHERE user_id=? AND dag<?").run(u, dagHier(nu - (geldt("gezien-bewaren", u).waarde as number) * DAG));
  db.prepare("DELETE FROM bestand_gezien WHERE file_id NOT IN (SELECT id FROM files)").run();
  db.prepare("DELETE FROM link_voor WHERE link_id NOT IN (SELECT id FROM file_links)").run();
}

interface Rij { file_id: number; hoe: "mens" | "link" | "klant"; wie: string; naam: string; sinds: number | null; keer: number; opgehaald: number; laatst: number }
/** Van een map: alles wat erin zit. Van een bestand: ook wie de map eromheen in één keer downloadde. */
function rijenVan(f: FileRow): Rij[] {
  const som = "file_id, hoe, wie, MAX(naam) AS naam, MAX(sinds) AS sinds, SUM(keer) AS keer, SUM(opgehaald) AS opgehaald, MAX(laatst) AS laatst", eind = "GROUP BY file_id, hoe, wie ORDER BY laatst DESC LIMIT ?";
  if (f.is_folder) return db.prepare(`WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT f.id FROM files f JOIN t ON f.parent_id=t.id WHERE f.deleted_at IS NULL) SELECT ${som} FROM bestand_gezien WHERE user_id=? AND file_id IN (SELECT id FROM t) ${eind}`).all(f.id, f.user_id, MAX) as Rij[];
  const boven = pathOf(db, f.id).map((p) => p.id).filter((id) => id !== f.id);
  return db.prepare(`SELECT ${som} FROM bestand_gezien WHERE file_id=? OR (file_id IN (${boven.join(",") || "0"}) AND opgehaald>0) ${eind}`).all(f.id, MAX) as Rij[];
}

export function gezienRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get<{ Params: { id: string } }>("/api/bestanden/:id/gezien", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const f = getFile(Number(req.params.id)); if (!f || f.user_id !== uid(req) || f.deleted_at) throw fail(404, "Dit bestaat niet meer, of je bent niet de eigenaar");
    return {
      aan: houdtBij(f.user_id), dagen: geldt("gezien-bewaren", f.user_id).waarde,
      items: kan() ? rijenVan(f).map((r) => ({ hoe: r.hoe, naam: r.hoe === "mens" ? getUser(Number(r.wie))?.name ?? "" : r.naam, sinds: r.sinds, keer: r.keer, opgehaald: r.opgehaald, laatst: r.laatst, ...(r.file_id !== f.id ? { ding: getFile(r.file_id)?.name ?? "" } : {}) })) : [],
    };
  });
}
