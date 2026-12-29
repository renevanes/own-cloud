/** Een gedeeld bestand of een gedeelde map voor wie geen account heeft: achter een deellink (delen.ts) en op een klantpagina (src/klantpagina). */
import type { FastifyReply } from "fastify";
import { db } from "../db.js";
import { fail, getFile, type FileRow } from "./basis.js";
import { esc, html, size, zegIn } from "./linkslot.js";
import { pathOf, viewType } from "./store.js";

const NIETS: ReadonlySet<number> = new Set();
/** Het gedeelde item zelf of iets wat erin zit; nooit iets daarbuiten. `dicht`: wat vertrouwelijk is en hier niet te zien (dichtVoor in src/lekken/labellink.ts). */
export function binnen(root: FileRow, id: string, dicht = NIETS): FileRow {
  const f = getFile(Number(id)), pad = f && !f.deleted_at && f.user_id === root.user_id ? pathOf(db, f.id) : [];
  if (!f || !pad.some((p) => p.id === root.id) || pad.some((p) => dicht.has(p.id))) throw fail(404, "Dit bestand is er niet meer.");
  return f;
}
/** Waar je de inhoud ophaalt. `base` is het adres van de deling zelf. */
export const inhoudAdres = (base: string, f: Pick<FileRow, "id" | "name">) => `${base}/${f.id}/inhoud/${encodeURIComponent(f.name)}`;

/** `terug`: waar je heen gaat vanaf het gedeelde item zelf. `onder`: kale html, al ontsnapt. */
export function toonDeling(reply: FastifyReply, { base, root, at, onder, terug = "", dicht = NIETS }: { base: string; root: FileRow; at: FileRow; onder: string; terug?: string; dicht?: ReadonlySet<number> }) {
  const z = zegIn(reply), href = (f: FileRow) => inhoudAdres(base, f), naar = at.id === root.id ? terug : `${base}${at.parent_id === root.id ? "" : `/${at.parent_id}`}`, up = naar ? `<p><a href="${naar}">${z("Terug")}</a></p>` : "";
  if (!at.is_folder) return html(reply, at.name, `<h1>${esc(at.name)}</h1>${up}<p>${size(at.size)}</p><p class="knoppen"><a class="knop" href="${esc(href(at))}?download=1">${z("Downloaden")}</a>${viewType(at.name) ? `<a class="knop licht" href="${esc(href(at))}">${z("Bekijken")}</a>` : ""}</p>${onder}`);
  const items = (db.prepare("SELECT * FROM files WHERE parent_id=? AND deleted_at IS NULL ORDER BY is_folder DESC, name COLLATE NOCASE LIMIT 1000").all(at.id) as FileRow[]).filter((f) => !dicht.has(f.id));
  return html(reply, at.name, `<h1>${esc(at.name)}</h1>${up}${items.length ? `<p class="knoppen"><a class="knop licht" href="${base}${at.id === root.id ? "" : `/${at.id}`}/zip">${z("Alles downloaden")}</a></p>` : ""}<ul>${items.map((f) => (f.is_folder ? `<li><a href="${base}/${f.id}"><b>${esc(f.name)}</b><small>${z("Map")}</small></a></li>`
    : `<li><a href="${esc(href(f))}${viewType(f.name) ? "" : "?download=1"}"><b>${esc(f.name)}</b><small>${size(f.size)}</small></a><a class="licht" href="${esc(href(f))}?download=1">${z("Downloaden")}</a></li>`)).join("") || `<li>${z("Deze map is leeg.")}</li>`}</ul>${onder}`);
}
