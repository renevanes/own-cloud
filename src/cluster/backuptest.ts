/**
 * De back-uptest (de opdracht `drill`): de database terughalen uit elke opslag apart, en elk bestand daar nakijken.
 *
 * Bij een grote cloud duurt dat lang. Daarom loopt hij naast de hoofdlus van de leider, en nooit erin: zolang die lus wacht, gaan er geen
 * wijzigingen naar de opslag, komt er geen volledige back-up en gaat bijwerken niet verder. De opdracht zelf kijkt elke ronde alleen of er een
 * opslag getest moet worden, of dat alles klaar is.
 *
 * Elke opslag die klaar is, staat meteen in de opdracht. Wisselt de leiding of start de server opnieuw, dan gaat de test verder bij de
 * eerste opslag die nog niet klaar was. Op dezelfde server slaat hij daar over wat al is nagekeken (backuptesttussenstand.ts).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { noteer } from "../centraallog/vang.js";
import { adem, zwaar } from "../druk.js";
import { testApart, type Gelezen } from "./backuptestdraad.js";
import { ruimTussenstand, tussenstandVan } from "./backuptesttussenstand.js";
import { isNotLeader } from "./fence.js";
import type { BlobProof } from "./recovery.js";
import type { ClusterService } from "./service.js";
import type { ObjectStore } from "./stores.js";

export interface PlekProef { store: string; ok: boolean; detail: string; seq?: number; lastTs?: number | null; durationMs: number; blobs?: BlobProof; inhoud?: Record<string, number> }
interface Stand { results?: PlekProef[] }
type Uitkomst = { state?: Record<string, unknown>; done?: boolean; fail?: string } | void;

/** De leiding is weg: geen uitslag, de volgende leider test deze opslag opnieuw. */
class Afgebroken extends Error {}

/** Er loopt hier een test van één opslag. */
const bezig = new WeakSet<ClusterService>();

const lees = (tekst: string | null | undefined): Stand => { try { return (JSON.parse(tekst ?? "{}") as Stand) ?? {}; } catch { return {}; } };
/** De back-uptest die loopt of wacht. */
export const lopendeTest = (db: Database.Database) => db.prepare("SELECT id FROM cluster_jobs WHERE type = 'drill' AND status IN ('pending','running') ORDER BY created LIMIT 1").pluck().get() as string | undefined;

/** `vers` in de opdracht: deze test moet na de aanvraag begonnen zijn, de uitslag van een andere telt niet (profiel.ts haalt daarna iets weg). */
export function backuptestStap(svc: ClusterService, params: { vers?: boolean }, job: { id: string; created: number }): Uitkomst {
  if (bezig.has(svc)) return;
  const db = svc.db!;
  if (!params.vers) {
    // Is er na deze aanvraag al een test afgerond, dan is dit dezelfde vraag nog een keer.
    const al = db.prepare("SELECT level, data FROM cluster_events WHERE kind = 'drill' AND ts >= ? ORDER BY id DESC LIMIT 1").get(job.created) as { level: string; data: string | null } | undefined;
    if (al) return rond(al.level === "info", (JSON.parse(al.data ?? "[]") as PlekProef[]) ?? []);
  }
  // Eén test tegelijk, helemaal tot het eind: anders beginnen er twee om en om bij dezelfde opslag.
  const eerst = db.prepare("SELECT id FROM cluster_jobs WHERE type = 'drill' AND status = 'running' ORDER BY created, id LIMIT 1").pluck().get();
  if (eerst && eerst !== job.id) return;
  // Rechtstreeks uit de database: de opdracht die we kregen kan ouder zijn dan de laatste uitslag.
  const alle = lees(db.prepare("SELECT state FROM cluster_jobs WHERE id = ?").pluck().get(job.id) as string | undefined).results ?? [];
  const results = alle.filter((r) => svc.stores.some((s) => s.name === r.store)), st = svc.stores.find((s) => !results.some((r) => r.store === s.name));
  if (st) {
    bezig.add(svc);
    ruimTussenstand(svc.dataDir, job.id);
    void zwaar("backuptest", () => testOpslag(svc, st, job.id))
      .then((r) => { if (r) db.prepare("UPDATE cluster_jobs SET state = ?, updated = ? WHERE id = ? AND status IN ('pending','running')").run(JSON.stringify({ results: [...results, r] }), Date.now(), job.id); })
      .catch((e) => { if (!(e instanceof Afgebroken) && !isNotLeader(e)) console.error("back-uptest:", (e as Error).message); })
      .finally(() => bezig.delete(svc));
    return { state: { results } };
  }
  const mis = results.filter((r) => !r.ok), ok = results.length > 0 && !mis.length;
  svc.event("drill", ok
    ? `Back-uptest geslaagd: herstellen uit ${results.length === 1 ? "de opslag" : `alle ${results.length} opslagplaatsen`} werkt`
    : `Back-uptest mislukt voor ${mis.map((r) => `${r.store} (${r.detail})`).join(", ")}`, ok ? "info" : "error", results);
  svc.manifestDirty = true;
  ruimTussenstand(svc.dataDir);
  return rond(ok, results);
}
const rond = (ok: boolean, results: PlekProef[]) => (ok ? { done: true, state: { results } } : { fail: "herstel uit een of meer opslagplaatsen mislukt", state: { results } });

