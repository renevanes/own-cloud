/**
 * De herstelsleutel op je blad, en wat je servers daar niet van weten.
 *
 * Vroeger was de herstelsleutel de hoofdsleutel van je cloud. Die staat ook op je servers, omdat zij de back-ups maken. Voor je instellingen is dat
 * goed genoeg, voor sterke sleutels niet: wie op een server binnenkomt zou dan ook bij je account bij een aanbieder kunnen. Daarom staat er nu een
 * eigen sleutel op het blad (`console.herstel`), die alleen in je kluis zit. Bij een nieuwe cloud volgt de hoofdsleutel daaruit; andersom kan niet.
 * Een cloud van vroeger houdt zijn hoofdsleutel, en krijgt bij een nieuw blad zo'n eigen sleutel ernaast.
 *
 * Met die sleutel gaat ook de hele kluis op slot in elke opslagplaats (`kluis.enc`): zo is met alleen het blad op een nieuwe telefoon alles terug.
 */
import crypto from "node:crypto";
import { findAdminConfig, recoverAdminConfig } from "../cluster/admin.js";
import { deriveKey, openJson, parseKey, randomKeyHex, sealJson } from "../cluster/crypto.js";
import { makeStore, type StoreConfig } from "../cluster/stores.js";
import { neemKopie } from "./gelijk.js";
import type { AdminConfig } from "./vault.js";

export interface Herstel {
  /** Wat er op het blad staat: 64 tekens. */
  sleutel: string; at: number;
  /** Het laatst gemaakte blad: welke sleutel en welke opslag erop staan (een vingerafdruk ervan). */
  blad?: { at: number; sleutel: string; opslag: string[] };
}
export const KLUIS = "kluis.enc";

/** De sleutel die iemand opschrijft. */
export const opPapier = (c: AdminConfig) => c.console?.herstel?.sleutel ?? c.masterKey!;
/** De hoofdsleutel van een cloud die met zo'n sleutel begon. */
export const hoofdUit = (sleutel: string) => deriveKey(parseKey(sleutel), "hoofdsleutel").toString("hex");
/** Voor een nieuwe kluis. */
export function nieuweSleutels(nu = Date.now()): { masterKey: string; herstel: Herstel } {
  const sleutel = randomKeyHex();
  return { masterKey: hoofdUit(sleutel), herstel: { sleutel, at: nu } };
}

// ───────── Een nieuw blad ─────────

/** Klaargezet, maar nog niet in gebruik: pas als iemand laat zien dat hij hem heeft, gaat de kluis ermee op slot. Zo sluit een half afgemaakt blad je nooit buiten. */
export interface Klaargezet { herstel: Herstel; /** Welke groep (1–8) we straks vragen. */ vraag: number }
export function zetKlaar(c: AdminConfig, nu = Date.now()): Klaargezet {
  // Wie halverwege terugging heeft misschien al afgedrukt: dan dezelfde nog een keer.
  return c.console.herstelNieuw ??= { herstel: { sleutel: randomKeyHex(), at: nu }, vraag: crypto.randomInt(1, 9) };
}
/** Dezelfde kluis, zoals hij wordt met het klaargezette blad. */
export const metNieuw = (c: AdminConfig): AdminConfig => ({ ...c, console: { ...c.console, herstel: c.console.herstelNieuw!.herstel } });
/** Vanaf nu geldt het nieuwe blad. Het oude opent daarna alleen nog je back-ups, niet meer de kluis. */
export function neemNieuw(c: AdminConfig) {
  c.console.herstel = c.console.herstelNieuw!.herstel;
  c.console.keyConfirmed = true;
  delete c.console.herstelNieuw; delete c.console.bladElders; delete c.console.keyAsk; delete c.console.keyCheckLater;
}

// ───────── De kopie op slot ─────────

