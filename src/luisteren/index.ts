import type { FastifyInstance } from "fastify";
import { FEATURES } from "../cluster/updates.js";
import { ereaderRoutes } from "./ereader.js";
import { laterRonde, laterRoutes } from "./laterlezen.js";
import { OPRUIM_FEATURE, opruimRonde } from "./opruimen.js";
import { spotifyRonde, spotifyRoutes, spotifyTerug } from "./spotify.js";

/** Zo weten andere servers dat deze de onderdelen kent (cluster/updates.ts). */
FEATURES.push("ereader-v1", "spotify-v1", "later-lezen-v1", OPRUIM_FEATURE);

/** Sluit het pakket Luisteren en lezen aan op de server: de routes, en de rondes die bijhouden wat er nieuw is. */
export async function luisteren(app: FastifyInstance) {
  await app.register(async (s) => ereaderRoutes(s));
  await app.register(async (s) => laterRoutes(s));
  await app.register(async (s) => spotifyRoutes(s));
  await app.register(async (s) => spotifyTerug(s));
  const rondes = { opruimen: opruimRonde, "later lezen": laterRonde, spotify: spotifyRonde };
  const timers = Object.entries(rondes).map(([naam, ronde]) => setInterval(() => void ronde().catch((e) => console.error(`${naam}:`, (e as Error).message)), 60_000).unref());
  app.addHook("onClose", async () => timers.forEach(clearInterval));
}
