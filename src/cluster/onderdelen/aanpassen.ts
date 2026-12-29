/**
 * Wat je aan een onderdeel kunt veranderen: een eigen naam, opnieuw starten, groter maken en resten opruimen. Alles op verzoek van de eigenaar, die
 * eerst ziet wat er gebeurt en wat het kost. Firewall, netwerk en DNS staan hier met opzet niet bij.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../../apiContract.js";
import { requireOwner, uid } from "../../auth.js";
import { noteer } from "../../security/logboek.js";
import { beheerd, fout, metWachtwoord } from "../clouds.js";
import { kanHerstart, waaromNiet } from "../herstart.js";
import { createJob } from "../jobs.js";
import { eigenNaam } from "../places.js";
import type { ClusterService } from "../service.js";
import { groter, kanGroter, maakGroter } from "../vergroten.js";
import { alles, logJij, type Bewaard } from "./bewaard.js";
import { LEVEND } from "./eigen.js";
import { eigenVan, geefNaam, namen, NAAM_MAX, naamVan } from "./namen.js";
import { isRest, ruimOp, waaromBlijft } from "./opruimen.js";

const nodeVan = (svc: ClusterService, r: Bewaard) => (r.soort === "server" && r.hier && !r.weg ? svc.nodes(LEVEND).find((n) => n.id === r.hier!.wie) : undefined);

/** Welke knoppen er staan, en waarom een ervan nu niet kan. */
export function kan(svc: ClusterService, r: Bewaard) {
  const n = nodeVan(svc, r), l = svc.nodes(LEVEND), tel = (kind: string) => l.filter((x) => x.kind === kind).length;
  return {
    // Een telefoon geef je een naam bij Toestellen.
    naam: r.weg || r.soort === "apparaat" ? null : { eigen: eigenVan(svc, r) },
    herstart: n && kanHerstart(svc, n) ? { niet: waaromNiet(svc, n), data: tel("data"), beslist: tel("witness") + (svc.raft.stemtTelefoon || svc.raft.stemtOpslag ? 1 : 0) } : null,
    groter: !!n && kanGroter(svc, n) && !beheerd(svc),
    weg: isRest(svc, r) && !beheerd(svc) ? { niet: waaromBlijft(svc, r) } : null,
  };
}

export function aanpasRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/onderdelen/:id";
  type Id = { Params: { id: string } };
  const params = object({ id: string(200) }, ["id"]);
  // Een server met een eigen naam heet overal zo.
  eigenNaam.van = (id) => { const svc = kern(); return svc?.db ? namen(svc)[id] : undefined; };
  const pak = (id: string) => {
    const svc = kern(); if (!svc?.db) throw fout(400, "Deze cloud draait op één eigen server. Er is niets bij een aanbieder om te laten zien.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    const r = alles(svc).find((x) => x.id === id); if (!r) throw fout(404, "Dit onderdeel staat niet meer in je cloud of in je account.");
    return { svc, r };
  };
  const server = (id: string) => { const x = pak(id), n = nodeVan(x.svc, x.r); if (!n) throw fout(400, "Dit is geen server van je cloud."); return { ...x, n }; };

  app.put<Id & { Body: { naam: string } }>(`${pad}/naam`, { schema: { params, body: object({ naam: string(200) }, ["naam"]) } }, async (req) => {
    const { svc, r } = pak(req.params.id), naam = req.body.naam.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim(), was = naamVan(svc, r);
    if (naam.length > NAAM_MAX) throw fout(400, `Houd de naam korter dan ${NAAM_MAX} tekens.`);
    if (naam && alles(svc).some((x) => x.id !== r.id && x.soort === r.soort && naamVan(svc, x).toLowerCase() === naam.toLowerCase())) throw fout(409, "Zo heet er al een. Kies een andere naam.");
    geefNaam(svc, r, naam);
    const nu = naamVan(svc, r);
    if (nu !== was) logJij(svc, r.id, "naam", was, nu);
    return { naam: nu };
  });

  app.post<Id>(`${pad}/herstart`, { schema: { params } }, async (req) => {
    const { svc, r, n } = server(req.params.id), nee = waaromNiet(svc, n);
    if (nee) throw fout(409, nee);
    createJob(svc, "herstart", { nodeId: n.id });
    noteer(uid(req), "server-herstart", { ip: req.ip, ua: req.headers["user-agent"], detail: naamVan(svc, r) });
    return { ok: true };
  });

  app.get<Id>(`${pad}/groter`, { schema: { params } }, async (req) => {
    const { svc, n } = server(req.params.id), { oud: _, ...g } = await groter(svc, n);
    return g;
  });
  app.post<Id & { Body: { size: string; schijf: number | null; bedrag: number } }>(`${pad}/groter`, { schema: { params, body: object({ size: string(200), schijf: { type: ["number", "null"] }, bedrag: { type: "number" } }, ["size", "schijf", "bedrag"]) } }, async (req) => {
    const { svc, r, n } = server(req.params.id);
    if (beheerd(svc)) throw fout(409, "Je aanbieder regelt waar je cloud draait. Dit kun je hier niet wijzigen.");
    const uit = await maakGroter(svc, n, req.body);
    noteer(uid(req), "server-groter", { ip: req.ip, ua: req.headers["user-agent"], detail: naamVan(svc, r) });
    return uit;
  });

  // Onder /api/security: het wachtwoord komt zo niet in het verzoekenlogboek.
  app.post<Id & { Body: { password: string; code?: string } }>("/api/security/onderdelen/:id/weg", { preHandler: requireOwner, schema: { params, body: object({ password: string(1024), code: string(100) }, ["password"]) } }, async (req) => {
    const { svc, r } = pak(req.params.id);
    if (beheerd(svc)) throw fout(409, "Je aanbieder regelt waar je cloud draait. Dit kun je hier niet wijzigen.");
    const tweede = metWachtwoord(req), nee = waaromBlijft(svc, r);
    if (nee) throw fout(409, nee);
    tweede();
    const naam = naamVan(svc, r);
    await ruimOp(svc, r.id);
    noteer(uid(req), "resten-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: naam });
    return { naam };
  });
}
