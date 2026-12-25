import type { FastifyInstance } from "fastify";
import { FEATURES } from "../cluster/updates.js";
import { ereaderRoutes } from "./ereader.js";
import { laterRonde, laterRoutes } from "./laterlezen.js";
import { nieuwsRonde, nieuwsRoutes } from "./nieuws.js";
import { podcastRonde, podcastRoutes } from "./podcasts.js";
import { radioRoutes } from "./radio.js";
import { spotifyRonde, spotifyRoutes, spotifyTerug } from "./spotify.js";

/** Zo weten andere servers dat deze de onderdelen kent (cluster/updates.ts). */
FEATURES.push("podcasts-v1", "radio-v1", "nieuws-v1", "ereader-v1", "spotify-v1", "later-lezen-v1");
FEATURES.push("podcasts-gemist-v1");

/** Sluit het pakket Luisteren en lezen aan op de server: de routes, en de rondes die bijhouden wat er nieuw is. */
export async function luisteren(app: FastifyInstance) {
  await app.register(async (s) => podcastRoutes(s));
  await app.register(async (s) => radioRoutes(s));
  await app.register(async (s) => nieuwsRoutes(s));
  await app.register(async (s) => ereaderRoutes(s));
  await app.register(async (s) => laterRoutes(s));
  await app.register(async (s) => spotifyRoutes(s));
  await app.register(async (s) => spotifyTerug(s));
  const rondes = { podcasts: podcastRonde, nieuws: nieuwsRonde, "later lezen": laterRonde, spotify: spotifyRonde };
  const timers = Object.entries(rondes).map(([naam, ronde]) => setInterval(() => void ronde().catch((e) => console.error(`${naam}:`, (e as Error).message)), 60_000).unref());
  app.addHook("onClose", async () => timers.forEach(clearInterval));
}
