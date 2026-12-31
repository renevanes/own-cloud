/**
 * Zet het zelf ruimte maken aan voor wie niets koos (vanzelf.ts). Een bestaande cloud krijgt één bericht en daarna zeven dagen bedenktijd; pas dan gaat
 * er iets van een server. De datum en het bericht worden samen bewaard: er is dus nooit een datum zonder bericht, ook niet als de leiding net wisselt.
 */
import { FEATURES } from "../cluster/updates.js";
import { opslagIds } from "../cluster/adapters.js";
import { storeOfferId } from "../cluster/costs.js";
import { SOORTEN, aanbieder, plekVan } from "../cluster/lagen.js";
import { runtime } from "../cluster/runtime.js";
import { huurt } from "../cluster/huurt.js";
import type { ClusterService } from "../cluster/service.js";
import type { StoreConfig } from "../cluster/stores.js";
import { vastVerkeer } from "../cluster/tarieven.js";
import { eenKopie, kanVrij, keuzes, profielTempo } from "../cluster/verdelen.js";
import { getSetting } from "../db.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { OWNER_ID } from "../users.js";
import { BEDENKTIJD, VANZELF, VANZELF_FEATURE, leesVanzelf, uitPakket, vanzelfNu, type Vanzelf } from "./vanzelf.js";

FEATURES.push(VANZELF_FEATURE);

const DAG = 864e5;
/** Kost ophalen meer dan dit per GB (in euro), of weten we het niet, dan gaat het niet uit zichzelf aan. */
const OPHALEN_MAX = 0.02;
export const beheerd = (svc: Pick<ClusterService, "cfg">) => Object.values(svc.cfg.providers).some((p) => p.api);

/** een: er is voor één back-up gekozen. plek: alles staat op één plek. versie: nog niet elke server is bijgewerkt. prijs: ophalen kan geld kosten. pakket: de aanbieder zette het uit. */
export type Reden = "een" | "plek" | "versie" | "prijs" | "pakket";
const ophalen = (s: StoreConfig) => (s.eigen || s.type === "fs" ? 0 : vastVerkeer("opslag", aanbieder(s) ?? storeOfferId(s.name, opslagIds()) ?? "")?.gb ?? null);
/** Waarom het niet kan. Alleen bij `prijs` kan de eigenaar het toch zelf aanzetten, als hij het ophalen zelf betaalt. */
export function waaromNiet(svc: Pick<ClusterService, "cfg" | "getSetting">): Reden | null {
  const s = svc.cfg.stores;
  if (uitPakket(svc)) return "pakket";
  if (eenKopie(svc)) return "een";
  if (new Set(s.map((x) => plekVan(x))).size < 2) return "plek";
  if (runtime.featureMissing(VANZELF_FEATURE)) return "versie";
  return s.some((x) => { const p = ophalen(x); return p !== null && p <= OPHALEN_MAX; }) ? null : "prijs";
}
/** Betaalt een aanbieder het ophalen? Met alleen servers bij Scaleway heeft een klant zijn eigen sleutel en is `beheerd` onwaar, maar de rekening gaat ook dan naar de aanbieder. */
const klant = (svc: Pick<ClusterService, "cfg" | "getSetting">) => beheerd(svc) || huurt(svc.getSetting("dienst_report"));
export const magAan = (svc: Pick<ClusterService, "cfg" | "getSetting">) => { const r = waaromNiet(svc); return !r || (r === "prijs" && !klant(svc)); };
/** Is er nog iets waarvoor niemand een keuze maakte? */
const open = (svc: Pick<ClusterService, "getSetting">) => { const k = keuzes(svc); return profielTempo(svc) === undefined && SOORTEN.some((s) => (k?.[s]?.wijze ?? "profiel") === "profiel"); };

export const zetVanzelf = (svc: Pick<ClusterService, "setSettingRaw">, v: Vanzelf) => svc.setSettingRaw(VANZELF, JSON.stringify(v));
/** Wat het scherm laat zien. `telt`: er is iets waarvoor de standaard geldt. */
export const vanzelfStand = (svc: Pick<ClusterService, "cfg" | "getSetting">) => { const v = leesVanzelf(svc), reden = waaromNiet(svc); return { stand: v?.stand ?? null, vanaf: v?.stand === "aan" ? v.vanaf : null, bezig: vanzelfNu(svc), telt: open(svc), kan: magAan(svc), reden }; };

