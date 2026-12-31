/**
 * Is alles nog heel? Elke dag een deel van de bestanden echt ophalen uit elke opslagplaats, ontsleutelen en vergelijken met wat de database ervan weet.
 *
 * De bestanden zijn op hun naam verdeeld over vaste vakken. Per opslag onthoudt de cloud wanneer elk vak voor het laatst goed was, en neemt hij steeds de
 * vakken die het langst geleden zijn. Zo komt alles binnen de gekozen tijd aan de beurt, ook wat er intussen bij kwam. Wordt een ronde onderbroken, dan
 * tellen de vakken die al klaar waren. Een volledige proef van een opslag telt voor alle vakken.
 *
 * Staat iets in een klasse waar lezen geld kost, dan leest je cloud het daar maar eens per half jaar, zolang een andere plek in het gewone ritme klopt
 * (`minderVaak`). Wat in het archief staat is niet te lezen; daar gaat een kleine steekproef overheen (archiefproef.ts).
 *
 * Een bestand dat stuk is of ontbreekt, zet je cloud er opnieuw neer als hij nog ergens een goed exemplaar heeft, en daarna kijkt hij het nog eens na.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pakUit } from "../ingepakt.js";
import { archiefProef } from "./archiefproef.js";
import { tegelijk, type Ronde } from "./backupcontrole.js";
import { perPlek, ritme, type DoelRij } from "./backupdoelen.js";
import { leesKost } from "./betaaldlezen.js";
import { GeenAntwoord, haalEnVergelijk, raarPad } from "./bestandproef.js";
import { duurRitme } from "./klassekosten.js";
import { betaaldeKlasse, laagVan } from "./lagen.js";
import type { Gemist } from "./recovery.js";
import type { ClusterService } from "./service.js";
import { isReferenced, zetBlob } from "./service/bestanden.js";
import { InArchief, kenmerk, type ObjectStore } from "./stores.js";
import { heeftInhoud } from "./testuitslag.js";
import { VAKKEN, duurVak, vakTijden, vakVan } from "./vakken.js";
import { lijsten } from "./verdelen.js";
import { verwachteHash, verwijzing, verwijzingen, type Verwijzing } from "./verwijzingen.js";

export { VAKKEN, vakTijden, vakVan };

const DAG = 864e5, TEGELIJK = 6;
/** De klok van een opslag kan iets anders lopen dan die van ons. */
const SPELING = 3600e3;
/** Een paar gemiste dagen haalt hij in één keer in, niet meer: na een lange stilstand hoeft niet alles tegelijk. */
const INHALEN = 3;
/** Zoveel bestanden herstelt hij per ronde. Zijn het er meer, dan is er iets anders aan de hand. */
const HERSTEL = 50;
/** Zoveel bestanden mogen geen antwoord geven voor we zeggen dat de opslag het niet doet. */
const STIL = 5;

/** Hoeveel er binnen de gekozen tijd is nagekeken (0 tot en met 1), en sinds wanneer alles een keer is nagekeken (null = nog niet alles). */
export function dekking(svc: Parameters<typeof perPlek>[0] & Parameters<typeof ritme>[0], nu = Date.now()): { store: string; deel: number; alles: number | null }[] {
  const vol = perPlek(svc, "terug"), grens = nu - (ritme(svc, "heel") + 2) * DAG;
  return svc.stores.map((s, i) => { const t = vakTijden(svc.db!, kenmerk(s.config), vol[i].vanaf); return { store: s.name, deel: t.filter((x) => x >= grens).length / VAKKEN, alles: Math.min(...t) || null }; });
}
/** De vakken voor nu: zoveel als er per dag bij horen, en wat langer geleden is eerst. `sinds`: de vorige ronde. */
export function kiesVakken(tijden: number[], cyclus: number, sinds: number | null, nu: number): number[] {
  const dagen = sinds ? Math.min(INHALEN, Math.max(1, Math.round((nu - sinds) / DAG))) : 1;
  const al = tijden.filter((t) => t > (sinds ?? nu - DAG)).length; // van een ronde die halverwege stopte, of een volledige proef van vandaag
  const n = Math.ceil(VAKKEN / cyclus) * dagen - al;
  return n <= 0 ? [] : tijden.map((at, vak) => ({ at, vak })).sort((a, b) => a.at - b.at || a.vak - b.vak).slice(0, n).map((x) => x.vak);
}

