/**
 * De back-uptest (de opdracht `drill`): de database terughalen uit elke opslag apart, en elk bestand daar nakijken.
 *
 * Bij een grote cloud duurt dat lang. Daarom loopt hij naast de hoofdlus van de leider, en nooit erin: zolang die lus wacht, gaan er geen
 * wijzigingen naar de opslag, komt er geen volledige back-up en gaat bijwerken niet verder. De opdracht zelf kijkt elke ronde alleen of er een
 * opslag getest moet worden, of dat alles klaar is.
 *
 * Elke opslag die klaar is, staat meteen in de opdracht. Wisselt de leiding of start de server opnieuw, dan gaat de test verder bij de
 * eerste opslag die nog niet klaar was. Op dezelfde server slaat hij daar over wat al is nagekeken (backuptesttussenstand.ts).
 *
 * Een test die niets terugvindt, is nooit "gelukt" (testuitslag.ts). Staat er wel iets in je cloud, dan is hij mislukt.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { noteer } from "../centraallog/vang.js";
import { adem, zwaar } from "../druk.js";
import { rustigWeg } from "../schijfbeurten.js";
import { testApart, type Gelezen, type Voortgang } from "./backuptestdraad.js";
import { elders, KanNiet, kiesReserve, ReserveWeg, stilgezet, stopHier, testDaar } from "./backuptestreserve.js";
import { ruimTussenstand, tussenstandVan } from "./backuptesttussenstand.js";
import { lastSeq } from "./changelog.js";
import { isNotLeader } from "./fence.js";
import { toen, type Toen } from "./backupdoelen.js";
import { kijkNa, type Nagekeken } from "./backupheel.js";
import { misZin, type BlobProof } from "./recovery.js";
import { place } from "./places.js";
import type { ClusterService, NodeRow } from "./service.js";
import { kenmerk, type ObjectStore } from "./stores.js";
import { heeftInhoud, NIVEAU, plekLeeg, type Inhoud, type Oordeel } from "./testuitslag.js";

export interface PlekProef { store: string; ok: boolean; /** Er kwam niets terug, en er was ook niets. */ leeg?: boolean; detail: string; seq?: number; lastTs?: number | null; durationMs: number; blobs?: BlobProof; /** Wat je cloud zelf vond bij de bestanden die niet goed terugkwamen. */ nagekeken?: Nagekeken; inhoud?: Inhoud;
  /** Waar deze opslag echt is, en hoe je cloud eruitzag toen deze test klaar was: na een update hoort de uitslag bij de nieuwe versie. */ kenmerk?: string; toen?: Toen }
/** De opslag die nu aan de beurt is. `keer`: zo vaak begon hij eraan; na een herstart gaat hij verder of begint hij opnieuw (`eerder`). Zonder `van` haalt hij de database nog terug. */
export interface Bezig extends Partial<Voortgang> { store: string; begin: number; keer: number }
interface Stand { results?: PlekProef[]; nu?: Bezig }
type Uitkomst = { state?: Record<string, unknown>; done?: boolean; fail?: string } | void;

/** Zo vaak gaat de tussenstand naar de database, voor een server die het overneemt. Op het scherm loopt hij elke paar tellen mee. */
const BEWAAR_MS = 60_000;
/** Zo lang wacht de test hooguit tot wat er al in je cloud staat ook in deze opslag staat. */
const BIJ_MS = 60_000;
/** De leiding is weg of er begint een update: geen uitslag, daarna gaat deze opslag verder. */
class Afgebroken extends Error {}

/** Er loopt hier een test van één opslag; null als hij nog moet wachten (druk.ts). */
const bezig = new WeakMap<ClusterService, Bezig | null>();
/** Bij deze opdracht en opslag zei de reserve dat hij het niet kan. */
const kanDaarNiet = new WeakMap<ClusterService, string>();
/** Is de leiding echt weg? Na even haperen kan een leider een paar tellen niet schrijven; daarvoor hoeft de test niet opnieuw. */
const leidingWeg = (svc: ClusterService) => !svc.raft.isLeader() && svc.raft.leaderId !== svc.self.id;

