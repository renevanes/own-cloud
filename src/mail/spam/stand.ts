/** Wat de andere bestanden hier delen: mag er geschreven worden, wat iemand koos, en het model van een postvak. */
import { runtime } from "../../cluster/runtime.js";
import { FEATURES } from "../../cluster/updates.js";
import { db, getSetting, setSetting } from "../../db.js";
import { registreerVertrek } from "../../vertrek/index.js";
import { domeinVan, hoofddomein } from "./kenmerken.js";
import { Model } from "./model.js";
import type { Streng } from "./oordeel.js";
import { alsBytes } from "../../bytes.js";

const FEATURE = "spamfilter-v1";
FEATURES.push(FEATURE);
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien." : null);
export const eis = () => { const d = dicht(); if (d) throw Object.assign(new Error(d), { statusCode: 409 }); };
registreerVertrek({ id: "spamfilter", naam: "Spamfilter", eigen: true, tabellen: ["spam_model", "spam_geleerd", "spam_oordeel", "nepmail"], wissen: (id) => { db.prepare("DELETE FROM settings WHERE key=?").run(`spamfilter:${id}`); } });

/** Per postvak: in een gedeeld postvak geldt één keuze voor iedereen die erin werkt. */
export interface Keuze {
  aan: boolean; streng: Streng;
  /** Mail die een ander al nakeek (Gmail, Outlook): alleen wat overduidelijk is, net zo streng, of niet. */
  opgehaald: "duidelijk" | "gelijk" | "nee";
  /** Verdachte links eerst uitzetten. */
  links: boolean;
}
export const STANDAARD: Keuze = { aan: true, streng: "gewoon", opgehaald: "duidelijk", links: true };
export const keuze = (postvak: number): Keuze => { try { return { ...STANDAARD, ...JSON.parse(getSetting(`spamfilter:${postvak}`) || "{}") }; } catch { return STANDAARD; } };
export const zetKeuze = (postvak: number, k: Partial<Keuze>) => setSetting(`spamfilter:${postvak}`, JSON.stringify({ ...keuze(postvak), ...k }));

/** Bij hoeveel postvakken staat het uit? Met een eigen Rspamd voor de hele cloud: nergens. */
export const zonderFilter = () => (getSetting("rspamd_url") || process.env.RSPAMD_URL ? 0 : (db.prepare("SELECT key, value FROM settings WHERE key GLOB 'spamfilter:*'").all() as { key: string; value: string }[]).filter((r) => { try { return JSON.parse(r.value).aan === false; } catch { return false; } }).length);

const LEEG = new Model(), kast = new Map<number, { at: number; model: Model }>(), KAST = 12;
/** Wat er voor dit postvak geleerd is. Blijft in het geheugen zolang het in de database niet verandert. */
export function modelVan(postvak: number): { at: number; model: Model } {
  const at = db.prepare("SELECT at FROM spam_model WHERE user_id=?").pluck().get(postvak) as number | undefined; if (at === undefined) return { at: 0, model: LEEG };
  let m = kast.get(postvak); kast.delete(postvak);
  if (m?.at !== at) try { m = { at, model: Model.lees(alsBytes(db.prepare("SELECT inhoud FROM spam_model WHERE user_id=?").pluck().get(postvak) as string | Buffer)) }; } catch { return { at, model: LEEG }; } // van een nieuwere versie: dan zonder
  kast.set(postvak, m!); if (kast.size > KAST) kast.delete(kast.keys().next().value!);
  return m!;
}

/**
 * Welke van deze servers iemand in deze cloud meldde als nep. Nepmail staat ook vol met echte links, van de bank die ze nadoen. Daarom telt niet mee
 * wat al in jouw goede mail voorkwam, en ook niet een link naar de afzender zelf, tenzij die afzender juist gemeld is.
 */
export function gemeld(hosts: string[], van: string, model: Model): Set<string> {
  const uit = new Set<string>(); if (!hosts.length || !db.prepare("SELECT 1 FROM nepmail LIMIT 1").get()) return uit;
  const zoek = db.prepare("SELECT adres FROM nepmail WHERE instr(hosts, ?)").pluck(), eigen = (h: string, adres: string) => hoofddomein(domeinVan(adres)) === hoofddomein(h);
  for (const h of hosts) { const door = zoek.all(JSON.stringify(h)) as string[]; if (door.length && !model.inGoed(`link:${h}`) && (!eigen(h, van) || door.some((a) => eigen(h, a)))) uit.add(h); }
  return uit;
}
/** Hier linkt iedereen naartoe: dat zegt dus niets. */
const IEDEREEN = new Set(["facebook.com", "instagram.com", "twitter.com", "x.com", "linkedin.com", "youtube.com", "whatsapp.com", "tiktok.com", "google.com", "google.nl", "apple.com", "microsoft.com", "w3.org"]);
/** De servers uit nepmail waar we anderen voor waarschuwen. `echt`: de afzender is bevestigd, dus zijn eigen adres is ook echt van hem. */
export const sporen = (hosts: string[], van: string, echt: boolean, model: Model) => hosts.filter((h) => h.length <= 253 && !IEDEREEN.has(hoofddomein(h)) && !model.inGoed(`link:${h}`) && (echt || hoofddomein(h) !== hoofddomein(domeinVan(van)))).slice(0, 20);
