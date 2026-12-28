/** Waar een papier komt te staan: Papieren/Verzekeringen/Zonneveld, met een naam die je terugvindt. */
import fs from "node:fs";
import path from "node:path";
import { getFile, fail, type FileRow } from "../bestanden/basis.js";
import { change, childByName, createFolder, freeName, pathOf } from "../bestanden/store.js";
import { ensureLocal } from "../blobs.js";
import { db } from "../db.js";
import { bestandsnaam, legNeer, mapVoor } from "../inkoop/index.js";
import { binnenIn } from "../omgevingen/binnen.js";
import { metVaste, omgevingen, plekVan, zetPlek, type Omgeving } from "../omgevingen/index.js";
import { plat } from "../plat.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { keuzesVan, mapNummer, mapNummers, zetMapNummer, type Keuzes } from "./keuzes.js";
import { ligtVast, rijen, type Rij } from "./lijst.js";
import { SOORTEN, type Soort } from "./soorten.js";

const naarTaal = (me: number, tekst: string) => vertaalBericht(taalVoor(me), tekst, { los: true });
export const soortNaam = (me: number, s: Soort) => naarTaal(me, SOORTEN[s].naam);
const levend = (me: number, id: number | null) => { const f = id ? getFile(id) : undefined; return f && f.user_id === me && f.is_folder && !f.deleted_at ? f : undefined; };

/** In welke omgeving dit papier hoort: die van het bestand, of van het postvak waar het in kwam. */
function omgevingVan(r: Rij): Omgeving | undefined {
  if (r.file_id) return plekVan(r.user_id, "bestand", pathOf(db, r.file_id)[0]?.id ?? r.file_id, r.user_id);
  const vak = db.prepare("SELECT user_id FROM messages WHERE id = ?").pluck().get(r.message_id) as number | undefined;
  return plekVan(r.user_id, "postvak", vak ?? r.user_id, vak ?? r.user_id);
}
/** De takenlijst van die omgeving; null = Mijn taken. */
export function takenlijst(r: Rij): number | null { const o = omgevingVan(r); return o && !o.vast ? binnenIn(r.user_id, o.id).lijst() : null; }
/** De map Papieren van een omgeving. Eén keer gemaakt, blijft hij werken als je hem een andere naam geeft of verplaatst. */
function top(me: number, o: Omgeving | undefined, maak: true): FileRow;
function top(me: number, o: Omgeving | undefined, maak?: boolean): FileRow | undefined;
function top(me: number, o: Omgeving | undefined, maak = false): FileRow | undefined {
  const nr = !o || o.vast ? 0 : o.id, naam = naarTaal(me, "Papieren"), er = levend(me, mapNummer(me, nr)) ?? (nr ? undefined : childByName(me, null, naam));
  if (er?.is_folder) { if (maak) zetMapNummer(me, nr, er.id); return er; }
  if (!maak) return undefined;
  const map = createFolder(me, null, freeName(me, null, nr ? bestandsnaam([naam, o!.naam], "") : naam, true)); zetMapNummer(me, nr, map.id);
  if (nr) zetPlek(me, "bestand", map.id, nr);
  return map;
}
/** Hier zet het scherm van Papieren iets nieuws neer; na het nakijken gaat het naar zijn eigen map. */
export const nieuweMap = (me: number, omgeving?: number) => top(me, omgeving ? omgevingen(me).find((o) => o.id === omgeving) : omgevingen(me).length ? metVaste(me) : undefined, true).id;
/** Ligt dit al ergens in Papieren? */
export const inPapieren = (me: number, map: number | null) => { const mijn = mapNummers(me); return mijn.length > 0 && pathOf(db, map).some((m) => mijn.includes(m.id)); };
/** Facturen voor je administratie en bonnetjes van onkosten hebben hun eigen scherm (src/inkoop, src/onkosten). */
export const inAdministratie = (map: number | null) => /^(Administratie|Onkosten)\b/.test(pathOf(db, map)[0]?.name ?? "");

