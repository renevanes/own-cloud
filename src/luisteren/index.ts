import type { FastifyInstance } from "fastify";
import { ereaderRoutes } from "./ereader.js";
import { nieuwsRonde, nieuwsRoutes } from "./nieuws.js";
import { podcastRonde, podcastRoutes } from "./podcasts.js";
import { radioRoutes } from "./radio.js";
import { spotifyRonde, spotifyRoutes, spotifyTerug } from "./spotify.js";

/** Sluit het pakket Luisteren en lezen aan op de server: de routes, en de rondes die bijhouden wat er nieuw is. */
export async function luisteren(app: FastifyInstance) {
  await app.register(async (s) => podcastRoutes(s));
  await app.register(async (s) => radioRoutes(s));
  await app.register(async (s) => nieuwsRoutes(s));
  await app.register(async (s) => ereaderRoutes(s));
  await app.register(async (s) => spotifyRoutes(s));
  await app.register(async (s) => spotifyTerug(s));
  const rondes = { podcasts: podcastRonde, nieuws: nieuwsRonde, spotify: spotifyRonde };
  const timers = Object.entries(rondes).map(([naam, ronde]) => setInterval(() => void ronde().catch((e) => console.error(`${naam}:`, (e as Error).message)), 60_000).unref());
  app.addHook("onClose", async () => timers.forEach(clearInterval));
}
