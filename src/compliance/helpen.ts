/**
 * Wat je cloud bij Compliance uit handen neemt: de takenlijst, hoe zelfstandig hij werkt (zelf.ts), de stukken (documenten.ts), opzoeken wat je van iemand hebt
 * (verzoek.ts) en de AI die meeschrijft (ai.ts). Alles wat iemand hier goedkeurt staat daarna in Wat er vanzelf gebeurde.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { zegIn } from "../assistent/zin.js";
import { requireOwner, uid } from "../auth.js";
import { bedrijfVan } from "../facturen/index.js";
import { koppelingenVan } from "../koppelingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { sluitVergeten, vergeten, vergetenSinds } from "../toestellen/vergeten.js";
import { OWNER_ID } from "../users.js";
import { buiten, stuur, vooraf, type Vraag, vraagBody } from "./ai.js";
import { eis, fout, type T } from "./basis.js";
import { afspraken, antwoord, bericht, dpia, kenmerk, melding, type Met, privacyverklaring, uitstel } from "./documenten.js";
import { gedaan, schrijfOp } from "./gedaan.js";
import type { Lijst } from "./onderwerpen.js";
import { openbaar, PRIVACY_PAD, zetOpenbaar } from "./privacystand.js";
import { bewaar, isLijst, REGISTERS, type Rij, werkBij } from "./registers.js";
import { vanzelf } from "./ronde.js";
import { type Alles, alles, eerder, MAANDEN, metIso, normen, STUK, verklaar, verklaringen } from "./stand.js";
import { onthoudStuk, stukVan, type Taak, taken } from "./takenlijst.js";
import { zoekPersoon } from "./verzoek.js";
import { voorstelVoor } from "./voorstellen.js";
import { aiKeuze, niveau, NIVEAUS, type Niveau, WERK, zetAiKeuze, zetNiveau } from "./zelf.js";

export const vertaler = (req: FastifyRequest): T => { const taal = taalVan(req); return (s) => vertaalBericht(taal, s, { los: true }); };
/** Alles wat van ons is in de taal van wie het leest. Wat iemand zelf opschreef (verklaring, lijsten) blijft zoals het is. */
export async function inTaal(t: T, taal: string, nu = Date.now()): Promise<Alles> {
  const a = await alles(t, nu, taal), zin = (s?: string) => (s ? t(s) : s), klaar = niveau("teksten") === "klaar";
  const onderwerpen = a.onderwerpen.map((o) => ({
    ...o, naam: t(o.naam), wat: t(o.wat), vast: o.vast?.map(t), vraag: zin(o.vraag), naar: o.naar && [o.naar[0], t(o.naar[1])] as [string, string],
    feiten: o.feiten.map((f) => ({ ...f, tekst: t(f.tekst), ...(f.regel ? { regel: { ...f.regel, knop: t(f.regel.knop) } } : {}) })),
  })), over = { ...a, onderwerpen };
  return { ...over, onderwerpen: onderwerpen.map((o) => ({ ...o, voorstel: klaar && o.vraag ? voorstelVoor(o, over, { t, taal, nu, meting: a.meting, vorige: o.verklaring?.at ?? null }) : undefined })) };
}
const met = (t: T, taal: string): Met => ({ t, taal, nu: Date.now(), bedrijf: bedrijfVan(OWNER_ID) });
export const bekend = async (soort: Lijst, id: string): Promise<Rij | undefined> => (await alles()).lijsten[soort].find((r) => r.id === id);

export const takenVoor = (a: Alles, t: T, taal: string): Taak[] => taken(a, verklaringen(Date.now()), { ...met(t, taal), avg: normen().includes("avg"), iso: metIso() });
/** Wanneer de privacyverklaring is vastgelegd, en of er daarna iets veranderde. */
export const privacyStand = (a: Alles) => { const v = verklaringen(Date.now()).get("doc:privacyverklaring"); return { at: v?.at ?? null, anders: !!v && stukVan("privacyverklaring") !== kenmerk(a, bedrijfVan(OWNER_ID)) }; };
export const werkStand = (t: T) => WERK.map((w) => ({ id: w.id, naam: t(w.naam), stand: niveau(w.id), keuzes: (Object.keys(NIVEAUS) as Niveau[]).filter((n) => w.zo[n]).map((n) => ({ id: n, naam: t(NIVEAUS[n]), uitleg: t(w.zo[n]!) })) }));
/** `keuze` is "eigen", "uit" of het nummer van een koppeling die er nog is. */
export function aiStand() {
  const k = aiKeuze(), van = koppelingenVan(OWNER_ID, "ai").filter((x) => x.vanMij).map((x) => ({ id: x.id, naam: x.naam }));
  return { keuze: k === "uit" ? "uit" : van.some((x) => x.id === k) ? k : "eigen", buiten: van };
}

