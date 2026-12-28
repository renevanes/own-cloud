/**
 * Merkt dat iets in je cloud echt vastzit en lost dat zelf op, voor elke taak en niet alleen voor back-ups. Doorloop.ts zorgt al dat een lange
 * stap de rest niet ophoudt; dit is voor een stap die nooit meer klaar komt, en voor een opdracht die niet verder gaat:
 *  - loopt een stap veel langer dan hij ooit nodig heeft, dan geeft deze server de leiding aan de reserve en start hij opnieuw. Opdrachten staan
 *    in de database en gaan daarna verder waar ze waren. Zonder reserve is je cloud een halve minuut weg;
 *  - verandert er aan een opdracht uren niets, dan stopt hij, zodat er een nieuwe kan beginnen;
 *  - helpt het niet, dan houdt dit op (hooguit een paar keer per etmaal) en hoort de eigenaar wat er aan de hand is.
 *
 * Hij kijkt met een eigen klok, buiten de hoofdlus: die kan zelf stilstaan.
 */
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { grenzen } from "../onderhoud/grenzen.js";
import { mag, vertel } from "../onderhoud/keuze.js";
import { OWNER_ID } from "../users.js";
import { isNotLeader } from "./fence.js";
import { place } from "./places.js";
import { loopt, type Proef } from "./proef.js";
import type { ClusterService } from "./service.js";

const MIN = 60_000, UUR = 60 * MIN, ETMAAL = 24 * UUR;
/** Zo lang mag een stap duren, naar het begin van zijn naam. Een volledige back-up van een grote cloud kan een uur kosten, alle bestanden nakijken nog langer. */
const HOOGUIT: [string, number][] = [["reconcile", 12 * UUR], ["prune", 6 * UUR], ["ophalen", 6 * UUR], ["backup", 4 * UUR], ["opslag:", 4 * UUR], ["opdracht:snapshot", 4 * UUR], ["opdracht:update", 4 * UUR], ["", UUR]];
export const hooguit = (naam: string) => HOOGUIT.find(([begin]) => naam.startsWith(begin))![1];
/** Eén ronde van de hoofdlus wacht nergens lang op. Is hij zo lang niet rond, dan staat hij stil. */
const LUS = 30 * MIN;
/** Zo lang mag er aan een opdracht niets veranderen. Elke stap heeft zelf een kortere grens; dit is voor als die iets over het hoofd ziet. */
const OPDRACHT = 6 * UUR;
/** Zo lang wacht hij minstens tussen twee keer ingrijpen. */
const TUSSEN = 2 * UUR;
const SETTING = "vastwacht";

registreerSoort({ id: "cloud.vast", onderdeel: "cloud", naam: "Een taak van je cloud blijft vastzitten", uitleg: "Je cloud lost dit eerst zelf op. Je hoort het alleen als dat een paar keer niet hielp.", eigenaar: true,
  doen: () => ["Kijk bij Bewaking of het werkgeheugen of de schijf bijna vol zit.", "Kijk bij de aanbieder van je opslag of daar een storing is.", "Blijft het zo? Geef het probleem door bij Hulp."], knop: "Naar Bewaking" });

/** Kan deze server zichzelf opnieuw starten? Gezet in main.ts. */
export const vastBron: { herstart: (() => void) | null } = { herstart: null };

export interface Vast { naam: string; titel: string; sinds: number }
/** Wat er nu te lang loopt. */
export function vastgelopen(svc: Pick<ClusterService, "doorloop" | "lusSinds">, nu = Date.now(), factor = 1): Vast | null {
  const stap = svc.doorloop.los().find((s) => nu - s.sinds > hooguit(s.naam) * factor);
  if (stap) return stap;
  return svc.lusSinds && nu - svc.lusSinds > LUS * factor ? { naam: "lus", titel: "Het vaste werk van je cloud", sinds: svc.lusSinds } : null;
}

const bezig = new WeakSet<ClusterService>();
/** Elke halve minuut, alleen op de leider. */
export async function vastRonde(svc: ClusterService, nu = Date.now()) {
  if (!svc.db || !svc.raft.isLeader() || !svc.leaderInit && !svc.lusSinds || bezig.has(svc)) return;
  if (svc.getSetting("cluster_mode") === "sleeping") return;
  bezig.add(svc);
  try {
    const factor = Number(process.env.EIGEN_VAST_FACTOR ?? 1); // alleen voor proeven
    stopOude(svc, nu, factor);
    const v = vastgelopen(svc, nu, factor);
    if (v) await losOp(svc, v, nu, factor);
  } catch (e) { if (!isNotLeader(e)) console.error("vastwacht:", (e as Error).message); } finally { bezig.delete(svc); }
}

