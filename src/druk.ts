/**
 * De verdeler van zware acties: importeren, foto's en documenten verwerken, mail kopiëren, back-ups. Eén zo'n actie mag nooit je hele cloud
 * stilzetten. Dit zorgt daarvoor:
 *  1. Om de beurt. `zwaar(naam, fn)` laat er op een kleine server één tegelijk door, op een grotere twee. Lange acties roepen bij elk
 *     stukje werk `adem()` aan: dan komt een ander aan de beurt, en gaan verzoeken van mensen voor.
 *  2. Wachten als het krap is. Raakt het geheugen op of reageert de server traag, dan wacht `adem()` tot het weer kan.
 *  3. Hulpprogramma's (`hulp`) krijgen lage voorrang en worden als eerste gestopt als het geheugen echt opraakt, niet de cloud zelf.
 *  4. De rem. Stopt de cloud onverwacht, dan wacht wat er toen bezig was steeds langer (`REM_MS`) voordat het weer mag. Dat staat in de
 *     instellingen, dus het geldt ook op de server die het overneemt. De eigenaar krijgt bericht.
 *  5. Inhouden. Staan er veel nieuwe bestanden nog maar op één server, dan wacht `adem()` tot ze ook ergens anders staan (cluster/bestandeerst.ts).
 *  6. De eigenaar kan een taak zelf stilzetten, of juist meteen laten gaan (scherm Op de achtergrond, src/achtergrond.ts).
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
import { sindsVorige, waardoor } from "./stilstand.js";
import { letOpStilstand } from "./stilstandplek.js";

const SEC = 1000, MIN = 60 * SEC, UUR = 60 * MIN;

/** Elke zware taak, met de titel van het bericht als hij pauzeert. `kort`: nooit langer dan een half uur wachten, want er kan nieuwe mail in zitten. */
export const TAKEN = {
  import: { titel: "Het importeren van je gegevens wacht even" },
  mailkopie: { titel: "Het kopiëren van je mail wacht even", kort: true },
  gmail: { titel: "Het ophalen van je Gmail wacht even", kort: true },
  bedrijfover: { titel: "Het overzetten van je bedrijf wacht even", kort: true },
  bijhouden: { titel: "Het bijhouden van je agenda's, contacten en taken wacht even", kort: true },
  gdrive: { titel: "Het bijhouden van Google Drive, OneDrive of andere opslag wacht even" },
  fototekst: { titel: "Tekst zoeken in foto's wacht even" },
  scans: { titel: "Het lezen van je scans wacht even" },
  documenten: { titel: "Het doorzoekbaar maken van documenten wacht even" },
  gezichten: { titel: "Gezichten herkennen in foto's wacht even" },
  fotoinhoud: { titel: "Het bekijken van je foto's wacht even" },
  kleinefotos: { titel: "Het maken van kleine foto's wacht even" },
  fototijd: { titel: "Het nakijken van de tijd van je foto's wacht even" },
  notities: { titel: "Het doorzoekbaar maken van notities wacht even" },
  uitschrijven: { titel: "Het uitschrijven van opnames wacht even" },
  webtaken: { titel: "Je taken op websites wachten even", kort: true },
  virusscan: { titel: "Het nakijken op virussen wacht even", kort: true },
  inpakken: { titel: "Het opruimen van je opslag wacht even" },
  backup: { titel: "Het maken van een volledige back-up wacht even" },
  backuptest: { titel: "Het testen van je back-up wacht even" },
  programma: { titel: "Het bewaren van het programma in je opslag wacht even" },
} satisfies Record<string, { titel: string; kort?: boolean }>;
export type Taak = keyof typeof TAKEN;
/** Zetten er nieuwe bestanden bij, dus houden in tot die op een tweede plek staan. */
const ZET_BIJ = new Set<Taak>(["import", "mailkopie", "gmail", "bedrijfover", "gdrive", "kleinefotos"]);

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

/** `stil`: door de eigenaar stilgezet terwijl hij liep; hij houdt dan geen plek bezet en telt niet als bezig. */
interface Beurt { taak: Taak; binnen: boolean; sinds: number; toch: number; stil?: boolean; /** Houdt in sinds, tot nieuwe bestanden een tweede plek hebben. */ houdtIn?: number }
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
  if (pauze(taak) || geremd(taak) || geenPlek(taak)) return undefined;
  const beurt: Beurt = { taak, binnen: false, sinds: 0, toch: 0 };
  await erin(beurt);
  const van = Date.now(); let fout = false;
  bezig.set(beurt, van);
  try {
    // Stilgezet terwijl hij in de rij stond: dan niet meer beginnen.
    return await context.run(beurt, async () => { if (pauze(taak)) return undefined; await adem(); return fn(); });
  } catch (e) { fout = true; throw e; } finally { bezig.delete(beurt); eruit(beurt); onthoud(taak, van, fout); }
}

