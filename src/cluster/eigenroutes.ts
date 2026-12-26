/** De routes voor eigen servers (eigenserver.ts): voor de eigenaar in de app, en met een eenmalige code voor de machine zelf. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { passwordHashOf, requireOwner, uid, verifyPassword } from "../auth.js";
import { config } from "../config.js";
import { schijfmeter } from "../schijfruimte.js";
import { secondFactor } from "../security/account.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { OWNER_ID } from "../users.js";
import { composeVan, updatePrefix } from "./cloudinit.js";
import { sealJson } from "./crypto.js";
import { eisen, ROLLEN, soortVan, type EigenRol } from "./eigeneisen.js";
import { begin, bijCode, faseVan, fout, hash, installScript, leesAdres, lees, nee, rij, STAND, stop, vulAdres, zet, type Fase } from "./eigenserver.js";
import { imageSource } from "./jobs.js";
import type { ClusterService } from "./service.js";
import { HOOFD } from "./updates.js";

/** Wat alles op een server met gegevens nu inneemt. */
const gebruikt = () => { const r = schijfmeter.ruimte(config.dataDir); return r ? r.totaal - r.vrij : 0; };

export function eigenServerRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const klaarSvc = () => {
    const svc = kern();
    if (!svc?.db || !svc.cfg.masterKey) throw fout(400, "Deze cloud draait op één losse server en kan er nog geen andere bij hebben.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    return svc;
  };
  /** Het adres waarop de machine je cloud bereikt. Het komt uit het eigen verzoek van wie de code heeft. */
  const basis = (req: FastifyRequest) => { const h = String(req.headers.host ?? ""); return /^[a-z0-9.-]+(?::\d+)?$/i.test(h) ? `${req.protocol}://${h}` : null; };

  app.get("/api/cluster/eigen", async () => {
    const svc = kern();
    if (!svc?.db) return { enabled: false, eisen: eisen(0, 7946), servers: [], lopend: null };
    const l = lees(svc), n = l ? rij(svc, l.nodeId) : undefined, fase = l && faseVan(l, n, Date.now());
    const hoofd = svc.getSetting(HOOFD) ?? svc.raft.status().leaderId, vol = gebruikt();
    return {
      enabled: !!svc.cfg.masterKey, eisen: eisen(vol, svc.cfg.clusterPort), gebruikt: vol, adresVanzelf: svc.cfg.dns.length > 0,
      servers: svc.nodes("status IN ('syncing','ready')").filter((x) => x.provider === "manual").map((x) => ({ id: x.id, eigennaam: x.region ?? "", land: x.country, adres: x.ipv4, rol: x.kind === "witness" ? "getuige" : x.id === hoofd ? "hoofd" : "reserve", status: x.status })),
      lopend: l && fase ? { rol: l.rol, eigennaam: l.naam, verloopt: l.verloopt, fase, tekst: STAND[fase](svc.cfg.clusterPort, n?.ipv4 ?? "") } : null,
    };
  });

  // Onder /api/security: verzoeken daar komen niet in het verzoekenlogboek.
  app.post<{ Body: { rol: EigenRol; naam: string; land: string; adres?: string; password: string; code?: string } }>("/api/security/eigen-server", {
    preHandler: requireOwner, bodyLimit: 8 * 1024,
    schema: { body: object({ rol: { enum: ROLLEN }, naam: string(60), land: string(2), adres: string(30), password: string(1024), code: string(100) }, ["rol", "naam", "land", "password"]) },
  }, async (req) => {
    checkRateLimit(`security:${uid(req)}`);
    const svc = klaarSvc(), h = passwordHashOf(uid(req));
    if (!h || !verifyPassword(req.body.password, h) || !secondFactor(uid(req), req.body.code ?? "")) throw fout(400, "Controleer je wachtwoord en tweede inlogcode");
    const code = begin(svc, req.body), naam = req.body.naam.trim();
    svc.event("node", `Een eigen server mag erbij: ${naam}`);
    noteer(uid(req), "server-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: naam });
    return { ok: true, code };
  });
  app.delete("/api/security/eigen-server", { preHandler: requireOwner }, async () => { stop(klaarSvc()); return { ok: true }; });

  // ── Voor de machine zelf: zonder inloggen, met de code ──
  const code = (req: FastifyRequest) => { checkRateLimit(`aansluiten:${req.ip}`, 300); return bijCode(klaarSvc(), req.headers["x-code"]); };
  const t = (s: string) => vertaalBericht(taalVoor(OWNER_ID), s, { los: true });

  app.get("/api/aansluiten", async (req, reply) => {
    reply.type("text/x-shellscript; charset=utf-8").header("cache-control", "no-store");
    const svc = klaarSvc(), x = code(req), b = basis(req);
    if (!x || !b || x.n.status !== "provisioning") return nee(t("Deze opdracht is verlopen of al gebruikt. Maak in de app een nieuwe."));
    // Geen adres opgegeven: dan is het het adres waar de opdracht vandaan komt.
    if (!x.l.adres) {
      const ip = req.ip.replace(/^::ffff:/, "");
      if (!leesAdres(ip)) return nee(t("Je cloud ziet het internetadres van deze machine niet. Maak in de app een nieuwe opdracht en vul het adres daar in."));
      try { vulAdres(svc, x.n.id, ip); } catch (e) { return nee(t((e as Error).message)); }
    }
    const store = svc.stores.find((s) => s.purpose === "replica") ?? svc.stores[0];
    const im: { imageUrl?: string; caddyUrl?: string; appImage?: string; caddyImage?: string } = store ? await imageSource(svc, store) : {};
    const vast = svc.cfg.image as { url?: string; ref?: string; caddyUrl?: string; caddyRef?: string }, kind = soortVan(x.l.rol);
    const appImage = im.appImage ?? vast.ref ?? "eigen-cloud:latest", caddyImage = im.caddyImage ?? vast.caddyRef ?? "eigen-caddy:latest";
    zet(svc, { ...x.l, gestart: Date.now(), dicht: false });
    return installScript({ nodeId: x.n.id, rol: x.l.rol, code: String(req.headers["x-code"]), basis: b, eis: eisen(gebruikt(), svc.cfg.clusterPort).find((e) => e.rol === x.l.rol)!, clusterPort: svc.cfg.clusterPort,
      compose: composeVan(svc.cfg, kind, appImage, caddyImage), prefix: updatePrefix(vast.ref), app: appImage, caddy: caddyImage, appUrl: im.imageUrl ?? vast.url, caddyUrl: im.caddyUrl ?? vast.caddyUrl, t });
  });

  app.get("/api/aansluiten/instelling", async (req, reply) => {
    const svc = klaarSvc(), x = code(req), c = String(req.headers["x-code"]);
    if (!x || x.n.status !== "provisioning" || !x.n.cluster_url) return reply.code(403).send({ error: "Deze opdracht is verlopen of al gebruikt. Maak in de app een nieuwe." });
    const n = x.n, conf = svc.nodeConfig({ id: n.id, kind: n.kind, provider: n.provider, clusterUrl: n.cluster_url!, apiUrl: n.api_url ?? undefined, ipv4: n.ipv4 ?? undefined }, c);
    conf.selfInfo = { provider: "manual", region: n.region, country: n.country };
    return reply.type("application/octet-stream").header("cache-control", "no-store").send(sealJson(svc.bootstrapKey(c), conf, "bootstrap"));
  });

  app.get("/api/aansluiten/stand", async (req, reply) => {
    const svc = klaarSvc(), x = code(req);
    // Is hij klaar, dan is de lopende opdracht al opgeruimd; de code hoort dan nog wel bij een server die meedoet.
    const h = typeof req.headers["x-code"] === "string" ? hash(req.headers["x-code"]) : "";
    const meedoet = !x && !!svc.db!.prepare("SELECT 1 FROM nodes WHERE status = 'ready' AND provider = 'manual' AND join_token_hash = ?").get(h);
    const fase: Fase = x ? faseVan(x.l, x.n, Date.now()) : meedoet ? "klaar" : "verlopen";
    return reply.type("text/plain; charset=utf-8").header("cache-control", "no-store").send(`${fase}|${t(STAND[fase](svc.cfg.clusterPort, x?.n.ipv4 ?? ""))}`);
  });
}
