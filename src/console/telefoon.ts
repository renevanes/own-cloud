/**
 * De console in de Android-app, met dezelfde code als op de computer. De app draait dit bestand (gebundeld door scripts/telefoonkern.mjs) in een
 * onzichtbare webweergave zonder eigen toegang tot internet of bestanden. Wat daar niet kan (verbinden, versleutelen) doet de app: telefoon/brug.ts.
 * De kluis blijft van de app; die geeft de configuratie mee zolang hij open is, en bewaart wat hier verandert.
 *
 * Proef: alleen het overzicht. De rest doet nog de Java-kern.
 */
import * as catalog from "./catalog.js";
import * as overzicht from "./overzicht.js";
import type { AdminConfig } from "./vault.js";

interface Vraag { method: string; path: string; body: Record<string, unknown>; config: AdminConfig; launch: { done: boolean } | null }
interface Antwoord { status: number; body: unknown; /** Alleen als er iets veranderde. */ config?: AdminConfig }

const ROUTES: Record<string, (v: Vraag, zoek: URLSearchParams) => Promise<Antwoord>> = {
  "GET /api/status": async ({ config: c, launch }) => ({ status: 200, body: await overzicht.status(c, launch, c.domain ? `https://cloud.${c.domain}` : null) }),
  "GET /api/costs": async ({ config: c }, zoek) => ({ status: 200, body: await overzicht.kosten(c, catalog.storeOffers(), zoek.get("fresh") === "1") }),
  "POST /api/costs/budget": async ({ config: c, body }) => {
    try { return { status: 200, body: overzicht.budget(c, body.budget), config: c }; } catch (e) { return { status: 400, body: { error: (e as Error).message } }; }
  },
};

export async function vraag(v: Vraag): Promise<Antwoord> {
  const [pad, zoek] = v.path.split("?"), route = ROUTES[`${v.method} ${pad}`];
  if (!route) return { status: 404, body: { error: "Onbekende route" } };
  try { return await route(v, new URLSearchParams(zoek)); } catch (e) { return { status: 500, body: { error: (e as Error).message } }; }
}

export const routes = Object.keys(ROUTES);