/** Voor een vaste ronde: is deze taak al bezig of wacht hij nog, dan slaan we deze keer over. */
export function zwaarRonde<T>(taak: Taak, fn: () => Promise<T>): Promise<T | undefined> {
  if (rij.some((r) => r.beurt.taak === taak) || [...bezig.keys()].some((b) => b.taak === taak)) return Promise.resolve(undefined);
  if (!magNu(taak)) return Promise.resolve(undefined);
  return zwaar(taak, fn);
}

/** Werk dat niet mag wachten (het hoort bij de vaste lus van de cloud), maar wel meetelt voor de rem. */
export async function volg<T>(taak: Taak, fn: () => Promise<T>): Promise<T> {
  const beurt: Beurt = { taak, binnen: false, sinds: 0, toch: 0 };
  const van = Date.now(); let fout = false;
  bezig.set(beurt, van);
  try { return await fn(); } catch (e) { fout = true; throw e; } finally { bezig.delete(beurt); onthoud(taak, van, fout); }
}

const even = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Even ruimte geven, tussen twee stukjes werk. Bijna altijd meteen klaar. Is de server vol of traag, dan wacht dit; wacht er een andere
 * taak, dan is die eerst. Buiten `zwaar` (de opdrachtregel, een test) wacht het hooguit een halve minuut. Zet de eigenaar de taak stil, dan
 * wacht dit tot hij weer mag; `stop` zegt dat het werk intussen niet meer hoeft.
 */
export async function adem(stop?: () => boolean): Promise<void> {
  // Verzoeken van mensen en berichten van de andere servers gaan altijd voor.
  await new Promise<void>((r) => setImmediate(r));
  const beurt = context.getStore(), start = Date.now(), hooguit = beurt ? MAX_WACHT_MS : 30 * SEC;
  if (beurt && !beurt.stil && !kort(beurt.taak) && pauze(beurt.taak)) return staStil(beurt, stop);
  if (beurt?.binnen && rij.length && start - beurt.sinds > BEURT_MS) { eruit(beurt); await erin(beurt); }
  if (Date.now() < rustTot) await even(Math.min(rustTot - Date.now(), hooguit));
  const achter = () => (!beurt || ZET_BIJ.has(beurt.taak)) && runtime.achterstand() > 0, wacht = () => krap() || achter();
  if (!wacht()) { if (beurt) beurt.toch = 0; return; }
  // Al lang krap: dan af en toe toch één stukje, anders komt het werk nooit af.
  const tot = beurt?.toch ? Date.now() + MIN : start + hooguit;
  if (beurt && achter()) beurt.houdtIn ??= Date.now();
  const had = beurt?.binnen;
  while (wacht() && Date.now() < tot && !stop?.()) {
    if (beurt && rij.length && !krap()) eruit(beurt); // een ander heeft hier geen last van
    await even(krap() ? SEC : 100);
  }
  if (beurt && had && !beurt.binnen) await erin(beurt);
  if (beurt) { beurt.toch = wacht() ? Date.now() : 0; if (!beurt.toch) beurt.houdtIn = undefined; }
}

// ───────── Stilzetten en meteen laten gaan, door de eigenaar ─────────

/** `tot`: 0 is tot hij het weer aanzet. */
export interface Pauze { van: number; tot: number }
const PAUZE = "druk_pauze";
const pauzes = () => lees<Partial<Record<Taak, Pauze>>>(getSetting(PAUZE), {});
/** Heeft de eigenaar deze taak stilgezet? */
export function pauze(taak: Taak, nu = Date.now()): Pauze | null {
  const p = pauzes()[taak];
  return p && (!p.tot || p.tot > nu) ? p : null;
}
/** Back-ups gaan altijd door: zonder back-up ben je bij pech je gegevens kwijt. */
export const magStil = (taak: Taak) => taak !== "backup";
export function zetStil(taken: Taak[], tot: number, nu = Date.now()) {
  const stand = pauzes();
  for (const t of taken) if (magStil(t)) { stand[t] = { van: nu, tot }; voorrang.delete(t); }
  setSetting(PAUZE, JSON.stringify(stand));
}
export function gaVerder(taken: Taak[]) {
  const stand = pauzes(), was = Object.keys(stand).length;
  for (const t of taken) delete stand[t];
  if (Object.keys(stand).length !== was) setSetting(PAUZE, JSON.stringify(stand));
}
/** Zolang wacht een taak niet op de nacht nadat de eigenaar "Nu doen" koos. */
const VOORRANG_MS = UUR;
const voorrang = new Map<Taak, number>();
const magNu = (taak: Taak) => (voorrang.get(taak) ?? 0) > Date.now() || drukBron.magNu(taak);
/** Niet meer wachten: niet op de eigenaar, niet op de nacht en niet op de rem. Stopt de cloud weer, dan remt hij wel een stap langer. */
export function doeNu(taak: Taak) {
  gaVerder([taak]); voorrang.set(taak, Date.now() + VOORRANG_MS);
  const stand = remmen(), r = stand[taak];
  if (r && r.tot > Date.now()) { r.tot = 0; setSetting(REM, JSON.stringify(stand)); }
}

