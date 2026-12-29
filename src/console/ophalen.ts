/**
 * Een cloud die al draait in deze kluis zetten, met een code uit de cloud zelf (cluster/naarapp.ts). Daarna is de kluis net zo compleet als wanneer je
 * de cloud hier had gemaakt: beheren, herstellen en ergens anders verdergaan kan dan vanaf dit toestel.
 */
import { OPHALEN } from "../cluster/ophaalpad.js";
import { grens } from "../grens.js";
import { request } from "../verkeer.js";
import { nieuweSleutels } from "./herstelsleutel.js";
import type { AdminConfig } from "./vault.js";

/** "cloud.voorbeeld.nl" of het hele adres. Alleen https: over deze verbinding komen je sleutels. */
export function cloudAdres(adres: string): string {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(adres.trim()) ? adres.trim() : `https://${adres.trim()}`); } catch { throw new Error("Vul het adres van je cloud in, zoals in je browser"); }
  if (u.protocol !== "https:" && !(process.env.EIGEN_CONSOLE_LOCAL === "1" && u.hostname === "127.0.0.1")) throw new Error("Dit adres is niet beveiligd. Gebruik het adres dat met https begint.");
  return u.origin;
}

/** Een code werkt maar één keer. Wat hij opleverde blijft daarom even hier, voor als het scherm nog iets moet vragen. */
let klaar: { code: string; config: AdminConfig; tot: number } | null = null;
async function haal(adres: string, code: string): Promise<AdminConfig> {
  if (klaar?.code === code && klaar.tot > Date.now()) return klaar.config;
  let status: number, tekst: string;
  try {
    const r = await request(cloudAdres(adres) + OPHALEN, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }), signal: grens() });
    status = r.statusCode; tekst = await r.body.text();
  } catch (e) { if (/adres/.test((e as Error).message)) throw e; throw new Error("Op dit adres antwoordt geen cloud. Klopt het adres, en draait je cloud nog?"); }
  let j: { config?: AdminConfig; error?: string } = {};
  try { j = JSON.parse(tekst) as typeof j; } catch { /* geen Eigen Cloud */ }
  if (status === 401 || status === 404) throw new Error("Deze cloud kan dit nog niet. Werk hem eerst bij en probeer het dan opnieuw.");
  if (status !== 200 || !/^[0-9a-f]{64}$/.test(j.config?.masterKey ?? "") || !Array.isArray(j.config?.stores)) throw new Error(j.error || "Op dit adres antwoordt geen Eigen Cloud");
  klaar = { code, config: j.config!, tot: Date.now() + 10 * 60_000 };
  return klaar.config;
}

/** Maakte je op een ander toestel al een herstelblad, dan eerst vragen: scannen is dan beter dan een tweede blad. */
export class AlEenBlad extends Error { constructor(readonly blad: number) { super("Er is al een herstelblad van deze cloud"); } }

export async function haalOp(b: { adres?: string; code?: string; /** Toch een nieuw blad; het oude vervalt. */ toch?: boolean }): Promise<AdminConfig> {
  const code = (b.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 10) throw new Error("De code bestaat uit 10 letters en cijfers");
  const c = await haal(b.adres ?? "", code), { kluisVan: van, ...console } = c.console;
  if (van && !b.toch) throw new AlEenBlad(van.at);
  return { ...c, console: { ...console, step: "klaar", done: true, keyConfirmed: false, keyAsk: undefined, herstel: nieuweSleutels().herstel } };
}
export const vergeetOpgehaald = () => { klaar = null; };

/** In een kluis die er al is voor een Dienst komt de cloud erbij; het herstelblad van die kluis blijft gelden. */
export function voegToe(c: AdminConfig, nieuw: AdminConfig) {
  if (!c.console.alleenDienst) throw new Error(c.masterKey === nieuw.masterKey ? "Deze cloud staat al in Beheer op dit toestel" : `In Beheer op dit toestel staat al een andere cloud${c.domain ? ` (${c.domain})` : ""}`);
  const oud = c.console, herstel = oud.herstel ?? { sleutel: c.masterKey!, at: 0 };
  Object.assign(c, nieuw, { console: { ...oud, ...nieuw.console, keyConfirmed: oud.keyConfirmed, keyAsk: oud.keyAsk, /** Van nu: was er al een blad van een ander toestel, dan geldt voortaan dit. */ herstel: { ...herstel, at: Date.now() } } });
  delete c.console.alleenDienst;
}
