/** Alles van de persoonlijke onderdelen op één plek, zodat server.ts er maar twee regels van heeft. */
import type { FastifyInstance } from "fastify";
import { zwaarRonde } from "../druk.js";
import { FEATURES } from "../cluster/updates.js";
import { MIN, PERSOONLIJK_FEATURE, UUR } from "./bak.js";
import { autoRoutes, klembordRoutes, parkeerRonde, routeRoutes, ruimKlembord } from "./eenvoudig.js";
import { checkinRonde, gezondheidRoutes } from "./gezondheid.js";
import { muziekRoutes } from "./muziek.js";
import { pakketRonde, pakketRoutes } from "./pakketten/index.js";
import { reisverzoekRoutes } from "./reisverzoek.js";
import { signaalRonde, signaalRoutes } from "./signalen/index.js";
import { toiletRoutes } from "./toiletten.js";
import { ruimGeluid, uitschrijfRonde, uitschrijfRoutes } from "./uitschrijven/index.js";
import { veiligOpenenRoutes } from "./veiligopenen.js";

// Hier en niet in de lijst zelf: die ene lange regel botst met alles wat er tegelijk bij komt.
FEATURES.push(PERSOONLIJK_FEATURE);

export async function persoonlijkRoutes(app: FastifyInstance) {
  for (const routes of [pakketRoutes, signaalRoutes, autoRoutes, routeRoutes, klembordRoutes, toiletRoutes, muziekRoutes, veiligOpenenRoutes, gezondheidRoutes, uitschrijfRoutes, reisverzoekRoutes]) await app.register(async (s) => routes(s));
}
/** Vaste rondes; alleen de leidende server doet iets. */
export function persoonlijkRondes(app: FastifyInstance) {
  const elke = (ms: number, naam: string, ronde: () => unknown) => {
    const t = setInterval(() => void Promise.resolve().then(ronde).catch((e) => console.error(`${naam}:`, (e as Error).message)), ms);
    t.unref(); app.addHook("onClose", async () => { clearInterval(t); });
  };
  elke(5 * MIN, "pakketten", () => pakketRonde()); elke(5 * MIN, "signalen", () => signaalRonde());
  elke(MIN, "uitschrijven", () => zwaarRonde("uitschrijven", async () => uitschrijfRonde())); elke(UUR, "uitschrijven", () => ruimGeluid());
  elke(MIN, "parkeren", () => parkeerRonde()); elke(MIN, "check-in", () => checkinRonde()); elke(10 * MIN, "klembord", () => ruimKlembord());
}
