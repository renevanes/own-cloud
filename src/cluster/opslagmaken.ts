/**
 * Een nieuwe opslagplaats helemaal klaarzetten bij een aanbieder: maken, instellen, een eigen beperkte sleutel, en proberen of het echt werkt. De
 * sterke sleutel van de eigenaar komt alleen langs als `velden` en gaat nergens anders heen. Dit bestand gebruikt daarom geen bestanden, processen of
 * instellingen van een server: Beheer doet het er ook mee (../console/opslaglaten.ts), en dan gaat de sterke sleutel niet langs je cloud.
 */
import crypto from "node:crypto";
import { sleep } from "./adapters/http.js";
import type { ProviderAdapter, StorageRegion } from "./adapters/types.js";
import { prepareStore, type StepResult } from "./admin.js";
import { klasse } from "./lagen.js";
import { makeStore, S3Store, type StoreConfig } from "./stores.js";

/** Kan deze sleutel lezen, zoeken en toevoegen? Een nieuwe sleutel werkt soms pas na even wachten. */
export async function sleutelWerkt(c: StoreConfig, wachtMs = 5000, keer = 1): Promise<boolean> {
  const s = makeStore(c);
  for (let i = 1; ; i++) {
    try {
      await s.put("test/sleutel", Buffer.from("eigen-cloud"));
      if ((await s.getBuffer("test/sleutel"))?.toString() !== "eigen-cloud") throw new Error("teruglezen gaf iets anders");
      await s.list("db/");
      if (await s.head(`test/${crypto.randomBytes(6).toString("hex")}`)) throw new Error("onverwacht bestand");
      return true;
    } catch { if (i >= keer) return false; await sleep(wachtMs); }
  }
}

/** De locaties waar je cloud zelf opslag kan maken. */
export const maakPlekken = (a: ProviderAdapter): StorageRegion[] => (a.storage?.maken ? a.storage.maken.plekken ?? a.storage.regions.filter((r) => !r.uit) : []);

/** De sleutel die je cloud al heeft voor zijn servers, als die hier ook opslag mee kan maken. Een eigen account voor je servers kan dat niet. */
export function serversleutel(a: ProviderAdapter, providers: Record<string, unknown>): Record<string, string> | undefined {
  const f = providers[a.id] as Record<string, string> | undefined;
  return f && a.storage?.maken?.metServers && !a.servers?.isEigenAccount?.(f) ? f : undefined;
}

/** Werkt goedkoper zetten hier echt? Een klein bestand erin, naar elke soort, en weer weg. */
async function proefSoorten(store: StoreConfig, soorten: string[]) {
  const s = makeStore(store), key = `test/${crypto.randomBytes(6).toString("hex")}`;
  try { await s.put(key, crypto.randomBytes(200_000)); for (const klasse of soorten) await s.zetKlasse!(key, klasse); } finally { await s.delete(key).catch(() => {}); }
}

export interface Wens { doel: "backup" | "replica"; plek: string; /** Naam in de lijst met opslag van je cloud. */ naam: string; bucket: string; /** Goedkopere soorten die het hier moeten doen. */ soorten: string[] }

/**
 * Wat er op deze plek moet komen. De namen hangen alleen van de cloud en de plek af: of je cloud het maakt of Beheer, en of je er al eens eerder was,
 * er wordt altijd gebruikt wat er nog staat.
 */
export function wensVoor(masterKey: string, a: ProviderAdapter, plekId: string, werk: boolean): { wens: Wens; plek: StorageRegion } {
  const plek = maakPlekken(a).find((r) => r.id === plekId);
  if (!plek) throw new Error("Kies eerst een locatie.");
  const naam = `${a.id}-${plek.id}${werk ? "" : "-backup"}`, soort = (w: "zuinig" | "archief") => klasse({ name: naam, purpose: "replica", region: plek.id, endpoint: plek.endpoint }, w)?.naam;
  const bucket = `eigen-cloud-${werk ? "werk" : "kopie"}-${crypto.createHmac("sha256", masterKey).update(`opslag:${naam}`).digest("hex").slice(0, 12)}`;
  return { plek, wens: { doel: werk ? "replica" : "backup", plek: plek.id, naam, bucket, soorten: werk ? [soort("zuinig"), soort("archief")].filter((x): x is string => !!x) : [] } };
}

