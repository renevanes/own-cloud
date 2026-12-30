// taal: niet vertalen (dit gaat alleen naar het logboek, waar alles Nederlands is)
/**
 * Eén keer nakijken of de servers gelijk zijn in de tabellen waarvan de sleutel van een rij kan veranderen, en herstellen wat verschilt.
 *
 * Tot versie 1.361 miste een reserve zo'n wijziging: hij hield de rij met de oude sleutel en kreeg die met de nieuwe nooit (changelog.ts). De
 * leiding wisselt bij elke update, dus de server die nu leidt hoeft niet degene te zijn die het goed heeft. Daarom wint er geen server, maar
 * kijken we per rij die maar op één server staat:
 *  - van een account dat weg is: dat was al overgedragen of gewist, dus hij gaat overal weg;
 *  - een gesprek waar geen mail meer in zit, en dat onder een nieuwe sleutel precies zo bestaat: de oude gaat weg;
 *  - al het andere blijft, en komt er bij op de servers die hem missen.
 * Een rij die op beide staat maar een andere inhoud heeft, komt hier niet door: die blijft zoals hij is en komt in het logboek.
 *
 * Alles wat we doen is een gewone wijziging in de log, dus elke server en elke back-up krijgt hetzelfde. We beginnen pas als elke dataserver dit
 * kent (dan maakt niemand het verschil nog groter), en vlak voor het schrijven kijken we of de rij intussen niet veranderde. De ronde komt
 * terug tot er niets meer verschilt; daarna onthouden we van welke servers dat vaststaat. Een nieuwe server wordt ook één keer nagekeken.
 */
import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { noteer } from "../centraallog/vang.js";
import { adem } from "../druk.js";
import { geefDoor, lastSeq, tableInfo } from "./changelog.js";
import type { ClusterService, NodeRow } from "./service.js";
import { rpc } from "./transport.js";
import { FEATURES, featureMissing } from "./updates.js";

export const FUNCTIE = "sleutelherstel-v1", KLAAR = "sleutels_gelijk";
FEATURES.push(FUNCTIE);

type DB = Database.Database;
type Rij = Record<string, unknown>;
/** De mappen vóór de nummers: een nummer hoort bij de telling van zijn map. `van`: de kolom met het account. */
export const TABELLEN: Record<string, { van: string; per?: number }> = {
  mail_labels: { van: "user_id" }, mail_afzender: { van: "user_id" }, spam_model: { van: "user_id", per: 10 },
  imap_folders: { van: "user_id" }, imap_uids: { van: "user_id" }, gesprek_team: { van: "postvak_id" }, gdrive_ding: { van: "user_id" },
};
/** Zoveel rijen per keer. Te vervangen in tests. */
export const maat = { blad: 2000, stuk: 200, wacht: 10_000 };

/** `na` en `tot`: dit stuk van de tabel, met de vingerafdruk van wat de leider daar heeft. `sleutels`: precies deze rijen, zodra deze server bij `vanaf` is. */
export type Vraag = { tabel: string; kol: string[] } & ({ na: unknown[] | null; tot: unknown[] | null; som: string } | { sleutels: unknown[][]; vanaf: number });
export type Antwoord = { anders: true } | { gelijk: true } | { rijen: [string, string][]; meer: boolean } | { wacht: true } | { precies: (Rij | null)[] };

const som = (x: unknown) => crypto.createHash("sha256").update(JSON.stringify(x)).digest("base64url").slice(0, 22);
const sleutelVan = (pk: string[], r: Rij) => JSON.stringify(pk.map((k) => r[k]));
function blad(db: DB, tabel: string, na: unknown[] | null, tot: unknown[] | null, hoeveel: number) {
  const { pk, cols } = tableInfo(db, tabel), kop = `(${pk.map((k) => `"${k}"`).join(", ")})`, vraag = `(${pk.map(() => "?").join(", ")})`;
  const rijen = db.prepare(`SELECT ${[...cols].sort().map((c) => `"${c}"`).join(", ")} FROM "${tabel}" WHERE ${na ? `${kop} > ${vraag}` : "1"} AND ${tot ? `${kop} <= ${vraag}` : "1"} ORDER BY ${kop.slice(1, -1)} LIMIT ?`)
    .all(...(na ?? []), ...(tot ?? []), hoeveel) as Rij[];
  return rijen.map((r): [string, string] => [sleutelVan(pk, r), som(Object.values(r))]);
}
const rijVan = (db: DB, tabel: string, sleutel: unknown[]) => (db.prepare(`SELECT * FROM "${tabel}" WHERE ${tableInfo(db, tabel).pk.map((k) => `"${k}" = ?`).join(" AND ")}`).get(...sleutel) as Rij | undefined) ?? null;
const kolommen = (db: DB, tabel: string) => [...tableInfo(db, tabel).cols].sort();

