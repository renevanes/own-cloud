/**
 * Na een inbraak verder met alles nieuw. Wie op je server is geweest, kent de hoofdsleutel van je cloud en de sleutels van je aanbieders en je opslag. Alleen
 * een andere plek is dan niet genoeg. Je cloud krijgt daarom een nieuwe hoofdsleutel, een nieuwe, lege opslag, een nieuwe sleutel van je aanbieder en een nieuw
 * wachtwoord. Wat er in de oude opslag staat haalt hij daar zelf uit over (../cluster/herkomst.ts).
 *
 * Alles staat tot de start apart in de kluis (`console.nieuweStart`). Zo komt er niets van bij de oude cloud, want die krijgt anders elke wijziging in
 * Beheer meteen door. Je herstelblad houdt zijn sleutel: die kennen je servers niet. Wel staat er een andere opslag op, dus Beheer vraagt om een nieuw blad.
 */
import { readManifest, recoverAdminConfig, type Manifest } from "../cluster/admin.js";
import { keysFor } from "../cluster/config.js";
import { deriveKey, parseKey, randomKeyHex } from "../cluster/crypto.js";
import { nieuwBegin, schrijf } from "../cluster/opvolging.js";
import { makeStore, type StoreConfig } from "../cluster/stores.js";
import { teMakkelijk } from "../security/wachtwoord.js";
import { maakSlot } from "../slot.js";
import type { AdminConfig } from "./vault.js";

export interface NieuweStart { at: number; masterKey: string; stores: StoreConfig[]; /** De nieuwe sleutels van je aanbieders. */ providers: Record<string, Record<string, string>> }
/** Waar je cloud vandaan kwam. Hiermee is de oude opslag later nog te openen; je servers krijgen dit niet. `term`: van de laatste start met de nieuwe sleutels. */
export interface Vorige { at: number; masterKey: string; stores: StoreConfig[]; term?: number }

/** Een kluis van vroeger heeft geen eigen sleutel op het blad: daar staat de hoofdsleutel op, en die vervangen we juist. */
export const kan = (c: AdminConfig) => !!c.console.herstel;
export function concept(c: AdminConfig): NieuweStart {
  if (!kan(c)) throw new Error("Maak eerst een nieuw herstelblad. Daarna kan je cloud nieuwe sleutels krijgen.");
  return c.console.nieuweStart ??= { at: Date.now(), masterKey: randomKeyHex(), stores: [], providers: {} };
}
/** De kluis zoals hij wordt, om de nieuwe opslag mee te maken. */
export const alsNieuw = (c: AdminConfig): AdminConfig => { const n = concept(c); return { ...c, masterKey: n.masterKey, stores: n.stores, providers: n.providers }; };

export function keurWachtwoord(w: unknown): string {
  if (typeof w !== "string" || w.length < 10) throw new Error("Kies een nieuw wachtwoord van minstens 10 tekens.");
  if (w.length > 1024) throw new Error("Wachtwoord is te lang.");
  if (teMakkelijk(w)) throw new Error("Dit wachtwoord is te makkelijk te raden. Neem bijvoorbeeld vier losse woorden achter elkaar.");
  return w;
}

/** Nooit meer iets van na dat moment: in de oude opslag schrijft de nieuwe cloud niet, dus alles wat er nog bij komt is van een ander. */
const voorgoed = (s: StoreConfig): StoreConfig => ({ ...s, over: s.over?.map((g, i, l) => (i === l.length - 1 ? { ...g, tot: Number.MAX_SAFE_INTEGER } : g)) });

/**
 * De kluis gaat over op alles wat nieuw is. In `c.stores` staat dan de oude opslag met het gat vanaf het gekozen moment (terugkijken.ts), in `oud` zoals hij
 * was. Het wachtwoord zet startLaunch over de teruggezette database heen.
 */
export async function neem(c: AdminConfig, oud: StoreConfig[], aanbieder: string, wachtwoord: string) {
  const n = concept(c), toen = c.stores;
  if (!n.stores.length) throw new Error("Maak eerst een nieuwe opslag.");
  // Waar je adres geregeld wordt komt uit de instellingen van toen: na de inbraak kan iemand daar iets in veranderd hebben.
  const kopie = (await Promise.all(toen.map((s) => recoverAdminConfig(c.masterKey!, s).catch(() => null)))).find((x) => !!x);
  if (kopie?.dns) c.dns = kopie.dns;
  c.console.vorige = [{ at: Date.now(), masterKey: c.masterKey!, stores: oud }, ...(c.console.vorige ?? [])];
  c.herkomst = [{ masterKey: c.masterKey!, stores: toen.map(voorgoed) }, ...(c.herkomst ?? [])];
  c.vorigeGeheimen = [deriveKey(parseKey(c.masterKey!), "session").toString("hex"), ...(c.vorigeGeheimen ?? [])];
  Object.assign(c, { masterKey: n.masterKey, stores: n.stores, providers: aanbieder in n.providers ? { [aanbieder]: n.providers[aanbieder] } : {} });
  c.console.appPasswordHash = maakSlot(wachtwoord, "scrypt");
  delete c.console.nieuweStart; delete c.console.catalog;
}

/**
 * Hoe je cloud er het laatst bij stond. Ging het na een start met nieuwe sleutels meteen mis, dan staat er in de nieuwe opslag nog niets. Dan telt de stand
 * uit de vorige, zonder de servers van toen: een tweede poging begint gewoon weer bij dezelfde back-up.
 */
export async function laatsteStand(c: AdminConfig): Promise<Manifest | null> {
  const m = await readManifest(c), h = c.herkomst?.[0];
  if (m || !h) return m;
  const v = await readManifest({ ...c, masterKey: h.masterKey, stores: h.stores });
  return v && { ...v, state: "awake", nodes: [], term: Math.max(v.term, c.console.vorige?.[0]?.term ?? 0) };
}

/** De oude cloud gaat op slot als hij terugkomt, of nog draait. Lukt het niet, dan zijn de oude sleutels al ingetrokken en kan hij ook niets meer. */
export async function sluitOude(v: Vorige, node: string) {
  const stores = v.stores.map(makeStore), sleutel = keysFor({ masterKey: v.masterKey }).manifest!;
  return schrijf(stores, sleutel, { nr: await nieuwBegin(stores, sleutel), node });
}

/** Alles staat in de nieuwe opslag, zegt de cloud zelf: dan hoeft een volgende start niet meer in de oude te kijken. */
export function isOver(c: AdminConfig, live: { vorige?: unknown } | null | undefined) {
  if (!c.herkomst || !live || live.vorige !== null) return false;
  delete c.herkomst; return true;
}
