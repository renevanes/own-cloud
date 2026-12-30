/**
 * Brengt elk nieuw bestand zo snel mogelijk naar één andere plek: een opslag, of een andere server als dat niet (snel) lukt. Dat loopt los van
 * de vaste lus, zodat een groot bestand of een trage opslag niets ophoudt. Daarna brengt `uploadBlobs` het naar elke opslag. Wat er op een
 * tweede plek wacht staat in bestandeerst.ts. Dit draait op elke dataserver: een vorige leider maakt zo zijn eigen wachtrij nog af.
 */
import fs from "node:fs";
import path from "node:path";
import { adem } from "../../druk.js";
import { kijkHier, pakUit } from "../../ingepakt.js";
import type { Member } from "../config.js";
import { isNotLeader } from "../fence.js";
import type { ClusterService } from "../service.js";
import { rpc } from "../transport.js";
import { bereikbaar, isVeilig, naarOpslag, uploadBlobs } from "./bestanden.js";

/** Zoveel bestanden gaan er tegelijk, en zoveel mogen er wachten voordat een import even inhoudt (druk.ts). */
const BANEN = 16;
/** Een bestand tot 8 MB kan bij het versturen in het geheugen staan (stores.ts). Samen hooguit dit. */
const GEHEUGEN = 48e6, geheugen = (size: number) => (size > 8 * 1024 ** 2 ? 1e6 : size);
export const MAG_WACHTEN = 100;
const even = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Probeert de wegen één voor één, en begint ook aan de volgende als het te lang duurt. Klaar zodra er één lukt; false als alles mislukte. */
export function eersteDieLukt(wegen: (() => Promise<void>)[], teLang: number): Promise<boolean> {
  return new Promise((klaar) => {
    let i = 0, bezig = 0, gelukt = false, klok: ReturnType<typeof setTimeout> | undefined;
    const volgende = () => {
      clearTimeout(klok);
      if (gelukt) return;
      const weg = wegen[i++];
      if (!weg) return void (bezig || klaar(false));
      bezig++; klok = setTimeout(volgende, teLang);
      weg().then(() => { gelukt = true; clearTimeout(klok); klaar(true); }, () => { bezig--; volgende(); });
    };
    volgende();
  });
}

/** Waar zodra één van deze waar is. Gaat er een mis, dan telt dat pas als de rest nee zegt. */
export async function eenVan(vragen: Promise<boolean>[]): Promise<boolean> {
  const uit = await new Promise<PromiseSettledResult<boolean>[] | true>((klaar) => {
    for (const v of vragen) v.then((ja) => { if (ja) klaar(true); }, () => {});
    void Promise.allSettled(vragen).then(klaar);
  });
  if (uit === true) return true;
  const mis = uit.find((x) => x.status === "rejected");
  if (mis) throw mis.reason;
  return false;
}

export class EersteKopie {
  private banen = 0;
  private inGeheugen = 0;
  private rij: string[] = [];
  private gekeken = 0;
  private overalBezig = false;
  /** Wat net nergens heen kon, wacht even op de volgende keer. Lag het aan het bestand zelf, dan steeds langer. */
  private later = new Map<string, { n: number; tot: number }>();
  /** Staat wel in de wachtrij, maar niet meer op deze schijf. Wachten helpt dan niet. */
  readonly weg = new Set<string>();
  /** Loopt een bestand al, dan wacht een ander die het ook nodig heeft daarop: het gaat maar één keer. */
  private onderweg = new Map<string, Promise<"ok" | "weg" | "nergens">>();

  constructor(private c: ClusterService) {}

  private anderen(): Member[] { return this.c.raft.members.filter((m) => m.kind === "data" && m.id !== this.c.self.id); }

  /** Kan er nu ergens iets heen? */
  open() { return this.c.stores.some((s) => !this.c.paused(s.name)) || this.anderen().some((m) => bereikbaar(this.c, m)); }

  /** Zoveel bestanden staan nog alleen op deze server. */
  aantal() {
    for (const rel of this.weg) if (this.c.safeBlobs.has(rel)) this.weg.delete(rel);
    return Math.max(0, this.c.blobQueueLength() - this.c.safeBlobs.size - this.weg.size);
  }
  /** Zoveel dat een import even moet inhouden? Zonder tweede plek valt er niets te wachten. */
  achterstand() { return this.c.stores.length || this.anderen().length ? this.aantal() - MAG_WACHTEN : 0; }

  private kan(rel: string | undefined, nu: number): rel is string {
    return rel !== undefined && !this.c.safeBlobs.has(rel) && !this.onderweg.has(rel) && (this.later.get(rel)?.tot ?? 0) <= nu;
  }
  private volgende(nu = Date.now()): string | undefined {
    // Is hij intussen overal en dus uit de wachtrij, dan staat hij hier nog tot de volgende tel. Hem dan toch nemen zou eindeloos rondgaan.
    for (const rel of this.c.eerst.voorrang) if (this.kan(rel, nu) && this.c.db!.prepare("SELECT 1 FROM blob_queue WHERE rel = ?").get(rel)) return rel;
    for (;;) {
      while (this.rij.length) { const rel = this.rij.shift(); if (this.kan(rel, nu)) return rel; }
      // Bij een nieuwe opslag staan er tienduizenden in de wachtrij die al veilig zijn: die lijst niet voor elk bestand opnieuw doorlopen.
      if (nu - this.gekeken < 250 || this.aantal() <= this.onderweg.size) return undefined;
      this.gekeken = nu;
      for (const rel of this.c.db!.prepare("SELECT rel FROM blob_queue ORDER BY rowid").pluck().iterate() as Iterable<string>) if (this.kan(rel, nu) && this.rij.push(rel) >= 500) break;
      if (!this.rij.length) return undefined;
    }
  }

