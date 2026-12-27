/** Bladeren, zoeken en openen in wat bij een andere dienst blijft staan (elders.ts), en er een eigen kopie van maken. */
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { rondAf } from "../afronden.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { blocked as bestandenDicht, fail } from "../bestanden/basis.js";
import { access } from "../bestanden/delen.js";
import { addFile, uploadDir } from "../bestanden/store.js";
import { isNotLeader } from "../cluster/fence.js";
import { bestandErbij } from "../delen/erbij.js";
import { netteNaam } from "../import/bestanden.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { omgevingenBlocked, plekVan, zetPlek } from "../omgevingen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { taalVan } from "../taal/index.js";
import { spoolUpload, storageFull } from "../work.js";
import { plat } from "../zoeken.js";
import { adresDaar, daarFout, leesElders, lijst, mijnElders, padNaar, stuurBeeld, stuurElders, toonDing, VOLGORDE, zetKlaar, zichtbaar, type Elders, type Volgorde } from "./elders.js";
import { kijkEven, lezerVan, naamVan, type Ding } from "./index.js";

registreerSoort({ id: "bestanden.elders", onderdeel: "delen", naam: "Kopie van een bestand van elders", uitleg: "Alleen bij een groot bestand, als de kopie klaar is of niet lukte.", standaard: { telefoon: false, computer: false, belang: "stil" }, direct: true });
/** Duurt een kopie langer, dan hoeft niemand op het scherm te wachten. */
export const WACHT = { ms: 20_000 };