registreerSoort({ id: "cloud.verplaatsen", onderdeel: "cloud", naam: "Je cloud maakt zelf ruimte", uitleg: "Vooraf, voordat grote oude bestanden voor het eerst van je servers af gaan.", eigenaar: true,
  doen: ["Vind je het goed, dan hoef je niets te doen.", "Wil je het niet? Open Opslag en kosten en kies Niet doen.", "Voor één map of bestand kies je het bij Bestanden."], knop: "Naar Opslag en kosten", naar: "instellingen/opslagsoorten",
  nu: () => { const v = leesVanzelf({ getSetting }); return uitPakket({ getSetting }) ? { klaar: true, tekst: "Je aanbieder zette dit uit. Je cloud maakt niet zelf ruimte." } : v?.stand === "uit" ? { klaar: true, tekst: "Je zette dit uit. Je cloud maakt niet zelf ruimte." } : v?.stand === "vraag" ? { klaar: true, tekst: "Je cloud vraagt het voortaan eerst." } : v && v.vanaf <= Date.now() ? { klaar: true, tekst: "Dit is begonnen. Uitzetten kan altijd bij Opslag en kosten." } : null; } });

const giga = (b: number) => Math.round(b / 1e9);
export function bericht(vanaf: number, bytes: number, huur = false) {
  const dag = new Date(vanaf).toLocaleDateString("nl-NL", { day: "numeric", month: "long", timeZone: "Europe/Amsterdam" });
  return { titel: `Je cloud maakt vanaf ${dag} zelf ruimte`,
    tekst: "Grote bestanden die je drie maanden niet opende, gaan dan van je servers af, en eerder als een server bijna vol is. Ze blijven versleuteld in je opslag staan, op twee plekken. Er raakt niets kwijt. Openen kan gewoon, maar duurt de eerste keer langer."
      + (huur ? " Je abonnement wordt er niet duurder van." : " Je opslag wordt per maand niet duurder; ophalen kan bij sommige aanbieders iets kosten.")
      + (giga(bytes) ? ` Nu zou dit ongeveer ${giga(bytes)} GB vrijmaken.` : "") + " Wil je dit niet? Tik op Opslag en kosten en kies Niet doen." };
}

/** Waar aan te zien is hoe lang deze cloud al bestaat. De eigenaar zelf staat niet bij users, en servers worden vervangen: daarom meer dan één plek. */
const SPOREN = [["users", "created"], ["files", "created"], ["photos", "added"], ["nodes", "created"], ["auth_sessions", "created"], ["security_events", "at"], ["cluster_events", "ts"]];
/** Een cloud van vandaag heeft nog niets wat zou verrassen. Bij twijfel is hij niet nieuw: dan komt er gewoon bericht. */
function isNieuw(svc: ClusterService, nu: number) {
  const oudste = SPOREN.map(([tabel, kolom]) => svc.db!.prepare(`SELECT MIN(${kolom}) FROM ${tabel}`).pluck().get() as number | null).filter((t) => t !== null);
  return oudste.length > 0 && Math.min(...oudste) > nu - DAG;
}

let loopt = false;
/** De leider kijkt of dit aangekondigd moet worden. Eén keer: daarna staat er een datum of een keuze, en verandert dit niets meer. */
export async function vanzelfRonde(svc: ClusterService, nu = Date.now()): Promise<boolean> {
  const mag = () => !!svc.db && svc.raft.isLeader() && !svc.getSetting(VANZELF) && svc.getSetting("cluster_mode") !== "sleeping" && open(svc) && !waaromNiet(svc);
  if (loopt || !mag()) return false;
  loopt = true;
  try {
    const bytes = (await kanVrij(svc, nu)).gewoon;
    if (!mag()) return false; // intussen koos iemand zelf, of is een andere server de leider
    if (!bytes && isNieuw(svc, nu)) { zetVanzelf(svc, { stand: "aan", vanaf: nu }); return true; }
    const vanaf = nu + BEDENKTIJD;
    svc.db!.transaction(() => {
      if (!meld(OWNER_ID, "cloud.verplaatsen", { ...bericht(vanaf, bytes, klant(svc)), link: "instellingen/opslagsoorten", sleutel: "opslag:vanzelf" }, nu)) throw new NietGemeld();
      zetVanzelf(svc, { stand: "aan", vanaf });
    })();
    return true;
  } catch (e) { if (e instanceof NietGemeld) return false; throw e; } finally { loopt = false; }
}
class NietGemeld extends Error {}
