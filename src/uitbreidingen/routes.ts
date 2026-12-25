import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { db } from "../db.js";
import { RECHTEN, type Recht } from "../platform/sleutels.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { OWNER_ID } from "../users.js";
import { stuur, veiligAdres } from "../veiligophalen.js";
import { bekijk, beleid, blocked, fout, haalWeg, lijst, metGeheim, open, pakket, rechtenVan, vanMij, voegToe, vulGeheimen, werkBij, zetInLijst, type Pakket } from "./index.js";
import { inTaal, MAX_BESTAND } from "./manifest.js";
import { CSP, GEEN_VERBINDING, pagina } from "./venster.js";

type Met = FastifyRequest<{ Params: { id: string } }>;
const MAX_SLEUTELS = 500, MAX_WAARDE = 64 * 1024, MAX_OPSLAG = 1024 * 1024, MAX_ANTWOORD = 5 * 1024 * 1024;
/** Koppen die de cloud zelf bepaalt, of die iets over jou zouden zeggen. */
const NIET = /^(?:host|cookie|connection|content-length|transfer-encoding|upgrade|te|trailer|user-agent|origin|referer|forwarded|via|x-forwarded-.*|proxy-.*|sec-.*)$/i;

export function uitbreidingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const teken = (req: FastifyRequest, p: Pakket) => {
    const t = taalVan(req), m = p.manifest;
    return { pakket: p.id, id: m.id, naam: inTaal(m.name, t), versie: m.version, uitleg: inTaal(m.description, t), maker: m.author, site: m.site ?? null, proef: m.stage === "trial", bron: p.bron, lijst: p.lijst, vast: p.vast, adressen: m.hosts,
      rechten: m.rights.map((id) => ({ id, naam: vertaalBericht(t, RECHTEN[id as Recht], { los: true }) })), geheimen: m.secrets.map((s) => ({ id: s.id, naam: inTaal(s.name, t), uitleg: inTaal(s.help, t), adres: s.host })) };
  };
  const overzicht = (req: FastifyRequest) => {
    const me = uid(req); if (!blocked()) werkBij(me);
    const b = beleid(me), uitLijst = b === "uit" ? [] : lijst(), mijn = vanMij(me);
    return {
      reden: blocked(), beleid: b, eigenaar: me === OWNER_ID,
      mijn: mijn.flatMap((r) => {
        const p = pakket(r.pakket); if (!p) return [];
        const nieuw = uitLijst.find((x) => x.manifest.id === r.naam_id && x.id !== p.id);
        return [{ ...teken(req, p), nr: r.id, mag: rechtenVan(r), ingevuld: metGeheim(r), werkt: b === "alles" || (b === "lijst" && p.lijst), nieuw: nieuw ? teken(req, nieuw) : null }];
      }),
      lijst: uitLijst.map((p) => teken(req, p)),
    };
  };

  app.get("/api/uitbreidingen", async (req) => overzicht(req));
  app.post<{ Body: { adres?: string; html?: string } }>("/api/uitbreidingen/bekijk", { bodyLimit: 2 * MAX_BESTAND, schema: { body: object({ adres: string(2000), html: string(MAX_BESTAND) }) } }, async (req) => {
    const why = blocked(); if (why) throw fout(why, 409);
    if (beleid(uid(req)) !== "alles") throw fout("In deze cloud kun je alleen uitbreidingen uit de lijst toevoegen", 403);
    checkRateLimit(`uitbreiding:${uid(req)}`, 60);
    if (!req.body.adres === (req.body.html === undefined)) throw fout("Geef een adres of een bestand");
    return teken(req, await bekijk(req.body));
  });
  app.post<{ Body: { pakket: string; rechten: string[]; geheimen?: Record<string, string> } }>("/api/uitbreidingen", {
    schema: { body: object({ pakket: string(64), rechten: { type: "array", maxItems: 30, uniqueItems: true, items: string(40) }, geheimen: { type: "object", maxProperties: 5, additionalProperties: string(4000) } }, ["pakket", "rechten"]) },
  }, async (req) => ({ nr: voegToe(uid(req), { geheimen: {}, ...req.body }), ...overzicht(req) }));
  /** Staat er op het adres waar deze uitbreiding vandaan kwam een nieuwe versie? */
  app.post<{ Params: { id: string } }>("/api/uitbreidingen/:id/nieuw", async (req) => {
    const { p } = open(uid(req), req.params.id);
    checkRateLimit(`uitbreiding:${uid(req)}`, 60);
    if (!p.bron) return { nieuw: null };
    const n = await bekijk({ adres: p.bron });
    if (n.manifest.id !== p.manifest.id) throw fout("Op dit adres staat nu een andere uitbreiding");
    return { nieuw: n.id === p.id ? null : teken(req, n) };
  });
  app.delete<{ Params: { id: string } }>("/api/uitbreidingen/:id", async (req) => {
    if (!vanMij(uid(req)).some((r) => r.id === req.params.id)) throw fout("Deze uitbreiding bestaat niet meer", 404);
    haalWeg(req.params.id); return overzicht(req);
  });
  app.put<{ Params: { pakket: string }; Body: { aan: boolean } }>("/api/uitbreidingen/lijst/:pakket", { preHandler: requireOwner, schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req) => { zetInLijst(req.params.pakket, req.body.aan); return overzicht(req); });

  // ───────── Terwijl ze open is ─────────

  app.get("/api/uitbreidingen/:id/venster", async (req: Met, reply) => reply.type("text/html; charset=utf-8").header("Content-Security-Policy", CSP).header("Connection-Allowlist", GEEN_VERBINDING).header("X-DNS-Prefetch-Control", "off").send(pagina(open(uid(req), req.params.id).p.html)));

  /** Een verzoek naar buiten, voor een uitbreiding. Alleen naar een adres uit haar lijst; wat er terugkomt gaat zonder cookies naar het venster. */
  app.post<{ Params: { id: string }; Body: { url: string; method?: string; headers?: Record<string, string>; body?: string } }>("/api/uitbreidingen/:id/haal", {
    bodyLimit: 6 * 1024 * 1024, schema: { body: object({ url: string(4000), method: { enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] }, headers: { type: "object", maxProperties: 30, additionalProperties: string(8000) }, body: string(5 * 1024 * 1024) }, ["url"]) },
  }, async (req, reply) => {
    const { r, p } = open(uid(req), req.params.id), b = req.body, u = veiligAdres(b.url);
    checkRateLimit(`uitbreiding-haal:${r.id}`, 60, 60_000);
    if (!p.manifest.hosts.includes(u.hostname)) throw fout("Naar dit adres mag deze uitbreiding niets sturen", 403);
    const vul = (s: string) => vulGeheimen(r, p, u.hostname, s);
    const kop = Object.fromEntries(Object.entries(b.headers ?? {}).filter(([k]) => /^[A-Za-z0-9-]+$/.test(k) && !NIET.test(k)).map(([k, w]) => [k, vul(w)]));
    if (Object.values(kop).some((w) => /[\0\r\n]/.test(w))) throw fout("Er staat een teken in dat hier niet kan");
    const methode = b.method ?? "GET", a = await stuur(u.href, { methode, kop, inhoud: b.body === undefined || methode === "GET" ? undefined : vul(b.body), max: MAX_ANTWOORD, tijd: 30_000 });
    const terug = Object.fromEntries(Object.entries(a.kop).filter(([k]) => /^(?:content-type|etag|last-modified|link|location|retry-after|x-.*)$/.test(k)));
    const pak = (headers: object) => encodeURIComponent(JSON.stringify({ status: a.status, headers })), heel = pak(terug);
    return reply.type("application/octet-stream").header("X-Antwoord", heel.length <= 12_000 ? heel : pak({ "content-type": String(terug["content-type"] ?? "").slice(0, 200) })).send(a.data);
  });

  const sleutel = { type: "string", minLength: 1, maxLength: 100 };
  app.get("/api/uitbreidingen/:id/opslag", async (req: Met) => ({ sleutels: db.prepare("SELECT sleutel FROM uitbreiding_opslag WHERE uitbreiding_id = ? ORDER BY sleutel").pluck().all(open(uid(req), req.params.id).r.id) }));
  app.get<{ Params: { id: string }; Querystring: { sleutel: string } }>("/api/uitbreidingen/:id/opslag/een", { schema: { querystring: object({ sleutel }, ["sleutel"]) } }, async (req) => {
    const w = db.prepare("SELECT waarde FROM uitbreiding_opslag WHERE uitbreiding_id = ? AND sleutel = ?").pluck().get(open(uid(req), req.params.id).r.id, req.query.sleutel) as string | undefined;
    return { waarde: w === undefined ? null : JSON.parse(w) };
  });
  app.put<{ Params: { id: string }; Body: { sleutel: string; waarde: unknown } }>("/api/uitbreidingen/:id/opslag/een", { schema: { body: object({ sleutel, waarde: {} }, ["sleutel", "waarde"]) } }, async (req) => {
    const { r } = open(uid(req), req.params.id), k = req.body.sleutel, id = `${r.id}:${k}`;
    checkRateLimit(`uitbreiding-opslag:${r.id}`, 300, 60_000);
    if (req.body.waarde === null) { db.prepare("DELETE FROM uitbreiding_opslag WHERE id = ?").run(id); return { ok: true }; }
    const w = JSON.stringify(req.body.waarde);
    const er = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(waarde AS BLOB))), 0) AS b FROM uitbreiding_opslag WHERE uitbreiding_id = ? AND sleutel != ?").get(r.id, k) as { n: number; b: number };
    if (Buffer.byteLength(w) > MAX_WAARDE || er.n >= MAX_SLEUTELS || er.b + Buffer.byteLength(w) > MAX_OPSLAG) throw fout("De opslag van deze uitbreiding is vol", 413);
    db.prepare("INSERT INTO uitbreiding_opslag (id, uitbreiding_id, user_id, sleutel, waarde) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET waarde = excluded.waarde").run(id, r.id, uid(req), k, w);
    return { ok: true };
  });
}