/** Voor een opslag waar lezen geld kost: wat staat daar in die klasse, en wat mag deze keer worden overgeslagen? */
interface Minder { duur: (rel: string) => boolean; mag: (rel: string, vak: number) => boolean }
async function minderVaak(svc: ClusterService, vol: ReturnType<typeof perPlek>, nu: number): Promise<(s: ObjectStore) => Minder | null> {
  if (!svc.stores.some((s) => betaaldeKlasse(s.config))) return () => null;
  const l = await lijsten(svc), cyclus = ritme(svc, "heel"), lang = nu - (duurRitme(svc) - cyclus + 2) * DAG, gewoon = nu - (cyclus + 2) * DAG;
  return (s) => {
    const hier = l.get(s.name); if (!hier || !betaaldeKlasse(s.config)) return null;
    // Pas nu gelezen: een plek die deze ronde al aan de beurt was telt dan mee.
    const tijden = svc.stores.map((y, i) => ({ y, gelezen: vakTijden(svc.db!, kenmerk(y.config), vol[i]?.vanaf ?? null), duur: vakTijden(svc.db!, duurVak(kenmerk(y.config)), vol[i]?.vanaf ?? null) }));
    const eigen = tijden.find((t) => t.y === s)!;
    const elders = (rel: string, vak: number) => tijden.some((t) => {
      const o = t.y === s ? undefined : l.get(t.y.name)?.get(rel); if (!o?.at || laagVan(o.klasse) === "archief") return false;
      // Kost lezen daar ook geld, dan telt alleen wat er net is gelezen. Anders wachten twee plekken op elkaar.
      return leesKost(t.y.config, o.klasse) ? t.duur[vak] > Math.max(nu - (cyclus / 2) * DAG, o.at + SPELING) : t.gelezen[vak] > Math.max(gewoon, o.at + SPELING);
    });
    return {
      duur: (rel) => leesKost(s.config, hier.get(rel)?.klasse),
      // Overslaan mag alleen als het de volgende keer nog op tijd is. Nieuw sinds de vorige keer: dan is het hier nog nooit gelezen.
      mag: (rel, vak) => { const at = hier.get(rel)?.at; return !!at && eigen.duur[vak] > lang && eigen.gelezen[vak] > at + SPELING && elders(rel, vak); },
    };
  };
}

export async function kijkDeelNa(svc: ClusterService, ronde: Ronde, extra = false): Promise<DoelRij[]> {
  const db = svc.db!, nu = Date.now(), cyclus = ritme(svc, "heel"), vakken = Array.from({ length: VAKKEN }, (): Verwijzing[] => []), leeg = !heeftInhoud(db);
  for (const r of (await verwijzingen(db, ronde.tussendoor)).values()) if (!raarPad(r.p)) vakken[vakVan(r.p)].push(r);
  const vol = perPlek(svc, "terug"), vorige = perPlek(svc, "heel"), uit: DoelRij[] = [];
  const hier = svc.stores.flatMap((s) => [kenmerk(s.config), duurVak(kenmerk(s.config))]), minder = await minderVaak(svc, vol, nu);
  db.prepare(`DELETE FROM backup_vakken WHERE at < ? AND opslag NOT IN (${hier.map(() => "?").join()})`).run(nu - 180 * DAG, ...hier);
  for (const [i, s] of [...svc.stores].entries()) {
    const k = kenmerk(s.config), tijden = vakTijden(db, k, vol[i]?.vanaf ?? null);
    const kies = kiesVakken(tijden, cyclus, extra ? null : vorige[i]?.laatst?.at ?? null, extra ? nu + DAG : nu);
    uit.push(await bekijk(svc, s, k, kies, vakken, leeg, ronde, minder(s)));
  }
  return uit;
}

async function bekijk(svc: ClusterService, s: ObjectStore, k: string, kies: number[], vakken: Verwijzing[][], leeg: boolean, { tussendoor, ver }: Ronde, minder: Minder | null): Promise<DoelRij> {
  const werk = new Map(kies.map((v) => [v, minder ? vakken[v].filter((r) => !minder.duur(r.p) || !minder.mag(r.p, v)) : vakken[v]])), archief: Verwijzing[] = [];
  const begin = Date.now(), van = [...werk.values()].reduce((n, l) => n + l.length, 0), later = kies.reduce((n, v) => n + vakken[v].length, 0) - van;
  const rij: DoelRij = { store: s.name, kenmerk: k, ok: false, stand: "stil", durationMs: 0, totaal: 0, mist: 0, stuk: 0, bytes: 0, ...(later ? { later } : {}) };
  let stil = 0, gemeld = 0;
  const klaar = svc.db!.prepare("INSERT INTO backup_vakken (opslag, vak, at) VALUES (?, ?, ?) ON CONFLICT(opslag, vak) DO UPDATE SET at = excluded.at");
  try {
    ver(s.name, 0, van);
    for (const vak of kies) {
      let mis = 0; const at = Date.now(), eerder = stil;
      await tegelijk(werk.get(vak)!, TEGELIJK, async (r) => {
        if (stil >= STIL) return;
        await tussendoor();
        const u = await een(svc, s, r, rij, tussendoor, archief);
        if (u === "stil") { stil++; return; }
        if (u !== "goed") { mis++; if (u === "weg") rij.mist++; else rij.stuk++; }
        rij.totaal++;
        if (Date.now() - gemeld > 1000) { gemeld = Date.now(); ver(s.name, rij.totaal, van); }
      });
      if (stil >= STIL) break;
      if (mis || stil !== eerder) continue;
      klaar.run(k, vak, at);
      if (betaaldeKlasse(s.config) && werk.get(vak)!.length === vakken[vak].length) klaar.run(duurVak(k), vak, at);
    }
    if (stil < STIL) rij.stuk += await archiefProef(svc, s, archief, async (r) => (await een(svc, s, r, rij, tussendoor)) === "goed", tussendoor);
    rij.stand = rij.mist || rij.stuk ? "mis" : stil ? "stil" : leeg ? "leeg" : "goed";
  } catch (e) { await tussendoor(); rij.melding = (e as Error).message.slice(0, 300); }
  rij.ok = rij.stand === "goed" || rij.stand === "leeg"; rij.durationMs = Date.now() - begin;
  return rij;
}

