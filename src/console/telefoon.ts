/**
 * De console in de Android-app, met dezelfde code als op de computer. De app draait dit bestand (gebundeld door scripts/telefoonkern.mjs) in een
 * onzichtbare webweergave zonder eigen toegang tot internet of bestanden. Wat daar niet kan (verbinden, versleutelen) doet de app: telefoon/brug.ts.
 * De kluis blijft van de app; die geeft bij elke vraag de configuratie mee. Bij elke `save()` gaat meteen naar de app wat er sinds de vorige keer
 * veranderde, dus ook halverwege iets langs (een server aanmaken) en bij werk dat na het antwoord nog doorloopt.
 * Welke vragen hier uitkomen staat in routes/index.ts; de rest doet de Java-kern nog (android/core).
 */
import * as catalog from "./catalog.js";
import { zetTaalDienst } from "./extras.js";
import { opslagAanbod } from "./koppelen.js";
import type { Antwoord, Kluis, Routes, Verzoek } from "./routes/basis.js";
import { gedeeld } from "./routes/index.js";
import type { AdminConfig } from "./vault.js";

export interface Vraag { method: string; path: string; body: Record<string, unknown>; config: AdminConfig; launch: { done: boolean } | null; /** Wat op de computer in process.env staat: het adres van de Dienst, en in tests nagebootste aanbieders. */ omgeving?: Record<string, string>; /** De taal van de telefoon, voor mails van de Dienst. */ taal?: string }
export interface Uitkomst { status: number; body: unknown; /** Opnieuw beginnen: de app gooit de kluis weg. */ wis?: true }

/** Wat Fastify op de computer doet, voor zover de schermen het nodig hebben. */
function verdeler(k: Kluis) {
  const lijst: { method: string; pad: string; past: RegExp; doe: (req: Verzoek, reply: Antwoord) => unknown }[] = [];
  const op = (method: string) => ((pad: string, doe: (req: Verzoek, reply: Antwoord) => unknown) => {
    lijst.push({ method, pad, past: new RegExp(`^${pad.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`), doe });
  }) as Routes["get"];
  gedeeld({ get: op("GET"), post: op("POST"), put: op("PUT"), delete: op("DELETE") }, k);
  return lijst;
}

/** `was` is wat deze vraag het laatst kende, `nieuw` wat het nu is: de app neemt alleen het verschil over. */
export interface Bewaard { was: AdminConfig; nieuw: AdminConfig }

/** Elke vraag krijgt een eigen verdeler met zijn eigen configuratie: vragen die tegelijk lopen zitten elkaar dan niet in de weg. */
export async function vraag(v: Vraag, bewaar: (b: Bewaard) => void): Promise<Uitkomst> {
  let was = JSON.stringify(v.config), wis = false, status = 200, verstuurd: { body: unknown } | undefined;
  const c = v.config, [pad, zoek] = v.path.split("?");
  if (v.omgeving) for (const [n, x] of Object.entries(v.omgeving)) process.env[n] = x;
  if (v.taal) zetTaalDienst(v.taal);
  const lijst = verdeler({
    cfg: () => c, save: () => { const nu = JSON.stringify(c); if (nu !== was) bewaar({ was: JSON.parse(was), nieuw: c }); was = nu; }, wis: () => { wis = true; }, launch: () => v.launch, appUrl: () => (c.domain ? `https://cloud.${c.domain}` : null),
    storeOffers: () => opslagAanbod(), serverOffers: () => catalog.serverOffers(), dnsOffers: () => catalog.dnsOffers(),
  });
  const reply: Antwoord = { code(n) { status = n; return reply; }, send(body) { verstuurd = { body }; return undefined; } };
  const klaar = (body: unknown): Uitkomst => ({ status, body, ...(wis ? { wis: true as const } : {}) });
  for (const r of lijst) {
    const m = r.method === v.method ? r.past.exec(pad) : null;
    if (!m) continue;
    try {
      const params = Object.fromEntries(Object.entries(m.groups ?? {}).map(([n, x]) => [n, decodeURIComponent(x)]));
      const body = await r.doe({ body: v.body, params, query: Object.fromEntries(new URLSearchParams(zoek)) } as unknown as Verzoek, reply);
      return klaar(verstuurd ? verstuurd.body : body);
    } catch (e) { status = 500; return klaar({ error: (e as Error).message }); }
  }
  status = 404;
  return klaar({ error: "Onbekende route" });
}

/** "GET /api/status", … : hiermee weet de app wat hij aan deze code kan vragen. */
export const routes = () => verdeler({} as Kluis).map((r) => `${r.method} ${r.pad}`);
