/** Een telefoon koppelen die mee mag stemmen (stem.ts): voor de eigenaar in de app, en de lijn die de telefoon daarna openhoudt (lijn.ts). */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "../../apiContract.js";
import { uid } from "../../auth.js";
import { strafpunt } from "../../security/blokkade.js";
import { noteer } from "../../security/logboek.js";
import { toestelVan } from "../../toestellen/index.js";
import { runtime } from "../runtime.js";
import { FEATURES } from "../updates.js";
import type { ClusterService } from "../service.js";
import { opslagOverzicht } from "../opslagstem/leden.js";
import { metTelefoon } from "../stemmers.js";
import { bijSleutel, GEMETEN_UREN, GOED, hash, HOOGSTENS, meting, telefoons, TELEFOON_FEATURE, zetTelefoons, type Telefoon } from "./leden.js";
import type { Antwoord } from "./lijn.js";

FEATURES.push(TELEFOON_FEATURE);

const fout = (statusCode: number, m: string) => Object.assign(new Error(m), { statusCode });
/** Zolang hangt een telefoon hoogstens aan één vraag; hij kiest zelf korter als zijn netwerk dat niet volhoudt. */
const WACHT = { type: "integer", minimum: 0, maximum: 600_000 } as const;

/** De servers met gegevens, met het adres waar een telefoon ze rechtstreeks bereikt. */
const servers = (svc: ClusterService) => svc.raft.servers.filter((m) => m.kind === "data" && m.apiUrl).map((m) => ({ id: m.id, adres: m.apiUrl! }));

export function stand(svc: ClusterService) {
  const leden = svc.raft.servers.filter((m) => m.voter || m.kind === "data"), alle = leden.map((m) => ({ ...m, voter: true })), er = svc.raft.telefoonsEr();
  const data = alle.filter((m) => m.kind === "data").length, getuige = alle.length > data;
  return {
    /** Heeft een telefoon hier iets te beslissen, en zo niet: waarom niet? */
    nodig: metTelefoon(alle), waarom: data < 2 ? "geen-reserve" as const : getuige ? "scheidsrechter" as const : data > 2 ? "genoeg" as const : null,
    hoogstens: HOOGSTENS,
    /** Wanneer een telefoon goed genoeg bereikbaar was om een scheidsrechter te vervangen: zoveel procent, zoveel uur lang. */
    eis: { procent: GOED, uren: GEMETEN_UREN },
    telefoons: telefoons(svc).map(({ id, naam, sinds }) => ({ id, naam, sinds, stemt: svc.raft.stemtTelefoon === id, er: er.has(id), ...meting(svc, id) })),
    opslag: opslagOverzicht(svc),
  };
}

export function telefoonRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const leider = () => {
    const svc = kern();
    if (!svc?.db) throw fout(400, "Deze cloud draait op één losse server. Daar valt niets te beslissen.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    return svc;
  };
  const pad = "/api/cluster/telefoon";
  app.get(pad, async () => { const svc = kern(); return svc?.db ? stand(svc) : { nodig: false, waarom: "geen-reserve" as const, hoogstens: 0, eis: { procent: GOED, uren: GEMETEN_UREN }, telefoons: [], opslag: { aan: false, lijst: [] } }; });

  app.post<{ Body: { naam: string; vorige?: string } }>(pad, { bodyLimit: 4096, schema: { body: object({ naam: string(60), vorige: string(64) }, ["naam"]) } }, async (req) => {
    const svc = leider(), toestel = toestelVan(req);
    if (runtime.featureMissing(TELEFOON_FEATURE)) throw fout(409, "Je servers worden nog bijgewerkt. Je telefoon koppelen kan zodra ze allemaal de nieuwste versie draaien.");
    const naam = req.body.naam.trim().slice(0, 60) || "Telefoon";
    // Dezelfde telefoon nog eens: de oude koppeling vervalt, zodat hij nooit twee keer meetelt.
    const l = telefoons(svc).filter((t) => t.id !== req.body.vorige && (!toestel || t.toestel !== toestel));
    if (l.length >= HOOGSTENS) throw fout(400, `Er doen al ${HOOGSTENS} telefoons mee. Haal er eerst een weg.`);
    const sleutel = crypto.randomBytes(32).toString("base64url"), t: Telefoon = { id: `tel-${crypto.randomBytes(6).toString("hex")}`, naam, hash: hash(sleutel), sinds: Date.now(), ...(toestel ? { toestel } : {}) };
    zetTelefoons(svc, [...l, t]);
    svc.event("node", `Telefoon ${naam} mag meebeslissen als een server uitvalt`);
    noteer(uid(req), "scheids-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: naam });
    return { id: t.id, sleutel, host: runtime.apiServername ?? null, servers: servers(svc) };
  });

  app.delete<{ Params: { id: string } }>(`${pad}/:id`, async (req) => {
    const svc = leider(), l = telefoons(svc), t = l.find((x) => x.id === req.params.id);
    if (!t) return stand(svc);
    zetTelefoons(svc, l.filter((x) => x !== t)); svc.lijnen.vergeet(t.id);
    svc.event("node", `Telefoon ${t.naam} beslist niet meer mee`);
    noteer(uid(req), "scheids-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: t.naam });
    return stand(svc);
  });

  // Niet onder /api: dat gaat altijd naar de leider, en de telefoon moet juist elke server zelf bereiken.
  app.post<{ Body: { wacht: number; antwoorden: Antwoord[] } }>("/scheids/lijn", {
    bodyLimit: 16 * 1024, logLevel: "warn",
    schema: { body: object({ wacht: WACHT, antwoorden: { type: "array", maxItems: 20, items: object({ nr: { type: "integer" }, uit: { type: "object" } }, ["nr", "uit"]) } }, ["wacht", "antwoorden"]) },
  }, async (req, reply) => {
    const svc = kern(), sleutel = /^Bearer ([\w-]{43})$/.exec(String(req.headers.authorization ?? ""))?.[1];
    if (!svc?.db) return reply.code(503).header("Retry-After", "10").send({ error: "Even geduld" });
    const t = sleutel ? bijSleutel(svc, sleutel) : undefined;
    if (!t) { strafpunt(req.ip); return reply.code(401).send({ error: "Deze telefoon beslist niet mee" }); }
    const weg = new AbortController(), stop = () => weg.abort();
    req.raw.socket.once("close", stop);
    // Loskoppelen gebeurt op de leider; ook op de andere servers hoort zijn lijn dan snel dicht te gaan, en niet pas als deze vraag na minuten verloopt.
    const kijk = setInterval(() => { try { if (svc.db?.open && !telefoons(svc).some((x) => x.id === t.id)) stop(); } catch { /* de database wordt net vervangen */ } }, 5000);
    try {
      const berichten = await svc.lijnen.meld(t.id, req.body.antwoorden, req.body.wacht, weg.signal);
      return { berichten, stemt: svc.raft.stemtTelefoon === t.id, servers: servers(svc), host: runtime.apiServername ?? null };
    } finally { clearInterval(kijk); req.raw.socket.off("close", stop); }
  });
  app.addHook("preClose", async () => { kern()?.lijnen?.sluit(); }); // een proef kan een kern zonder lijnen meegeven
}