const lees = (tekst: string | null | undefined): Stand => { try { return (JSON.parse(tekst ?? "{}") as Stand) ?? {}; } catch { return {}; } };

/** De back-uptest die loopt of wacht. */
export const lopendeTest = (db: Database.Database) => db.prepare("SELECT id FROM cluster_jobs WHERE type = 'drill' AND status IN ('pending','running') ORDER BY created LIMIT 1").pluck().get() as string | undefined;
/** Een test die al loopt of wacht en al deze opslagplaatsen nakijkt; zonder `stores` moet hij ze allemaal doen. */
export const zelfdeTest = (db: Database.Database, stores?: string[]) => (db.prepare("SELECT id, params FROM cluster_jobs WHERE type = 'drill' AND status IN ('pending','running') ORDER BY created").all() as { id: string; params: string | null }[])
  .find((j) => { const van = JSON.parse(j.params ?? "{}").stores as string[] | undefined; return !van || !!stores?.every((s) => van.includes(s)); })?.id;
/** Hoe ver de back-uptest is die nu loopt of wacht; null als er geen is. */
export function testStand(svc: ClusterService): { sinds: number; klaar: PlekProef[]; nu: Bezig | null; /** Welke opslagplaatsen deze test nakijkt. */ stores: string[] } | null {
  const job = svc.db!.prepare("SELECT created, state, params FROM cluster_jobs WHERE type = 'drill' AND status IN ('pending','running') ORDER BY created LIMIT 1").get() as { created: number; state: string | null; params: string | null } | undefined;
  if (!job) return null;
  const s = lees(job.state), { stores } = (lees(job.params) as { stores?: string[] });
  return { stores: svc.stores.map((x) => x.name).filter((n) => !stores || stores.includes(n)), sinds: job.created, klaar: s.results ?? [], nu: bezig.get(svc) ?? s.nu ?? null };
}

/** Een update gaat voor. De test wacht erop, en de update nooit op de test. */
const update = (db: Database.Database) => !!db.prepare("SELECT 1 FROM cluster_jobs WHERE type = 'update' AND status IN ('pending','running')").get();

/**
 * `vers` in de opdracht: deze test moet na de aanvraag begonnen zijn, de uitslag van een andere telt niet (profiel.ts haalt daarna iets weg).
 * `stores`: alleen deze opslagplaatsen; anders allemaal. De vaste ronde (backupronde.ts) neemt er één per keer.
 */
