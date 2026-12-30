/** Domeinen en extra adressen beheren (/api/domeinen, /api/adressen). Alleen de eigenaar van de cloud. We zetten zelf niets in de DNS. */
import crypto from "node:crypto";
import { domainToASCII } from "node:url";
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { allePostvakken } from "../postvakken/toegang.js";
import { adresFout, getUser, listUsers, mailDomain } from "../users.js";
import { DOMEINEN_FEATURE, onsDomein, type Domein } from "./index.js";
import { kijk, regels } from "./regels.js";

const MAX_DOMEINEN = 20, MAX_ADRESSEN = 500;
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(DOMEINEN_FEATURE) ? "Je servers worden nog bijgewerkt. Een domein of adres toevoegen kan zodra alle dataservers de nieuwste versie draaien." : null);
const eis = () => { const waarom = dicht(); if (waarom) throw fail(waarom, 409); };

const alle = () => db.prepare("SELECT * FROM domeinen ORDER BY gemaakt, domein").all() as Domein[];
const zoek = (domein: string) => { const d = db.prepare("SELECT * FROM domeinen WHERE domein=?").get(domein.toLowerCase()) as Domein | undefined; if (!d) throw fail("Dit domein staat hier niet", 404); return d; };

export function domeinRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth); app.addHook("preHandler", requireOwner);
  const stand = () => {
    const wie = [...listUsers().map((u) => ({ id: u.id, naam: u.name, adres: u.address })), ...allePostvakken().filter((p) => p.kind === "adres").map((p) => ({ id: p.id, naam: p.name, adres: getUser(p.id)?.address ?? "" }))];
    return {
      reden: dicht(), hoofd: mailDomain(), domeinen: alle().map((d) => ({ domein: d.domein, bewezen: d.bewezen, regels: regels(d) })), wie,
      adressen: (db.prepare("SELECT adres, user_id FROM adressen ORDER BY adres").all() as { adres: string; user_id: number }[]).map((a) => ({ adres: a.adres, id: a.user_id, naam: getUser(a.user_id)?.name ?? "", werkt: onsDomein(a.adres.split("@")[1]) })),
    };
  };
  app.get("/api/domeinen", async () => stand());

  app.post<{ Body: { domein: string } }>("/api/domeinen", { schema: { body: object({ domein: string(253) }, ["domein"]) } }, async (req) => {
    eis();
    const domein = domainToASCII(req.body.domein.trim().toLowerCase().replace(/^@|\.$/g, ""));
    if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(domein)) throw fail("Vul een domein in, zoals voorbeeld.nl");
    if (!mailDomain()) throw fail("Je cloud heeft nog geen eigen domein voor mail");
    if (config.mailDomains.includes(domein) || domein === mailDomain() || alle().some((d) => d.domein === domein)) throw fail("Dit domein staat er al bij");
    if (alle().length >= MAX_DOMEINEN) throw fail(`Je kunt hooguit ${MAX_DOMEINEN} domeinen toevoegen`);
    db.prepare("INSERT INTO domeinen (domein, code, gemaakt) VALUES (?,?,?)").run(domein, crypto.randomBytes(16).toString("hex"), Date.now());
    return stand();
  });
  /** Kijkt in de DNS. Staat de code er, dan hoort het domein er vanaf nu bij; hem later weghalen verandert daar niets aan. */
  app.post<{ Params: { domein: string } }>("/api/domeinen/:domein/controleren", async (req) => {
    const d = zoek(req.params.domein), gezien = await kijk(d);
    if (!d.bewezen && gezien.find((r) => r.id === "code")?.goed) { eis(); db.prepare("UPDATE domeinen SET bewezen=? WHERE domein=?").run(Date.now(), d.domein); }
    return { ...stand(), gezien: { domein: d.domein, regels: gezien } };
  });
  app.delete<{ Params: { domein: string } }>("/api/domeinen/:domein", async (req) => {
    const d = zoek(req.params.domein);
    if (db.prepare("SELECT 1 FROM adressen WHERE substr(adres, instr(adres, '@') + 1) = ?").get(d.domein)) throw fail("Haal eerst de adressen op dit domein weg", 409);
    db.prepare("DELETE FROM domeinen WHERE domein=?").run(d.domein);
    return stand();
  });

  app.post<{ Body: { adres: string; id: number } }>("/api/adressen", { schema: { body: object({ adres: string(320), id: integer(1) }, ["adres", "id"]) } }, async (req) => {
    eis();
    const [local, domein = "", meer] = req.body.adres.trim().toLowerCase().split("@"), adres = `${local}@${domein}`;
    if (meer !== undefined || (domein !== mailDomain() && !onsDomein(domein))) throw fail("Kies een domein dat bij deze cloud hoort");
    // Op het eerste domein mag het niet botsen met iemands gewone adres; op een ander domein mag dezelfde naam wel.
    const mis = adresFout(local, domein);
    if (mis) throw fail(mis);
    if (!stand().wie.some((w) => w.id === req.body.id)) throw fail("Kies een persoon of postvak in deze cloud");
    if ((db.prepare("SELECT COUNT(*) FROM adressen").pluck().get() as number) >= MAX_ADRESSEN) throw fail(`Je kunt hooguit ${MAX_ADRESSEN} extra adressen maken`);
    db.prepare("INSERT INTO adressen (adres, user_id, gemaakt) VALUES (?,?,?)").run(adres, req.body.id, Date.now());
    return stand();
  });
  app.delete<{ Params: { adres: string } }>("/api/adressen/:adres", async (req) => {
    if (!db.prepare("DELETE FROM adressen WHERE adres=?").run(req.params.adres.toLowerCase()).changes) throw fail("Dit adres bestaat niet meer", 404);
    return stand();
  });
}
