/**
 * Alles wat het programma opschrijft (console.log, .warn en .error) komt vanzelf ook in het centrale logboek; nieuwe code hoeft daar niets voor te
 * doen. Eerder bleef dat in het logboek van de server zelf, waar niemand bij kan. Het gaat eerst door web/shared/schoon.js: mailadressen, sleutels
 * en namen van bestanden komen er niet in.
 *
 * Dit begint als allereerste (main.ts), dus zonder de database van je cloud, en mag zelf nooit iets stukmaken.
 */
import { format } from "node:util";
import { bijStoppen } from "../afronden.js";
import { VERSION } from "../version.js";
import { Logdoos, type Niveau, type Soort } from "./opslag.js";

let doos: Logdoos | null = null, schoon = (tekst: string, _max?: number) => tekst, bezig = false, stil = false;

/** Het logboek van deze server, of null als het niet open kan (schijf vol) of niet aan staat (een losse opdracht). */
export const logdoos = () => doos;

export function noteer(niveau: Niveau, soort: Soort, tekst: string) {
  // `bezig`: gaat het opschrijven zelf mis of duurt het lang, dan schrijft dat weer iets op.
  if (!doos || bezig) return;
  bezig = true;
  try { doos.noteer(niveau, soort, schoon(tekst)); } catch { /* schijf vol: dan zonder */ } finally { bezig = false; }
}
/** Wel naar het logboek van de server, niet naar het centrale: voor wat daar op een andere manier al in komt. */
export function alleenHier(doe: () => void) { const was = stil; stil = true; try { doe(); } finally { stil = was; } }

/** Hoelang regels blijven. Gezet door routes.ts: Regels heeft bijna alles nodig, en dit draait ook op een server zonder database. */
export const bewaar = { dagen: () => 90 };
export function ruimOp(nu = Date.now()) { try { doos?.ruimOp(nu - bewaar.dagen() * 864e5); } catch { /* volgende keer */ } }

const ECHT = { log: console.log, warn: console.warn, error: console.error };
const NIVEAU = { log: "info", warn: "warn", error: "error" } as const;

export async function startLogboek(map: string, server = "") {
  if (doos) return doos;
  ({ schoon } = await import(new URL("../../web/shared/schoon.js", import.meta.url).href) as { schoon: typeof schoon });
  try { doos = new Logdoos(map, server); } catch (e) { console.error("logboek:", (e as Error).message); return null; }
  for (const k of ["log", "warn", "error"] as const) console[k] = (...a: unknown[]) => { ECHT[k](...a); if (!stil) noteer(NIVEAU[k], "techniek", format(...a)); };
  const d = doos, was = d.begin();
  if (was === "plotseling") noteer("warn", "cloud", "Deze server stopte onverwacht");
  noteer("info", "cloud", `Deze server is gestart, met versie ${VERSION()}`);
  setInterval(() => ruimOp(), 6 * 3600e3).unref();
  bijStoppen(() => { noteer("info", "cloud", "Deze server stopt om opnieuw te beginnen"); try { d.einde(); } catch { /* dan lijkt het straks plotseling */ } });
  return d;
}
/** Alleen voor proeven. */
export function stopLogboek() { Object.assign(console, ECHT); doos?.sluit(); doos = null; }
/** Alleen voor proeven: een logboek zonder de console te volgen. */
export function zetLogdoos(d: Logdoos | null) { doos = d; }
