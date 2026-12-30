/** Instellingen, Je kastje: waar je het vindt, de schijf voor je back-up, je herstelsleutel, en opnieuw starten of uitzetten. Alleen voor de eigenaar. */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { passwordHashOf, requireOwner, uid, verifyPassword } from "../auth.js";
import { testNu } from "../cluster/backupronde.js";
import { lastSeq } from "../cluster/changelog.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import type { StoreConfig } from "../cluster/stores.js";
import { secondFactor } from "../security/account.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { kastjeStand, opKastje, schijfMap, vraagKastje } from "./host.js";

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
/** Zo heet de schijf aan je kastje tussen de back-ups. */
const VOOR = "schijf-";
const opslagVan = (id: string): StoreConfig => ({ name: `${VOOR}${id.toLowerCase().replace(/-/g, "").slice(0, 6)}`, type: "fs", purpose: "backup", dir: schijfMap(id) });
const vanSchijf = (s: StoreConfig) => s.type === "fs" && s.name.startsWith(VOOR);

function kern(): ClusterService {
  const svc = clusterService();
  if (!opKastje() || !svc?.db) throw fout(404, "Deze cloud draait niet op een kastje.");
  if (!svc.raft.isLeader()) throw fout(409, "Je kastje start net op. Probeer het zo nog eens.");
  return svc;
}

export async function kastjeRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);

  app.get("/api/kastje", async () => {
    const svc = kern(), s = kastjeStand();
    const backups = svc.cfg.stores.filter(vanSchijf).map((c) => {
      const d = s?.schijven.find((x) => x.id && opslagVan(x.id).name === c.name), bij = svc.storeProgress.get(c.name);
      if (d?.aan) svc.opnieuw(c.name); // hij zit er weer aan: niet nog een minuut wachten
      return { id: d?.id ?? null, naam: d?.naam ?? null, aan: !!d?.aan, vrij: d?.vrij ?? null, bytes: d?.bytes ?? null, achter: bij === undefined ? null : Math.max(0, lastSeq(svc.db!) - bij), stil: svc.opslagStil(c.name), wacht: svc.blobQueueLength() };
    });
    return {
      kastje: true, gezien: !!s, adressen: s?.adressen ?? [], naam: s?.naam ?? "eigencloud.local", code: s?.code ?? "", apparaat: s?.apparaat ?? "", sleutel: !!svc.cfg.kastje?.sleutel, backups, laatste: svc.lastSnapshotAt || null,
      schijven: (s?.schijven ?? []).filter((d) => !d.id || !svc.cfg.stores.some((c) => c.name === opslagVan(d.id!).name)).map((d) => ({ id: d.id, naam: d.naam, bytes: d.bytes, kan: d.kan, oud: d.soort === "vfat" })),
    };
  });

  app.post<{ Body: { id: string } }>("/api/kastje/schijf", { schema: { body: object({ id: { type: "string", pattern: "^[A-Za-z0-9-]{4,40}$" } }, ["id"]) } }, async (req) => {
    const svc = kern(), c = opslagVan(req.body.id);
    if (!kastjeStand()?.schijven.some((d) => d.id === req.body.id && d.kan)) throw fout(404, "Deze schijf zit niet meer aan je kastje. Kijk of de stekker goed vastzit.");
    await vraagKastje({ doe: "schijf", schijf: req.body.id });
    if (!svc.cfg.stores.some((x) => x.name === c.name)) await svc.zetBeheer({ stores: [...svc.cfg.stores, c] });
    svc.event("config", "Je back-up gaat voortaan naar de schijf aan je kastje");
    // Meteen een volledige back-up, en daarna proberen of alles er echt van terug te halen is.
    void svc.snapshot(svc.stores.filter((x) => x.name === c.name)).then(() => testNu(svc, "terug", c.name)).catch((e) => console.warn("eerste back-up op de schijf:", (e as Error).message));
    return { ok: true };
  });
  // Zonder id: de schijf is weg of stuk, en komt niet meer terug.
  app.post<{ Body: { id?: string } }>("/api/kastje/los", { schema: { body: object({ id: { type: "string", pattern: "^[A-Za-z0-9-]{4,40}$" } }, []) } }, async (req) => {
    const svc = kern(), { id } = req.body, er = (c: StoreConfig) => kastjeStand()?.schijven.some((d) => d.id && opslagVan(d.id).name === c.name);
    const weg = svc.cfg.stores.filter((c) => vanSchijf(c) && (id ? c.name === opslagVan(id).name : !er(c)));
    if (weg.length) await svc.zetBeheer({ stores: svc.cfg.stores.filter((c) => !weg.includes(c)) });
    if (id) await vraagKastje({ doe: "los", schijf: id });
    if (weg.length) svc.event("config", "Er gaat geen back-up meer naar de schijf aan je kastje", "warn");
    return { ok: true };
  });

  app.post<{ Body: { doe: "herstart" | "uit" } }>("/api/kastje/doe", { schema: { body: object({ doe: { enum: ["herstart", "uit"] } }, ["doe"]) } }, async (req) => {
    const svc = kern();
    svc.event("herstart", req.body.doe === "uit" ? "Je kastje is uitgezet in de app" : "Je kastje is opnieuw gestart in de app");
    await vraagKastje({ doe: req.body.doe });
    return { ok: true };
  });

  // Onder /api/security: verzoeken daar komen niet in het verzoekenlogboek.
  app.post<{ Body: { password: string; code?: string } }>("/api/security/kastje-sleutel", { schema: { body: object({ password: string(1024), code: string(100) }, ["password"]) } }, async (req) => {
    checkRateLimit(`security:${uid(req)}`);
    const svc = kern(), h = passwordHashOf(uid(req)), sleutel = svc.cfg.kastje?.sleutel;
    if (!h || !verifyPassword(req.body.password, h) || !secondFactor(uid(req), req.body.code ?? "")) throw fout(400, "Controleer je wachtwoord en tweede inlogcode");
    if (!sleutel) throw fout(404, "Van deze cloud kent het kastje de herstelsleutel niet. Die staat op het herstelblad dat je eerder maakte.");
    noteer(uid(req), "sleutel-bekeken", { ip: req.ip, ua: req.headers["user-agent"] });
    return { sleutel };
  });
}