// ───────── Op de reserve ─────────

export function sleutelsHier(svc: Pick<ClusterService, "db">, v: Vraag): Antwoord {
  const db = svc.db;
  if (!db || !Object.hasOwn(TABELLEN, v.tabel) || JSON.stringify(v.kol) !== JSON.stringify(kolommen(db, v.tabel))) return { anders: true };
  if ("sleutels" in v) return lastSeq(db) < v.vanaf ? { wacht: true } : { precies: v.sleutels.slice(0, maat.stuk).map((s) => rijVan(db, v.tabel, s)) };
  const rijen = blad(db, v.tabel, v.na, v.tot, maat.blad + 1);
  return som(rijen) === v.som ? { gelijk: true } : { rijen: rijen.slice(0, maat.blad), meer: rijen.length > maat.blad };
}

// ───────── Op de leider ─────────

type Stuur = (n: Pick<NodeRow, "id" | "cluster_url">, v: Vraag) => Promise<Antwoord>;
type Server = Pick<NodeRow, "id" | "cluster_url">;
class Later extends Error {}

/** Welke rijen niet overal hetzelfde zijn. Er kan er een bij staan die nog onderweg was; dat blijkt bij `herstel`. */
async function verschillen(db: DB, tabel: string, ander: Server, stuur: Stuur, stop: () => void): Promise<Set<string>> {
  const uit = new Set<string>(), kol = kolommen(db, tabel);
  for (let na: unknown[] | null = null; ;) {
    await adem(); stop();
    let hier = blad(db, tabel, na, null, maat.blad), tot = hier.length === maat.blad ? (JSON.parse(hier.at(-1)![0]) as unknown[]) : null;
    const a = await stuur(ander, { tabel, kol, na, tot, som: som(hier) });
    if ("rijen" in a) {
      if (a.meer) { tot = JSON.parse(a.rijen.at(-1)![0]) as unknown[]; hier = blad(db, tabel, na, tot, maat.blad); }
      const daar = new Map(a.rijen);
      for (const [k, s] of hier) { if (daar.get(k) !== s) uit.add(k); daar.delete(k); }
      for (const k of daar.keys()) uit.add(k);
    } else if (!("gelijk" in a)) throw new Later();
    if (!tot) return uit;
    na = tot;
  }
}

/** De rijen zoals ze op elke andere server staan, op zijn vroegst na `vanaf`. */
async function vraagPrecies(db: DB, tabel: string, sleutels: unknown[][], anderen: Server[], stuur: Stuur, vanaf: number, stop: () => void) {
  return Promise.all(anderen.map(async (n) => {
    for (const tot = Date.now() + maat.wacht; ;) {
      stop(); const a = await stuur(n, { tabel, kol: kolommen(db, tabel), sleutels, vanaf });
      if ("precies" in a && a.precies.length === sleutels.length) return a.precies;
      if (!("wacht" in a) || Date.now() > tot) throw new Later();
      await new Promise((r) => setTimeout(r, 200));
    }
  }));
}

interface Telling { hersteld: number; anders: number; later: number }
const zelfde = (a: Rij | null, b: Rij | null) => !!a && !!b && Object.keys(a).every((k) => a[k] === b[k]);
/** Mappen waarvan de telling deze ronde van een andere server kwam: dan kloppen de nummers van daar. */
type Overgenomen = Set<string>;

