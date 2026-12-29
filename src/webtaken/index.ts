/**
 * Webtaken: iemand doet iets één keer voor op een website, en daarna herhaalt je cloud dat. Zonder AI: de stappen liggen vast, en past er iets niet meer, dan
 * stopt de taak met een reden. Het loopt op je server (browser.ts, zitting.ts) of op je telefoon (WebtaakRun.java). Ophalen en lezen gaat vanzelf; iets
 * versturen, bestellen of wijzigen alleen als er op dat moment iemand ja zegt. Bij banken, betalen en DigiD doet hij niets (nooit.ts).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { stukken } from "../automatisch/regels.js";
import { cleanName, liveFolder, pathOf, uploadDir } from "../bestanden/store.js";
import { db } from "../db.js";
import { elke, MIN } from "../elke.js";
import { onderdeelAan, requireOnderdeel } from "../gebruik/index.js";
import { magDelen } from "../gezin/kinderen.js";
import { schrijf } from "../rollen/logboek.js";
import { csv, fail } from "../werk/basis.js";
import { kanNiet, krap } from "./browser.js";
import { herstelVan, kanHerstel, kies, onthoud, terug, vergeet } from "./herstel.js";
import { NOOIT } from "./nooit.js";
import { DEEL, dicht, keren, klaar, kort, legNeer, MAX_BESTAND, MAX_TAKEN, mijn, REDENEN, ruimSessies, stappenVan, wisSessie, type Reden, type Rij, type Schema, type Uitkomst } from "./opslag.js";
import { adres, siteVan, stappenGoed, stappenSchema, type Stap } from "./stappen.js";
import { bezigMet, doe, kijk, openVenster, opruimen, rondAf, sluit, start, webtaakRonde, zitting, type Actie } from "./zitting.js";

const tijd = object({ elke: { enum: ["dag", "werkdag", "week", "maand"] }, dag: integer(0, 31), om: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" } }, ["elke", "om"]);
const velden = { naam: { ...string(80), minLength: 1 }, adres: { ...string(1000), minLength: 1 }, waar: { enum: ["server", "telefoon"] }, breed: { type: "boolean" }, schema: { ...tijd, type: ["object", "null"] }, map: { oneOf: [string(500), integer(1)] }, stappen: stappenSchema };
interface Velden { naam?: string; adres?: string; waar?: Rij["waar"]; breed?: boolean; schema?: Schema | null; map?: string | number; stappen?: Stap[] }
const actie = { oneOf: [
  object({ doe: { const: "tik" }, x: { type: "number", minimum: 0, maximum: 2000 }, y: { type: "number", minimum: 0, maximum: 2000 } }, ["doe", "x", "y"]), object({ doe: { const: "rol" }, dy: { type: "number", minimum: -5000, maximum: 5000 } }, ["doe", "dy"]),
  object({ doe: { const: "typ" }, tekst: string(1000), enter: { type: "boolean" } }, ["doe", "tekst"]), object({ doe: { const: "kies" }, tekst: string(200) }, ["doe", "tekst"]), object({ doe: { const: "lezen" }, aan: { type: "boolean" } }, ["doe", "aan"]),
  object({ doe: { const: "lees" }, naam: string(60) }, ["doe", "naam"]), object({ doe: { enum: ["terug", "ongedaan", "opnemen", "klaar"] } }, ["doe"]), object({ doe: { const: "antwoord" }, met: { enum: ["ja", "nee", "onthoud"] } }, ["doe", "met"]),
] };
type Id = { Params: { id: string } };

export async function webtaakRoutes(app: FastifyInstance) { await app.register(async (s) => routes(s)); }
export function webtaakRondes(app: FastifyInstance) { elke(app, MIN, "webtaken", () => webtaakRonde()); elke(app, 60 * MIN, "resten van webtaken", () => opruimen()); }

function routes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth); app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : dicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const server = () => { const nee = kanNiet(); return { kan: nee === null, waarom: nee, druk: nee === null && krap() }; };
  const uit = (r: Rij) => ({ ...kort(r), bezig: bezigMet(r.id) });

  app.get("/api/webtaken", async (req) => ({ server: server(), inkoop: onderdeelAan("werk", uid(req)), items: (db.prepare("SELECT * FROM webtaken WHERE user_id = ? ORDER BY naam COLLATE NOCASE, id").all(uid(req)) as Rij[]).map(uit) }));
  /** Een map die iemand aanwees, als pad: zo blijft het kloppen als iemand hem weghaalt en later opnieuw maakt. */
  const pad = (me: number, m: string | number) => (typeof m === "string" ? m : pathOf(db, liveFolder(me, m)!.id).map((x) => x.name).join("/"));
  const zet = (r: Rij, v: Velden): Rij => {
    const b = { ...v, map: v.map === undefined ? undefined : pad(r.user_id, v.map) };
    if (b.map && b.map !== "@inkoop") stukken(b.map).forEach(cleanName);
    if (b.schema && b.schema.elke === "week" && (b.schema.dag ?? 1) > 6) throw fail(400, "Kies een dag van de week.");
    const stappen = b.stappen ? stappenGoed(b.stappen) : null, nieuwAdres = b.adres ? adres(b.adres) : r.adres;
    // Een dag hoort alleen bij elke week of elke maand; zonder dag is het maandag, of de eerste.
    const schema = b.schema === undefined ? r.schema : b.schema && JSON.stringify({ elke: b.schema.elke, om: b.schema.om, ...(/week|maand/.test(b.schema.elke) ? { dag: b.schema.elke === "maand" ? Math.max(1, b.schema.dag ?? 1) : b.schema.dag ?? 1 } : {}) });
    const anders = nieuwAdres !== r.adres || (!!b.waar && b.waar !== r.waar) || !!stappen || (b.schema !== undefined && schema !== r.schema);
    return { ...r, naam: b.naam?.trim() || r.naam, adres: nieuwAdres, waar: b.waar ?? r.waar, breed: b.breed === undefined ? r.breed : Number(b.breed), schema, map: b.map === undefined ? r.map : b.map === "@inkoop" ? b.map : stukken(b.map).join("/"),
      stappen: stappen ? JSON.stringify(stappen) : r.stappen, ...(anders ? { gewijzigd: Date.now(), ...(stappen || nieuwAdres !== r.adres || (b.waar && b.waar !== r.waar) ? { reden: "" as Reden, stap: 0, mis: 0 } : {}) } : {}) };
  };
  app.post<{ Body: Velden & { naam: string; adres: string; waar: Rij["waar"] } }>("/api/webtaken", { schema: { body: object(velden, ["naam", "adres", "waar"]) } }, async (req) => {
    const me = uid(req), nu = Date.now(); if ((db.prepare("SELECT COUNT(*) FROM webtaken WHERE user_id = ?").pluck().get(me) as number) >= MAX_TAKEN) throw fail(400, `Je hebt al ${MAX_TAKEN} webtaken. Haal er eerst een weg.`);
    magDelen(me, DEEL, "Webtaken");
    const r = zet({ id: crypto.randomUUID(), user_id: me, naam: "", adres: "", waar: "server", breed: 0, domeinen: "[]", stappen: "[]", schema: null, map: "", gemaakt: nu, gewijzigd: nu, geprobeerd: null, gelukt: null, reden: "", stap: 0, mis: 0 }, req.body); if (!r.naam) throw fail(400, "Geef de taak een naam.");
    db.prepare("INSERT INTO webtaken (id,user_id,naam,adres,waar,breed,domeinen,stappen,schema,map,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(r.id, me, r.naam, r.adres, r.waar, r.breed, JSON.stringify([siteVan(r.adres)]), r.stappen, r.schema, r.map, nu, nu); return uit(mijn(me, r.id));
  });
  app.get<Id>("/api/webtaken/:id", async (req) => { const r = mijn(uid(req), req.params.id); return { ...uit(r), server: server(), stappen: stappenVan(r), herstel: herstelVan(r), keren: keren(r.id), bestanden: db.prepare("SELECT COUNT(*) FROM webtaak_bestanden WHERE taak_id = ?").pluck().get(r.id) as number }; });
  app.patch<Id & { Body: Velden & { domeinen?: string[] } }>("/api/webtaken/:id", { schema: { body: object({ ...velden, domeinen: { type: "array", maxItems: 20, items: string(200) } }) } }, async (req) => {
    const me = uid(req), oud = mijn(me, req.params.id); if (bezigMet(oud.id)) throw fail(409, "Deze taak loopt nu. Wacht tot hij klaar is.");
    // De telefoon stuurt na het voordoen mee op welke websites je was; daarbuiten komt de taak later niet.
    const r = zet(oud, req.body), site = siteVan(r.adres), was = JSON.parse(oud.domeinen) as string[], domeinen = [...new Set([site, ...(req.body.domeinen?.map((d) => siteVan(adres(d))) ?? (r.adres === oud.adres ? was : []))])];
    db.prepare("UPDATE webtaken SET naam=?, adres=?, waar=?, breed=?, domeinen=?, stappen=?, schema=?, map=?, gewijzigd=?, reden=?, stap=?, mis=? WHERE id=?").run(r.naam, r.adres, r.waar, r.breed, JSON.stringify(domeinen), r.stappen, r.schema, r.map, r.gewijzigd, r.reden, r.stap, r.mis, r.id); if (r.stappen !== oud.stappen || r.adres !== oud.adres) vergeet(r.id); ruimSessies(me); return uit(mijn(me, r.id));
  });
  /** Wat er al opgehaald is blijft in Bestanden staan. */
  app.delete<Id>("/api/webtaken/:id", async (req) => {
    const me = uid(req), r = mijn(me, req.params.id), z = bezigMet(r.id); if (z) await sluit(zitting(z, me));
    db.transaction(() => { for (const t of ["webtaak_keren", "webtaak_bestanden"]) db.prepare(`DELETE FROM ${t} WHERE taak_id = ?`).run(r.id); vergeet(r.id); db.prepare("DELETE FROM webtaken WHERE id = ?").run(r.id); ruimSessies(me); })(); return { ok: true };
  });
  // De website is veranderd (herstel.ts): iemand wijst aan wat het nu is, of draait dat terug.
  const stil = (me: number, id: string) => { if (bezigMet(mijn(me, id).id)) throw fail(409, "Deze taak loopt nu. Wacht tot hij klaar is."); };
  app.post<Id & { Body: { op: number; kies: number } }>("/api/webtaken/:id/herstel", { schema: { body: object({ op: integer(0), kies: integer(0, 100) }, ["op", "kies"]) } }, async (req) => { const me = uid(req), id = req.params.id; stil(me, id); kies(me, id, req.body.op, req.body.kies); return uit(mijn(me, id)); });
  app.delete<Id>("/api/webtaken/:id/herstel", async (req) => { const me = uid(req), id = req.params.id; stil(me, id); terug(me, id); return uit(mijn(me, id)); });
  app.delete<Id>("/api/webtaken/:id/sessie", async (req) => { const r = mijn(uid(req), req.params.id); return { ok: wisSessie(r.user_id, r.adres) }; });
  app.get<Id>("/api/webtaken/:id/gelezen.csv", async (req, reply) => {
    const r = mijn(uid(req), req.params.id), l = keren(r.id, 400).filter((k) => Object.keys(k.gelezen).length).reverse(), namen = [...new Set(l.flatMap((k) => Object.keys(k.gelezen)))];
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", 'attachment; filename="webtaak.csv"').send(csv([["datum", ...namen], ...l.map((k) => [new Date(k.begon).toISOString().slice(0, 16).replace("T", " "), ...namen.map((n) => k.gelezen[n] ?? "")])]));
  });

  // ───────── Op je server ─────────
  app.post<Id>("/api/webtaken/:id/start", async (req) => { const r = mijn(uid(req), req.params.id); if (r.waar !== "server") throw fail(400, "Deze taak doet je telefoon."); if (stappenVan(r).length < 2) throw fail(400, "Doe de taak eerst een keer voor."); return { venster: start(r) }; });
  app.post<Id & { Body: { soort: "inloggen" | "voordoen" } }>("/api/webtaken/:id/venster", { schema: { body: object({ soort: { enum: ["inloggen", "voordoen"] } }, ["soort"]) } }, async (req) => ({ venster: openVenster(mijn(uid(req), req.params.id), req.body.soort) }));
  app.get<Id & { Querystring: { na: number } }>("/api/webtaken/venster/:id", { schema: { querystring: object({ na: integer(0) }, ["na"]) } }, async (req, reply) => { reply.header("Cache-Control", "no-store"); return kijk(zitting(req.params.id, uid(req)), req.query.na); });
  app.post<Id & { Body: Actie }>("/api/webtaken/venster/:id", { schema: { body: actie } }, async (req) => { const z = zitting(req.params.id, uid(req)); if (req.body.doe === "klaar") await rondAf(z); else await doe(z, req.body); return { ok: true }; });
  app.delete<Id>("/api/webtaken/venster/:id", async (req) => { await sluit(zitting(req.params.id, uid(req))); return { ok: true }; });

  // ───────── Op je telefoon ─────────
  const telefoon = (me: number, id: string) => { const r = mijn(me, id); if (r.waar !== "telefoon") throw fail(409, "Deze taak doet je server."); return r; };
  app.get<Id>("/api/webtaken/:id/werk", async (req) => { const r = telefoon(uid(req), req.params.id); return { ...uit(r), stappen: stappenVan(r), domeinen: JSON.parse(r.domeinen) as string[], nooit: NOOIT, herstel: kanHerstel() }; });
  app.post<Id>("/api/webtaken/:id/bestand", async (req) => {
    const r = telefoon(uid(req), req.params.id), deel = await req.file({ limits: { fileSize: MAX_BESTAND } }); if (!deel) throw fail(400, "Er kwam geen bestand mee.");
    const dir = uploadDir(), pad = path.join(dir, "0"); try { const inhoud = await deel.toBuffer(); fs.writeFileSync(pad, inhoud); return { nieuw: await legNeer(r, { naam: deel.filename || "bestand", pad, grootte: inhoud.length }) }; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  app.post<Id & { Body: Omit<Uitkomst, "waar"> & { lijst?: unknown[] } }>("/api/webtaken/:id/klaar", { schema: { body: object({ reden: { enum: [...REDENEN] }, stap: integer(0, 100), nieuw: integer(0, 1000), begon: integer(0), duur: integer(0, 3600_000), door: { enum: ["zelf", "vanzelf"] }, gelezen: { type: "object", maxProperties: 60, additionalProperties: string(300) }, lijst: { type: "array", maxItems: 300, items: {} } }, ["reden", "stap", "nieuw", "begon", "duur", "door", "gelezen"]) } }, async (req) => {
    const r = telefoon(uid(req), req.params.id), { lijst, ...b } = req.body, nu = Date.now(); klaar(r, { ...b, begon: Math.min(b.begon, nu), waar: "telefoon" }); onthoud(r, b, lijst); schrijf(r.user_id, { soort: "webtaak-liep", detail: siteVan(r.adres) }); return uit(mijn(r.user_id, r.id));
  });
}