export function backuptestStap(svc: ClusterService, params: { vers?: boolean; stores?: string[] }, job: { id: string; created: number }): Uitkomst {
  if (bezig.has(svc)) return;
  const db = svc.db!, wil = svc.stores.filter((s) => !params.stores || params.stores.includes(s.name));
  if (params.stores && !wil.length) return { done: true }; // intussen losgekoppeld
  if (!params.vers) {
    // Is er na deze aanvraag al een test afgerond, dan is dit dezelfde vraag nog een keer.
    const al = db.prepare("SELECT level, data FROM cluster_events WHERE kind = 'drill' AND ts >= ? ORDER BY id DESC LIMIT 1").get(job.created) as { level: string; data: string | null } | undefined;
    const had = (JSON.parse(al?.data ?? "[]") as PlekProef[]) ?? [];
    if (al && wil.every((s) => had.some((r) => r.store === s.name))) return rond(al.level !== "error", had);
  }
  if (update(db)) return;
  // Eén test tegelijk, helemaal tot het eind: anders beginnen er twee om en om bij dezelfde opslag.
  const eerst = db.prepare("SELECT id FROM cluster_jobs WHERE type = 'drill' AND status = 'running' ORDER BY created, id LIMIT 1").pluck().get();
  if (eerst && eerst !== job.id) return;
  // Rechtstreeks uit de database: de opdracht die we kregen kan ouder zijn dan de laatste uitslag.
  const { results: alle = [], nu: vorige } = lees(db.prepare("SELECT state FROM cluster_jobs WHERE id = ?").pluck().get(job.id) as string | undefined);
  const results = alle.filter((r) => wil.some((s) => s.name === r.store)), st = wil.find((s) => !results.some((r) => r.store === s.name));
  if (st) {
    bezig.set(svc, null);
    const bewaar = (s: Stand) => db.prepare("UPDATE cluster_jobs SET state = ?, updated = ? WHERE id = ? AND status IN ('pending','running')").run(JSON.stringify(s), Date.now(), job.id);
    ruimTussenstand(svc.dataDir, job.id);
    const daar = kanDaarNiet.get(svc) === `${job.id} ${st.name}` ? null : kiesReserve(svc);
    // Pas als hij echt aan de beurt is: wachten op de rem of op een andere taak telt niet als opnieuw beginnen.
    void (daar ? elders : (fn: () => Promise<PlekProef>) => zwaar("backuptest", fn))(() => {
      const nu: Bezig = { store: st.name, begin: Date.now(), keer: vorige?.store === st.name ? vorige.keer + 1 : 1 };
      let bewaard = Date.now(); bezig.set(svc, nu); bewaar({ results, nu });
      return testOpslag(svc, st, job.id, daar, (v) => {
        Object.assign(nu, v);
        if (Date.now() - bewaard < BEWAAR_MS) return;
        bewaard = Date.now();
        try { bewaar({ results, nu }); } catch (e) { if (!isNotLeader(e)) console.error("back-uptest:", (e as Error).message); } // de test zelf merkt het bij het volgende bestand
      });
    })
      .then(async (r) => {
        if (!r) return;
        while (!svc.raft.isLeader() && !leidingWeg(svc)) await new Promise((k) => setTimeout(k, 250));
        // Een paar bestanden mis: meteen zelf bekijken en zo nodig opnieuw neerzetten. De uitslag van deze test blijft zoals hij was.
        if (r.blobs?.mis?.length) r.nagekeken = await kijkNa(svc, st, r.blobs.mis).catch(() => undefined);
        bewaar({ results: [...results, { ...r, kenmerk: kenmerk(st.config), toen: toen(svc) }] });
      })
      .catch((e) => { if (!(e instanceof Afgebroken) && !isNotLeader(e)) console.error("back-uptest:", (e as Error).message); })
      .finally(() => bezig.delete(svc));
    return { state: { results, ...(vorige ? { nu: vorige } : {}) } };
  }
  const mis = results.filter((r) => !r.ok), uit: Oordeel = !results.length || mis.length ? "mis" : results.some(plekLeeg) ? "leeg" : "goed";
  svc.event("drill", uit === "leeg" ? "Back-uptest: je cloud was nog leeg, dus er viel niets terug te halen" : uit === "goed"
    ? `Back-uptest geslaagd: herstellen uit ${results.length === 1 ? "de opslag" : `alle ${results.length} opslagplaatsen`} werkt`
    : `Back-uptest mislukt voor ${mis.map((r) => `${r.store} (${r.detail})`).join(", ")}`, NIVEAU[uit], results);
  svc.manifestDirty = true;
  ruimTussenstand(svc.dataDir);
  return rond(uit !== "mis", results);
}
const rond = (ok: boolean, results: PlekProef[]) => (ok ? { done: true, state: { results } } : { fail: "herstel uit een of meer opslagplaatsen mislukt", state: { results } });

