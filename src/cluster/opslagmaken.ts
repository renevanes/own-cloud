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
import { makeStore, type StoreConfig } from "./stores.js";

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
  const store: StoreConfig = { name: w.naam, type: "s3", purpose: w.doel, country: plek.country, endpoint: n.endpoint, region: n.region, bucket: w.bucket, accessKey: n.accessKey, secretKey: n.secretKey };
  // Rechten van een nieuwe sleutel of een nieuw project gelden soms pas na een paar minuten.
  const eind = Date.now() + (o.maxMs ?? 10 * 60_000);
  let stappen: StepResult[], mis: StepResult | undefined;
  while ((mis = (stappen = await prepareStore({ ...store, ...n.beheer })).find((s) => !s.ok && !/Versiebeheer|Onveranderbaar/.test(s.label)))) {
    if (Date.now() > eind) throw new Error(`De nieuwe opslag bij ${a.name} werkt nog niet: ${mis.label}${mis.detail ? ` (${mis.detail})` : ""}. Er is niets gekoppeld. Probeer het over een paar minuten opnieuw.`);
    await sleep(wachtMs);
  }
  if (n.beheer && !(await sleutelWerkt(store, wachtMs, Math.max(1, Math.ceil((eind - Date.now()) / wachtMs))))) throw new Error(`De nieuwe sleutel bij ${a.name} werkt nog niet. Er is niets gekoppeld. Probeer het over een paar minuten opnieuw.`);
  if (w.soorten.length) try { await proefSoorten(store, w.soorten); } catch { throw new Error("Bij deze opslag kan een bestand niet goedkoper worden gezet. Er is niets gekoppeld."); }
  return { store, beschermd: stappen.every((s) => s.ok) };
}
