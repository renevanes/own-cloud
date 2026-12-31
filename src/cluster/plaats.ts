/**
 * Ruimte maken op de schijf van deze server, met alleen wat zeker weg kan. Van onschuldig naar minder onschuldig, en niet verder dan nodig:
 *  1. klad: halve bestanden en kopieën van iets wat werd afgebroken;
 *  2. opzij gezette databases (orphans/) die in de opslag staan, wijziging voor wijziging na te gaan;
 *  3. alleen vóór het terughalen: grote bestanden waarvan de kopieën zijn opgehaald en kloppen (noodherstel.ts). Draait de cloud, dan doet noodruimte.ts dat.
 * Alles waar twijfel over is blijft staan. Dit draait ook vóór het terughalen: laad hier niets wat de database opent.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { kijkHier } from "../ingepakt.js";
import { schijfmeter } from "../schijfruimte.js";
import { aaneenTot, listChain, readSegment } from "./backup.js";
import type { Entry } from "./changelog.js";
import { laatsteWijziging } from "./keuren.js";
import { SERVER_MIN, doetMee } from "./lagen.js";
import { ruimVoorHerstel, type Groot } from "./noodherstel.js";
import type { ObjectStore } from "./stores.js";

const UUR = 3600e3, DAG = 24 * UUR;
const weg = (f: string) => { try { fs.rmSync(f, { recursive: true, force: true }); return true; } catch { return false; } };
const namen = (map: string) => { try { return fs.readdirSync(map); } catch { return []; } };
// Een bestand kent ook delen van een milliseconde, de klok hier niet: zonder afronden lijkt iets van zonet uit de toekomst te komen.
const oud = (f: string, ms: number) => { try { return Date.now() - Math.floor(fs.statSync(f).mtimeMs) >= ms; } catch { return false; } };

/** Volledige kopieën van de database die bleven staan toen de cloud omviel. `ouder`: 0 bij het opstarten, want dan loopt er nog niets. */
export function ruimKopieen(map: string, ouder = 0, tijdelijk = process.env.NODE_ENV === "production" && fs.existsSync("/.dockerenv") ? os.tmpdir() : null): number {
  const kan = [...namen(path.join(map, "tmp")).filter((n) => /^snap-[0-9a-f]{8}\./.test(n)).map((n) => path.join(map, "tmp", n)),
    ...(tijdelijk ? namen(tijdelijk).filter((n) => /^drill-[A-Za-z0-9]{6}$/.test(n)).map((n) => path.join(tijdelijk, n)) : [])];
  const n = kan.filter((f) => oud(f, ouder) && weg(f)).length;
  if (n) console.log(`🧹 ${n} afgebroken kopie(ën) van de database opgeruimd`);
  return n;
}

const MAPPEN = ["mail/raw", "mail/attachments", "photos/originals", "photos/thumbs", "files"], SHA = /^[0-9a-f]{64}/;
async function* bestanden(map: string): AsyncGenerator<string> {
  const wacht = MAPPEN.map((m) => path.join(map, m)); let n = 0;
  for (let dir = wacht.pop(); dir; dir = wacht.pop()) {
    for (const d of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (++n % 200 === 0) await new Promise((r) => setImmediate(r)); // de cloud antwoordt intussen gewoon
      if (d.isDirectory()) wacht.push(path.join(dir, d.name)); else if (d.isFile() && SHA.test(d.name)) yield path.join(dir, d.name);
    }
  }
}