const duurde = (ms: number) => { const sec = Math.round(ms / 1000); return sec === 1 ? "1 seconde" : sec < 90 ? `${sec} seconden` : `${Math.round(sec / 60)} minuten`; };
/** Eén regel in het logboek: waar de tijd in ging zitten. */
const verslag = (naam: string, waar: string, { blobs, eerder, duur }: Gelezen) => `Back-uptest van ${naam} klaar na ${duurde(duur.eerder + duur.database + duur.bestanden)}. Database terughalen: ${duurde(duur.database)}. `
  + `${blobs.total} bestanden nakijken (${(blobs.bytes / 1e9).toFixed(1)} GB): ${duurde(duur.bestanden)}, waarvan ${duurde(duur.gewacht)} wachten op ander werk. Al nagekeken vóór een herstart: ${eerder}. Getest op: ${waar}`;

async function testOpslag(svc: ClusterService, st: ObjectStore, opdracht: string, daar: NodeRow | null, ver: (v: Voortgang) => void): Promise<PlekProef> {
  const stop = () => leidingWeg(svc) || update(svc.db!), t0 = Date.now(), gevuld = heeftInhoud(svc.db!), stand = lastSeq(svc.db!);
  // Wat er nu staat, hoort er straks uit te komen. Is dat net opgeslagen, dan is het nog onderweg.
  while (gevuld && !stop() && (svc.storeProgress.get(st.name) ?? 0) < stand && Date.now() - t0 < BIJ_MS) await new Promise((r) => setTimeout(r, 250));
  // Vooraf: intussen gaan er gewoon nieuwe wijzigingen naar deze opslag.
  const verwacht = svc.storeProgress.get(st.name) ?? 0;
  try {
    const r = await (daar ? testDaar(svc, daar, { opdracht, store: st.name, verwacht }, () => { if (stop() || stilgezet()) throw new Afgebroken(); }, ver) : zelf(svc, st, opdracht, verwacht, stop, ver)), { blobs, inhoud, leeg, duur } = r;
    noteer("info", "taak", verslag(st.name, daar ? place(daar) : "de hoofdcloud", r));
    const durationMs = Date.now() - t0 + duur.eerder;
    if (leeg && gevuld) return { store: st.name, ok: false, seq: r.seq, lastTs: r.lastTs, durationMs, detail: "leeg, terwijl er wel gegevens in je cloud staan" };
    return { store: st.name, ok: blobs.missing === 0 && blobs.damaged === 0, seq: r.seq, lastTs: r.lastTs, durationMs, blobs, inhoud, leeg,
      detail: `seq ${r.seq}, ${inhoud.mails} mails, ${inhoud.afspraken} afspraken, ${inhoud.fotos} foto's, ${inhoud.bestanden} in Bestanden, ${blobs.checked}/${blobs.total} bestanden gecontroleerd${blobs.archief ? `, ${blobs.archief} in het archief` : ""}${blobs.missing || blobs.damaged ? `; ${misZin(blobs)}` : ""}` };
  } catch (e) {
    if (daar && e instanceof KanNiet) { kanDaarNiet.set(svc, `${opdracht} ${st.name}`); noteer("info", "taak", `De back-uptest kan niet op ${place(daar)}: ${e.message}. De hoofdcloud doet het zelf`); }
    if (e instanceof Afgebroken || e instanceof KanNiet || e instanceof ReserveWeg || stop()) throw new Afgebroken();
    return { store: st.name, ok: false, detail: (e as Error).message, durationMs: Date.now() - t0 };
  }
}

/** Op deze server zelf. */
async function zelf(svc: ClusterService, st: ObjectStore, opdracht: string, verwacht: number, stop: () => boolean, ver: (v: Voortgang) => void): Promise<Gelezen> {
  await stopHier(svc);
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "drill-"));
  let even: Promise<void> | null = null;
  const tussendoor = async () => { await (even ??= adem(stop).finally(() => { even = null; })); if (stop()) throw new Afgebroken(); };
  try { return await testApart({ store: st.config, db: svc.keys.db!, blobs: svc.keys.blobs!, map, verwacht, tussenstand: tussenstandVan(svc.dataDir, opdracht, st.config) }, tussendoor, ver); }
  finally { await rustigWeg(map); }
}
