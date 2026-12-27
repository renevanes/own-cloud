/**
 * Een album van een kennis in een andere cloud, zoals het hier bij Foto's staat. Er is geen kopie: welke foto's erin zitten en de foto's zelf vragen we
 * steeds aan die cloud (daar: fotos.ts), dus wat er weg is of niet meer gedeeld wordt, is hier meteen ook weg. Wat je wilt houden, bewaar je zelf.
 *
 * Een foto heet hier "cloud:<deling>:<nummer daar>" en heeft dezelfde adressen als een gewone foto (web/shared/fotoadres.js), zodat het raster en de
 * kijker er niets van hoeven te weten. De sleutel en hoeveel foto's er zijn staan bij de verborgen koppeling (daar.ts).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { db } from "../db.js";
import { koppeling } from "../koppelingen/index.js";
import type { Koppeling } from "../koppelingen/basis.js";
import { inOmgevingSql, metOmgeving, plaatsNieuw } from "../omgevingen/index.js";
import { beeld, fotoRij, schoneVideo } from "../photos/beeld.js";
import { addPhotoFromFile } from "../photos/store.js";
import { boundedWork, spoolUpload } from "../work.js";
import { veldenBij, zorgToegang, type Toegang } from "./daar.js";
import type { Deling } from "./delingen.js";
import { nette } from "./naam.js";
import { mag } from "./regel.js";
import type { Mens } from "./schaduw.js";
import { Daar, fout } from "./vraag.js";

const heel = (n: unknown) => (Number.isSafeInteger(n) && (n as number) >= 0 ? n as number : null);
/** Bij elke ronde: de sleutel, hoeveel foto's er zijn en welke voorop staat. */
export function zorgAlbum(d: Deling, m: Mens, r: { toegang?: Toegang; aantal?: unknown; omslag?: unknown }) { zorgToegang(d, m, r.toegang, { _aantal: String(heel(r.aantal) ?? 0), _omslag: String(heel(r.omslag) ?? "") }); }

const CLOUD = /^cloud:([0-9a-f-]{36})(?::(\d{1,15}))?$/;
type Rij = Pick<Deling, "id" | "user_id" | "naam" | "rol" | "fout" | "mens_id"> & { schaduw: number; van: string; omgeving?: number };
const MIJN = "FROM verbonden_delingen d JOIN verbonden_mensen m ON m.id = d.mens_id WHERE d.user_id = ? AND d.soort = 'album' AND d.stand = 'ja'";
function vind(me: number, id: string, schrijven = false): { d: Rij; foto: string | null } {
  const x = CLOUD.exec(id), d = x && mag(me) ? db.prepare(`SELECT d.*, m.schaduw, m.naam AS van ${MIJN} AND d.id = ?`).get(me, x[1]) as Rij | undefined : undefined;
  if (!d) throw fout(404, "Dit album wordt niet meer met je gedeeld");
  if (schrijven && d.rol !== "write") throw fout(403, "Je mag dit alleen bekijken");
  return { d, foto: x![2] ?? null };
}
/** In de vorm van /api/albums, zodat ze op het scherm gewoon in de rij staan. */
function albums(me: number, omgeving?: number) {
  if (!mag(me)) return [];
  return (db.prepare(`SELECT d.*, m.schaduw, m.naam AS van${metOmgeving(me, "elders", "d.id")} ${MIJN} AND ${inOmgevingSql(me, omgeving, "elders", "d.id")} ORDER BY d.naam COLLATE NOCASE, d.id`).all(me) as Rij[]).map((d) => {
    const v = veldenBij(d.id), id = `cloud:${d.id}`;
    return { id, name: d.naam, ownerId: d.schaduw, ownerName: d.van, role: d.rol === "write" ? "write" : "read", shared: false, beheer: false, shareId: id, cloud: true, fout: d.fout || v?.fout || null,
      count: Number(v?._aantal ?? 0), cover_id: v?._omslag ? `${id}:${v._omslag}` : null, ...(d.omgeving === undefined ? {} : { omgeving: d.omgeving }) };
  });
}

// ───────── Vragen aan de andere cloud ─────────

