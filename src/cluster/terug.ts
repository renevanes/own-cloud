/**
 * Na een hapering terug naar de hoofdcloud die je koos. Antwoordt die even niet, dan neemt de reserve het over (raft.ts). Is hij terug,
 * dan krijgt hij de leiding weer, maar pas als hij een tijd stabiel is én alles heeft.
 *
 * De rem: elke keer binnen een etmaal wacht hij langer (WACHT), en daarna blijft de reserve het doen. Zo blijft een server die telkens
 * hapert niet heen en weer wisselen. Uitzetten: `terugNaarHoofd: false` in het beleid (Waar draai ik).
 *
 * Ook hier: waaróm de reserve het overnam. Dat vraagt de nieuwe leider aan de vorige zodra die weer antwoordt.
 */
import { lastSeq } from "./changelog.js";
import { place } from "./places.js";
import type { RaftStatus } from "./raft.js";
import type { ClusterService, NodeRow } from "./service.js";
import { rpc } from "./transport.js";
import { HOOFD, nodeInfos, nogKoud } from "./updates.js";
import { VERSION } from "../version.js";

const MIN = 60_000, ETMAAL = 24 * 60 * MIN;
/** Zo lang moet de hoofdcloud stabiel zijn: de eerste, tweede en derde keer binnen een etmaal. Daarna niet meer vanzelf. */
export const WACHT = [10 * MIN, 60 * MIN, 6 * 60 * MIN];
/** Langer dan dit niets gehoord: niet stabiel, de tijd begint opnieuw. */
const STIL_MS = 6000;
/** Soort gebeurtenis; hieraan tellen we ook hoe vaak het al gebeurde. */
const KIND = "terug";

export const wachttijd = (keren: number): number | null => WACHT[keren] ?? null;

interface Stand { term: number; sinds: number | null; gevraagd: boolean }
const standen = new WeakMap<ClusterService, Stand>();

/** De gekozen hoofdcloud. Is die server vervangen door een nieuwe op dezelfde plek, dan is dat voortaan de hoofdcloud. */
function gekozen(svc: ClusterService): NodeRow | undefined {
  const id = svc.getSetting(HOOFD);
  if (!id) return undefined;
  const oud = svc.db!.prepare("SELECT * FROM nodes WHERE id = ?").get(id) as NodeRow | undefined;
  if (oud?.status !== "removed") return oud;
  const nieuw = svc.nodes("status = 'ready' AND kind = 'data'").find((n) => n.provider === oud.provider && n.region === oud.region);
  if (nieuw) svc.setSettingRaw(HOOFD, nieuw.id);
  return nieuw;
}

/** Eén zin voor de gebeurtenissen: wat was er met de vorige leider aan de hand? Tijden zijn duren, dus klokken hoeven niet gelijk te lopen. */
export function oorzaak(naam: string, geleden: number, s: Pick<RaftStatus, "draaitMs" | "haperingen">): string | null {
  if (s.draaitMs === undefined || !s.haperingen) return null; // oudere versie
  // Kan ook erna zijn: een server die iets miste start zelf opnieuw. Dus alleen zeggen wat we zeker weten.
  if (s.draaitMs < geleden + MIN) return `${naam} is opnieuw opgestart, rond of na het moment dat de reserve het overnam`;
  const h = s.haperingen.filter((x) => geleden > x.geleden - MIN && geleden < x.geleden + x.ms + MIN).sort((a, b) => b.ms - a.ms)[0];
  if (h) return `${naam} stond ${Math.round(h.ms / 1000)} seconden stil; daarom nam de reserve het over`;
  return `${naam} draaide door, maar was niet te bereiken; daarom nam de reserve het over`;
}

async function vraagOorzaak(svc: ClusterService, stand: Stand) {
  const w = svc.raft.overgenomen;
  if (stand.gevraagd || !w || w.term !== svc.raft.term) return;
  const n = svc.nodes("status = 'ready'").find((x) => x.id === w.van);
  if (!n?.cluster_url || Date.now() - (svc.raft.peers.get(n.id)?.lastContact ?? 0) > STIL_MS) return;
  const s = await rpc<RaftStatus>(svc.keys.cluster, n.cluster_url, { type: "status" }, 3000).catch(() => null);
  if (!s) return; // volgende ronde opnieuw
  stand.gevraagd = true;
  const zin = oorzaak(place(n), Date.now() - w.ts, s);
  if (zin) svc.event("leader", zin, "warn", s.haperingen?.some((h) => h.wat) ? { traag: s.haperingen.flatMap((h) => (h.wat ? [{ ms: h.ms, wat: h.wat }] : [])) } : undefined);
}

/** Elke paar seconden, alleen op de leider. */
export async function terugRonde(svc: ClusterService, nu = Date.now()) {
  let stand = standen.get(svc);
  if (!stand || stand.term !== svc.raft.term) standen.set(svc, (stand = { term: svc.raft.term, sinds: null, gevraagd: false }));
  await vraagOorzaak(svc, stand);
  if (!svc.raft.isLeader()) return;

  const thuis = gekozen(svc), peer = thuis && svc.raft.peers.get(thuis.id);
  const goed = !!thuis && thuis.id !== svc.self.id && thuis.status === "ready" && thuis.kind === "data"
    && svc.policy().terugNaarHoofd !== false && svc.getSetting("cluster_mode") !== "sleeping"
    && !!peer && nu - peer.lastContact <= STIL_MS && peer.ackSeq >= lastSeq(svc.db!) - 100
    // Nooit terug naar een server die nog op een andere versie draait.
    && nodeInfos(svc)[thuis.id]?.version === VERSION();
  if (!goed) { stand.sinds = null; return; }
  stand.sinds ??= nu;

  const factor = Number(process.env.EIGEN_TERUG_FACTOR ?? 1); // alleen voor proeven
  const keren = (svc.db!.prepare("SELECT COUNT(*) AS n FROM cluster_events WHERE kind = ? AND level = 'info' AND ts > ?").get(KIND, nu - ETMAAL) as { n: number }).n;
  const wacht = wachttijd(keren);
  if (wacht === null) {
    const gemeld = svc.db!.prepare("SELECT 1 FROM cluster_events WHERE kind = ? AND level = 'warn' AND ts > ?").get(KIND, nu - ETMAAL);
    if (!gemeld) svc.event(KIND, `${place(thuis)} haperde te vaak. De reserve blijft voorlopig je hoofdcloud`, "warn");
    return;
  }
  if (nu - stand.sinds < wacht * factor) return;
  // Niet midden in een update of verhuizing. Een back-uptest duurt uren en gaat bij de nieuwe leider verder waar hij was.
  if (svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type NOT IN ('drill','snapshot')").get()) return;
  if (await nogKoud(svc, thuis) || !svc.raft.isLeader()) return;
  stand.sinds = null; // mislukt het, dan begint het wachten opnieuw
  svc.event(KIND, `${place(thuis)} is weer stabiel en neemt de leiding terug`);
  if (!(await svc.raft.transferTo(thuis.id).catch(() => false)) && svc.raft.isLeader()) svc.event("leader", `${place(thuis)} kon de leiding niet overnemen; later opnieuw`, "warn");
}
