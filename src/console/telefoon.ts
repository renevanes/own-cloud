/**
 * De console in de Android-app, met dezelfde code als op de computer. De app draait dit bestand (gebundeld door scripts/telefoonkern.mjs) in een
 * onzichtbare webweergave zonder eigen toegang tot internet of bestanden. Wat daar niet kan (verbinden, versleutelen) doet de app: telefoon/brug.ts.
 * De kluis blijft van de app; die geeft bij elke vraag de configuratie mee, en regelt zelf openen, op slot doen en weggooien. Bij elke keer
 * bewaren gaat meteen naar de app wat er sinds de vorige keer veranderde, dus ook halverwege iets langs (een server aanmaken) en bij werk dat na
 * het antwoord nog doorloopt (starten, overstappen).
 */
import * as catalog from "./catalog.js";
import { DIENST_URL, zetTaalDienst } from "./extras.js";
import { zorgBasis } from "./gelijk.js";
import { werkBij } from "./herstelkopie.js";
import { opslagAanbod } from "./koppelen.js";
import type { Aanbod, Antwoord, Kluis, Routes, Verzoek } from "./routes/basis.js";
import { gedeeld } from "./routes/index.js";
import { voordeurRoutes, type Voordeur } from "./routes/voordeur.js";
import type { AdminConfig } from "./vault.js";

export interface Vraag {
  method: string; path: string; body: Record<string, unknown>;
  /** De open kluis; null als hij op slot is of er nog geen is. */
  config: AdminConfig | null;
  /** Wat het scherm over de kluis moet weten: vault, unlocked, keyLock, phone, biometric. */
  kluis?: Record<string, unknown>;
  /** Wat op de computer in process.env staat: het adres van de Dienst, en in tests nagebootste aanbieders. */
  omgeving?: Record<string, string>;
  /** De taal van de telefoon, voor mails van de Dienst. */
  taal?: string;
}
export interface Uitkomst {
  status: number; body: unknown;
  /** Opnieuw beginnen: de app gooit de kluis weg. */
  wis?: true;
  /** De app maakt hiermee een nieuwe kluis, met de wachtwoordzin of sleutel uit de vraag. */
  maak?: AdminConfig;
}
/** `was` is wat deze vraag het laatst kende, `nieuw` wat het nu is: de app neemt alleen het verschil over. */
export interface Bewaard { was: AdminConfig; nieuw: AdminConfig }

const aanbod: Aanbod = { storeOffers: () => opslagAanbod(), serverOffers: () => catalog.serverOffers(), dnsOffers: () => catalog.dnsOffers() };

/** Wat Fastify op de computer doet, voor zover de schermen het nodig hebben. */
function verdeler(hang: (s: Routes) => void) {
  const lijst: { method: string; pad: string; past: RegExp; doe: (req: Verzoek, reply: Antwoord) => unknown }[] = [];
  const op = (method: string) => ((pad: string, doe: (req: Verzoek, reply: Antwoord) => unknown) => {
    lijst.push({ method, pad, past: new RegExp(`^${pad.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`), doe });
  }) as Routes["get"];
  hang({ get: op("GET"), post: op("POST"), put: op("PUT"), delete: op("DELETE") });
  return lijst;
}

/** Elke vraag krijgt een eigen verdeler met zijn eigen configuratie: vragen die tegelijk lopen zitten elkaar dan niet in de weg. `bewaar` geeft de hele kluis terug. */
export async function vraag(v: Vraag, bewaar: (b: Bewaard) => AdminConfig): Promise<Uitkomst> {
  const c = v.config, [pad, zoek] = v.path.split("?"), extra: Pick<Uitkomst, "wis" | "maak"> = {};
  let status = 200, verstuurd: { body: unknown } | undefined;
  if (v.omgeving) for (const [n, x] of Object.entries(v.omgeving)) process.env[n] = x;
  if (v.taal) zetTaalDienst(v.taal);
  const lijst = verdeler((s) => {
    voordeurRoutes(s, { ...aanbod, open: () => c, bestaat: () => v.kluis?.vault === true, kluis: () => v.kluis ?? {}, maak: (_reply, _zin, nieuw) => { extra.maak = nieuw; } });
    if (!c) return;
    let k = c, was = JSON.stringify(c);
    zorgBasis(k, DIENST_URL());
    /** Wat er nu in de kluis staat: met ook wat een andere vraag intussen veranderde. */
    const zet = () => { const nu = JSON.stringify(k); if (nu === was) return k; const alles = bewaar({ was: JSON.parse(was) as AdminConfig, nieuw: k }); was = nu; return alles; };
    /** Verder werken met de kluis zoals hij nu is. Zonder dit zou werk dat lang duurt een lijst terugzetten zoals die bij de vraag was. */
    const nu = () => { zet(); const toen = JSON.parse(was) as AdminConfig; k = bewaar({ was: toen, nieuw: toen }); was = JSON.stringify(k); return k; };
    gedeeld(s, { ...aanbod, cfg: () => k, nu, bewaar: () => { zet(); }, save: () => werkBij(zet(), (toen, nieuw) => { bewaar({ was: toen, nieuw }); }), wis: () => { extra.wis = true; }, appUrl: (x) => (x.domain ? `https://cloud.${x.domain}` : null) });
  });
  const reply: Antwoord = { code(n) { status = n; return reply; }, send(body) { verstuurd = { body }; return undefined; } };
  const klaar = (body: unknown): Uitkomst => ({ status, body, ...extra });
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

/** "GET /api/status", … : hiermee weet de app wat hij aan deze code kan vragen, en wat ook mag als de kluis op slot is. */
export const routes = () => {
  const namen = (hang: (s: Routes) => void) => verdeler(hang).map((r) => `${r.method} ${r.pad}`);
  return { open: namen((s) => voordeurRoutes(s, {} as Voordeur)), slot: namen((s) => gedeeld(s, {} as Kluis)) };
};
