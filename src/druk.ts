/**
 * De verdeler van zware acties: importeren, foto's en documenten verwerken, mail kopiëren, back-ups. Eén zo'n actie mag nooit je hele cloud
 * stilzetten. Vier dingen zorgen daarvoor:
 *  1. Om de beurt. `zwaar(naam, fn)` laat er op een kleine server één tegelijk door, op een grotere twee. Lange acties roepen bij elk
 *     stukje werk `adem()` aan: dan komt een ander aan de beurt, en gaan verzoeken van mensen voor.
 *  2. Wachten als het krap is. Raakt het geheugen op of reageert de server traag, dan wacht `adem()` tot het weer kan.
 *  3. Hulpprogramma's (`hulp`) krijgen lage voorrang en worden als eerste gestopt als het geheugen echt opraakt, niet de cloud zelf.
 *  4. De rem. Stopt de cloud onverwacht, dan wacht wat er toen bezig was steeds langer (`REM_MS`) voordat het weer mag. Dat staat in de
 *     instellingen, dus het geldt ook op de server die het overneemt. De eigenaar krijgt bericht.
 *
 * Nieuwe zware achtergrondtaak? Zet hem in `TAKEN`, start hem met `zwaarRonde(naam, fn)` en roep `adem()` aan in de lus.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { geheugen } from "./assistent/modellen.js";
import { runtime } from "./cluster/runtime.js";
import { config } from "./config.js";
import { getSetting, setSetting } from "./db.js";
import type { Check } from "./health.js";
import { hulpjes, inGebruik } from "./hulp.js";
import { schijfVol } from "./schijfruimte.js";

const SEC = 1000, MIN = 60 * SEC, UUR = 60 * MIN;

/** Elke zware taak, met de titel van het bericht als hij pauzeert. `kort`: nooit langer dan een half uur wachten, want er kan nieuwe mail in zitten. */
export const TAKEN = {
  import: { titel: "Het importeren van je gegevens wacht even" },
  mailkopie: { titel: "Het kopiëren van je mail wacht even", kort: true },
  gmail: { titel: "Het ophalen van je Gmail wacht even", kort: true },
  gdrive: { titel: "Het bijhouden van Google Drive of OneDrive wacht even" },
  fototekst: { titel: "Tekst zoeken in foto's wacht even" },
  scans: { titel: "Het lezen van je scans wacht even" },
  documenten: { titel: "Het doorzoekbaar maken van documenten wacht even" },
  gezichten: { titel: "Gezichten herkennen in foto's wacht even" },
  fotoinhoud: { titel: "Het bekijken van je foto's wacht even" },
  kleinefotos: { titel: "Het maken van kleine foto's wacht even" },
  notities: { titel: "Het doorzoekbaar maken van notities wacht even" },
  uitschrijven: { titel: "Het uitschrijven van opnames wacht even" },
  inpakken: { titel: "Het opruimen van je opslag wacht even" },
  backup: { titel: "Het maken van een volledige back-up wacht even" },
} satisfies Record<string, { titel: string; kort?: boolean }>;
export type Taak = keyof typeof TAKEN;

/** Zo lang wacht een taak na de eerste, tweede, derde … keer binnen een etmaal. */
export const REM_MS = [5 * MIN, 30 * MIN, 2 * UUR, 6 * UUR];
const REM_TEKST = [
  "Je cloud stopte onverwacht terwijl dit bezig was. Het gaat over vijf minuten vanzelf verder. De rest van je cloud werkt gewoon.",
  "Je cloud stopte weer onverwacht terwijl dit bezig was. Het gaat over een half uur vanzelf verder. De rest van je cloud werkt gewoon.",
  "Je cloud stopte weer onverwacht terwijl dit bezig was. Het gaat over twee uur vanzelf verder. De rest van je cloud werkt gewoon.",
  "Je cloud stopte weer onverwacht terwijl dit bezig was. Het gaat over zes uur vanzelf verder. De rest van je cloud werkt gewoon.",
];
/** Zo lang mag een taak door als een ander wacht, en zo lang wacht hij hooguit op ruimte voordat hij toch één stukje doet. */
const BEURT_MS = 5 * SEC, MAX_WACHT_MS = 15 * MIN;

