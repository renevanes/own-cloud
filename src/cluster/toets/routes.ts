/**
 * Het scherm Beoordeling van aanbieders (web/features/beoordeling.js): alle criteria, de cijfers met hun bronnen, wat de eigenaar eist, en
 * wat er veranderde. Een cloud zonder cluster of met een aanbieder die alles regelt ziet hetzelfde, maar kan er minder mee.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../../apiContract.js";
import { adapters, getAdapter } from "../adapters.js";
import { PROFIELEN, PROFIEL_IDS, profielId } from "../afweging.js";
import { EISEN, voorkeur } from "../profiel.js";
import type { ClusterService } from "../service.js";
import { CRITERIA, CRITERIUM, type Cijfer } from "./criteria.js";
import { eisenVan, gemist, KIESBAAR, schoon, standaardEisen, WEGINGEN } from "./eisen.js";
import { beheerd, EISEN_INST, keuze } from "./keuze.js";
import { wijzigingen, zwakker } from "./log.js";
import { VERGELIJK_RAM, prijzenNaast } from "./prijs.js";
import { inGebruik } from "./ronde.js";
import { BEOORDEELD, OORDEEL_INST, OUD, SLECHTER, TOETS_INST, eigenOordeel, nagekeken, naamVan, punten, telt, toetsKeuze, uitkomsten, voorvallen } from "./score.js";

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
interface Eisenkeuze { profiel: string; eigendom: number; eisen: Record<string, number> }
const KEUZE = object({ profiel: { type: "string", enum: PROFIEL_IDS }, eigendom: { type: "integer", minimum: 0, maximum: 2 }, eisen: EISEN }, ["profiel", "eigendom", "eisen"]);
const CIJFERS: Cijfer[] = ["goed", "redelijk", "zwak", "onbekend"];

export function toetsRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/toets", lezer = () => { const svc = kern(); return svc?.db ? svc : null; };
  const nodig = () => {
    const svc = lezer();
    if (!svc) throw fout(400, "Deze cloud draait op een eigen server. Hier valt niets te kiezen.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    return svc;
  };
  /** Wie we beoordelen: iedereen met feiten, en de aanbieders die de eigenaar zelf toevoegde. */
  const ids = () => [...new Set([...BEOORDEELD, ...adapters().filter((a) => a.id !== "custom" && (a.servers || a.storage) && (!a.testOnly || kern()?.cfg.providers[a.id])).map((a) => a.id)])];
  const kies = (id: string) => { if (!ids().includes(id)) throw fout(404, "Deze aanbieder kennen we niet."); return id; };

  app.get(pad, async () => {
    const svc = lezer(), k = svc && keuze(svc), eisen = k && eisenVan(k), prijzen = prijzenNaast(svc), gebruikt = svc ? inGebruik(svc) : new Set<string>();
    return {
      enabled: !!svc, beheerd: !!svc && beheerd(svc), ...toetsKeuze(svc), keuzes: { slechter: SLECHTER, oud: OUD }, wegingen: WEGINGEN,
      criteria: CRITERIA.map((c) => ({ ...c, kiesbaar: KIESBAAR.includes(c.id) })),
      profielen: PROFIELEN.map((p) => ({ id: p.id, naam: p.naam, aanrader: !!p.aanrader, v: { eigendom: p.v.eigendom }, eisen: standaardEisen(p.id, p.v.eigendom) })),
      /** Wie zijn cloud zelf regelt krijgt zijn hele profiel, zodat het scherm het met andere eisen kan narekenen en bewaren. */
      voorkeur: k && (beheerd(svc) ? { eisen: {}, ...k } : voorkeur(svc)), eisen,
      aanbieders: ids().map((id) => {
        const u = uitkomsten(svc, id), a = getAdapter(id);
        return { id, naam: naamVan(id), gebruikt: gebruikt.has(id), servers: !!a?.servers, opslag: !!a?.storage, mist: eisen ? gemist(eisen, u) : [],
          cijfers: { ...Object.fromEntries(Object.entries(u).map(([c, x]) => [c, { ...x, telt: telt(x) }])), prijs: { cijfer: prijzen[id]?.cijfer ?? "onbekend", telt: prijzen[id]?.cijfer ?? "onbekend" } } };
      }),
      wijzigingen: svc ? wijzigingen(svc, 30).map((w) => ({ ...w, bedrijf: naamVan(w.aanbieder), zwakker: zwakker(w), criteriumNaam: CRITERIUM[w.criterium]?.naam ?? w.criterium, punten: w.punten.map((p) => ({ ...p, naam: CRITERIUM[w.criterium]?.punten.find((x) => x.id === p.id)?.naam ?? p.id })) })) : [],
    };
  });

  /** Alles over één aanbieder, met bronnen. */
  app.get<{ Params: { id: string } }>(`${pad}/:id`, { schema: { params: object({ id: string(40) }, ["id"]) } }, async (req) => {
    const svc = lezer(), id = kies(req.params.id), nu = Date.now(), u = uitkomsten(svc, id, nu), prijs = prijzenNaast(svc)[id], zelf = eigenOordeel(svc)[id] ?? {}, k = svc && keuze(svc);
    return {
      id, naam: naamVan(id), mist: k ? gemist(eisenVan(k), u) : [], wijzigen: !!svc,
      prijs: { servers: prijs?.servers ?? null, opslag: prijs?.opslag ?? null, ram: VERGELIJK_RAM },
      criteria: CRITERIA.map((c) => ({
        id: c.id, naam: c.naam, ...(u[c.id] ? { ...u[c.id], telt: telt(u[c.id]) } : { cijfer: prijs?.cijfer ?? "onbekend", telt: prijs?.cijfer ?? "onbekend" }),
        nagekeken: c.id === "prijs" ? null : nagekeken(id, c.id), eigen: zelf[c.id] ?? null,
        punten: punten(id, c.id, nu).map((p) => ({ ...p, naam: c.punten.find((x) => x.id === p.id)!.naam })),
        voorvallen: c.id === "security" ? voorvallen(id, "lek", nu) : c.id === "betrouwbaar" ? voorvallen(id, "storing", nu) : [],
      })),
    };
  });

  /** Wat er gebeurt als een aanbieder slechter wordt, en hoe oud een feit mag zijn. */
  app.put<{ Body: { slechter: number; oud: number } }>(pad, { schema: { body: object({ slechter: { type: "integer", minimum: 0, maximum: SLECHTER.length - 1 }, oud: { type: "integer", enum: OUD } }, ["slechter", "oud"]) } }, async (req) => {
    nodig().setSettingRaw(TOETS_INST, JSON.stringify(req.body)); return { ok: true };
  });

  /** Bij wie je terechtkunt met deze eisen, zonder iets te bewaren. */
  app.post<{ Body: Eisenkeuze }>(`${pad}/voorbeeld`, { schema: { body: KEUZE } }, async (req) => {
    const svc = lezer(), eisen = eisenVan(schoon(req.body)), gebruikt = svc ? inGebruik(svc) : new Set<string>(), van = ids().filter((id) => { const a = getAdapter(id); return a?.servers || a?.storage; });
    const mist = van.filter((id) => gemist(eisen, uitkomsten(svc, id)).length);
    return { totaal: van.length, voldoet: van.length - mist.length, niet: mist.filter((id) => gebruikt.has(id)).map(naamVan) };
  });

  /** De eisen van een klant bij de Dienst. Wie zijn cloud zelf regelt, bewaart ze met zijn profiel (profiel.ts). */
  app.put<{ Body: Eisenkeuze }>(`${pad}/eisen`, { schema: { body: KEUZE } }, async (req) => {
    const svc = nodig();
    if (!beheerd(svc)) throw fout(409, "Kies je profiel bij Profiel.");
    svc.setSettingRaw(EISEN_INST, JSON.stringify(schoon({ ...req.body, profiel: profielId(req.body.profiel) }))); return { ok: true };
  });

  /** Het eigen oordeel van de eigenaar over één criterium. Zonder cijfer geldt weer het gewone. */
  app.put<{ Params: { id: string }; Body: { criterium: string; cijfer: Cijfer | null } }>(`${pad}/:id/oordeel`, {
    schema: { params: object({ id: string(40) }, ["id"]), body: object({ criterium: { type: "string", enum: KIESBAAR }, cijfer: { type: ["string", "null"], enum: [...CIJFERS, null] } }, ["criterium", "cijfer"]) },
  }, async (req) => {
    const svc = nodig(), id = kies(req.params.id), { criterium, cijfer } = req.body, alles = { ...eigenOordeel(svc) }, van = { ...alles[id] };
    if (cijfer) van[criterium] = { cijfer, sinds: Date.now() }; else delete van[criterium];
    if (Object.keys(van).length) alles[id] = van; else delete alles[id];
    svc.setSettingRaw(OORDEEL_INST, JSON.stringify(alles));
    svc.event("plaats", cijfer ? `Je gaf zelf een oordeel over ${naamVan(id)}` : `Je eigen oordeel over ${naamVan(id)} is weg`);
    return { ok: true };
  });
}