/** Geeft de opslag met zijn beperkte sleutel, klaar om te koppelen. `beschermd`: een back-up is er tegen wissen vergrendeld. */
export async function maakOpslag(a: ProviderAdapter, velden: Record<string, string>, w: Wens, o: { wachtMs?: number; maxMs?: number } = {}): Promise<{ store: StoreConfig; beschermd: boolean }> {
  const maken = a.storage?.maken, plek = maakPlekken(a).find((r) => r.id === w.plek), wachtMs = o.wachtMs ?? 5000;
  if (!maken || !plek) throw new Error("Bij deze aanbieder kan je cloud geen opslag maken.");
  const n = await maken.maak(velden, { doel: w.doel, plek, bucket: w.bucket, naam: w.bucket, wachtMs });
  const store: StoreConfig = { name: w.naam, type: "s3", purpose: w.doel, country: plek.country, endpoint: n.endpoint, region: n.region, bucket: w.bucket, accessKey: n.accessKey, secretKey: n.secretKey, ...(n.alleenToevoegen ? { alleenToevoegen: true } : {}) };
  try {
    // Rechten van een nieuwe sleutel of een nieuw project gelden soms pas na een paar minuten.
    const eind = Date.now() + (o.maxMs ?? 10 * 60_000);
    let stappen: StepResult[], mis: StepResult | undefined;
    while ((mis = (stappen = await prepareStore({ ...store, ...n.beheer })).find((s) => !s.ok && !/Versiebeheer|Onveranderbaar/.test(s.label)))) {
      if (Date.now() > eind) throw new Error(`De nieuwe opslag bij ${a.name} werkt nog niet: ${mis.label}${mis.detail ? ` (${mis.detail})` : ""}. Er is niets gekoppeld. Probeer het over een paar minuten opnieuw.`);
      await sleep(wachtMs);
    }
    if (n.beheer && !(await sleutelWerkt(store, wachtMs, Math.max(1, Math.ceil((eind - Date.now()) / wachtMs))))) throw new Error(`De nieuwe sleutel bij ${a.name} werkt nog niet. Er is niets gekoppeld. Probeer het over een paar minuten opnieuw.`);
    if (w.soorten.length) try { await proefSoorten(store, w.soorten); } catch { throw new Error("Bij deze opslag kan een bestand niet goedkoper worden gezet. Er is niets gekoppeld."); }
    // Zonder slot van de aanbieder is een back-up ook beschermd als oude versies blijven staan en de sleutel van je cloud niets kan wissen.
    return { store, beschermd: stappen.every((s) => s.ok) || (!!n.alleenToevoegen && stappen.every((s) => s.ok || /Onveranderbaar/.test(s.label)) && !(await kanWissen(store))) };
  } finally { await n.klaar?.().catch(() => {}); }
}

/** Kan deze sleutel een oude versie wissen? We proberen het op het proefbestand van `sleutelWerkt`. */
async function kanWissen(c: StoreConfig): Promise<boolean> {
  const s = new S3Store(c);
  // Mag hij oude versies niet eens zien, dan proberen we het met een gewone keer wissen.
  try { return await s.wisVersies("test/sleutel", new Set(["test/sleutel"])); } catch { return s.delete("test/sleutel").then(() => true, () => false); }
}

export interface OpSlot { store: StoreConfig; /** Je cloud gebruikt de nieuwe sleutel: de vorige kan weg. */ klaar(): Promise<void>; /** Toch niet: de nieuwe weg, en alles is zoals het was. */ terug(): Promise<void> }
/**
 * Een back-up die er al is, met een nieuwe sleutel voor je cloud die er niets kan wissen. Verandert nog niets aan je cloud. Bewijst eerst zelf dat oude versies
 * blijven staan en dat wissen echt niet lukt; anders gaat de nieuwe sleutel weer weg en blijft alles zoals het was.
 */
export async function zetOpSlot(a: ProviderAdapter, velden: Record<string, string>, van: StoreConfig, o: { wachtMs?: number; maxMs?: number } = {}): Promise<OpSlot> {
  const maken = a.storage?.maken, wachtMs = o.wachtMs ?? 5000, keer = Math.max(1, Math.ceil((o.maxMs ?? 5 * 60_000) / wachtMs));
  if (!maken?.opSlot || van.type !== "s3" || van.purpose !== "backup") throw new Error("Deze opslag kan niet op slot.");
  const n = await maken.opSlot(velden, { endpoint: van.endpoint!, bucket: van.bucket!, accessKey: van.accessKey!, wachtMs }), store: StoreConfig = { ...van, accessKey: n.accessKey, secretKey: n.secretKey, alleenToevoegen: true };
  try {
    if (!(await sleutelWerkt({ ...van, ...n.beheer }, wachtMs, keer)) || !(await sleutelWerkt(store, wachtMs, keer))) throw new Error(`De nieuwe sleutel bij ${a.name} werkt nog niet. Er is niets veranderd. Probeer het over een paar minuten opnieuw.`);
    if (!(await prepareStore({ ...van, ...n.beheer })).some((s) => s.ok && /Versiebeheer/.test(s.label))) throw new Error(`Bij ${a.name} blijven oude versies in deze opslag niet bewaard. Er is niets veranderd.`);
    if (await kanWissen(store)) throw new Error(`De nieuwe sleutel bij ${a.name} kan toch iets wissen. Er is niets veranderd.`);
    // Lukt het weghalen van de sleutel voor even niet, dan is dit niet af: daarmee kan nog alles.
    await n.beheerWeg();
    return { store, klaar: n.klaar, terug: n.terug };
  } catch (e) { await n.beheerWeg().catch(() => {}); await n.terug().catch(() => {}); throw e; }
}