/** Bericht aan de eigenaar. Gezet door drukmelding.ts: de meldingen gebruiken bijna alles, en bijna alles gebruikt dit bestand. */
export const drukBron = { meld: (_b: { titel: string; tekst: string; sleutel: string }, _nu: number): void => {},
  /** Mag deze taak op dit moment van de dag? Gezet door druktijd.ts. */
  magNu: (_taak: Taak): boolean => true };

// ───────── Hoe staat de server ervoor? ─────────

export interface Ruimte { vrij: number; totaal: number }
/** Te vervangen in tests. */
export const meter = {
  /** Vrij en totaal geheugen in MB. */
  geheugen: (): Ruimte => geheugen(),
  /** Zo lang rust zwaar werk uit nadat alles `stil` ms stilstond. */
  rust: (stil: number) => Math.min(MIN, stil * (stil > 3 * SEC ? 5 : 2)),
};
/** Onder deze grens (MB) begint er geen nieuw stukje zwaar werk; onder de helft ervan stopt het zwaarste hulpprogramma. */
export const grens = (totaal: number) => Math.min(400, Math.max(120, Math.round(totaal * 0.1)));

let gemeten = 0, krapSinds = 0, rustTot = 0;
/** Te weinig geheugen? Eenmaal krap, dan pas weer goed als er ruim genoeg is, anders gaat het steeds aan en uit. */
function krap(nu = Date.now()): boolean {
  if (nu - gemeten >= SEC) {
    gemeten = nu;
    const { vrij, totaal } = meter.geheugen(), g = grens(totaal);
    if (vrij < (krapSinds ? g * 1.25 : g)) krapSinds ||= nu; else krapSinds = 0;
  }
  return krapSinds > 0;
}

// ───────── Om de beurt ─────────

interface Beurt { taak: Taak; binnen: boolean; sinds: number; toch: number }
const context = new AsyncLocalStorage<Beurt>();
/** Wie er bezig is en sinds wanneer. Ook werk dat alleen gevolgd wordt (`volg`) staat erin. */
const bezig = new Map<Beurt, number>();
const rij: { beurt: Beurt; door: () => void }[] = [];
let binnen = 0;
const plaatsen = () => (os.totalmem() > 5 * 1024 ** 3 && os.availableParallelism() > 2 ? 2 : 1);

async function erin(beurt: Beurt) {
  if (binnen >= plaatsen() || rij.length) await new Promise<void>((door) => rij.push({ beurt, door }));
  else binnen++;
  beurt.binnen = true; beurt.sinds = Date.now();
}
function eruit(beurt: Beurt) {
  if (!beurt.binnen) return;
  beurt.binnen = false;
  const volgende = rij.shift();
  if (volgende) volgende.door(); else binnen--;
}

/** De schijf is bijna vol: wat er iets bij zet wacht. Opruimen en back-ups gaan door. */
const geenPlek = (taak: Taak) => taak !== "inpakken" && taak !== "backup" && schijfVol(config.dataDir);

/** Zwaar werk, om de beurt. Mag de taak nu niet (de rem, of een volle schijf), dan gebeurt er niets en is de uitkomst undefined. */
export async function zwaar<T>(taak: Taak, fn: () => Promise<T>): Promise<T | undefined> {
  if (context.getStore()) return fn(); // hoort bij werk dat al aan de beurt is
  if (geremd(taak) || geenPlek(taak)) return undefined;
  const beurt: Beurt = { taak, binnen: false, sinds: 0, toch: 0 };
  await erin(beurt);
  bezig.set(beurt, Date.now());
  try {
    return await context.run(beurt, async () => { await adem(); return fn(); });
  } finally { bezig.delete(beurt); eruit(beurt); }
}

/** Voor een vaste ronde: is deze taak al bezig of wacht hij nog, dan slaan we deze keer over. */
export function zwaarRonde<T>(taak: Taak, fn: () => Promise<T>): Promise<T | undefined> {
  if (rij.some((r) => r.beurt.taak === taak) || [...bezig.keys()].some((b) => b.taak === taak)) return Promise.resolve(undefined);
  if (!drukBron.magNu(taak)) return Promise.resolve(undefined);
  return zwaar(taak, fn);
}