export function eldersRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const pak = (req: FastifyRequest): Elders => { const b = mijnElders(uid(req)).find((x) => x.koppeling_id === (req.params as { id: string }).id); if (!b) throw fail(404, "Deze bron bestaat niet meer"); return b; };
  /** Eén bestand waar inhoud van is. */
  const bestand = (req: FastifyRequest): { b: Elders; d: Ding } => {
    checkRateLimit(`elders:${uid(req)}`, 1200); // een film vraagt om veel kleine stukken
    const b = pak(req), d = zichtbaar(b, (req.query as { ding: string }).ding); if (d.is_map) throw fail(400, "Een map kun je niet openen als bestand");
    if (toonDing(b, d).dicht) throw fail(400, "Dit kun je alleen bij de dienst zelf openen");
    return { b, d };
  };
  const toon = (req: FastifyRequest, b: Elders) => { const fout = b.kfout ?? b.fout; return { id: b.koppeling_id, naam: b.mapnaam, account: b.naam.split(", ").slice(1).join(", "), dienst: lezerVan(b).zin ? b.mapnaam : lezerVan(b).naam, scherm: lezerVan(b).scherm, gekeken: b.gekeken, lezen: b.fase === "lijst" || !!b.rekenen, fout: fout && vertaalBericht(taalVan(req), fout, { los: true }), ...(b.omgeving ? { omgeving: b.omgeving } : {}) }; };
  const woorden = (q?: string) => plat(q ?? "").split(/\s+/).filter(Boolean).slice(0, 10), DING = { ding: string(400) }, INHOUD = object({ ...DING, v: string(40), download: string(5) }, ["ding"]);

  /** De bronnen, en met `q` hoeveel er in elke bron gevonden is. */
  app.get<{ Querystring: { omgeving?: number; q?: string } }>("/api/elders", { schema: { querystring: object({ omgeving: integer(0), q: string(200) }) } }, async (req) => {
    const w = woorden(req.query.q); return { bronnen: mijnElders(uid(req), req.query.omgeving).map((b) => ({ ...toon(req, b), ...(w.length ? { gevonden: lijst(b, { woorden: w, aantal: 1 }).totaal } : {}) })) };
  });
  /** Eén bladzijde van een map, of van wat er in de hele bron gevonden is. */
  app.get<{ Params: { id: string }; Querystring: { in?: string; q?: string; sorteer?: Volgorde; tussen?: string; vanaf?: number; aantal?: number } }>("/api/elders/:id", {
    schema: { querystring: object({ in: string(400), q: string(200), sorteer: { enum: Object.keys(VOLGORDE) }, tussen: string(5), vanaf: integer(0), aantal: integer(1, 200) }) },
  }, async (req) => {
    const b = pak(req), q = req.query, w = woorden(q.q); kijkEven(b);
    if (q.in && !w.length && !zichtbaar(b, q.in).is_map) throw fail(404, "Deze map bestaat niet meer");
    const r = lijst(b, { ...q, woorden: w });
    return { bron: toon(req, b), pad: w.length ? [] : padNaar(b, q.in ?? null), totaal: r.totaal, items: r.rijen.map((d) => ({ ...toonDing(b, d), ...(w.length ? { in: padNaar(b, d.ouder).map((p) => p.name).join(" / ") } : {}) })) };
  });
  /** Alvast ophalen voordat het scherm het opent. */
  app.get<{ Params: { id: string }; Querystring: { ding: string } }>("/api/elders/:id/klaar", { schema: { querystring: object(DING, ["ding"]) } }, async (req) => { const { b, d } = bestand(req); await zetKlaar(b, d); return { ok: true }; });
  /** De naam achteraan is alleen voor de browser. `v` is de versie: verandert het bestand daar, dan is het adres anders. */
  app.get<{ Params: { id: string }; Querystring: { ding: string; v?: string; download?: string } }>("/api/elders/:id/inhoud/*", { schema: { querystring: INHOUD } }, async (req, reply) => { const { b, d } = bestand(req); return stuurElders(req, reply, b, d, !!req.query.download); });
  app.get<{ Params: { id: string }; Querystring: { ding: string; v?: string } }>("/api/elders/:id/beeld", { schema: { querystring: INHOUD } }, async (req, reply) => { const { b, d } = bestand(req); return stuurBeeld(req, reply, b, d); });
  /** Waar je dit bij de dienst zelf opent, of null als we dat niet weten. */
  app.get<{ Params: { id: string }; Querystring: { ding: string } }>("/api/elders/:id/bij", { schema: { querystring: object(DING, ["ding"]) } }, async (req) => { checkRateLimit(`elders-bij:${uid(req)}`, 120); const b = pak(req); return { adres: await adresDaar(b, zichtbaar(b, req.query.ding)) }; });

  /** Een eigen kopie in Bestanden. Bij de dienst blijft het staan; de kopie volgt daarna niet meer wat er daar verandert. */
  app.post<{ Params: { id: string }; Querystring: { ding: string }; Body: { map: number | null } }>("/api/elders/:id/kopie", {
    schema: { querystring: object(DING, ["ding"]), body: object({ map: { anyOf: [integer(1), { type: "null" }] } }, ["map"]) },
  }, async (req) => {
    const why = bestandenDicht(); if (why) throw fail(503, why);
    const { b, d } = bestand(req), me = uid(req), { map } = req.body, naam = netteNaam(naamVan(d));
    const doel = () => {
      if (map === null) return me;
      const a = access(map, me); if (!a?.file.is_folder || a.file.deleted_at) throw fail(404, "Deze map bestaat niet meer"); if (!a.write) throw fail(403, "Je mag hier alleen kijken");
      return a.file.user_id;
    };
    doel();
    const werk = rondAf((async () => {
      const dir = uploadDir(), tmp = path.join(dir, "bestand");
      try {
        const { size, sha256, release } = await spoolUpload(await leesElders(b, d), tmp, doel(), { rij: "elders-kopie" });
        try {
          const r = addFile(tmp, { owner: doel(), parent: map, name: naam, size, sha256, updated: d.gewijzigd || undefined });
          if (!r.duplicate) { const plek = map === null && !omgevingenBlocked() ? plekVan(me, "elders", b.koppeling_id) : undefined; if (plek) zetPlek(me, "bestand", r.file.id, plek.id); bestandErbij(r.file.id, me); }
          return { id: r.file.id, naam: r.file.name, map, dubbel: r.duplicate };
        } finally { release(); }
      } catch (e) { if ((e as { statusCode?: number }).statusCode || isNotLeader(e)) throw e; if (storageFull(e)) throw fail(507, "Niet genoeg vrije opslagruimte voor dit bestand"); console.error("kopie van elders:", (e as { code?: string }).code ?? (e as Error).name); throw daarFout("Het ophalen brak af. Probeer het opnieuw."); }
      finally { fs.rmSync(dir, { recursive: true, force: true }); }
    })());
    let klok: NodeJS.Timeout; const later = new Promise<"later">((r) => { klok = setTimeout(() => r("later"), WACHT.ms); }), uit = await Promise.race([werk, later]).finally(() => clearTimeout(klok)); if (uit !== "later") return uit;
    // Wie niet meer wacht, ziet in de lijst met meldingen hoe het afliep.
    const t = (s: string) => vertaalBericht(taalVoor(me), s, { los: true }), zeg = (titel: string, tekst: string, link: string) => meld(me, "bestanden.elders", { titel: t(titel), tekst, vertaald: true, link, sleutel: `elders:${b.koppeling_id}:${Date.now()}` });
    void werk.then((r) => zeg("Je kopie staat in Bestanden", r.naam, `bestanden${map ? `/${map}` : ""}`), (e: Error) => zeg("Een kopie maken lukte niet", `${naam}. ${t(e.message)}`, `bestanden/${padNaar(b, d.ouder).at(-1)!.id}`)).catch(() => {});
    return { later: true, naam };
  });
}