const duurde = (ms: number) => { const sec = Math.round(ms / 1000); return sec === 1 ? "1 seconde" : sec < 90 ? `${sec} seconden` : `${Math.round(sec / 60)} minuten`; };
/** Eén regel in het logboek: waar de tijd in ging zitten. */
const verslag = (naam: string, { blobs, eerder, duur }: Gelezen) => `Back-uptest van ${naam} klaar na ${duurde(duur.eerder + duur.database + duur.bestanden)}. Database terughalen: ${duurde(duur.database)}. `
  + `${blobs.total} bestanden nakijken (${(blobs.bytes / 1e9).toFixed(1)} GB): ${duurde(duur.bestanden)}, waarvan ${duurde(duur.gewacht)} wachten op ander werk. Al nagekeken vóór een herstart: ${eerder}`;

async function testOpslag(svc: ClusterService, st: ObjectStore, opdracht: string): Promise<PlekProef> {
  const stop = () => !svc.raft.isLeader(), t0 = Date.now();
  // Vooraf: intussen gaan er gewoon nieuwe wijzigingen naar deze opslag.
  const verwacht = svc.storeProgress.get(st.name) ?? 0, tmp = fs.mkdtempSync(path.join(os.tmpdir(), "drill-"));
  let even: Promise<void> | null = null;
  const tussendoor = async () => { await (even ??= adem(stop).finally(() => { even = null; })); if (stop()) throw new Afgebroken(); };
  try {
    const r = await testApart({ store: st.config, db: svc.keys.db!, blobs: svc.keys.blobs!, map: tmp, verwacht, tussenstand: tussenstandVan(svc.dataDir, opdracht, st.config) }, tussendoor), { blobs, aantal, duur } = r;
    noteer("info", "taak", verslag(st.name, r));
    return { store: st.name, ok: blobs.missing === 0 && blobs.damaged === 0, seq: r.seq, lastTs: r.lastTs, durationMs: Date.now() - t0 + duur.eerder, blobs, inhoud: { mails: aantal.messages, afspraken: aantal.events, fotos: aantal.photos, bestanden: aantal.files },
      detail: `seq ${r.seq}, ${aantal.messages} mails, ${aantal.events} afspraken, ${aantal.photos} foto's, ${aantal.files} in Bestanden, ${blobs.checked}/${blobs.total} bestanden gecontroleerd${blobs.archief ? `, ${blobs.archief} in het archief` : ""}; ${blobs.missing} ontbreken, ${blobs.damaged} beschadigd` };
  } catch (e) {
    if (e instanceof Afgebroken || stop()) throw new Afgebroken();
    return { store: st.name, ok: false, detail: (e as Error).message, durationMs: Date.now() - t0 };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