/** Mail haalt korte rondes op en stopt zelf aan het eind daarvan: een open verbinding met een ander postvak laten we niet wachten. */
const kort = (taak: Taak) => "kort" in TAKEN[taak];
async function staStil(beurt: Beurt, stop?: () => boolean) {
  const had = beurt.binnen;
  eruit(beurt); beurt.stil = true;
  // Neemt een andere server het over, dan houdt het werk hier vanzelf op.
  try { while (pauze(beurt.taak) && runtime.isLeader() && !stop?.()) await even(SEC); } finally { beurt.stil = false; }
  if (had) await erin(beurt);
}

/** Wanneer elke taak voor het laatst echt iets deed, sinds deze server startte. Een ronde zonder werk is binnen een tel klaar en telt niet. */
const laatst = new Map<Taak, { tot: number; duur: number; fout: boolean }>();
function onthoud(taak: Taak, van: number, fout: boolean) {
  const tot = Date.now();
  if (fout || tot - van >= SEC) laatst.set(taak, { tot, duur: tot - van, fout });
}

/** Voor het scherm: hoe het met deze taak staat. */
export function taakStand(taak: Taak) {
  const lopend = [...bezig].filter(([b]) => b.taak === taak && !b.stil).map(([, sinds]) => sinds);
  // Bij een import is even inhouden gewoon; pas als het duurt is het iets om te laten zien.
  const houdtIn = [...bezig.keys()].some((b) => b.taak === taak && b.houdtIn && Date.now() - b.houdtIn > 5 * SEC);
  return { houdtIn, bezig: lopend.length ? Math.min(...lopend) : null, inRij: rij.some((r) => r.beurt.taak === taak), pauze: pauze(taak), rem: geremd(taak), nacht: !magNu(taak), vol: geenPlek(taak), laatst: laatst.get(taak) ?? null };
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
  const lang = (ms: number) => [...new Set([...bezig].filter(([b, sinds]) => !b.stil && nu - sinds >= ms).map(([b]) => b.taak))].sort();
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
  const plek = letOpStilstand((pad) => console.warn(`druk: tijdens die stilstand was de cloud bezig met: ${pad}`));
  const timer = setInterval(() => {
    plek.tik();
    // Kwam deze tik te laat, dan stond alles zolang stil. Zwaar werk rust dan even uit, zodat de server weer bij komt.
    const nu = performance.now(), stil = nu - vorige - 500, hier = sindsVorige(); vorige = nu;
    if (stil > 700 && bezig.size) rustTot = Date.now() + meter.rust(stil);
    // Ook als er niets zwaars liep: dan ligt het aan iets anders, en dat willen we juist weten.
    if (stil > 3 * SEC) {
      const taken = [...new Set([...bezig.keys()].map((b) => b.taak))].join(", ");
      console.warn(`druk: de cloud stond ${Math.round(stil / SEC)} seconden stil${taken && ` tijdens ${taken}`}. ${waardoor(hier)}`);
    }
    try { drukRonde(); } catch (e) { console.error("druk:", (e as Error).message); }
  }, 500);
  timer.unref();
  // Netjes gestopt (bijwerken, herstarten): dan was er niets mis met wat er liep.
  const netjes = (code: number) => { if (code === 0 || code === 75) fs.rmSync(spoor(), { force: true }); };
  process.on("exit", netjes);
  return () => { clearInterval(timer); plek.stop(); process.off("exit", netjes); fs.rmSync(spoor(), { force: true }); };
}

/** Voor Gezondheid: alleen als er iets wacht. */
export function drukControle(nu = Date.now()): Check | null {
  const stil = (Object.keys(remmen()) as Taak[]).filter((t) => t in TAKEN && geremd(t, nu)), check = { id: "load.heavy", group: "Servers", title: "Zware acties", status: "warn" } as const;
  if (stil.length) return { ...check, detail: "Je cloud stopte onverwacht tijdens een zware actie. Die wacht nu even en gaat daarna vanzelf verder." };
  if (schijfVol(config.dataDir)) return { ...check, detail: "Wachten tot er weer genoeg ruimte op de schijf vrij is" };
  if (krap()) return { ...check, detail: "Wachten tot er weer genoeg werkgeheugen vrij is" };
  // Bewust stilgezet is geen probleem, vergeten wel.
  const vergeten = (Object.keys(TAKEN) as Taak[]).some((t) => { const p = pauze(t, nu); return p && nu - p.van > 3 * 24 * UUR; });
  return vergeten ? { ...check, detail: "Je hebt werk al meer dan drie dagen stilgezet. Laat het verdergaan bij Op de achtergrond." } : null;
}
