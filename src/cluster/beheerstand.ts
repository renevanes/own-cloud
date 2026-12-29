/**
 * De opslag, aanbieders, adressen en regels van een cloud staan op twee plekken: in de draaiende cloud, en in de kluis op je telefoon of computer.
 * Op allebei kun je ze veranderen. Dit bestand voegt ze samen, zodat een kluis die een tijd dicht was nooit terugdraait wat je in je cloud deed.
 *
 * Per onderdeel (één opslag, één aanbieder, één regel) telt wie het veranderde sinds ze voor het laatst gelijk waren (`Basis`). Deden ze dat
 * allebei, dan telt de kluis: daar ben je op dat moment bezig. Weten we niet wanneer ze gelijk waren, dan telt de cloud, want die draait ermee.
 *
 * Geen database en geen bestanden: de server en de console (ook in de app) gebruiken dit allebei.
 */
import crypto from "node:crypto";
import type { ClusterConfig } from "./config.js";

export type Beheer = Pick<ClusterConfig, "stores" | "providers" | "dns" | "policy">;
/** Hoe het stond toen kluis en cloud voor het laatst gelijk waren: per onderdeel een vingerafdruk. */
export interface Basis { at: number; delen: Record<string, string>; /** Wat de console nog meer doorgeeft (consoleSettings), per naam. */ instellingen: Record<string, string> }

/** Altijd dezelfde tekst voor dezelfde inhoud, in welke volgorde de velden ook staan. */
const vast = (x: unknown): string => Array.isArray(x) ? `[${x.map(vast).join()}]`
  : x && typeof x === "object" ? `{${Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}:${vast(v)}`).join()}}` : JSON.stringify(x) ?? "null";
export const afdruk = (x: unknown) => crypto.createHash("sha256").update(vast(x)).digest("hex").slice(0, 20);

type Delen = Map<string, unknown>;
const uitElkaar = (b: Beheer): Delen => new Map([
  ...b.stores.map((s): [string, unknown] => [`stores/${s.name}`, s]),
  ...Object.entries(b.providers).map(([id, v]): [string, unknown] => [`providers/${id}`, v]),
  ...b.dns.map((d): [string, unknown] => [`dns/${d.type}|${d.name}|${d.zone ?? ""}`, d]),
  ...Object.entries(b.policy).filter(([, v]) => v !== undefined).map(([k, v]): [string, unknown] => [`policy/${k}`, v]),
]);
function inElkaar(d: Delen): Beheer {
  const van = (soort: string) => [...d].filter(([k]) => k.startsWith(`${soort}/`)).map(([k, v]): [string, never] => [k.slice(soort.length + 1), v as never]);
  return { stores: van("stores").map(([, v]) => v), providers: Object.fromEntries(van("providers")), dns: van("dns").map(([, v]) => v), policy: Object.fromEntries(van("policy")) as unknown as Beheer["policy"] };
}

export const beheerUit = (c: Beheer): Beheer => ({ stores: c.stores, providers: c.providers, dns: c.dns, policy: c.policy });
export const delenVan = (b: Beheer): Record<string, string> => Object.fromEntries([...uitElkaar(b)].map(([k, v]) => [k, afdruk(v)]));
/** Eén vingerafdruk van alles samen; de volgorde telt niet mee. */
export const standVan = (b: Beheer) => afdruk(delenVan(b));

export function voegSamen(basis: Record<string, string> | null, kluis: Beheer, cloud: Beheer): Beheer {
  if (!basis) return beheerUit(cloud);
  const hier = uitElkaar(kluis), daar = uitElkaar(cloud), uit: Delen = new Map();
  for (const k of new Set([...daar.keys(), ...hier.keys()])) {
    const inKluis = hier.has(k) ? afdruk(hier.get(k)) : undefined, bron = inKluis === basis[k] ? daar : hier;
    if (bron.has(k)) uit.set(k, bron.get(k));
  }
  return inElkaar(uit);
}

/** Alleen de instellingen die sinds de vorige keer anders zijn. Zonder vorige keer: allemaal. */
export const anders = (instellingen: Record<string, string>, basis: Basis | undefined) =>
  Object.fromEntries(Object.entries(instellingen).filter(([k, v]) => !basis || afdruk(v) !== basis.instellingen[k]));
export const maakBasis = (b: Beheer, instellingen: Record<string, string>, at: number): Basis =>
  ({ at, delen: delenVan(b), instellingen: Object.fromEntries(Object.entries(instellingen).map(([k, v]) => [k, afdruk(v)])) });
