/** Domeinen en extra adressen beheren (/api/domeinen, /api/adressen). Alleen de eigenaar van de cloud. We zetten zelf niets in de DNS. */
import crypto from "node:crypto";
import { domainToASCII } from "node:url";
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db, getSetting } from "../db.js";
import { dkimPublic, dkimSelector, net } from "../health.js";
import { opnieuw } from "../mailprogramma/kijk.js";
import { PROGRAMMAS, wijstHier } from "../mailprogramma/namen.js";
import { allePostvakken } from "../postvakken/toegang.js";
import { adresFout, getUser, listUsers, mailDomain } from "../users.js";
import { DOMEINEN_FEATURE, onsDomein, type Domein } from "./index.js";

const MAX_DOMEINEN = 20, MAX_ADRESSEN = 500, MERK = "eigen-cloud-domein=";
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(DOMEINEN_FEATURE) ? "Je servers worden nog bijgewerkt. Een domein of adres toevoegen kan zodra alle dataservers de nieuwste versie draaien." : null);
const eis = () => { const waarom = dicht(); if (waarom) throw fail(waarom, 409); };

const alle = () => db.prepare("SELECT * FROM domeinen ORDER BY gemaakt, domein").all() as Domein[];
const zoek = (domein: string) => { const d = db.prepare("SELECT * FROM domeinen WHERE domein=?").get(domein.toLowerCase()) as Domein | undefined; if (!d) throw fail("Dit domein staat hier niet", 404); return d; };

/** Wat er in de DNS van dit domein hoort. `code` is het bewijs; de rest is om mail te ontvangen en te versturen. */
function regels(d: Domein) {
  const pub = dkimPublic(), hoofd = mailDomain(), extra = (getSetting("spf_extra") ?? "").trim();
  return [
    { id: "code", type: "TXT", naam: d.domein, waarde: MERK + d.code },
    { id: "mx", type: "MX", naam: d.domein, waarde: `10 mail.${hoofd}` },
    { id: "spf", type: "TXT", naam: d.domein, waarde: `v=spf1 a:mail.${hoofd}${extra && ` ${extra}`} -all` },
    ...(pub ? [{ id: "dkim", type: "TXT", naam: `${dkimSelector()}._domainkey.${d.domein}`, waarde: `v=DKIM1; k=rsa; p=${pub}` }] : []),
    { id: "dmarc", type: "TXT", naam: `_dmarc.${d.domein}`, waarde: "v=DMARC1; p=quarantine" },
    // Niet nodig, wel handig: hier zoeken Outlook en Thunderbird hun instellingen (src/mailprogramma).
    ...Object.entries(PROGRAMMAS).map(([id, naam]) => ({ id, type: "CNAME", naam: `${naam}.${d.domein}`, waarde: `mail.${hoofd}`, mag: true })),
  ];
}
/** Staat het er al? null = de DNS gaf geen antwoord. */
async function kijk(d: Domein) {
  opnieuw(); // wie op Controleren tikt, heeft net iets veranderd
  const txt = async (naam: string) => (await net.resolver.resolveTxt(naam)).map((p) => p.join(""));
  const geen = (e: unknown) => (["ENOTFOUND", "ENODATA"].includes((e as { code?: string }).code ?? "") ? [] : null);
  return Promise.all(regels(d).map(async (r) => {
    if (r.type === "CNAME") return { ...r, goed: (await wijstHier(r.naam)).length > 0 }; // een A-regel naar dezelfde server is ook goed
    if (r.type === "MX") { const mx = await net.resolver.resolveMx(d.domein).catch(geen); return { ...r, goed: mx && mx.some((m) => m.exchange.toLowerCase().replace(/\.$/, "") === `mail.${mailDomain()}`) }; }
    const er = await txt(r.naam).catch(geen);
    // SPF en DMARC mogen strenger of ruimer zijn dan wat wij voorstellen, zolang deze cloud erin past.
    const past = (v: string) => (r.id === "spf" ? v.startsWith("v=spf1") && v.includes(`a:mail.${mailDomain()}`) : r.id === "dmarc" ? v.startsWith("v=DMARC1") : v.replace(/\s/g, "") === r.waarde.replace(/\s/g, ""));
    return { ...r, goed: er && er.some(past) };
  }));
}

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
