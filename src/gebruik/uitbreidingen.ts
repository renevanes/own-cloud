/**
 * De apps bij Meer (web/features/meer.js): elk onderdeel is er een, en iedereen zet ze voor zichzelf aan of uit. De eigenaar bepaalt
 * of ze er in deze cloud zijn, en of ze er ook voor de anderen zijn. Uitzetten verbergt; er gaat niets weg.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { object } from "../apiContract.js";
import { zetEigen } from "../beleid/index.js";
import { db, setSetting } from "../db.js";
import { inEenKeer } from "../momentopname.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { listUsers, OWNER_ID } from "../users.js";
import { instellingVan, keuzeVoor, kiesOnderdeel, onderdeelAan, onderdelenAan, PAKKETTEN, schermenVan, toontProef, vastgezet, voorAnderen } from "./index.js";

/** Zonder pakket hoort een onderdeel bij hoe je de cloud gebruikt (Soort gebruik): je gezin, je werk of je team. */
const SAMEN = "samen", SOORTEN = [[SAMEN, "Thuis en werk"], ...PAKKETTEN] as const;

export function uitbreidingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const stand = (id: number, taal: string) => inEenKeer(() => {
    const eigenaar = id === OWNER_ID, lijst = keuzeVoor(id), zeg = (s: string) => vertaalBericht(taal, s, { los: true });
    return {
      eigenaar, samen: eigenaar && listUsers().length > 1, proef: toontProef(),
      pakketten: SOORTEN.map(([pakket, naam]) => ({ id: pakket, naam: zeg(naam), delen: lijst.filter((o) => (o.pakket ?? SAMEN) === pakket).map((o) => ({
        id: o.id, naam: zeg(o.naam), uitleg: zeg(o.uitleg), label: o.label ?? "stabiel", icoon: o.icoon ?? "pakket", scherm: !!o.scherm, aan: onderdeelAan(o.id, id),
        kan: (o.kan ?? []).map(zeg), gegevens: zeg(o.gegevens ?? ""), vast: vastgezet(o.id, id), ...(eigenaar ? { anderen: onderdeelAan(o.id) && voorAnderen(o) } : {}),
      })) })).filter((p) => p.delen.length),
      // Wat er nu voor jou aan staat, zodat de app zijn menu meteen kan bijwerken.
      onderdelen: onderdelenAan(id), uitbreidingen: schermenVan(id, taal),
    };
  });

  app.get("/api/uitbreidingen", async (req) => stand(uid(req), taalVan(req)));
  app.put<{ Params: { id: string }; Body: { aan?: boolean; anderen?: boolean } }>("/api/uitbreidingen/:id", {
    schema: { body: object({ aan: { type: "boolean" }, anderen: { type: "boolean" } }) },
  }, async (req, reply) => {
    const me = uid(req), { aan, anderen } = req.body, o = keuzeVoor(me).find((x) => x.id === req.params.id);
    if (!o) return reply.code(404).send({ error: "Dit onderdeel bestaat niet" });
    if (anderen !== undefined && me !== OWNER_ID) return reply.code(403).send({ error: "Dit kan alleen de eigenaar" });
    if (aan !== undefined && vastgezet(o.id, me)) return reply.code(403).send({ error: "Dit is voor je vastgezet. Vraag het aan wie je cloud beheert." });
    db.transaction(() => {
      if (me !== OWNER_ID) return zetEigen(me, instellingVan(o.id), aan ? null : false);
      // Uit voor jou betekent niet uit voor een ander, en andersom. In de cloud staat het aan zolang iemand het heeft.
      const wasAan = onderdeelAan(o.id), ikAan = aan ?? onderdeelAan(o.id, me);
      const anderenAan = listUsers().length > 1 && (anderen ?? ((wasAan || aan === true) && voorAnderen(o)));
      kiesOnderdeel(o.id, { aan: ikAan || anderenAan, anderen });
      if (!vastgezet(o.id, me)) zetEigen(me, instellingVan(o.id), ikAan || !anderenAan ? null : false);
    })();
    return stand(me, taalVan(req));
  });
  app.put<{ Body: { proef: boolean } }>("/api/uitbreidingen", { preHandler: requireOwner, schema: { body: object({ proef: { type: "boolean" } }, ["proef"]) } }, async (req) => {
    setSetting("onderdelen_proef", req.body.proef ? "1" : "0");
    return stand(uid(req), taalVan(req));
  });
}