const slot = (sleutel: string) => deriveKey(parseKey(sleutel), "kluis");
interface Inhoud { v: 1; at: number; config: AdminConfig }
/** De hele kluis, zoals hij in de opslag komt. null: een kluis van vroeger, zonder eigen sleutel. */
export const kluisKopie = (c: AdminConfig, nu = Date.now()) => (c.console.herstel ? sealJson(slot(c.console.herstel.sleutel), { v: 1, at: nu, config: c } satisfies Inhoud, "kluis") : null);
let rij: Promise<unknown> = Promise.resolve();
/** In elke opslagplaats; geeft terug in hoeveel het lukte. Om de beurt, zodat de nieuwste altijd als laatste aankomt. */
export function bewaarKluis(c: AdminConfig): Promise<number> {
  const b = kluisKopie(c), stores = b ? c.stores.map(makeStore) : [];
  const nu = JSON.stringify(c), zelfde = (daar: Buffer | null) => JSON.stringify(openKluis(daar, c.console.herstel!.sleutel)?.config) === nu;
  const klaar = rij.then(async () => (await Promise.all(stores.map(async (s) => {
    if (await s.getBuffer(KLUIS).then(zelfde, () => false)) return 1; // staat er al zo
    return s.put(KLUIS, b!).then(() => 1, () => 0);
  }))).reduce<number>((n, x) => n + x, 0));
  rij = klaar.catch(() => {});
  return klaar;
}
/** null: er staat er geen, of hij is met een andere sleutel op slot. */
export function openKluis(b: Buffer | null, sleutel: string): Inhoud | null {
  try { return b ? openJson<Inhoud>(slot(sleutel), b, "kluis") : null; } catch { return null; }
}

/** De instellingen uit een opslagplaats, met wat er op het blad staat: eerst de hele kluis, anders wat ook je servers kunnen openen (blad of cloud van vroeger). */
export async function leesMetBlad(sleutel: string, store: StoreConfig): Promise<AdminConfig> {
  const kluis = openKluis(await makeStore(store).getBuffer(KLUIS), sleutel);
  if (kluis) {
    // De cloud houdt zijn eigen instellingen bij. Veranderde je daar nog iets nadat je de kluis voor het laatst open had, dan komt dat erbij.
    const kopie = await recoverAdminConfig(kluis.config.masterKey!, store).catch(() => null);
    if (kopie) neemKopie(kluis.config, kopie as AdminConfig);
    return kluis.config;
  }
  try { return await recoverAdminConfig(sleutel, store) as AdminConfig; } catch (e) { if (!/past niet/.test((e as Error).message)) throw e; }
  const c = await recoverAdminConfig(hoofdUit(sleutel), store) as AdminConfig;
  return { ...c, console: { ...c.console, herstel: { sleutel, at: 0 } } };
}
/** Hetzelfde, ook als je de naam van de bucket niet meer weet. */
export const zoekMetBlad = async (sleutel: string, store: StoreConfig) => await findAdminConfig(sleutel, store, leesMetBlad) as { config: AdminConfig; store: StoreConfig };

// ───────── Wat er op het blad staat ─────────

const kort = (...delen: (string | undefined)[]) => crypto.createHash("sha256").update(delen.join("\n")).digest("hex").slice(0, 16);
const host = (s: StoreConfig) => { try { return new URL(s.endpoint!).host; } catch { return s.name; } };
/** Een opslag zoals hij op het blad staat: verandert de sleutel of de plek, dan klopt het blad niet meer. */
const afdruk = (s: StoreConfig) => kort(s.endpoint ?? s.dir, s.bucket, s.accessKey, s.secretKey);

/** Hooguit twee, liefst bij twee bedrijven: meer past niet leesbaar op een blad. Een machine thuis niet, die is van buiten niet te bereiken. */
export function opBlad(c: AdminConfig): StoreConfig[] {
  const bk = c.console.alleenDienst ? (c.console as { aanbieder?: { backup?: Partial<StoreConfig> } }).aanbieder?.backup : undefined; // zonder eigen cloud staat de kluis bij de back-ups van de Dienst
  if (bk?.bucket) return [{ name: "dienst-backup", type: "s3", purpose: "backup", endpoint: bk.endpoint, region: bk.region, bucket: bk.bucket, accessKey: bk.accessKey, secretKey: bk.secretKey }];
  const uit: StoreConfig[] = [], over = c.stores.filter((s) => !s.eigen);
  for (const s of over) if (uit.length < 2 && !uit.some((x) => bedrijf(x) === bedrijf(s))) uit.push(s);
  for (const s of over) if (uit.length < 2 && !uit.includes(s)) uit.push(s);
  return uit;
}
const bedrijf = (s: StoreConfig) => host(s).split(".").slice(-2).join(".");

const KOP = "EIGENCLOUD1.";
type Plek = [endpoint: string, region: string, bucket: string, accessKey: string, secretKey: string, prefix: string, soort: "" | "pad" | "map"];
/** De tekst in de code op het blad: de sleutel en de toegang tot de opslag. */
export const bladCode = (c: AdminConfig) => KOP + JSON.stringify([opPapier(c), ...opBlad(c).map((s): Plek =>
  s.type === "fs" ? ["", "", s.dir ?? "", "", "", "", "map"] : [s.endpoint ?? "", s.region ?? "", s.bucket ?? "", s.accessKey ?? "", s.secretKey ?? "", s.prefix ?? "", s.pathStyle ? "pad" : ""])]);
