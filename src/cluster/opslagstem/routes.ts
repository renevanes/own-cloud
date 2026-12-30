/** Je eigen opslag laten meebeslissen (stem.ts), of niet meer. Hoe het ermee gaat staat bij Meebeslissen, samen met de telefoons (telefoon/routes.ts). */
import type { FastifyInstance } from "fastify";
import { object } from "../../apiContract.js";
import { uid } from "../../auth.js";
import { noteer } from "../../security/logboek.js";
import { runtime } from "../runtime.js";
import type { ClusterService } from "../service.js";
import { stand } from "../telefoon/routes.js";
import { FEATURES } from "../updates.js";
import { kandidaten, opslagAan, OPSLAG_FEATURE, vraagProef, zetOpslagAan } from "./leden.js";

FEATURES.push(OPSLAG_FEATURE);

const fout = (statusCode: number, m: string) => Object.assign(new Error(m), { statusCode });

export function opslagstemRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  app.post<{ Body: { aan: boolean } }>("/api/cluster/opslagstem", { bodyLimit: 1024, schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req) => {
    const svc = kern(), { aan } = req.body;
    if (!svc?.db) throw fout(400, "Deze cloud draait op één losse server. Daar valt niets te beslissen.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (aan && runtime.featureMissing(OPSLAG_FEATURE)) throw fout(409, "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien.");
    if (aan) {
      // Eerst zelf meten. Blijkt er geen een goed genoeg, dan blijft het uit; het scherm zegt per opslag waarom.
      const l = kandidaten(svc).filter((k) => !k.niet || k.niet === "reserve");
      if (!l.length) throw fout(409, "Geen van je opslagplaatsen kan meebeslissen. Bij elke opslag staat waarom.");
      const uit = await Promise.all(l.map((k) => svc.opslagstemmen.meet(k.opslag, true).catch(() => null)));
      if (!uit.some((u) => u?.goed)) throw fout(409, uit.some((u) => u === null) ? "Je opslag gaf geen antwoord bij de test. Probeer het straks nog eens." : "Je opslag kwam niet goed door de test. Bij elke opslag staat waarom.");
      vraagProef(svc);
    }
    if (aan !== opslagAan(svc)) {
      zetOpslagAan(svc, aan);
      svc.event("node", aan ? "Je eigen opslag mag meebeslissen als een server uitvalt" : "Je eigen opslag beslist niet meer mee");
      noteer(uid(req), aan ? "opslagstem-aan" : "opslagstem-uit", { ip: req.ip, ua: req.headers["user-agent"] });
    }
    return stand(svc);
  });
}
