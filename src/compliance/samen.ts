/**
 * Veilig werken: het deel van Compliance dat iedereen ziet. De afspraken lezen en ja zeggen, zes korte lessen, en iets verdachts melden. De eigenaar zet het
 * aan en ziet wie wat deed. Wat iemand meldt staat meteen bij Voorvallen.
 *
 * Alles blijft in de cloud. Een herinnering staat in de lijst met meldingen en maakt geen geluid, tenzij iemand daar zelf voor kiest.
 */
import type { FastifyInstance } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { persoon, requireAuth, requireOwner, uid } from "../auth.js";
import { getSetting, setSetting } from "../db.js";
import { gast } from "../groepen/index.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { getUser, OWNER_ID } from "../users.js";
import { bijNieuw } from "./vastzetten.js";
import { afspraken, leden, type Keuze, meldingenVan, samenAan, samenKeuze, somVan, zeg, zetSamen } from "./akkoord.js";
import { DAG, dicht, eis, fout, JAAR, magSchrijven, type T } from "./basis.js";
import { schrijfOp } from "./gedaan.js";
import { LESSEN, lesVan } from "./lessen.js";
import { bewaar, lijst } from "./registers.js";

const STIL = { telefoon: false, computer: false } as const, LINK = "instellingen/veiligwerken";
registreerSoort({ id: "veilig.afspraken", onderdeel: "cloud", naam: "Afspraken en lessen om na te lopen", uitleg: "De eigenaar van je cloud vraagt je om de afspraken over veilig werken te lezen.", standaard: STIL, doen: ["Lees de afspraken en zeg of je akkoord gaat.", "Doe de korte lessen. Ze kosten samen een paar minuten."], knop: "Naar Veilig werken", naar: LINK });
registreerSoort({ id: "veilig.gemeld", onderdeel: "cloud", eigenaar: true, naam: "Iemand meldt iets verdachts", uitleg: "Iemand in je cloud ziet iets wat niet klopt, of verstuurde iets naar de verkeerde persoon.", standaard: STIL, doen: ["Open Compliance en lees wat er gemeld is.", "Zijn er gegevens van mensen gelekt, dan zie je hoeveel uur je hebt om het te melden."], knop: "Naar Compliance", naar: "instellingen/compliance" });

/** Wat iemand kan melden, en hoe dat bij Voorvallen heet. */
const SOORTEN: Record<string, [naam: string, soort: string]> = {
  mail: ["Een verdachte mail of een foute link", "anders"], verkeerd: ["Iets ging naar de verkeerde persoon", "datalek"], kwijt: ["Een toestel of papier is kwijt", "datalek"], toegang: ["Ik kan bij iets wat ik niet hoor te zien", "datalek"], anders: ["Iets anders", "anders"],
};

/** Stuurt iedereen die nog iets moet doen een herinnering, hooguit eens per week. Geeft terug hoeveel. */
export function herinner(door: number | undefined, nu = Date.now()): number {
  if (!samenAan() || Number(getSetting("compliance_herinnerd") ?? 0) > nu - 7 * DAG) return 0;
  const { lessen } = samenKeuze(), l = leden(nu).filter((x) => x.id !== OWNER_ID && (!x.afspraken || (lessen && x.lessen.length < LESSEN.length)));
  if (!l.length) return 0;
  for (const x of l) meld(x.id, "veilig.afspraken", { titel: x.afspraken ? "Je lessen over veilig werken staan klaar" : "Lees de afspraken over veilig werken", tekst: x.afspraken ? "Zes korte lessen van een minuut." : "Zeg daarna of je akkoord gaat.", link: LINK }, nu);
  setSetting("compliance_herinnerd", String(nu)); schrijfOp(door === undefined ? "cloud" : "jij", "Mensen herinnerd aan de afspraken", l.map((x) => x.naam).join(", "), door, nu);
  return l.length;
}

