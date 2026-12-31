/**
 * Regels van de aanbieder. De cloud vertelt bij zijn gezondheidsmelding welke instellingen en onderdelen hij kent (alleen namen,
 * nooit wat iemand koos), en krijgt in het antwoord terug wat zijn aanbieder invulde of vastzette en wat er in zijn pakket zit
 * (src/broker/regels). Wat deze versie niet kent, slaat hij over; na een update komt het bij de volgende melding vanzelf goed.
 */
import { db, getSetting, setSetting } from "../db.js";
import { alleOnderdelen, zetPakket } from "../gebruik/index.js";
import { RUIMTE_PAKKET } from "../opslag/vanzelf.js";
import { schrijf } from "../rollen/logboek.js";
import { alleInstellingen, beleidVan, type Regel, zetBeleid } from "./index.js";

const STAND = "beleid_dienst_stand";

export const kent = () => ({
  // Onderdelen aan of uit gaat via het pakket, niet nog eens als instelling.
  instellingen: alleInstellingen().filter((i) => !i.elders).map((i) => ({ id: i.id, naam: i.naam, uitleg: i.uitleg, soort: i.soort, standaard: i.standaard, ...(i.keuzes ? { keuzes: i.keuzes } : {}) })),
  onderdelen: alleOnderdelen().filter((o) => o.label !== "prive").map((o) => ({ id: o.id, naam: o.naam, uitleg: o.uitleg }))
    // Geen app, maar wel iets wat de aanbieder per pakket uit kan zetten: hij betaalt het ophalen.
    .concat({ id: RUIMTE_PAKKET, naam: "Vanzelf ruimte maken", uitleg: "Grote oude bestanden gaan van de servers en blijven in de opslag. Het ophalen betaalt de aanbieder. De klant kan het ook zelf uitzetten." }),
  stand: getSetting(STAND) || null,
});

export interface VanDienst { stand: string; instellingen: Record<string, Regel>; onderdelen: Record<string, boolean> }
const kaart = (x: unknown): Record<string, any> => (x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, any> : {});

/** Geeft true als er iets veranderde. Een oudere Dienst stuurt niets mee: dan blijft alles zoals het is. */
export function pasToe(antwoord: unknown): boolean {
  const r = kaart(antwoord).regels as VanDienst | undefined;
  if (!r || typeof r !== "object" || typeof r.stand !== "string") return false;
  const wil = kaart(r.instellingen), oud = JSON.stringify([beleidVan("dienst"), getSetting("onderdelen_dienst") ?? "{}"]);
  return db.transaction(() => {
    for (const { id } of alleInstellingen()) {
      const w = Object.hasOwn(wil, id) ? kaart(wil[id]) : null, goed = w && (w.stand === "voor" || w.stand === "verplicht");
      try { zetBeleid("dienst", { [id]: goed ? { stand: w.stand, waarde: w.waarde } : null }); } catch { /* een waarde die deze versie niet kent */ }
    }
    zetPakket(kaart(r.onderdelen));
    setSetting(STAND, r.stand.slice(0, 64));
    const anders = JSON.stringify([beleidVan("dienst"), getSetting("onderdelen_dienst") ?? "{}"]) !== oud;
    if (anders) schrijf("Dienst", { soort: "dienst-regels" });
    return anders;
  })();
}

/** Geen aanbieder meer: zijn regels vervallen. */
export function wisRegels(): boolean { return getSetting(STAND) ? pasToe({ regels: { stand: "", instellingen: {}, onderdelen: {} } }) : false; }