/** Werk dat niet mag wachten (het hoort bij de vaste lus van de cloud), maar wel meetelt voor de rem. */
export async function volg<T>(taak: Taak, fn: () => Promise<T>): Promise<T> {
  const beurt: Beurt = { taak, binnen: false, sinds: 0, toch: 0 };
  bezig.set(beurt, Date.now());
  try { return await fn(); } finally { bezig.delete(beurt); }
}

const even = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Even ruimte geven, tussen twee stukjes werk. Bijna altijd meteen klaar. Is de server vol of traag, dan wacht dit; wacht er een andere
 * taak, dan is die eerst. Buiten `zwaar` (de opdrachtregel, een test) wacht het hooguit een halve minuut.
 */
export async function adem(): Promise<void> {
  // Verzoeken van mensen en berichten van de andere servers gaan altijd voor.
  await new Promise<void>((r) => setImmediate(r));
  const beurt = context.getStore(), start = Date.now(), hooguit = beurt ? MAX_WACHT_MS : 30 * SEC;
  if (beurt?.binnen && rij.length && start - beurt.sinds > BEURT_MS) { eruit(beurt); await erin(beurt); }
  if (Date.now() < rustTot) await even(Math.min(rustTot - Date.now(), hooguit));
  if (!krap()) { if (beurt) beurt.toch = 0; return; }
  // Al lang krap: dan af en toe toch één stukje, anders komt het werk nooit af.
  const tot = beurt?.toch ? Date.now() + MIN : start + hooguit;
  while (krap() && Date.now() < tot) await even(SEC);
  if (beurt) beurt.toch = krap() ? Date.now() : 0;
}

// ───────── Hulpprogramma's ─────────

/** Is het geheugen bijna op, dan stopt het zwaarste hulpprogramma. Geeft de naam, of null als dat niet nodig was. */
export function ruimGeheugen({ vrij, totaal } = meter.geheugen()): string | null {
  if (!hulpjes.size || vrij >= grens(totaal) / 2) return null;
  const [p, naam] = [...hulpjes].sort((a, b) => inGebruik(b[0].pid!) - inGebruik(a[0].pid!))[0];
  console.warn(`druk: nog ${vrij} MB geheugen vrij; ${naam} wordt gestopt`);
  hulpjes.delete(p); p.kill("SIGKILL");
  return naam;
}

// ───────── De rem na een onverwachte stop ─────────

interface Rem { n: number; tot: number; laatst: number }
const lees = <T>(tekst: string | undefined, leeg: T): T => { try { return (JSON.parse(tekst ?? "null") as T) ?? leeg; } catch { return leeg; } };
const REM = "druk_rem", BEZIG = "druk_bezig";
export const remmen = () => lees<Partial<Record<Taak, Rem>>>(getSetting(REM), {});
/** Tot wanneer deze taak moet wachten, of null. */
export function geremd(taak: Taak, nu = Date.now()): number | null {
  const tot = remmen()[taak]?.tot ?? 0;
  return tot > nu ? tot : null;
}

/** Deze taken waren bezig toen de cloud onverwacht stopte (of toen de andere server het moest overnemen). */
export function onverwachtGestopt(taken: string[], nu = Date.now()) {
  const stand = remmen(), nieuw: { taak: Taak; stap: number }[] = [];
  for (const taak of new Set(taken)) {
    if (!(taak in TAKEN)) continue;
    const t = taak as Taak, was = stand[t];
    // Net al geteld: de server die het overnam en de server die terugkwam zagen dezelfde stop.
    if (was && nu - was.laatst < MIN) continue;
    const n = was && nu - was.laatst < 24 * UUR ? was.n + 1 : 1, stap = Math.min(n, "kort" in TAKEN[t] ? 2 : REM_MS.length) - 1;
    stand[t] = { n, tot: nu + REM_MS[stap], laatst: nu };
    nieuw.push({ taak: t, stap });
  }
  if (!nieuw.length) return;
  setSetting(REM, JSON.stringify(stand));
  for (const { taak, stap } of nieuw) {
    console.warn(`druk: de cloud stopte onverwacht tijdens '${taak}'; die wacht ${REM_MS[stap] / MIN} minuten`);
    drukBron.meld({ titel: TAKEN[taak].titel, tekst: REM_TEKST[stap], sleutel: `zwaar:${taak}:${nu}` }, nu);
  }
}

