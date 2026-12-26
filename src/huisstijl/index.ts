/**
 * De huisstijl van een cloud: een eigen naam, logo en kleur, door de eigenaar gekozen (Mijn cloud, Huisstijl). De naam "Eigen Cloud"
 * blijft er klein bij staan. Elke pagina haalt de kleuren uit /huisstijl.css; de webapp ook de naam en het logo uit /huisstijl.json
 * (web/features/huisstijl.js). Zonder huisstijl zijn die leeg en ziet alles eruit zoals altijd.
 *
 * Wie het adres van de cloud kent ziet de huisstijl ook, op het inlogscherm en bij gedeelde links. Dat kan uit (`buiten`); dan krijgt
 * alleen wie is ingelogd hem.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp from "sharp";
import { object, string } from "../apiContract.js";
import { requireOwner, tokenFrom, tokenUser } from "../auth.js";
import { db, getSetting, setSetting } from "../db.js";
import { bedrijfVan } from "../facturen/index.js";
import { OWNER_ID } from "../users.js";
import { css, KLEUR, opKleur, setjes, uitLogo } from "./kleur.js";

const SLEUTEL = "huisstijl", STANDAARD = "#0c6b4e", MAX_LOGO = 10 * 1024 * 1024;
interface Huisstijl { naam?: string; kleur?: string; /** webp in base64 */ logo?: string; /** Ook zonder inloggen te zien. */ buiten: boolean }