async function herstel(db: DB, tabel: string, sleutels: unknown[][], anderen: Server[], stuur: Stuur, stop: () => void, over: Overgenomen): Promise<Telling> {
  const vanaf = lastSeq(db), daar = await vraagPrecies(db, tabel, sleutels, anderen, stuur, vanaf, stop), { pk } = tableInfo(db, tabel), t: Telling = { hersteld: 0, anders: 0, later: 0 };
  stop();
  db.transaction(() => {
    // Wat na `vanaf` veranderde kan daar al anders zijn dan hier, of andersom. Dat laten we nu met rust.
    const net = new Set((db.prepare("SELECT data FROM _changelog WHERE seq > ? AND tbl = ?").pluck().all(vanaf, tabel) as string[]).map((d) => sleutelVan(pk, JSON.parse(d) as Rij)));
    const drive = new Set<unknown>();
    sleutels.forEach((s, i) => {
      if (net.has(JSON.stringify(s))) { t.later++; return; }
      const hier = rijVan(db, tabel, s), rijen = daar.map((d) => d[i]), er = [hier, ...rijen].filter((r) => r !== null), rij = er[0];
      if (!rij || (er.length === rijen.length + 1 && er.every((r) => zelfde(r, rij)))) return;
      const weg = () => { if (hier) db.prepare(`DELETE FROM "${tabel}" WHERE ${pk.map((k) => `"${k}" = ?`).join(" AND ")}`).run(...s); else geefDoor(db, "D", tabel, rij); };
      if (overbodig(db, tabel, rij)) weg();
      else if (!er.every((r) => zelfde(r, rij))) { t.anders++; return; }
      else if (hier) geefDoor(db, "I", tabel, hier);
      else if (tabel === "imap_uids") nummerErbij(db, rij, over, weg);
      else { erbij(db, tabel, rij); if (tabel === "imap_folders") over.add(`${rij.user_id} ${rij.folder}`); }
      t.hersteld++; if (tabel === "gdrive_ding") drive.add(rij.koppeling_id);
    });
    // Staan hier nu het oude en het nieuwe nummer van dezelfde map, dan zegt de dienst zelf welke er nog is: de hele lijst opnieuw lezen (gdrive/index.ts).
    for (const id of drive) db.prepare("UPDATE gdrive_bron SET fase = 'lijst', blad = NULL, token = NULL, pas = pas + 1 WHERE koppeling_id = ?").run(id);
  }).immediate();
  return t;
}
const erbij = (db: DB, tabel: string, r: Rij) => { const k = Object.keys(r); db.prepare(`INSERT INTO "${tabel}" (${k.map((c) => `"${c}"`).join(", ")}) VALUES (${k.map(() => "?").join(", ")})`).run(...Object.values(r)); };

/** Staat vast dat deze rij, die niet overal staat, weg hoort te zijn? Bij twijfel niet. */
function overbodig(db: DB, tabel: string, r: Rij): boolean {
  const is = (sql: string, ...w: unknown[]) => !!db.prepare(sql).get(...w);
  if (is("SELECT 1 FROM users WHERE id = ? AND status = 'removed'", r[TABELLEN[tabel].van])) return true;
  if (tabel === "gdrive_ding") return !is("SELECT 1 FROM koppelingen WHERE id = ?", r.koppeling_id);
  if (tabel === "imap_uids") return !is("SELECT 1 FROM messages WHERE id = ? AND user_id = ? AND folder = ?", r.message_id, r.user_id, r.folder);
  const metMail = "EXISTS (SELECT 1 FROM messages m WHERE m.thread_key = g.thread_key AND +m.user_id = g.postvak_id)";
  return tabel === "gesprek_team" && !is("SELECT 1 FROM messages WHERE thread_key = ? AND +user_id = ?", r.thread_key, r.postvak_id)
    && is(`SELECT 1 FROM gesprek_team g WHERE postvak_id = ? AND thread_key <> ? AND wie IS ? AND klaar_id IS ? AND updated = ? AND ${metMail}`, r.postvak_id, r.thread_key, r.wie, r.klaar_id, r.updated);
}

