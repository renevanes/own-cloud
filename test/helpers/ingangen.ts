import type { FastifyInstance } from "fastify";

/** Wachters met een naam: staat er zo een voor een adres, dan kom je er zonder inloggen nooit. */
const WACHTERS = /"(?:requireAuth|requireOwner|requireNoodhulp)\(\)"/;

/**
 * Elk webadres dat iets anders antwoordt dan "log eerst in". Eerst zoeken we in de lijst van Fastify naar een wachter; staat die er niet, dan
 * proberen we het adres zonder inloggen. Zegt het 401, dan zit de wachter ergens anders. Al het overige is een ingang.
 */
export async function openAdressen(app: FastifyInstance): Promise<string[]> {
  type Route = { url: string; hoe: string; wachter: boolean };
  const routes: Route[] = [], pad: string[] = [];
  let nu: Route | null = null;
  for (const regel of app.printRoutes({ commonPrefix: false, includeHooks: true }).split("\n")) {
    const [, voor, tak, rest] = /^((?:│ {3}| {4})*)(├── |└── )?(.*)$/.exec(regel)!, diep = voor.length / 4;
    if (rest.startsWith("• ")) { if (nu && WACHTERS.test(rest)) nu.wachter = true; continue; }
    const [, stuk, hoe] = /^(.*?)(?: \(([A-Z, ]+)\))?$/.exec(rest)!;
    if (tak) { pad.length = diep; pad.push(stuk); }
    nu = null;
    // Zonder takje is het hetzelfde adres nog een keer, met een andere manier van vragen.
    if (hoe) routes.push(nu = { url: tak ? pad.join("") : pad.slice(0, diep - 1).join("") + stuk, hoe, wachter: false });
  }
  const uit = new Set<string>();
  for (const r of routes) {
    if (r.wachter || r.hoe === "HEAD") continue;
    const url = r.url.replace(/:[^/.]+/g, "1").replace(/\*$/, "/x"), method = r.hoe.split(", ").find((m) => m !== "HEAD")!;
    const a = await app.inject({ method: method as "GET", url });
    if (a.statusCode !== 401) uit.add(r.url);
  }
  return [...uit].sort();
}