const WEG = "De andere cloud is nu niet bereikbaar. Probeer het straks opnieuw.";
/** Wat er daar misgaat is hier geen 401 of 502: dan zou de app denken dat het aan je eigen cloud ligt. */
function daarMis(status: number) { return status === 404 ? fout(404, "Deze foto is er niet meer") : status === 413 || status === 507 ? fout(424, "In de andere cloud is geen ruimte meer") : status === 415 ? fout(415, "De andere cloud kan deze foto niet laten zien") : status === 401 || status === 403 ? fout(424, "De andere cloud laat dit nu niet toe") : fout(424, WEG); }
async function daar<T extends { status: number }>(d: Rij, werk: (k: Koppeling, adres: string) => Promise<T>): Promise<T> {
  if (!veldenBij(d.id)) throw fout(424, "Dit album wordt nog opgehaald. Probeer het zo opnieuw.");
  let r: T; try { const k = koppeling(d.user_id, d.id); r = await werk(k, k.velden.adres); }
  catch (e) { const s = (e as { statusCode?: number }).statusCode; throw s && s < 500 ? e : fout(424, WEG); }
  if (r.status >= 400) { (r as { inhoud?: { destroy?(): void } }).inhoud?.destroy?.(); throw daarMis(r.status); }
  return r;
}
interface Foto { id: number; naam: unknown; breed: unknown; hoog: unknown; tijd: number; tekst: unknown; film: unknown; klein: unknown; versie: unknown }
/** Alles van buiten nakijken: alleen wat we kennen, in de vorm van /api/photos. */
function toon(d: Rij, f: Foto) {
  if (!f || !heel(f.id) || !Number.isSafeInteger(f.tijd)) throw new Daar("De andere cloud geeft nu geen goed antwoord");
  return { id: `cloud:${d.id}:${f.id}`, filename: nette(f.naam, 240, "foto"), mime: f.film ? "video/mp4" : "image/jpeg", width: heel(f.breed), height: heel(f.hoog), taken_at: f.tijd, lat: null, lon: null, camera: null,
    description: nette(f.tekst, 1000) || null, is_video: f.film ? 1 : 0, is_favorite: 0, has_thumb: f.klein ? 1 : 0, bewerkt: heel(f.versie), van: d.van, schrijven: d.rol === "write" };
}
async function haal(d: Rij, vraag: Record<string, string>, max: number) {
  const r = await daar(d, (k, adres) => k.haal(new URL(`lijst?${new URLSearchParams(vraag)}`, adres).href, { max: 4 * 1024 ** 2 })), fotos = r.json<{ fotos?: Foto[] }>()?.fotos;
  if (!Array.isArray(fotos) || fotos.length > max) throw new Daar("De andere cloud geeft nu geen goed antwoord");
  return fotos.map((f) => toon(d, f));
}

