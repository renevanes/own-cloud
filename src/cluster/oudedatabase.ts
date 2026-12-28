// taal: niet vertalen (dit gaat alleen naar het logboek, waar alles Nederlands is)
/**
 * Een opzij gezette database (orphans/): wat staat erin dat nergens anders staat?
 *
 * Neemt een andere server de leiding over, dan kan de vorige leider nog wijzigingen hebben die niemand kreeg. Hij haalt daarna alles opnieuw op, en
 * zijn oude database gaat opzij. Zit die helemaal in de opslag, dan gaat hij weg (plaats.ts). Zo niet, dan zoekt dit uit vanaf welke wijziging de nieuwe
 * leider iets anders schreef. Alles daarvóór staat overal; alles daarna komt in een klein uittreksel naast de oude database (rest.json). De eigenaar
 * ziet in het centrale logboek hoeveel het er waren en in welk soort gegevens. Daarna gaat de oude database zelf weg, tenzij hij dat bij Regels uitzet.
 *
 * Bij twijfel gebeurt er niets: een antwoord dat nog niet kan, komt een dag later.
 */
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { oudeDatabasesWeg } from "../bewaren.js";
import { listChain, readSegment } from "./backup.js";
import { noteer } from "../centraallog/vang.js";
import { tableInfo, type Entry } from "./changelog.js";
import { laatsteWijziging, wijzigingenVanaf } from "./keuren.js";
import type { ObjectStore } from "./stores.js";

const DB = "eigen-cloud.sqlite", REST = "rest.json", HOOGUIT = 20_000, JAAR = 365 * 864e5;
const zelfde = (a: Entry | undefined, b: Entry | undefined) => !!a && !!b && (["seq", "term", "ts", "tbl", "op", "data"] as const).every((k) => a[k] === b[k]);

/** De laatste wijziging die iedereen heeft en alles wat er in deze database daarna nog kwam, of null als dat niet zeker te zeggen is. */
export async function zoekRest(file: string, stores: ObjectStore[], dbKey: Buffer): Promise<{ samen: Entry; rest: Entry[] } | null> {
  const laatste = await laatsteWijziging(file); if (!laatste) return null;
  for (const s of stores) try {
    // De eerste wijziging van een latere leider: daar begint het verschil.
    const { segments } = await listChain(s), later = segments.find((x) => x.termMax > laatste.term); if (!later) continue;
    const eerste = (await readSegment(s, dbKey, later)).reduce((n, e) => (e.term > laatste.term ? Math.min(n, e.seq) : n), Infinity);
    if (eerste > laatste.seq + 1) continue;
    // De laatste die ze samen hebben moet precies gelijk zijn. Dan is alles daarvóór dat ook (raft.ts).
    const samen = eerste - 1, daar = (await Promise.all(segments.filter((x) => x.start <= samen && x.end >= samen && x.termMin <= laatste.term).map((x) => readSegment(s, dbKey, x)))).flat().filter((e) => e.seq === samen);
    const hier = await wijzigingenVanaf(file, samen, HOOGUIT + 1);
    if (hier.length <= HOOGUIT && daar.some((e) => zelfde(e, hier[0]))) return { samen: hier[0], rest: hier.slice(1) };
  } catch { /* deze opslag weet het nu niet; de volgende misschien wel */ }
  return null;
}

/** Wat er van die wijzigingen nu niet in de cloud staat: per rij telt alleen hoe hij het laatst was. */
export function watMist(db: Database.Database, rest: Entry[]): Entry[] {
  const per = new Map<string, Entry>();
  for (const e of rest) {
    let pk: string[]; try { pk = tableInfo(db, e.tbl).pk; } catch { pk = []; /* die tabel is er niet meer */ }
    const d = JSON.parse(e.data), sleutel = pk.length ? JSON.stringify([e.tbl, ...pk.map((c) => d[c])]) : `${e.tbl} ${e.seq}`;
    per.delete(sleutel); per.set(sleutel, e);
  }
  return [...per.values()].filter((e) => {
    let t; try { t = tableInfo(db, e.tbl); } catch { return true; }
    const d = JSON.parse(e.data) as Record<string, unknown>;
    const nu = db.prepare(`SELECT * FROM "${t.name}" WHERE ${t.pk.map((c) => `"${c}" = ?`).join(" AND ")}`).get(...t.pk.map((c) => d[c])) as Record<string, unknown> | undefined;
    return e.op === "D" ? !!nu : !nu || t.cols.some((c) => c in d && nu[c] !== d[c]);
  });
}

