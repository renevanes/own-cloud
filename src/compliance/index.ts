/**
 * Compliance: hoe je cloud ervoor staat bij een controle (ISO 27001, AVG en andere, zie normen.ts). De eigenaar vult aan en kiest; de controleur kijkt mee
 * en kan het dossier downloaden. Wat je cloud zelf weet meet hij elke keer opnieuw (meten.ts), dus hier wordt alleen bewaard wat iemand vastlegt.
 *
 * Een certificaat geeft dit niet, en dat mag er ook nergens staan: dat krijgt een organisatie van een auditor. Hoe het in elkaar zit staat in COMPLIANCE.md.
 */
import { ZipArchive } from "archiver";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { geldig } from "../export.js";
import { onderdeelAan } from "../gebruik/index.js";
import { requireRecht } from "../rollen/index.js";
import { logSoorten, schrijf } from "../rollen/logboek.js";
import { SlotZip } from "../slotzip.js";
import { door } from "../stroom.js";
import { taalVan } from "../taal/index.js";
import { OWNER_ID } from "../users.js";
import { boundedWork } from "../work.js";
import { AFSPRAKEN } from "./akkoord.js";
import { dicht, eis, fout } from "./basis.js";
import { datum, dossier, softwarelijst } from "./dossier.js";
import { lekkenRoutes, openLekken, volgt } from "./lekken.js";
import { nalopenRoutes } from "./nalopen.js";
import { NAGEKEKEN, NORMEN } from "./normen.js";
import { GROEPEN, type Lijst, onderwerpVan, verwijst } from "./onderwerpen.js";
import { openbaar } from "./privacystand.js";
import { bewaar, haalWeg, isLijst, REGISTERS, RISICOS, zwaarte } from "./registers.js";
import { samenBeheer } from "./samen.js";
import { signaalRoutes, signalen } from "./signalen.js";
import { alles, eerder, KEUZES, maatregelen, MAANDEN, normen, verklaar, verklaringen, verloop, zetNormen } from "./stand.js";
import { bijNieuw, vastzetRoutes } from "./vastzetten.js";
import { getekend } from "./verwerker.js";
import { niveau } from "./zelf.js";
import { aiStand, bekend, hulpRoutes, inTaal, privacyStand, takenVoor, vertaler, werkStand } from "./helpen.js";

logSoorten("mensen", { "compliance-dossier": "Dossier voor een controle opgeslagen" });