const schoon = (s: string) => bestandsnaam([s], "").slice(0, 60).replace(/^\.+|[. ]+$/g, "");
function delen(r: Rij, k: Keuzes): string[] {
  const soort = naarTaal(r.user_id, SOORTEN[r.soort].map), van = r.afzender ? schoon(r.afzender) : "";
  return (k.indeling === "soort" ? [soort] : k.indeling === "afzender" ? [van || soort] : k.indeling === "jaar" ? [(r.datum ?? new Date(r.gemaakt).toISOString()).slice(0, 4), soort] : [soort, van]).filter(Boolean);
}
const zelfde = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Waar jij het vorige papier van deze afzender en soort neerzette, als dat een eigen keuze was. */
function eigenPlek(r: Rij, k: Keuzes): FileRow | undefined {
  if (!r.afzender) return undefined;
  const vorig = rijen(r.user_id, "p.status = 'goed' AND p.id <> ? AND p.soort = ? AND p.file_id IS NOT NULL", [r.id, r.soort], undefined, "ORDER BY p.gewijzigd DESC LIMIT 200").find((x) => plat(x.afzender) === plat(r.afzender));
  const f = vorig && getFile(vorig.file_id!), map = levend(r.user_id, f?.parent_id ?? null); if (!f || !map || omgevingVan(vorig)?.id !== omgevingVan(r)?.id) return undefined;
  const t = top(r.user_id, omgevingVan(vorig)), pad = pathOf(db, map.id), start = t ? pad.findIndex((m) => m.id === t.id) : -1;
  return start >= 0 && (pad.length === start + 1 || zelfde(pad.slice(start + 1).map((m) => m.name), delen(vorig, k)) || k.indeling === "jaar") ? undefined : map;
}
/** De naam van het bestand: "2026-11-14 Zonneveld Woonverzekering.pdf". */
export const naamVoor = (r: Rij, k: Keuzes) => (k.hernoem ? bestandsnaam([r.datum ?? "", r.afzender, r.titel || soortNaam(r.user_id, r.soort)].filter(Boolean), path.extname(r.naam).slice(0, 12).toLowerCase()) : r.naam);
/** Waar het papier straks komt, voor op het scherm. `map` is er alleen als die al bestaat. */
export function plan(r: Rij, k = keuzesVan(r.user_id)): { pad: string[]; naam: string; blijft: boolean } {
  const f = r.file_id ? getFile(r.file_id) : undefined;
  if (f && (!k.opbergen || ligtVast(r))) return { pad: pathOf(db, f.parent_id).map((m) => m.name), naam: f.name, blijft: true };
  const eigen = eigenPlek(r, k), t = top(r.user_id, omgevingVan(r));
  return { pad: eigen ? pathOf(db, eigen.id).map((m) => m.name) : [t?.name ?? naarTaal(r.user_id, "Papieren"), ...(k.opbergen ? delen(r, k) : [])], naam: naamVoor(r, k), blijft: false };
}
/** Zet het bestand op zijn plek. Een bijlage wordt een kopie in Bestanden, de mail blijft zoals hij is. `map`: die koos je zelf. */
export async function berg(r: Rij, map?: number | null): Promise<number> {
  const me = r.user_id, k = keuzesVan(me), f = r.file_id ? getFile(r.file_id) : undefined;
  if (r.file_id && (!f || f.deleted_at)) throw fail(404, "Het bestand is er niet meer.");
  if (f && map === undefined && (!k.opbergen || ligtVast(r))) return f.id;
  if (map && !levend(me, map)) throw fail(404, "Deze map bestaat niet meer");
  const pad = f ? null : (db.prepare("SELECT path FROM attachments WHERE id = ?").pluck().get(r.ding) as string | undefined), local = pad ? await ensureLocal(pad, { stil: true }) : null;
  if (!f && !local) throw fail(404, "Het bestand is er niet meer. Waarschijnlijk is de mail weggegooid.");
  const doel = map !== undefined ? map : eigenPlek(r, k)?.id ?? mapVoor(me, k.opbergen ? delen(r, k) : [], top(me, omgevingVan(r), true).id), naam = naamVoor(r, k);
  if (!f) return (await legNeer(me, fs.readFileSync(local!), doel!, naam)).id;
  if (f.parent_id !== doel || f.name !== naam) change(f, { parent: doel, name: freeName(me, doel, naam, false, f.id) });
  return f.id;
}
/** Staat het nog waar wij het neerzetten? Dan mag het meeverhuizen als je de soort of afzender verbetert. */
export function opZijnPlek(r: Rij): boolean {
  const k = keuzesVan(r.user_id), f = r.file_id ? getFile(r.file_id) : undefined; if (!f || !k.opbergen || ligtVast(r)) return false;
  const t = top(r.user_id, omgevingVan(r)); return !!t && zelfde(pathOf(db, f.parent_id).map((m) => m.name), [...pathOf(db, t.id).map((m) => m.name), ...delen(r, k)]);
}