/** Leest een gescande code. */
export function leesBladCode(tekst: string): { sleutel: string; stores: StoreConfig[] } {
  const nee = () => new Error("Dit is geen code van een herstelblad van Eigen Cloud");
  const t = tekst.trim();
  if (!t.startsWith(KOP)) throw nee();
  let j: unknown;
  try { j = JSON.parse(t.slice(KOP.length)); } catch { throw nee(); }
  if (!Array.isArray(j) || typeof j[0] !== "string" || !/^[0-9a-f]{64}$/.test(j[0])) throw nee();
  const plekken = (j.slice(1) as unknown[]).filter((p): p is Plek => Array.isArray(p) && p.length === 7 && p.every((x) => typeof x === "string"));
  return { sleutel: j[0], stores: plekken.map(([endpoint, region, bucket, accessKey, secretKey, prefix, soort], i): StoreConfig => soort === "map"
    ? { name: `blad-${i}`, type: "fs", purpose: "replica", dir: bucket }
    : { name: `blad-${i}`, type: "s3", purpose: "replica", endpoint, region, bucket, accessKey, secretKey, ...(prefix ? { prefix } : {}), ...(soort === "pad" ? { pathStyle: true } : {}) }) };
}

export const noteerBlad = (c: AdminConfig, nu = Date.now()) => { if (c.console.herstel) c.console.herstel.blad = { at: nu, sleutel: kort(c.console.herstel.sleutel), opslag: opBlad(c).map(afdruk) }; };
/**
 * Klopt het blad dat je het laatst maakte nog? "geen": er is er nog geen. "opslag": van wat erop staat is er een weg of veranderd, of er is inmiddels
 * een tweede plek die er nog niet op staat. "elders": op een ander toestel maakte je een nieuwer blad. "vroeger": een kluis zonder eigen sleutel op het blad. null: het klopt. Bij een pakket van een Dienst
 * zijn de herstelsleutel en je e-mailadres genoeg, dus daar vragen we niet om een nieuw blad.
 */
export function bladOud(c: AdminConfig): "geen" | "opslag" | "vroeger" | "elders" | null {
  const h = c.console.herstel;
  if (c.console.dienst?.orderId) return null;
  if (!h) return "vroeger";
  if (c.console.bladElders && c.console.keyConfirmed) return "elders";
  if (!h.blad || h.blad.sleutel !== kort(h.sleutel)) return "geen";
  const nu = opBlad(c).map(afdruk);
  return h.blad.opslag.every((x) => nu.includes(x)) && h.blad.opslag.length >= nu.length ? null : "opslag";
}

// ───────── Klopt het blad echt? ─────────

export interface BladProef { op: number; stand: "goed" | "let" | "mis"; code: "ok" | "deels" | "opslag" | "ander"; n: { open: number; plekken: number }; /** Van welke cloud het blad is. */ cloud: string }
/**
 * Doet wat een nieuwe telefoon zou doen: met alleen wat er op het blad staat je instellingen uit de opslag halen, en kijken of het die van deze cloud zijn.
 * Ze gaan meteen weer weg, en in de opslag verandert niets. Zonder `stores` (de sleutel is overgetypt) nemen we de opslag die nu op het blad hoort.
 */
export async function proefBlad(c: AdminConfig, sleutel: string, stores?: StoreConfig[], nu = Date.now()): Promise<BladProef> {
  const horen = opBlad(c), op = stores ?? horen, cloud = c.domain ?? "";
  if (sleutel !== opPapier(c)) return { op: nu, stand: "mis", code: "ander", n: { open: 0, plekken: op.length }, cloud };
  const open = (await Promise.all(op.map((s) => leesMetBlad(sleutel, s).then((x) => x.masterKey === c.masterKey, () => false)))).filter(Boolean).length;
  const plekken = Math.max(op.length, horen.length);
  // Iemand heeft het in handen, en er staat precies op wat er nu op hoort.
  if (stores && open === plekken && bladOud(c) && JSON.stringify(stores) === JSON.stringify(leesBladCode(bladCode(c)).stores)) noteerBlad(c, nu);
  return { op: nu, ...(!open ? { stand: "mis", code: "opslag" } : open < plekken ? { stand: "let", code: "deels" } : { stand: "goed", code: "ok" }), n: { open, plekken }, cloud };
}