export function hulpRoutes(app: FastifyInstance) {
  const eigenaar = { preHandler: requireOwner }, ids = object({ ids: list(string(80), 200) }, ["ids"]);
  const rijVan = async (req: FastifyRequest, soort: Lijst, t: T) => { const id = (req.params as { id: string }).id, a = await inTaal(t, taalVan(req)), r = a.lijsten[soort].find((x) => x.id === id); if (!r) throw fout(404, "Deze regel bestaat niet meer"); return { a, r }; };

  // ───────── Hoe zelfstandig ─────────
  app.put<{ Body: { werk: string; stand: string } }>("/api/compliance/zelf", { ...eigenaar, schema: { body: object({ werk: string(20), stand: string(10) }, ["werk", "stand"]) } }, async (req) => {
    eis(); const { werk, stand } = req.body; if (!zetNiveau(werk, stand)) throw fout(400, "Dat kan hier niet");
    // Meteen doen wat nu vanzelf mag, zodat iemand ziet wat zijn keuze doet.
    if (stand === "zelf") vanzelf(await alles());
    return { zelf: werkStand(vertaler(req)) };
  });
  app.put<{ Body: { keuze: string } }>("/api/compliance/ai", { ...eigenaar, schema: { body: object({ keuze: string(80) }, ["keuze"]) } }, async (req) => {
    eis(); const { keuze } = req.body; if (!["eigen", "uit"].includes(keuze) && !aiStand().buiten.some((k) => k.id === keuze)) throw fout(404, "Deze koppeling bestaat niet meer");
    zetAiKeuze(keuze); return aiStand();
  });
  app.get("/api/compliance/gedaan", async (req) => { const t = vertaler(req); return { regels: gedaan(100).map((g) => ({ ...g, wat: t(g.wat), detail: t(g.detail) })) }; });

  // ───────── In één keer goedkeuren ─────────
  app.post<{ Params: { soort: string }; Body: { ids: string[] } }>("/api/compliance/register/:soort/akkoord", { ...eigenaar, schema: { body: ids } }, async (req) => {
    eis(); const { soort } = req.params; if (!isLijst(soort)) throw fout(404, "Deze lijst bestaat niet");
    const t = vertaler(req), a = await inTaal(t, taalVan(req)), l = a.lijsten[soort].filter((r) => req.body.ids.includes(r.id) && r.open);
    for (const r of l) bewaar(soort, r.id, r.waarden, uid(req), true, undefined, r.ruw);
    if (l.length) schrijfOp("jij", "Regels goedgekeurd", `${REGISTERS[soort].naam}: ${l.length}`, uid(req));
    return { aantal: l.length };
  });
  app.post<{ Params: { soort: string }; Body: { ids: string[] } }>("/api/compliance/register/:soort/bijwerken", { ...eigenaar, schema: { body: ids } }, async (req) => {
    eis(); const { soort } = req.params; if (!isLijst(soort)) throw fout(404, "Deze lijst bestaat niet");
    const a = await inTaal(vertaler(req), taalVan(req)); let n = 0;
    for (const r of a.lijsten[soort].filter((x) => req.body.ids.includes(x.id))) { const l = werkBij(soort, r, true); if (l.length) { n++; schrijfOp("jij", "Een regel bijgewerkt", `${r.waarden.naam}: ${l.map((v) => `${v.naam} ${v.wordt}`).join(". ")}`, uid(req)); } }
    return { aantal: n };
  });
  app.get("/api/compliance/toestellen", eigenaar, async (req) => vergeten(uid(req), vergetenSinds()));
  app.post<{ Body: { ids: string[] } }>("/api/compliance/toestellen", { ...eigenaar, schema: { body: ids } }, async (req) => {
    eis(); const l = sluitVergeten(uid(req), vergetenSinds(), req.body.ids);
    for (const v of l) schrijfOp("jij", "Een vergeten toestel afgesloten", `${v.naam}: ${v.toestel}`, uid(req));
    return { aantal: l.length };
  });

  // ───────── Stukken ─────────
  type Stukvraag = { Params: { id: string }; Body: { tekst: string; maanden: number } };
  const stuk = async (req: FastifyRequest<Stukvraag>) => {
    const { id } = req.params; if (!STUK.test(`doc:${id}`)) throw fout(404, "Dit stuk bestaat niet");
    const t = vertaler(req), taal = taalVan(req), a = await inTaal(t, taal), m = met(t, taal), vast = verklaringen(Date.now()).get(`doc:${id}`) ?? null;
    if (id === "privacyverklaring") { const som = kenmerk(await alles(), m.bedrijf); return { titel: t("Privacyverklaring"), som, vast, anders: !!vast && stukVan(id) !== som, voorstel: privacyverklaring(a, m), mist: [!m.bedrijf.naam && t("de naam van je bedrijf"), !m.bedrijf.mail && t("een mailadres voor vragen")].filter(Boolean) as string[] }; }
    if (id === "afspraken") return { titel: t("Afspraken voor iedereen"), som: "", vast, anders: false, voorstel: afspraken(a, m), mist: [] as string[] };
    const r = a.lijsten.verwerkingen.find((x) => `dpia:${x.id}` === id); if (!r) throw fout(404, "Deze regel bestaat niet meer");
    return { titel: t(`Onderzoek naar de risico's: ${String(r.waarden.naam)}`), som: "", vast, anders: false, voorstel: dpia(r, a, m), mist: [] as string[] };
  };
  app.get<Stukvraag>("/api/compliance/stuk/:id", async (req) => { const { som: _s, ...s } = await stuk(req); return { ...s, beheer: uid(req) === OWNER_ID, openbaar: openbaar(), adres: PRIVACY_PAD, eerder: eerder(`doc:${req.params.id}`).slice(1).map((v) => ({ at: v.at, naam: v.naam, tekst: v.tekst })) }; });
  app.post<Stukvraag>("/api/compliance/stuk/:id", { ...eigenaar, schema: { body: object({ tekst: string(30_000), maanden: { type: "integer", enum: MAANDEN } }, ["tekst"]) } }, async (req) => {
    eis(); const { id } = req.params, s = await stuk(req);
    verklaar(`doc:${id}`, { stand: "gedaan", tekst: req.body.tekst, maanden: req.body.maanden ?? 12 }, uid(req)); if (s.som) onthoudStuk(id, s.som);
    // Met een onderzoek dat er ligt is de vraag bij de verwerking beantwoord.
    const r = id.startsWith("dpia:") ? await bekend("verwerkingen", id.slice(5)) : undefined; if (r && r.waarden.hoog === "zoek" && !r.open) bewaar("verwerkingen", r.id, { ...r.waarden, hoog: "gedaan" }, uid(req), true, undefined, r.ruw);
    return { ok: true };
  });
  app.put<{ Body: { pagina: boolean; vragen: boolean } }>("/api/compliance/openbaar", { ...eigenaar, schema: { body: object({ pagina: { type: "boolean" }, vragen: { type: "boolean" } }, ["pagina", "vragen"]) } }, async (req) => {
    eis(); if (req.body.pagina && !verklaringen(Date.now()).has("doc:privacyverklaring")) throw fout(409, "Leg eerst je privacyverklaring vast");
    zetOpenbaar(req.body); return openbaar();
  });

  // ───────── Een vraag van iemand, en een datalek ─────────
  app.get<{ Params: { id: string } }>("/api/compliance/verzoek/:id/zoek", eigenaar, async (req) => { const t = vertaler(req), { r } = await rijVan(req, "verzoeken", t); return zoekPersoon(uid(req), r, t); });
  app.post<{ Params: { id: string }; Body: { wat: "antwoord" | "uitstel"; gevonden: { titel: string; aantal: number }[] } }>("/api/compliance/verzoek/:id/tekst", {
    ...eigenaar, schema: { body: object({ wat: { enum: ["antwoord", "uitstel"] }, gevonden: list(object({ titel: string(80), aantal: integer(0) }, ["titel", "aantal"]), 60) }, ["wat", "gevonden"]) },
  }, async (req) => { const t = vertaler(req), { a, r } = await rijVan(req, "verzoeken", t), m = met(t, taalVan(req)); return { naar: /@/.test(String(r.waarden.adres ?? "")) ? r.waarden.adres : "", ...(req.body.wat === "uitstel" ? uitstel(r, m) : antwoord(r, req.body.gevonden, a, m)) }; });
  app.get<{ Params: { id: string } }>("/api/compliance/voorval/:id/melding", eigenaar, async (req) => { const t = vertaler(req), { r } = await rijVan(req, "voorvallen", t), m = met(t, taalVan(req)); return { melding: melding(r, m), bericht: bericht(r, m) }; });

  // ───────── AI van buiten ─────────
  const voorAi = { ...eigenaar, schema: { body: vraagBody } };
  app.post<{ Body: Vraag }>("/api/compliance/ai/vooraf", voorAi, async (req) => vooraf(zegIn(taalVan(req)), req.body));
  app.post<{ Body: Vraag & { som: string } }>("/api/compliance/ai", { ...eigenaar, schema: { body: { ...vraagBody, required: [...vraagBody.required, "som"], properties: { ...vraagBody.properties, som: string(64) } } } }, async (req) => {
    eis(); const { som, ...v } = req.body; return { ...(await stuur(zegIn(taalVan(req)), v, som, uid(req))), naam: buiten()?.naam ?? "" };
  });
}