export function complianceRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireRecht("logboek")); hulpRoutes(app); samenBeheer(app); nalopenRoutes(app); signaalRoutes(app, vertaler); vastzetRoutes(app, (id) => bekend("voorvallen", id)); lekkenRoutes(app, async () => (await alles()).lijsten.bezittingen);

  app.get("/api/compliance", async (req) => {
    const t = vertaler(req), taal = taalVan(req), a = await inTaal(t, taal), gekozen = normen(), m = maatregelen(a.onderwerpen);
    return {
      taken: takenVoor(a, t, taal), privacy: privacyStand(a), samen: a.meting.samen, afspraken: !!verklaringen(Date.now()).get(AFSPRAKEN), signalen: signalen(t), lekken: { open: openLekken().length, volgt: volgt(), uit: niveau("nieuws") === "uit" }, verwerker: { aan: onderdeelAan("tekenen", uid(req)), getekend: getekend() }, zelf: werkStand(t), ai: aiStand(), openbaar: openbaar(),
      dicht: dicht(), beheer: uid(req) === OWNER_ID, nagekeken: NAGEKEKEN, maanden: MAANDEN, groepen: GROEPEN.map(([id, naam]) => ({ id, naam: t(naam) })),
      normen: NORMEN.map((n) => ({ ...n, naam: t(n.naam), kort: t(n.kort), voor: t(n.voor), toets: t(n.toets), versie: t(n.versie), gekozen: gekozen.includes(n.id) })),
      onderwerpen: a.onderwerpen.map(({ iso: _i, hoofdstuk: _h, avg: _a, cbw: _c, soc2: _s, privacy: _p, cloud: _cl, ...o }, i) => ({ ...o, eisen: NORMEN.map((n) => ({ norm: n.id, delen: verwijst(a.onderwerpen[i], n.id).map(t) })).filter((e) => e.delen.length) })),
      lijsten: (Object.keys(REGISTERS) as Lijst[]).map((id) => ({ id, naam: t(REGISTERS[id].naam), aantal: a.lijsten[id].length, open: a.lijsten[id].filter((r) => r.open).length })),
      maatregelen: { aantal: m.length, klaar: m.filter((x) => ["goed", "aanvaard", "nvt"].includes(x.stand)).length }, software: !!softwarelijst(),
    };
  });
  app.put<{ Body: { normen: string[] } }>("/api/compliance/normen", { preHandler: requireOwner, schema: { body: object({ normen: { type: "array", items: string(20), maxItems: 20 } }, ["normen"]) } }, async (req) => {
    eis(); zetNormen(req.body.normen); return { normen: normen() };
  });

  /** Wat er eerder stond, en wanneer de stand veranderde. */
  app.get<{ Params: { id: string } }>("/api/compliance/onderwerp/:id", async (req, reply) => {
    if (!onderwerpVan(req.params.id)) return reply.code(404).send({ error: "Dit onderwerp bestaat niet" });
    return { eerder: eerder(req.params.id), verloop: verloop(req.params.id) };
  });
  /** Ook voor één maatregel van ISO 27001 (bijvoorbeeld 8.30): die kan alleen niet van toepassing zijn. Verder volgt hij zijn onderwerpen. */
  app.post<{ Params: { id: string }; Body: { stand: (typeof KEUZES)[number] | "leeg"; tekst?: string; maanden?: number } }>("/api/compliance/onderwerp/:id", {
    preHandler: requireOwner, schema: { body: object({ stand: { type: "string", enum: [...KEUZES, "leeg"] }, tekst: string(8000), maanden: { type: "integer", enum: MAANDEN } }, ["stand"]) },
  }, async (req) => {
    eis(); const { id } = req.params, o = onderwerpVan(id), { stand, tekst = "", maanden = o?.maanden ?? 12 } = req.body;
    verklaar(id, { stand, tekst, maanden }, uid(req)); return { ok: true };
  });

  const soortVan = (req: FastifyRequest): Lijst => { const { soort } = req.params as { soort: string }; if (!isLijst(soort)) throw fout(404, "Deze lijst bestaat niet"); return soort; };
  app.get<{ Params: { soort: string } }>("/api/compliance/register/:soort", async (req) => {
    const soort = soortVan(req), t = vertaler(req), a = await inTaal(t, taalVan(req)), r = REGISTERS[soort], stand = new Map(a.onderwerpen.map((o) => [o.id, o]));
    return {
      beheer: uid(req) === OWNER_ID, naam: t(r.naam), uitleg: t(r.uitleg), toevoegen: t(r.toevoegen), velden: r.velden.map((v) => ({ ...v, naam: t(v.naam), ...(v.hulp ? { hulp: t(v.hulp) } : {}), ...(v.keuzes ? { keuzes: v.keuzes.map(([k, n]) => [k, t(n)]) } : {}) })),
      rijen: a.lijsten[soort].map(({ ruw: _r, ...x }) => ({ ...x, anders: x.anders.map((v) => ({ ...v, naam: t(v.naam) })), weetjes: x.weetjes.map((w) => ({ ...w, tekst: t(w.tekst) })), ...(soort === "risicos" ? {
        zwaarte: zwaarte(x.waarden), bij: (RISICOS.find((y) => y.id === x.id)?.bij ?? []).map((id) => ({ id, naam: stand.get(id)!.naam, stand: stand.get(id)!.stand })),
      } : {}) })),
    };
  });
  // Welke velden er zijn en wat erin mag, verschilt per lijst: dat kijkt `bewaar` na.
  const waarden = object({ waarden: { type: "object", maxProperties: 40, additionalProperties: true } }, ["waarden"]);
  type Rijvraag = { Params: { soort: string; id?: string }; Body: { waarden: Record<string, string | number | null> } };
  /** Wie alleen meekijkt schrijft wel op wat er beter kan: dat is waar een controle voor is. Wat ermee gebeurt beslist de eigenaar. */
  app.post<{ Body: { naam: string; oorzaak?: string; gewicht?: string } }>("/api/compliance/bevinding", { schema: { body: object({ naam: string(300), oorzaak: string(4000), gewicht: string(10) }, ["naam"]) } }, async (req) => { eis(); const { naam, oorzaak, gewicht } = req.body; return { id: bewaar("verbeteringen", null, { naam, oorzaak, gewicht, bron: "controle" }, uid(req), false) }; });
  app.post<Rijvraag>("/api/compliance/register/:soort", { preHandler: requireOwner, schema: { body: waarden } }, async (req) => { eis(); const soort = soortVan(req), id = bewaar(soort, null, req.body.waarden, uid(req), false); if (soort === "voorvallen") bijNieuw(id, req.body.waarden.ontdekt); return { id }; });
  app.put<Rijvraag>("/api/compliance/register/:soort/:id", { preHandler: requireOwner, schema: { body: waarden } }, async (req) => {
    eis(); const soort = soortVan(req), id = req.params.id!;
    const r = await bekend(soort, id); return { id: bewaar(soort, id, req.body.waarden, uid(req), !!r, undefined, r?.ruw) };
  });
  app.delete<Rijvraag>("/api/compliance/register/:soort/:id", { preHandler: requireOwner }, async (req) => {
    eis(); const soort = soortVan(req), id = req.params.id!;
    if (!(await bekend(soort, id))) throw fout(404, "Deze regel bestaat niet meer");
    haalWeg(soort, id, uid(req)); return { ok: true };
  });

  app.get("/api/compliance/iso", async (req) => { const t = vertaler(req); return { maatregelen: maatregelen((await inTaal(t, taalVan(req))).onderwerpen).map((m) => ({ ...m, naam: t(m.naam) })) }; });

  /** `bon`: een wachtwoord op de download, zie export.ts. `mensen`: ook wie er zijn en het logboek; daar staan namen in. */
  app.get<{ Querystring: { bon?: string; mensen?: string } }>("/api/compliance/dossier", { schema: { querystring: object({ bon: string(64), mensen: { type: "string", enum: ["0", "1"] } }) } }, async (req, reply) => boundedWork("dossier", 1, async () => {
    const t = vertaler(req), wachtwoord = req.query.bon ? geldig(req.query.bon, uid(req)) : null;
    if (req.query.bon && !wachtwoord) return reply.code(410).type("text/plain; charset=utf-8").send(t("Deze download is verlopen. Begin opnieuw bij Compliance."));
    const stukken = dossier(await inTaal(t, taalVan(req)), { t, taal: taalVan(req), mensen: req.query.mensen === "1" }), naam = `dossier-${datum()}`;
    schrijf(uid(req), { soort: "compliance-dossier" });
    const archief = new ZipArchive({ zlib: { level: 6 } });
    archief.on("error", (e) => { archief.abort(); reply.raw.destroy(e); });
    for (const s of stukken) archief.append(s.inhoud, { name: s.naam });
    reply.header("Content-Disposition", `attachment; filename="${naam}${wachtwoord ? "-op-slot" : ""}.zip"`).type("application/zip").send(wachtwoord ? door(archief, new SlotZip(`${naam}.zip`, wachtwoord)) : archief);
    await archief.finalize(); return reply;
  }));
}