/** Databases in orphans/ waarvan de laatste wijziging precies zo in twee opslagplaatsen staat (of in de enige), in een reeks die daar heel is. */
export async function ruimOpzijGezet(map: string, stores: ObjectStore[], dbKey: Buffer): Promise<number> {
  const base = path.join(map, "orphans"), lijst = namen(base).filter((n) => fs.existsSync(path.join(base, n, "eigen-cloud.sqlite")));
  if (!lijst.length) return 0;
  const nodig = Math.min(2, stores.length);
  let n = 0;
  for (const naam of lijst) {
    try {
      const e = await laatsteWijziging(path.join(base, naam, "eigen-cloud.sqlite"));
      if (!e) continue;
      let gevonden = 0;
      for (const s of stores) if (await staatErin(s, dbKey, e).catch(() => false)) gevonden++;
      if (nodig && gevonden >= nodig && weg(path.join(base, naam))) n++;
    } catch { /* niet te lezen: laten staan */ }
  }
  if (n) console.log(`🧹 ${n} oude database(s) opgeruimd die helemaal in de opslag staan`);
  return n;
}
async function staatErin(s: ObjectStore, dbKey: Buffer, e: Entry): Promise<boolean> {
  const keten = await listChain(s);
  if (aaneenTot(keten) < e.seq) return false;
  let zelfde = false;
  for (const x of keten.segments) if (x.start <= e.seq && (x.end >= e.seq || x.termMax > e.term)) {
    const daar = await readSegment(s, dbKey, x);
    // Een latere leider schreef hier overheen: dan telt deze wijziging bij het terughalen niet mee, en is dit misschien de enige plek.
    if (daar.some((y) => y.seq <= e.seq && y.term > e.term)) return false;
    zelfde ||= daar.some((y) => (["seq", "term", "ts", "tbl", "op", "data"] as const).every((k) => y[k] === e[k]));
  }
  return zelfde;
}

/** Elk bestand dat groot genoeg is om alleen in de opslag te staan. Een bestand met een tweede naam op de schijf levert geen ruimte op. */
async function groteBestanden(map: string): Promise<Groot[]> {
  const uit: Groot[] = [];
  for await (const f of bestanden(map)) {
    const abs = f.replace(/\.gz$/, ""), rel = path.relative(map, abs).split(path.sep).join("/");
    if (f.endsWith(".part") || !doetMee(rel)) continue;
    const h = kijkHier(abs);
    if (h && h.size >= SERVER_MIN && h.st.nlink === 1) uit.push({ rel, abs, size: h.size, vrij: h.st.size, op: Math.max(h.st.atimeMs, h.st.mtimeMs) });
  }
  return uit;
}

export interface Plaats { map: string; stores: ObjectStore[]; dbKey: Buffer; /** Zoveel bytes moeten er vrij zijn. */ doel: number; /** De cloud draait al: laat staan wat nog bezig kan zijn. */ draait?: boolean;
  /** Vóór het terughalen ook grote bestanden (stap 3). `stores`: de opslag van nu, zonder die van vroeger. `minstens`: met minder vrij kan het niet. */ herstel?: { stores: ObjectStore[]; key: Buffer; minstens: number } }

/** Geeft terug of er nu genoeg vrij is. */
export async function maakPlaats(o: Plaats): Promise<boolean> {
  const vrij = () => schijfmeter.ruimte(o.map)?.vrij ?? Infinity, genoeg = () => vrij() >= o.doel;
  if (genoeg()) return true;
  ruimKopieen(o.map, o.draait ? 6 * UUR : 0);
  for await (const f of bestanden(o.map)) if (f.endsWith(".part") && oud(f, o.draait ? DAG : 0)) weg(f);
  if (!genoeg()) await ruimOpzijGezet(o.map, o.stores, o.dbKey);
  if (!genoeg() && o.herstel) await ruimVoorHerstel({ map: o.map, stores: o.herstel.stores, key: o.herstel.key, bestanden: await groteBestanden(o.map), tekort: o.doel - vrij(), minstens: o.herstel.minstens - vrij() });
  return genoeg();
}

/** Zoveel ruimte vraagt het terughalen: minstens (kleiner kan niet), en waarschijnlijk. Null als er niets terug te halen valt of geen opslag antwoordt. */
export async function nodigVoorHerstel(stores: ObjectStore[]): Promise<{ minstens: number; ruim: number } | null> {
  const per = (await Promise.all(stores.map(async (s) => {
    const lijst = await s.list("db/").catch(() => []), { snapshots: [snap], segments } = await listChain({ list: async () => lijst } as unknown as ObjectStore);
    if (!snap) return null;
    const grootte = new Map(lijst.map((x) => [x.key, x.size]));
    const delen = segments.filter((x) => x.end > snap.seq).reduce((a, x) => a + (grootte.get(x.key) ?? 0), 0), basis = grootte.get(snap.key) ?? 0;
    // Ingepakt is de database ongeveer een derde. Wijzigingen staan er tijdens het terughalen twee keer: los, en in de database.
    return { minstens: basis + delen, ruim: basis * 3 + delen * 8 };
  }))).filter((x) => x !== null);
  return per.length ? per.reduce((a, b) => (b.minstens < a.minstens ? b : a)) : null;
}