/** Opdrachten waar al uren niets aan verandert. Een back-uptest niet: die duurt uren, en begint vanzelf opnieuw als zijn draad stopt. */
function stopOude(svc: ClusterService, nu: number, factor: number) {
  const db = svc.db!;
  const oud = db.prepare(`SELECT id, state FROM cluster_jobs j WHERE status IN ('pending','running') AND type NOT IN ('drill','sleep') AND updated < ?
    AND NOT EXISTS (SELECT 1 FROM cluster_jobs v WHERE v.id = j.after AND v.status IN ('pending','running'))`).all(nu - OPDRACHT * factor) as { id: string; state: string }[];
  for (const o of oud) {
    if (svc.doorloop.loopt(`opdracht:${o.id}`)) continue; // die telt bij vastgelopen()
    if (loopt((JSON.parse(o.state || "{}") as { proef?: Proef }).proef)) continue; // proefdraaien mag een dag duren
    db.prepare("UPDATE cluster_jobs SET status = 'failed', error = 'kwam uren niet verder', updated = ? WHERE id = ?").run(nu, o.id);
    svc.event("vast", `Opdracht ${o.id} kwam uren niet verder en is gestopt. Is hij nog nodig, dan begint je cloud vanzelf opnieuw`, "warn");
  }
}

interface Stand { keren?: number[]; gemeld?: number }
async function losOp(svc: ClusterService, v: Vast, nu: number, factor: number) {
  let stand: Stand = {}; try { stand = (JSON.parse(svc.getSetting(SETTING) || "{}") as Stand) ?? {}; } catch { /* dan opnieuw tellen */ }
  const keren = (stand.keren ?? []).filter((t) => nu - t < ETMAAL), uren = Math.max(1, Math.round((nu - v.sinds) / UUR));
  if (nu - (keren.at(-1) ?? 0) < TUSSEN * factor) return;
  if (!vastBron.herstart || keren.length >= grenzen(svc).keren) {
    if (nu - (stand.gemeld ?? 0) < ETMAAL) return;
    svc.setSettingRaw(SETTING, JSON.stringify({ keren, gemeld: nu }));
    svc.event("vast", `${v.titel} zit al ${uren} uur vast`, "error");
    meld(OWNER_ID, "cloud.vast", { titel: "Een taak van je cloud blijft vastzitten", link: "instellingen/bewaking", sleutel: `vast:${v.naam}:${nu}`,
      tekst: `Het gaat om: ${v.titel}. ${vastBron.herstart ? "Opnieuw starten hielp niet." : "Deze cloud kan zichzelf niet opnieuw starten."} De rest van je cloud werkt gewoon.` });
    return;
  }
  if (!mag(svc, "herstarten", { sleutel: `vast:${v.naam}:${v.sinds}`, titel: "Je cloud opnieuw starten?", tekst: `Een taak zit al ${uren} uur vast: ${v.titel}. Er wordt niets gewist.` }, nu)) return;
  // Eerst onthouden, dan doen: ook de volgende leider telt mee.
  svc.setSettingRaw(SETTING, JSON.stringify({ ...stand, keren: [...keren, nu] }));
  const last = svc.raft.status().lastSeq;
  const reserve = svc.nodes("status = 'ready' AND kind = 'data'").find((n) => { const p = svc.raft.peers.get(n.id); return n.id !== svc.self.id && !!p && nu - p.lastContact < 10_000 && p.ackSeq >= last - 100; });
  svc.event("vast", `${v.titel} zat al ${uren} uur vast. ${reserve ? `${place(reserve)} neemt het over en deze server start opnieuw` : "Je cloud start opnieuw"}`, "warn");
  vertel(svc, "herstarten", { sleutel: `vast:${nu}`, titel: "Je cloud is opnieuw gestart", tekst: `Een taak zat vast: ${v.titel}. Er is niets gewist en je hoeft niets te doen.` });
  if (reserve) await svc.raft.transferTo(reserve.id).catch(() => false);
  vastBron.herstart();
}
