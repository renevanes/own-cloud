import type { FastifyInstance } from "fastify";
import { passwordHashOf, requireAuth, uid, verifyPassword } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { hasMfa, secondFactor } from "../security/account.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { fout } from "./punten.js";
import { dicht, een, maakSeintje, seintjesVan, toon, verwijder, zetAan } from "./seintjes.js";
import { SOORTEN } from "./veranderd.js";
import { ALLE, blocked, maakSleutel, RECHTEN, sleutelsVan, trekIn, type Recht } from "./sleutels.js";

const MAX = 30;

/** Seintjes die je zelf instelt, voor een programma dat geen sleutel heeft om dat te doen. */
export function seintjeRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { if (req.method !== "GET") checkRateLimit(`seintjes:${uid(req)}`, 30); });
  app.get("/api/seintjes", async (req) => ({ reden: dicht(), soorten: Object.keys(SOORTEN), seintjes: seintjesVan(uid(req)).map(toon) }));
  app.post<{ Body: { naam: string; adres: string; soorten: string[] } }>("/api/seintjes", {
    schema: { body: object({ naam: { ...string(80), minLength: 1 }, adres: string(2000), soorten: { type: "array", minItems: 1, maxItems: 50, items: { enum: Object.keys(SOORTEN) } } }, ["naam", "adres", "soorten"]) },
  }, async (req) => { const { rij, geheim } = await maakSeintje(uid(req), req.body); return { ...toon(rij), geheim }; });
  app.patch<{ Params: { id: string }; Body: { aan: boolean } }>("/api/seintjes/:id", { schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req) => {
    await zetAan(een(uid(req), req.params.id), req.body.aan); return toon(een(uid(req), req.params.id));
  });
  app.delete<{ Params: { id: string } }>("/api/seintjes/:id", async (req) => { verwijder(een(uid(req), req.params.id)); return { ok: true }; });
}

/** Je eigen sleutels voor andere programma's: bekijken, maken en intrekken. */
export function sleutelRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/api/sleutels", async (req) => ({
    reden: blocked(), tweestap: hasMfa(uid(req)), sleutels: sleutelsVan(uid(req)),
    rechten: ALLE.map((id) => ({ id, naam: vertaalBericht(taalVan(req), RECHTEN[id], { los: true }) })),
  }));

  /** Een sleutel is een deur naar je gegevens: daarom nog eens je wachtwoord. */
  app.post<{ Body: { naam: string; rechten: Recht[]; dagen?: number; password: string; code?: string } }>("/api/sleutels", {
    schema: { body: object({ naam: { ...string(80), minLength: 1 }, rechten: { type: "array", minItems: 1, maxItems: ALLE.length, uniqueItems: true, items: { enum: ALLE } }, dagen: integer(1, 3650), password: string(1024), code: string(100) }, ["naam", "rechten", "password"]) },
  }, async (req) => {
    const me = uid(req), b = req.body, why = blocked(), stored = passwordHashOf(me);
    if (why) throw fout(409, why);
    checkRateLimit(`security:${me}`);
    if (!stored || !verifyPassword(b.password, stored) || !secondFactor(me, b.code ?? "")) throw fout(400, "Controleer je wachtwoord en tweede inlogcode");
    if (!b.naam.trim()) throw fout(400, "Geef de sleutel een naam");
    if ((db.prepare("SELECT COUNT(*) FROM koppelsleutels WHERE user_id = ?").pluck().get(me) as number) >= MAX) throw fout(400, `Je kunt hooguit ${MAX} sleutels hebben. Trek er eerst een in.`);
    const { id, token } = maakSleutel(me, b.naam.trim(), b.rechten, b.dagen ? Date.now() + b.dagen * 864e5 : null);
    noteer(me, "sleutel-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: b.naam.trim() });
    return { id, token };
  });

  app.delete<{ Params: { id: string } }>("/api/sleutels/:id", async (req) => {
    if (!trekIn(uid(req), req.params.id)) throw fout(404, "Deze sleutel bestaat niet meer");
    noteer(uid(req), "sleutel-weg", { ip: req.ip, ua: req.headers["user-agent"] });
    return { ok: true };
  });
}
