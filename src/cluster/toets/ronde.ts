/**
 * Op de leider: kijkt of er iets veranderde aan de beoordeling van aanbieders, bewaart dat en zegt het als het over een aanbieder gaat die
 * je gebruikt. Er verandert iets door een nieuwe versie met nieuwe feiten, of doordat een voorval oud genoeg is om niet meer mee te tellen.
 *
 * De vaste cijfers worden vergeleken, zonder het eigen oordeel van de eigenaar en zonder de prijs (die heeft zijn eigen overzicht, prijzen.ts).
 * Instelling: toets_stand (de cijfers van de vorige keer).
 */
import { prijzenDagen } from "../../bewaren.js";
import { meld } from "../../meldingen/index.js";
import { registreerSoort } from "../../meldingen/soorten.js";
import { OWNER_ID } from "../../users.js";
import { opslagIds } from "../adapters.js";
import { storeOfferId } from "../costs.js";
import { aanbieder } from "../lagen.js";
import type { ClusterService } from "../service.js";
import { CRITERIA, CRITERIUM, cijfer, type Cijfer, type Stand } from "./criteria.js";
import { eisenVan, gemist, namen } from "./eisen.js";
import { zwakker, type Wijziging } from "./log.js";
import { keuze } from "./keuze.js";
import { BEOORDEELD, FEITEN_VAN, leesJson, naamVan, punten, uitkomsten } from "./score.js";

registreerSoort({ id: "cloud.oordeel", onderdeel: "cloud", naam: "Een aanbieder wordt anders beoordeeld", uitleg: "Er veranderde iets bij een aanbieder die je gebruikt, zoals een datalek, een grote storing of een nieuwe eigenaar.", standaard: { telefoon: false, computer: false, belang: "stil" }, eigenaar: true,
  doen: ["Bekijk wat er veranderde, met de bron erbij.", "Je servers blijven staan. Bij Profiel zie je of je cloud iets anders adviseert."], knop: "Naar de beoordeling" });

const DAG = 86400_000, SLEUTEL = "toets_stand";
type Momentopname = Record<string, Record<string, { c: Cijfer; p: Record<string, Stand | null> }>>;
/** De cijfers zoals de vaste regel ze geeft, met de punten erbij. */
export function opname(nu: number): Momentopname {
  return Object.fromEntries(BEOORDEELD.map((id) => [id, Object.fromEntries(CRITERIA.filter((c) => c.id !== "prijs").map((c) => {
    const p = Object.fromEntries(punten(id, c.id, nu).map((x) => [x.id, x.stand]));
    return [c.id, { c: c.id === "soevereiniteit" ? uitkomsten(null, id, nu).soevereiniteit.cijfer : cijfer(c, Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? undefined]))), p }];
  }))]));
}
/** Wat er anders is. Een nieuwe aanbieder of een nieuw criterium is geen verandering: daar was nog niets om mee te vergelijken. */
export function verschil(was: Momentopname, is: Momentopname, at: number): Wijziging[] {
  return Object.entries(is).flatMap(([aanbieder, criteria]) => Object.entries(criteria).flatMap(([criterium, x]) => {
    const oud = was[aanbieder]?.[criterium];
    return !oud || oud.c === x.c ? [] : [{ at, aanbieder, criterium, oud: oud.c, nieuw: x.c, punten: Object.keys(x.p).filter((id) => oud.p[id] !== undefined && oud.p[id] !== x.p[id]).map((id) => ({ id, oud: oud.p[id], nieuw: x.p[id] })) }];
  }));
}

export const inGebruik = (svc: ClusterService) => new Set([...svc.nodes("status IN ('provisioning','syncing','ready')").map((n) => n.provider), ...svc.cfg.stores.filter((s) => !s.eigen).map((s) => aanbieder(s) ?? storeOfferId(s.name, opslagIds()))].filter((id): id is string => !!id && id !== "manual"));

const WOORD: Record<Cijfer, string> = { goed: "Goed", redelijk: "Redelijk", zwak: "Zwak", onbekend: "Onbekend" };
/** Eén bericht per aanbieder, in hele zinnen, zodat het ook in het Engels kan. */
function vertel(svc: ClusterService, anders: Wijziging[]) {
  const gebruikt = inGebruik(svc), k = keuze(svc);
  for (const id of new Set(anders.map((w) => w.aanbieder).filter((x) => gebruikt.has(x)))) {
    const mist = k ? gemist(eisenVan(k), uitkomsten(svc, id)) : [], van = anders.filter((w) => w.aanbieder === id);
    const tekst = [...van.map((w) => `${CRITERIUM[w.criterium].naam} was ‘${WOORD[w.oud]}’ en is nu ‘${WOORD[w.nieuw]}’.`),
      ...(mist.length ? [`Deze aanbieder voldoet niet aan je eis voor: ${namen(mist)}.`] : []), ...(van.some(zwakker) ? ["Wat er staat blijft gewoon werken."] : [])].join(" ");
    meld(OWNER_ID, "cloud.oordeel", { eigen: true, titel: `${naamVan(id)} wordt anders beoordeeld`, tekst, link: "instellingen/beoordeling", sleutel: `oordeel:${id}:${van[0].at}` });
  }
}

export function toetsRonde(svc: ClusterService, nu = Date.now()): Wijziging[] {
  if (!svc.db) return [];
  const was = leesJson<{ van: string; stand: Momentopname }>(svc, SLEUTEL);
  // Tijdens een update kan een server met oudere feiten even de leiding hebben. Die draait niets terug.
  if (was && was.van > FEITEN_VAN) return [];
  const stand = opname(nu), anders = was ? verschil(was.stand, stand, nu) : [], nieuw = JSON.stringify({ van: FEITEN_VAN, stand });
  if (nieuw !== svc.getSetting(SLEUTEL)) svc.db.transaction(() => {
    const zet = svc.db!.prepare("INSERT INTO aanbieder_wijzigingen (at, aanbieder, criterium, oud, nieuw, punten) VALUES (?,?,?,?,?,?)");
    for (const w of anders) zet.run(w.at, w.aanbieder, w.criterium, w.oud, w.nieuw, JSON.stringify(w.punten));
    svc.setSettingRaw(SLEUTEL, nieuw);
  })();
  const grens = nu - prijzenDagen() * DAG;
  if (svc.db.prepare("SELECT 1 FROM aanbieder_wijzigingen WHERE at < ? LIMIT 1").get(grens)) svc.db.prepare("DELETE FROM aanbieder_wijzigingen WHERE at < ?").run(grens);
  if (anders.length) vertel(svc, anders);
  return anders;
}