const BEELD = /^image\/(?:jpeg|png|webp|gif|avif)$/, FILM = /^video\/[\w.+-]{1,40}$/;
/** Een foto of film doorgeven zoals hij binnenkomt. Alleen echte beelden: een bladzijde die zich als foto voordoet komt er niet door. */
async function geefDoor(req: FastifyRequest, reply: FastifyReply, d: Rij, foto: string, wat: string, naam?: string) {
  const film = wat === "film", bereik = film && /^bytes=(?:\d+-\d*|-\d+)$/.test(req.headers.range ?? "") ? req.headers.range : undefined;
  const r = await daar(d, (k, adres) => boundedWork("andere-cloud-foto", 12, () => k.stroom(`${adres}${foto}/${wat}`, bereik ? { Range: bereik } : {}), 500)), soort = (r.kop["content-type"] ?? "").split(";")[0].trim().toLowerCase(), waar = r.kop["content-range"] ?? "";
  if (!(film ? FILM : BEELD).test(soort) || r.status > 206 || (r.status === 206 && !/^bytes \d+-\d+\/(?:\d+|\*)$/.test(waar))) { r.inhoud.destroy(); throw fout(424, "De andere cloud geeft nu geen goed antwoord"); }
  reply.code(r.status).header("Content-Type", soort).header("X-Content-Type-Options", "nosniff").header("Cache-Control", "private, max-age=600");
  if (film) reply.header("Accept-Ranges", "bytes"); if (r.status === 206) reply.header("Content-Range", waar);
  if (naam) reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(naam)}`);
  if (!r.kop["content-encoding"] && /^\d+$/.test(r.kop["content-length"] ?? "")) reply.header("Content-Length", r.kop["content-length"]);
  return reply.send(r.inhoud);
}
const WAT: Record<string, string> = { thumb: "klein", beeld: "beeld", original: "film", download: "vol" };

// ───────── Op het scherm ─────────

type Vraag = { Params: { id: string; wat: string }; Querystring: { naam?: string; film?: string; omgeving?: string; before?: string; beforeId?: string; limit?: number; videos?: string }; Body: { photo_ids: number[]; tijd: number; film?: boolean; naam: string; tekst?: string } };
export async function albumRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get<Vraag>("/api/verbonden/albums", async (req) => albums(uid(req), Number(req.query.omgeving) || undefined));
  app.get<Vraag>("/api/verbonden/albums/:id/fotos", { schema: { querystring: object({ before: string(20), beforeId: string(80), limit: integer(1, 500), videos: string(1) }) } }, async (req) => {
    const q = req.query, { d } = vind(uid(req), req.params.id), na = q.beforeId && CLOUD.exec(q.beforeId)?.[2], aantal = q.limit ?? 120;
    return haal(d, { aantal: String(aantal), ...(q.videos ? { films: "1" } : {}), ...(q.before && na ? { voor: String(Number(q.before) || 0), voorId: na } : {}) }, aantal);
  });
  app.get<Vraag>("/api/verbonden/fotos/:id/:wat", { schema: { querystring: object({ v: string(20), naam: string(240), film: string(1) }) } }, async (req, reply) => {
    const { d, foto } = vind(uid(req), req.params.id), wat = WAT[req.params.wat], film = !!req.query.film; if (!wat || !foto) throw fout(404, "Deze foto is er niet meer");
    return wat === "vol" ? geefDoor(req, reply, d, foto, film ? "film" : "vol", nette(req.query.naam, 200, film ? "film.mp4" : "foto.jpg")) : geefDoor(req, reply, d, foto, wat);
  });
  /** Eigen foto's in dat album zetten. Een paar per keer: ze moeten over internet naar de andere cloud. */
  app.post<Vraag>("/api/verbonden/albums/:id/fotos", { schema: { body: object({ photo_ids: { ...list(integer(1), 5), minItems: 1 } }, ["photo_ids"]) } }, async (req) => {
    const me = uid(req), { d } = vind(me, req.params.id, true), nieuw: number[] = [];
    for (const id of req.body.photo_ids) {
      const p = db.prepare("SELECT filename, taken_at FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NULL").get(id, me) as { filename: string; taken_at: number } | undefined, rij = p && fotoRij(id); if (!p || !rij) continue;
      // Zonder de plaats en andere gegevens uit het origineel, net als bij een album met een link.
      const bestand = rij.is_video ? await schoneVideo(rij) : (await beeld(rij, "vol", { schoon: true }))?.file; if (!bestand) throw fout(404, "De inhoud van deze foto is nu niet beschikbaar");
      const naam = rij.is_video ? p.filename : `${path.parse(p.filename).name}.jpg`;
      await daar(d, (k, adres) => boundedWork("andere-cloud-erbij", 2, () => k.breng(`${adres.slice(0, -1)}?${new URLSearchParams({ naam, tijd: String(p.taken_at) })}`, fs.createReadStream(bestand), { "Content-Type": "application/octet-stream" })));
      nieuw.push(id);
    }
    return { ok: true, nieuw };
  });
  app.delete<Vraag>("/api/verbonden/fotos/:id", async (req) => {
    const { d, foto } = vind(uid(req), req.params.id, true); if (!foto) throw fout(404, "Deze foto is er niet meer");
    await daar(d, (k, adres) => k.haal(`${adres}${foto}`, { methode: "DELETE" })); return { ok: true };
  });
  /** Een eigen kopie bij je foto's; die hoort daarna nergens meer bij. */
  app.post<Vraag>("/api/verbonden/fotos/:id/bewaar", { schema: { body: object({ tijd: { type: "integer" }, film: { type: "boolean" }, naam: string(240), tekst: string(1000) }, ["tijd", "naam"]) } }, async (req) => {
    const me = uid(req), b = req.body, { d, foto } = vind(me, req.params.id); if (!foto) throw fout(404, "Deze foto is er niet meer");
    const net = nette(b.naam, 200, "foto").replace(/[/\\]/g, "_"), ext = path.extname(net).toLowerCase(), naam = b.film ? (/^\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/.test(ext) ? net : `${net}.mp4`) : `${path.parse(net).name || "foto"}.jpg`;
    const map = fs.mkdtempSync(path.join(os.tmpdir(), "foto-bewaar-")), tmp = path.join(map, naam);
    try {
      const r = await daar(d, (k, adres) => k.stroom(`${adres}${foto}/${b.film ? "film" : "vol"}`)), { release } = await spoolUpload(r.inhoud, tmp, me);
      try {
        const uit = await addPhotoFromFile(tmp, { filename: naam, takenAt: b.tijd }, { move: true, reserved: true, userId: me });
        if (!uit.duplicate) { if (b.tekst) db.prepare("UPDATE photos SET description = ? WHERE id = ? AND user_id = ?").run(nette(b.tekst, 1000), uit.id, me); plaatsNieuw(req, me, "foto", uit.id); }
        return { ok: true, id: uit.id, dubbel: uit.duplicate };
      } finally { release(); }
    } finally { fs.rmSync(map, { recursive: true, force: true }); }
  });
}