  /** Elke seconde, en meteen als er een wijziging op een bestand wacht. */
  start() {
    if (!this.c.db?.open || !this.open()) return;
    this.c.eerst.isAf();
    while (this.banen < BANEN) {
      const rel = this.volgende();
      if (!rel) return;
      const mb = geheugen(kijkHier(path.join(this.c.dataDir, rel))?.size ?? 0);
      if (this.banen && this.inGeheugen + mb > GEHEUGEN) return void this.rij.unshift(rel);
      this.banen++; this.inGeheugen += mb;
      void this.breng(rel).catch((e) => { this.stelUit(rel); console.error("bestand naar een tweede plek:", (e as Error).message); }).finally(() => { this.banen--; this.inGeheugen -= mb; this.start(); });
    }
  }

  /** Alles naar elke opslag. Gaat door zolang het vlot gaat; hapert er iets, dan bij de volgende ronde weer een stukje. */
  overal() {
    if (this.overalBezig || !this.c.db?.open || !this.c.blobQueueLength()) return;
    this.overalBezig = true;
    void (async () => { while (await uploadBlobs(this.c)) await adem(); })()
      .catch((e) => { if (!isNotLeader(e)) console.error("bestanden naar de opslag:", (e as Error).message); }).finally(() => { this.overalBezig = false; });
  }

  private stelUit(rel: string, nu = Date.now()) {
    const n = this.weg.has(rel) || this.c.eerst.geweigerd.has(rel) ? (this.later.get(rel)?.n ?? 0) + 1 : 1;
    this.later.set(rel, { n, tot: nu + (process.env.CLUSTER_FAST === "1" ? 1000 : Math.min(600_000, 5000 * 2 ** (n - 1))) });
  }

  /** Zorgt dat dit bestand op een tweede plek staat. "weg": het staat niet eens op deze schijf. */
  breng(rel: string): Promise<"ok" | "weg" | "nergens"> {
    const loopt = this.onderweg.get(rel);
    if (loopt) return loopt;
    const p = this.zet(rel).then((uit) => {
      if (uit === "weg") this.weg.add(rel); else this.weg.delete(rel);
      if (uit === "ok") this.later.delete(rel); else this.stelUit(rel);
      return uit;
    }).finally(() => this.onderweg.delete(rel));
    this.onderweg.set(rel, p);
    return p;
  }

  private async zet(rel: string): Promise<"ok" | "weg" | "nergens"> {
    const c = this.c, abs = path.join(c.dataDir, rel);
    if (!(await pakUit(abs))) return "weg";
    const size = fs.statSync(abs).size, traag = 3000 + size / 1000; // langzamer dan 1 MB per seconde: dan ook vast ergens anders heen
    const opslag = c.stores.map((s) => ({ goed: !c.paused(s.name), stuur: () => naarOpslag(c, s, rel, abs, size) }));
    const servers = this.anderen().map((m) => ({ goed: bereikbaar(c, m), stuur: async () => {
      // De andere server haalt het hier zelf op, en antwoordt pas als het op zijn schijf staat.
      const r = await rpc<{ ok: boolean }>(c.keys.cluster, m.clusterUrl, { type: "persistBlobs", seq: 0, rels: [rel], van: c.self.id }, Math.max(5000, traag));
      if (!r.ok) throw new Error("geweigerd");
      if (!c.safeBlobs.has(rel)) { isVeilig(c, rel); if (c.safeBlobs.has(rel)) c.opServer.add(rel); }
    } }));
    const wegen = [...opslag, ...servers].sort((a, b) => Number(b.goed) - Number(a.goed));
    if (await eersteDieLukt(wegen.map((w) => w.stuur), traag)) return "ok";
    // Geeft er wel iets antwoord, dan ligt het aan dit bestand: dan mag het de rest niet eindeloos ophouden.
    const antwoord = await Promise.all([servers.some((s) => s.goed), ...c.stores.map((s) => s.head(`blobs/${rel}`).then(() => true, () => false))]);
    if (antwoord.some(Boolean) && !c.eerst.geweigerd.has(rel)) c.eerst.geweigerd.set(rel, Date.now());
    return "nergens";
  }

  /** Wacht tot alles wat nu nog alleen hier staat ook ergens anders staat (of niet langer hoeft te wachten). False als dat te lang duurt. */
  async alles(maxMs: number): Promise<boolean> {
    if (!this.aantal()) return true;
    const tot = Date.now() + maxMs, rij = (this.c.db!.prepare("SELECT rel FROM blob_queue ORDER BY rowid").pluck().all() as string[]).filter((rel) => !this.c.safeBlobs.has(rel));
    this.start();
    for (const rel of rij) while (this.c.eerst.wacht(rel)) { if (Date.now() > tot) return false; await even(100); }
    return true;
  }
}
