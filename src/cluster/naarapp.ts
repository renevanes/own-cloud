/**
 * Een cloud die al draait in de kluis van je telefoon of computer zetten. Daarna beheer je hem vandaar, ook als er van de cloud zelf niets meer is.
 *
 * De eigenaar vraagt in de cloud een code aan, met zijn wachtwoord en tweede stap. De kluis wisselt die code in voor de instellingen: de hoofdsleutel
 * en de sleutels voor opslag, servers en adres, dus alles wat deze server zelf ook weet. De code werkt één keer, tien minuten, en vervalt na vijf
 * verkeerde pogingen van wie dan ook. Hij staat alleen als vingerafdruk in het geheugen van de leider. Na het ophalen krijgt de eigenaar bericht.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { visitorKey } from "../net.js";
import { noteer, waarschuw } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser } from "../users.js";
import { beheerConfig, leesKopieen } from "./beheerkopie.js";
import { beheerd, fout, metWachtwoord } from "./clouds.js";
import { OPHALEN } from "./ophaalpad.js";
import type { ClusterService } from "./service.js";

export const GELDIG_MS = 10 * 60_000;
const POGINGEN = 5, TEKENS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", LANG = 10; // zonder 0, 1, I en O: 50 bits
const hash = (code: string) => crypto.createHash("sha256").update(code).digest("hex");
const maakCode = () => Array.from({ length: LANG }, () => TEKENS[crypto.randomInt(TEKENS.length)]).join("");

let open: { hash: string; user: number; gen: number; tot: number; mis: number } | null = null;

export function naarAppRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const kan = (svc: ClusterService | null): svc is ClusterService => !!svc?.db && !!svc.cfg.masterKey && !beheerd(svc);
  app.get("/api/cluster/naar-app", async () => ({ kan: kan(kern()), cluster: !!kern()?.db }));

  app.post<{ Body: { password: string; code?: string } }>("/api/security/naar-app", {
    preHandler: requireOwner, schema: { body: object({ password: string(1024), code: string(100) }, ["password"]) },
  }, async (req) => {
    if (!kan(kern())) throw fout(400, "Deze cloud heeft geen servers om te beheren, of je aanbieder regelt ze voor je.");
    metWachtwoord(req)();
    const code = maakCode(), user = uid(req);
    open = { hash: hash(code), user, gen: getUser(user)!.sessionGen, tot: Date.now() + GELDIG_MS, mis: 0 };
    noteer(user, "beheer-code", { ip: req.ip, ua: req.headers["user-agent"] });
    return { code: `${code.slice(0, 5)}-${code.slice(5)}`, tot: open.tot };
  });

  app.post<{ Body: { code: string } }>(OPHALEN, { bodyLimit: 4096, schema: { body: object({ code: string(40) }, ["code"]) } }, async (req, reply) => {
    checkRateLimit(`beheer:${visitorKey(req.ip)}`);
    const svc = kern(), o = open, code = req.body.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const klopt = !!o && o.tot > Date.now() && crypto.timingSafeEqual(Buffer.from(o.hash), Buffer.from(hash(code)));
    if (!kan(svc) || !klopt || getUser(o.user)?.sessionGen !== o.gen) {
      if (o && (o.tot <= Date.now() || ++o.mis >= POGINGEN)) open = null;
      throw fout(400, "Deze code klopt niet of is verlopen. Maak in je cloud een nieuwe.");
    }
    open = null; // eerst weg, dan pas antwoorden: twee tegelijk krijgen hem niet allebei
    const { nieuwste } = await leesKopieen(svc), config = beheerConfig(svc, nieuwste);
    noteer(o.user, "beheer-bij", { ip: req.ip, ua: req.headers["user-agent"] });
    svc.event("config", "Je cloud staat nu ook in Beheer op een telefoon of computer");
    waarschuw(o.user, "Je cloud is opgehaald in Beheer", "Een telefoon of computer heeft met een code uit je cloud de sleutels van je cloud gekregen. Daarmee kan hij alles beheren.");
    return reply.header("Cache-Control", "no-store").send({ config });
  });
}