/** Voor iedereen met een account. Een gast heeft hier niets te zoeken. */
export function veiligwerkenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { if (gast(persoon(req)) || (!samenAan() && persoon(req) !== OWNER_ID)) throw fout(404, "Dit staat niet aan in deze cloud"); });
  const stand = (wie: number, t: T, taal: string) => {
    const a = afspraken(), ik = leden().find((l) => l.id === wie), keuze = samenKeuze(), rijen = new Map(lijst("voorvallen", undefined, t, Date.now(), taal).map((r) => [r.id, r]));
    return {
      aan: samenAan(), dicht: dicht(), afspraken: a && { tekst: a.tekst, som: a.som, at: a.at, akkoord: ik?.afspraken ?? null },
      lessen: keuze.lessen ? LESSEN.map((l) => ({ id: l.id, naam: t(l.naam), klaar: !!ik?.lessen.includes(l.id) })) : [],
      soorten: Object.entries(SOORTEN).map(([id, [naam]]) => ({ id, naam: t(naam) })),
      gemeld: meldingenVan(wie).flatMap((id) => { const r = rijen.get(id); return r ? [{ naam: String(r.waarden.naam ?? ""), at: Number(r.waarden.ontdekt), klaar: !r.open, geleerd: r.open ? "" : String(r.waarden.geleerd ?? "") }] : []; }).slice(0, 20),
    };
  };
  const taal = (req: Parameters<typeof taalVan>[0]): T => (s) => vertaalBericht(taalVan(req), s, { los: true });

  app.get("/api/veiligwerken", async (req) => stand(persoon(req), taal(req), taalVan(req)));
  app.post<{ Body: { som: string } }>("/api/veiligwerken/akkoord", { schema: { body: object({ som: string(64) }, ["som"]) } }, async (req) => {
    eis(); const a = afspraken(); if (!a || a.som !== req.body.som) throw fout(409, "De afspraken zijn intussen veranderd. Lees ze opnieuw.");
    zeg(persoon(req), "afspraken", "nu", a.som); return stand(persoon(req), taal(req), taalVan(req));
  });
  app.get<{ Params: { id: string } }>("/api/veiligwerken/les/:id", async (req) => {
    const l = lesVan(req.params.id), t = taal(req); if (!l) throw fout(404, "Deze les bestaat niet");
    return { id: l.id, naam: t(l.naam), tekst: l.tekst.map(t), vragen: l.vragen.map((v) => ({ vraag: t(v.vraag), antwoorden: v.antwoorden.map(t) })) };
  });
  /** Zegt per vraag wat goed was en waarom. Alles goed, dan is de les gedaan. */
  app.post<{ Params: { id: string }; Body: { antwoorden: number[] } }>("/api/veiligwerken/les/:id", { schema: { body: object({ antwoorden: { ...list(integer(0), 2), minItems: 2 } }, ["antwoorden"]) } }, async (req) => {
    eis(); const l = lesVan(req.params.id), t = taal(req); if (!l) throw fout(404, "Deze les bestaat niet");
    const uitslag = l.vragen.map((v, i) => ({ goed: v.goed === req.body.antwoorden[i], waarom: t(v.waarom) })), klaar = uitslag.every((u) => u.goed);
    if (klaar) zeg(persoon(req), "les", l.id, String(l.versie));
    return { uitslag, klaar };
  });
  app.post<{ Body: { soort: string; naam: string; wat?: string } }>("/api/veiligwerken/melden", { schema: { body: object({ soort: { type: "string", enum: Object.keys(SOORTEN) }, naam: string(200), wat: string(4000) }, ["soort", "naam"]) } }, async (req) => {
    eis(); const wie = persoon(req), naam = req.body.naam.trim(), wat = req.body.wat?.trim() ?? ""; if (naam.length < 3) throw fout(400, "Schrijf in een paar woorden wat er is");
    checkRateLimit(`veiligmelden:${wie}`, 20, 36e5);
    const id = bewaar("voorvallen", null, { naam, soort: SOORTEN[req.body.soort][1], ontdekt: Date.now(), wat, risico: "zoek", melder: getUser(wie)?.name ?? "" }, wie, false);
    zeg(wie, "melding", id, ""); bijNieuw(id, Date.now());
    if (wie !== OWNER_ID) meld(OWNER_ID, "veilig.gemeld", { titel: `${getUser(wie)?.name ?? ""} meldt iets verdachts`, tekst: "Lees wat er is, en of je het binnen 72 uur moet melden.", link: "instellingen/compliance", sleutel: id });
    return stand(wie, taal(req), taalVan(req));
  });
}

/** Voor de eigenaar en de controleur, bij Compliance. */
export function samenBeheer(app: FastifyInstance) {
  const nu = () => { const a = afspraken(); return { ...samenKeuze(), afspraken: a && { at: a.at }, aantal: LESSEN.length, beheer: false, herinnerd: Number(getSetting("compliance_herinnerd") ?? 0) || null, leden: leden().map((l) => ({ id: l.id, naam: l.naam, afspraken: l.afspraken, lessen: l.lessen.length })) }; };
  app.get("/api/compliance/samen", async (req) => ({ ...nu(), beheer: uid(req) === OWNER_ID }));
  app.put<{ Body: Keuze }>("/api/compliance/samen", { preHandler: requireOwner, schema: { body: object({ aan: { type: "boolean" }, lessen: { type: "boolean" } }, ["aan", "lessen"]) } }, async (req) => {
    eis(); if (req.body.aan && !afspraken()) throw fout(409, "Leg eerst de afspraken vast"); zetSamen(req.body); return { ...nu(), beheer: true };
  });
  app.post("/api/compliance/samen/herinner", { preHandler: requireOwner }, async (req) => {
    eis(); const aantal = herinner(uid(req)); if (!aantal) throw fout(409, "Iedereen kreeg deze week al een herinnering, of is al klaar."); return { ...nu(), beheer: true, aantal: LESSEN.length, verstuurd: aantal };
  });
}
/** Eens per maand, als de eigenaar koos dat het vanzelf gaat (ronde.ts). */
export const herinnerVanzelf = (nu: number) => (magSchrijven() && Number(getSetting("compliance_herinnerd") ?? 0) < nu - JAAR / 12 ? herinner(undefined, nu) : 0);