/** Eigen bestand van deze server: wat er bezig is. Bestaat het nog bij het opstarten, dan stopte de vorige keer niet netjes. */
const spoor = () => path.join(config.dataDir, "druk-bezig.json");
let verdacht: string[] = [], gestart = Date.now(), opgeschreven = "[]", gedeeld = "", gedeeldOp = 0, leidde = false;

export function drukRonde(nu = Date.now()) {
  ruimGeheugen();
  const lang = (ms: number) => [...new Set([...bezig].filter(([, sinds]) => nu - sinds >= ms).map(([b]) => b.taak))].sort();
  const hier = JSON.stringify(lang(SEC));
  if (hier !== opgeschreven) { opgeschreven = hier; try { fs.writeFileSync(spoor(), hier); } catch { /* schijf vol: dan zonder */ } }
  const leidt = runtime.isLeader();
  if (leidt && !leidde && runtime.overgenomen()) onverwachtGestopt(lees<string[]>(getSetting(BEZIG), []), nu);
  // Wie na het opstarten niet meteen weer de leiding krijgt, laat het aan de server die het overnam.
  if (verdacht.length && nu - gestart > 10 * MIN) verdacht = [];
  if (leidt && verdacht.length) { onverwachtGestopt(verdacht, nu); verdacht = []; }
  leidde = leidt;
  if (!leidt || !runtime.enabled) return;
  // Voor de andere server; alleen wat echt lang duurt. Iets erbij schrijven we meteen: valt deze server zo om, dan moet de ander dat weten.
  // Iets eraf mag wachten, zodat dit niet steeds geschreven wordt.
  const nuBezig = lang(5 * SEC), daar = JSON.stringify(nuBezig), stond = gedeeld || (getSetting(BEZIG) ?? "[]");
  if (daar === stond || (nu - gedeeldOp < 15 * SEC && nuBezig.every((t) => lees<string[]>(stond, []).includes(t)))) return;
  setSetting(BEZIG, daar);
  gedeeld = daar; gedeeldOp = nu;
}

/** Aanzetten in server.ts. */
export function startDruk(): () => void {
  verdacht = lees<string[]>((() => { try { return fs.readFileSync(spoor(), "utf8"); } catch { return undefined; } })(), []);
  gestart = Date.now(); opgeschreven = JSON.stringify(verdacht);
  let vorige = performance.now();
  const timer = setInterval(() => {
    // Kwam deze tik te laat, dan stond alles zolang stil. Zwaar werk rust dan even uit, zodat de server weer bij komt.
    const nu = performance.now(), stil = nu - vorige - 500; vorige = nu;
    if (stil > 700 && bezig.size) {
      rustTot = Date.now() + meter.rust(stil);
      if (stil > 3 * SEC) console.warn(`druk: de cloud stond ${Math.round(stil / SEC)} seconden stil tijdens ${[...new Set([...bezig.keys()].map((b) => b.taak))].join(", ")}`);
    }
    try { drukRonde(); } catch (e) { console.error("druk:", (e as Error).message); }
  }, 500);
  timer.unref();
  // Netjes gestopt (bijwerken, herstarten): dan was er niets mis met wat er liep.
  const netjes = (code: number) => { if (code === 0 || code === 75) fs.rmSync(spoor(), { force: true }); };
  process.on("exit", netjes);
  return () => { clearInterval(timer); process.off("exit", netjes); fs.rmSync(spoor(), { force: true }); };
}

/** Voor Gezondheid: alleen als er iets wacht. */
export function drukControle(nu = Date.now()): Check | null {
  const stil = (Object.keys(remmen()) as Taak[]).filter((t) => t in TAKEN && geremd(t, nu)), check = { id: "load.heavy", group: "Servers", title: "Zware acties", status: "warn" } as const;
  if (stil.length) return { ...check, detail: "Je cloud stopte onverwacht tijdens een zware actie. Die wacht nu even en gaat daarna vanzelf verder." };
  if (schijfVol(config.dataDir)) return { ...check, detail: "Wachten tot er weer genoeg ruimte op de schijf vrij is" };
  return krap() ? { ...check, detail: "Wachten tot er weer genoeg werkgeheugen vrij is" } : null;
}