function lees(): Huisstijl {
  try { return { buiten: true, ...JSON.parse(getSetting(SLEUTEL) || "{}") }; } catch { return { buiten: true }; }
}
function wijzig(w: { [K in keyof Huisstijl]?: Huisstijl[K] | null }) {
  setSetting(SLEUTEL, JSON.stringify(Object.fromEntries(Object.entries({ ...lees(), ...w }).filter(([, v]) => v !== null && v !== undefined && v !== ""))));
}
/** Voor wie dit vraagt: de huisstijl, of een lege als hij alleen voor binnen is. */
const voor = (req: FastifyRequest): Huisstijl => { const h = lees(); return h.buiten || tokenUser(tokenFrom(req)) !== null ? h : { buiten: false }; };

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Nog geen logo, wel een naam: de eerste letters op een vlak in de eigen kleur. */
function letters(naam: string, kleur: string) {
  const woorden = naam.split(/[\s.\-_&]+/).filter(Boolean), tekst = (woorden.length > 1 ? woorden.slice(0, 2) : [naam]).map((w) => [...w][0]).join("").toUpperCase();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="13" fill="${kleur}"/><text x="24" y="24" dy=".36em" text-anchor="middle" font-family="Geist,system-ui,sans-serif" font-weight="650" font-size="${tekst.length > 1 ? 20 : 26}" fill="${opKleur(kleur)}">${tekst.replace(/[&<>"']/g, (c) => ESC[c])}</text></svg>`;
}
/** Het adres van het logo wijzigt mee met de inhoud, zodat niemand een oud logo blijft zien. */
const logoAdres = (h: Huisstijl) => (h.logo || h.naam ? `/huisstijl/logo?v=${crypto.createHash("sha256").update(h.logo ?? `${h.naam} ${h.kleur}`).digest("hex").slice(0, 12)}` : null);
const kort = (h: Huisstijl) => ({ naam: h.naam ?? null, logo: logoAdres(h) });

/** Voor de pagina's achter een link (src/bestanden/linkslot.ts): het logo, en de naam eronder. */
export function opLinkpagina(req: FastifyRequest) { return kort(voor(req)); }

/** Wat je al bij je facturen invulde, om in één keer over te nemen. */
function voorstel() {
  const b = bedrijfVan(OWNER_ID);
  return b.naam || b.logo ? { naam: b.naam, kleur: b.kleur, logo: !!b.logo } : null;
}
function beeld() {
  const h = lees(), s = h.kleur ? setjes(h.kleur) : null;
  return { ...kort(h), kleur: h.kleur ?? null, eigenLogo: !!h.logo, buiten: h.buiten, voorstel: voorstel(), aangepast: !!s && s.licht.accent !== h.kleur };
}

const fout = (tekst: string) => Object.assign(new Error(tekst), { statusCode: 400 });
async function maakLogo(data: Buffer) {
  try {
    const klein = await sharp(data, { limitInputPixels: 40_000_000, density: 200 }).rotate().trim().resize(384, 384, { fit: "inside", withoutEnlargement: true }).toColourspace("srgb").webp({ quality: 90 }).toBuffer();
    const pixels = await sharp(klein).resize(48, 48, { fit: "inside" }).ensureAlpha().raw().toBuffer();
    return { logo: klein.toString("base64"), kleur: uitLogo(pixels) };
  } catch { throw fout("Deze afbeelding kan ik niet lezen. Kies een png, jpg, webp of svg."); }
}
/** Een logo erbij; koos je nog geen kleur, dan nemen we die uit het logo. */
const zetLogo = (l: Awaited<ReturnType<typeof maakLogo>>) => wijzig({ logo: l.logo, ...(lees().kleur ? {} : { kleur: l.kleur }) });

/** Zonder inloggen te bereiken; `web` is de map met de webapp. */
export function huisstijlOpenbaar(app: FastifyInstance, web: string) {
  const vers = (reply: FastifyReply) => reply.header("Cache-Control", "private, no-cache").header("Vary", "Cookie");
  app.get("/huisstijl.css", async (req, reply) => { const { kleur } = voor(req); return vers(reply).type("text/css; charset=utf-8").send(kleur && KLEUR.test(kleur) ? css(kleur) : ""); });
  app.get("/huisstijl.json", async (req, reply) => vers(reply).send(kort(voor(req))));
  app.get("/huisstijl/logo", async (req, reply) => {
    const h = voor(req);
    if (h.logo) return vers(reply).type("image/webp").send(Buffer.from(h.logo, "base64"));
    if (!h.naam) return reply.code(404).send({ error: "Deze cloud heeft geen eigen logo" });
    return vers(reply).type("image/svg+xml").header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'").send(letters(h.naam, h.kleur ?? STANDAARD));
  });
  // Zet iemand de webapp op zijn beginscherm, dan met de eigen naam en het eigen logo.
  const manifest = JSON.parse(fs.readFileSync(`${web}/manifest.webmanifest`, "utf8"));
  app.get("/manifest.webmanifest", async (req, reply) => {
    const h = voor(req), k = kort(h);
    return vers(reply).type("application/manifest+json").send(JSON.stringify({ ...manifest, ...(k.naam ? { name: k.naam, short_name: k.naam } : {}), ...(k.logo ? { icons: [{ src: k.logo, sizes: "any", type: h.logo ? "image/webp" : "image/svg+xml" }, ...manifest.icons] } : {}) }));
  });
}

export function huisstijlRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  app.get("/api/huisstijl", async () => beeld());
  /** Alleen wat je meestuurt verandert; leeg of null = weer zoals standaard. */
  const leeg = (max: number) => ({ ...string(max), type: ["string", "null"] });
  app.put<{ Body: { naam?: string | null; kleur?: string | null; buiten?: boolean } }>("/api/huisstijl", { schema: { body: object({ naam: leeg(40), kleur: leeg(7), buiten: { type: "boolean" } }) } }, async (req) => {
    const { naam, kleur, buiten } = req.body, k = kleur?.toLowerCase();
    if (k && !KLEUR.test(k)) throw fout("Kies een kleur als #rrggbb, bijvoorbeeld #0c6b4e.");
    wijzig({ ...(naam === undefined ? {} : { naam: naam?.replace(/\s+/g, " ").trim() }), ...(kleur === undefined ? {} : { kleur: k }), ...(buiten === undefined ? {} : { buiten }) });
    return beeld();
  });
  app.put<{ Body: Buffer }>("/api/huisstijl/logo", { bodyLimit: MAX_LOGO }, async (req) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fout("Kies een afbeelding");
    zetLogo(await maakLogo(req.body)); return beeld();
  });
  app.delete("/api/huisstijl/logo", async () => { wijzig({ logo: null }); return beeld(); });
  /** Naam, logo en kleur zoals op je facturen. */
  app.post("/api/huisstijl/facturen", async () => {
    const b = bedrijfVan(OWNER_ID), jpeg = b.logo ? db.prepare("SELECT jpeg FROM factuur_logos WHERE maker = ? AND sha = ?").pluck().get(OWNER_ID, b.logo) as string | undefined : undefined;
    const l = jpeg ? await maakLogo(Buffer.from(jpeg, "base64")) : null;
    wijzig({ ...(b.naam ? { naam: b.naam.slice(0, 40).trim() } : {}), kleur: b.kleur.toLowerCase(), ...(l ? { logo: l.logo } : {}) });
    return beeld();
  });
  /** Alles terug naar Eigen Cloud. */
  app.delete("/api/huisstijl", async () => { setSetting(SLEUTEL, ""); return beeld(); });
}