/** Elke dag, op elke dataserver (schijfwacht.ts). */
export async function bekijkOude(svc: { dataDir: string; stores: ObjectStore[]; keys: { db?: Buffer }; db?: Database.Database }, nu = Date.now()) {
  const base = path.join(svc.dataDir, "orphans"); let namen: string[]; try { namen = fs.readdirSync(base); } catch { return; }
  /** Wat er blijft staan: dat komt elke dag in het logboek, zodat je weet waar de ruimte heen gaat. */
  const staat = { aantal: 0, bytes: 0, onbekend: 0, mist: [] as Entry[] };
  for (const naam of namen) try {
    const map = path.join(base, naam), rest = path.join(map, REST), db = path.join(map, DB);
    if (!fs.existsSync(db)) { if (fs.existsSync(rest) && nu - fs.statSync(rest).mtimeMs > JAAR) fs.rmSync(map, { recursive: true }); continue; }
    const blijft = () => { staat.aantal++; for (const e of ["", "-wal"]) staat.bytes += fs.statSync(db + e, { throwIfNoEntry: false })?.size ?? 0; };
    if (!fs.existsSync(rest)) {
      const uit = await zoekRest(db, svc.stores, svc.keys.db!); if (!uit || !svc.db) { blijft(); staat.onbekend++; continue; }
      const alles = uit.rest, mist = watMist(svc.db, alles);
      fs.writeFileSync(`${rest}.nieuw`, JSON.stringify({ gemaakt: nu, alles: alles.length, mist }), { mode: 0o600 }); fs.renameSync(`${rest}.nieuw`, rest);
      noteer("info", "taak", `Oude database van ${new Date((alles.at(-1) ?? uit.samen).ts).toISOString().slice(0, 16).replace("T", " ")} UTC bekeken: ${alles.length} wijzigingen kwamen niet bij de andere servers, waarvan er ${mist.length} nu ook niet in de cloud staan${mist.length ? ` (${perTabel(mist)}). Ze staan apart` : ""}.`);
    }
    const { mist } = JSON.parse(fs.readFileSync(rest, "utf8")) as { mist: Entry[] };
    if (!oudeDatabasesWeg()) { blijft(); staat.mist.push(...mist); continue; }
    if (mist.length) for (const e of ["", "-wal", "-shm"]) fs.rmSync(db + e, { force: true }); else fs.rmSync(map, { recursive: true });
    noteer("info", "taak", mist.length ? `Oude database opgeruimd. De ${mist.length} wijzigingen die nergens anders staan zijn bewaard.` : "Oude database opgeruimd: alles erin staat ook in de nieuwe.");
  } catch { /* niet te lezen: laten staan */ }
  if (staat.aantal) noteer("info", "taak", `Oude databases die er nog staan: ${staat.aantal}, samen ${(staat.bytes / 1e9).toFixed(1).replace(".", ",")} GB. Wijzigingen daaruit die nergens anders staan: ${staat.mist.length}${staat.mist.length ? ` (${perTabel(staat.mist)}), apart bewaard` : ""}.${staat.onbekend ? ` Nog niet te vergelijken: ${staat.onbekend}.` : ""}${oudeDatabasesWeg() ? "" : " Opruimen kan je cloud zelf, als je dat bij Regels aanzet."}`);
}
const perTabel = (l: Entry[]) => { const per: Record<string, number> = {}; for (const e of l) per[e.tbl] = (per[e.tbl] ?? 0) + 1; return Object.entries(per).map(([t, n]) => `${t} ${n}`).join(", "); };