/** Een nummer voor mailprogramma's dat de leider niet heeft. Heeft het bericht hier al een nummer, dan geldt dat. */
function nummerErbij(db: DB, r: Rij, over: Overgenomen, weg: () => void) {
  const al = db.prepare("SELECT uid, answered FROM imap_uids WHERE user_id = ? AND folder = ? AND message_id = ?").get(r.user_id, r.folder, r.message_id) as { uid: number; answered: number } | undefined;
  if (al) { weg(); if (r.answered && !al.answered) db.prepare("UPDATE imap_uids SET answered = 1 WHERE user_id = ? AND folder = ? AND uid = ?").run(r.user_id, r.folder, al.uid); return; }
  if (over.has(`${r.user_id} ${r.folder}`)) return erbij(db, "imap_uids", r);
  // De map telt hier al zelf. Een laag nummer dat er ineens bij komt ziet een mailprogramma niet, dus krijgt het bericht het volgende.
  const volgende = db.prepare("SELECT uidnext FROM imap_folders WHERE user_id = ? AND folder = ?").pluck().get(r.user_id, r.folder) as number | undefined;
  weg(); if (volgende === undefined) return; // dan maakt mailbox.ts de map, met een nummer voor elk bericht
  erbij(db, "imap_uids", { ...r, uid: volgende });
  db.prepare("UPDATE imap_folders SET uidnext = ? WHERE user_id = ? AND folder = ?").run(volgende + 1, r.user_id, r.folder);
}

/** Vergelijkt en herstelt alles, met elke andere dataserver. `false`: er was iets nog onderweg, of een server antwoordt niet zoals het moet. */
export async function maakGelijk(db: DB, anderen: Server[], stuur: Stuur, stop: () => void): Promise<Telling | false> {
  const som: Telling = { hersteld: 0, anders: 0, later: 0 }, over: Overgenomen = new Set();
  try {
    for (const tabel of Object.keys(TABELLEN)) {
      const alle = new Set<string>(); for (const n of anderen) for (const k of await verschillen(db, tabel, n, stuur, stop)) alle.add(k);
      // Eerst wat de leider mist: of een oud gesprek weg mag, hangt af van het nieuwe.
      const lijst = [...alle].map((k) => JSON.parse(k) as unknown[]), mist = lijst.filter((s) => !rijVan(db, tabel, s)), heeft = lijst.filter((s) => rijVan(db, tabel, s)), per = Math.min(TABELLEN[tabel].per ?? maat.stuk, maat.stuk);
      for (const deel of [mist, heeft]) for (let i = 0; i < deel.length; i += per) {
        const t = await herstel(db, tabel, deel.slice(i, i + per), anderen, stuur, stop, over);
        som.hersteld += t.hersteld; som.anders += t.anders; som.later += t.later; await adem();
      }
    }
  } catch (e) { if (e instanceof Later) return false; throw e; }
  return som;
}

const bezig = new WeakSet<ClusterService>();
/** In de lus van de leider. Kost niets als alle servers al nagekeken zijn. */
export async function gelijkRonde(svc: ClusterService): Promise<void> {
  const data = svc.nodes("kind = 'data' AND status IN ('syncing','ready')"), anderen = data.filter((n) => n.id !== svc.self.id);
  if (bezig.has(svc) || !anderen.length || data.some((n) => n.status === "syncing") || featureMissing(svc, FUNCTIE)) return;
  if (anderen.some((n) => !n.cluster_url || Date.now() - (svc.raft.peers.get(n.id)?.lastContact ?? 0) > 10_000)) return; // er is er een even weg: straks weer
  const klaar = new Set(JSON.parse(svc.getSetting(KLAAR) || "[]") as string[]); if (data.every((n) => klaar.has(n.id))) return;
  bezig.add(svc);
  try {
    const t = await maakGelijk(svc.db!, anderen, (n, v) => rpc<Antwoord>(svc.keys.cluster, n.cluster_url!, { type: "sleutels", vraag: v }, 20_000), () => { if (!svc.raft.isLeader()) throw new Error("NOT_LEADER"); });
    if (!t) return;
    if (t.hersteld) noteer("info", "cloud", `Servers gelijk gemaakt: ${t.hersteld} regels stonden niet overal hetzelfde`);
    if (t.hersteld || t.later) return; // de volgende ronde kijkt of het nu klopt
    if (t.anders) console.warn(`servers vergelijken: ${t.anders} regels hebben niet overal dezelfde inhoud; daar is niets aan veranderd`);
    svc.db!.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KLAAR, JSON.stringify(data.map((n) => n.id)));
  } finally { bezig.delete(svc); }
}