/** Eén bestand, met een paar pogingen: een haperende verbinding is geen kapot bestand. */
async function een(svc: ClusterService, s: ObjectStore, r: Verwijzing, rij: DoelRij, tussendoor: () => Promise<void>, archief?: Verwijzing[]): Promise<"goed" | "weg" | "stuk" | "stil"> {
  let uit: "weg" | "stuk" | "stil" = "stil";
  for (let poging = 1; poging <= 3; poging++) {
    try {
      const n = await haalEnVergelijk(s, svc.keys.blobs!, r);
      if (n !== null) { rij.bytes! += n; return "goed"; }
      uit = "weg"; break;
    } catch (e) {
      if (e instanceof InArchief) { rij.archief = (rij.archief ?? 0) + 1; archief?.push(r); return "goed"; }
      uit = e instanceof GeenAntwoord ? "stil" : "stuk";
      await new Promise((k) => setTimeout(k, 500 * poging)); await tussendoor();
    }
  }
  if (uit === "stil") return uit;
  // Intussen weggegooid, of nog onderweg: dan is er niets mis.
  if (!isReferenced(svc, r.p) || (uit === "weg" && svc.db!.prepare("SELECT 1 FROM blob_queue WHERE rel = ?").get(r.p))) return "goed";
  if ((rij.hersteld ?? 0) < HERSTEL && await herstel(svc, s, r).catch(() => false)) { rij.hersteld = (rij.hersteld ?? 0) + 1; return "goed"; }
  return uit;
}

/** Wat er bleek toen je cloud een mislukt bestand zelf nog eens ophaalde: gewoon goed, opnieuw neergezet, nog steeds mis, of geen antwoord. */
export interface Nagekeken { goed: number; hersteld: number; mis: number; stil: number }
/** Kwam een bestand bij een test niet goed terug, dan kijkt je cloud meteen zelf naar dat bestand en zet het zo nodig opnieuw neer. */
export async function kijkNa(svc: ClusterService, s: ObjectStore, gemist: Gemist[]): Promise<Nagekeken> {
  const uit: Nagekeken = { goed: 0, hersteld: 0, mis: 0, stil: 0 };
  for (const { p } of gemist) {
    if (raarPad(p)) { uit.mis++; continue; }
    const r = verwijzing(svc.db!, p); if (!r) { uit.goed++; continue; } // intussen weggegooid
    const rij: DoelRij = { store: s.name, kenmerk: "", ok: false, stand: "stil", durationMs: 0, totaal: 0, mist: 0, stuk: 0, bytes: 0 }, u = await een(svc, s, r, rij, async () => {});
    if (u === "goed") uit[rij.hersteld ? "hersteld" : "goed"]++; else uit[u === "stil" ? "stil" : "mis"]++;
  }
  return uit;
}

/** Opnieuw neerzetten vanaf deze server, een andere server of een andere opslag, en dan nog eens nakijken. */
async function herstel(svc: ClusterService, s: ObjectStore, r: Verwijzing): Promise<boolean> {
  const abs = path.join(svc.dataDir, r.p);
  if (!(await pakUit(abs)) && (!(await svc.fetchBlob(r.p)) || !(await pakUit(abs)))) return false;
  const size = fs.statSync(abs).size, hoort = verwachteHash(r);
  if (r.size !== null && size !== r.size) return false;
  if (hoort) { const h = crypto.createHash("sha256"); await pipeline(fs.createReadStream(abs), new Writable({ write(c, _e, cb) { h.update(c as Buffer); cb(); } })); if (h.digest("hex") !== hoort) return false; }
  await zetBlob(svc, s, r.p, abs, size);
  // Ging het weer het archief in, dan is het niet meteen terug te lezen. Wat we stuurden is hierboven nagekeken.
  try { return (await haalEnVergelijk(s, svc.keys.blobs!, r)) !== null; } catch (e) { if (e instanceof InArchief) return true; throw e; }
}
