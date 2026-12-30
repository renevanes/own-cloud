import type { FastifyInstance } from "fastify";
import { vanzelf } from "./ineens/door.js";

export const SEC = 1000, MIN = 60 * SEC, UUR = 60 * MIN;
/** Doet `ronde` steeds opnieuw zolang de cloud draait. Gaat er iets mis, dan staat dat met de naam in het logboek en gaat de volgende keer gewoon door. */
export function elke(app: FastifyInstance, ms: number, naam: string, ronde: () => unknown) {
  const t = setInterval(() => void vanzelf(() => Promise.resolve().then(ronde)).catch((e) => console.error(`${naam}:`, (e as Error).message)), ms);
  t.unref(); app.addHook("onClose", async () => { clearInterval(t); });
}
