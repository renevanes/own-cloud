/**
 * Ingrepen aan een server, met een vangnet: je cloud begint er alleen aan als de andere servers meedoen, alles in de opslag staat en er een
 * verse volledige back-up is. De oude schijf blijft daarna bewaard; voorgoed weggooien gebeurt alleen na een ja van de eigenaar.
 */
import { resolve4 } from "node:dns/promises";
import { lastSeq } from "../cluster/changelog.js";
import { zelfToegevoegd } from "../cluster/eigeneisen.js";
import { opvolger } from "../cluster/opvolger.js";
import { place } from "../cluster/places.js";
import type { ClusterService, NodeRow } from "../cluster/service.js";
import { fetchNodeInfo, localNodeInfo, nodeInfos } from "../cluster/updates.js";
import { MAG_MISSEN, oudeSchijf } from "../cluster/zelfdeserver.js";
import { geremd } from "../druk.js";
import { grenzen } from "./grenzen.js";
import { klaar, mag, vertel } from "./keuze.js";

const MIN = 60_000, UUR = 60 * MIN;
/** Zo vers moet de volledige back-up zijn, en zo lang wachten we op het vangnet voordat de eigenaar mag beslissen. */
const VERS = 6 * UUR, GEDULD = 2 * UUR;
/** Minder vrij dan dit deel, een etmaal lang en ook na het opruimen (schijfwacht.ts): dan helpt alleen een schone schijf. */
const VOL = 0.1, VOL_NA = 24 * UUR, SETTING = "volle_reserve";
const job = async (svc: ClusterService, soort: "snapshot" | "move", p: Record<string, unknown>) => (await import("../cluster/jobs.js")).createJob(svc, soort, p);
const loopt = (svc: ClusterService, soorten: string[]) => (svc.db!.prepare("SELECT type FROM cluster_jobs WHERE status IN ('pending','running')").pluck().all() as string[]).some((t) => soorten.includes(t));

/** Lukt de back-up niet, dan niet elke paar seconden opnieuw. */
const gevraagd = new WeakMap<ClusterService, number>();

/** Waarom een ingreep aan deze server nu nog niet veilig is, of null. Ontbreekt alleen de back-up, dan begint die meteen. */
export async function vangnet(svc: ClusterService, server: string, nu = Date.now()): Promise<string | null> {
  if (loopt(svc, ["spawn", "move", "remove", "update", "sleep"])) return "je cloud is nog met een server bezig";
  if (svc.nodes("status = 'ready'").some((n) => n.id !== svc.self.id && n.id !== server && nu - (svc.raft.peers.get(n.id)?.lastContact ?? 0) > MIN)) return "een andere server antwoordt nu niet";
  if (!svc.stores.length) return "er is geen opslag met een back-up";
  const last = lastSeq(svc.db!);
  if (!svc.stores.some((s) => (svc.storeProgress.get(s.name) ?? 0) >= last - 1000)) return "de laatste wijzigingen staan nog niet in de opslag";
  if (nu - svc.lastSnapshotAt > VERS) {
    if (!loopt(svc, ["snapshot"]) && !geremd("backup") && nu - (gevraagd.get(svc) ?? 0) > 10 * MIN) { gevraagd.set(svc, nu); await job(svc, "snapshot", {}); }
    return "er komt eerst een verse volledige back-up";
  }
  return null;
}

const wacht = new WeakMap<ClusterService, Map<string, number>>();
/**
 * Mag deze stille server nu vervangen worden? Lukt het vangnet na twee uur nog niet, of kan de oude schijf bij deze aanbieder niet bewaard
 * blijven, dan beslist de eigenaar, wat hij ook koos: zo wacht het nooit voorgoed en gaat er nooit ongevraagd iets weg.
 */
export async function magVervangen(svc: ClusterService, n: NodeRow, naar: string, nu = Date.now()): Promise<boolean> {
  const sinds = wacht.get(svc) ?? new Map<string, number>(); wacht.set(svc, sinds);
  const kan = n.kind !== "data" || !n.server_id || !!svc.provider(n.provider).destroyKeepDisk, waarom = await vangnet(svc, n.id, nu);
  if (!waarom) sinds.delete(n.id);
  else {
    if (!sinds.has(n.id)) sinds.set(n.id, nu);
    if (nu - sinds.get(n.id)! < GEDULD) return false;
  }
  const eigen = zelfToegevoegd(n), begin = `Hij geeft al lang geen antwoord. De nieuwe komt in ${naar} en krijgt alle gegevens.`;
  const tekst = `${begin} ${eigen ? "Je eigen machine doet daarna niet meer mee; wat erop staat blijft staan." : "Daarna gaat de oude server weg."}`;
  return mag(svc, "vervangen", { sleutel: `${n.id}:${n.server_id}`, titel: `${place(n)} vervangen door een nieuwe server?`, altijd: !!waarom || !kan,
    tekst: waarom ? `${tekst} Let op: ${waarom}.` : eigen ? tekst : kan ? `${tekst} Zijn schijf blijft bewaard.` : `${tekst} Zijn schijf kan bij deze aanbieder niet bewaard blijven.` }, nu);
}

/** Een dataserver een schone schijf geven; is het de hoofdcloud, dan neemt de reserve het zolang over. Geeft wat er gebeurde: begonnen, gevraagd, of waarom het nu niet kan. */
export async function schoonmaken(svc: ClusterService, n: NodeRow, reden: string, zoek: (h: string) => Promise<string[]> = resolve4, nu = Date.now(), vraagInfo: (s: ClusterService, n: NodeRow) => Promise<{ mist?: number; kwijt?: number }> = fetchNodeInfo): Promise<{ begonnen?: true; vraag?: true; niet?: string }> {
  const prov = n.server_id ? svc.provider(n.provider) : null, hoofd = n.id === svc.self.id;
  // Wie al die tijd het werk doet: bezoekers moeten die kunnen vinden, en hij moet alles hebben.
  const blijft = hoofd ? opvolger(svc, { nu }) : svc.nodes("status = 'ready' AND kind = 'data'").find((x) => x.id === svc.self.id);
  if (n.kind !== "data" || n.status !== "ready" || !prov?.rebuild || !prov.looseDisks) return { niet: "deze server kan geen schone schijf krijgen" };
  if (hoofd && !blijft) return { niet: "er is geen reserve die het werk kan overnemen" };
  if (nu - (svc.raft.peers.get(hoofd ? blijft!.id : n.id)?.lastContact ?? 0) > MIN) return { niet: "de reserve antwoordt nu niet" };
  if (hoofd) {
    const info = await vraagInfo(svc, blijft!).catch(() => null), mist = info?.mist === undefined ? undefined : info.mist - (info.kwijt ?? 0);
    if (mist === undefined || mist > MAG_MISSEN) return { niet: mist ? `de reserve haalt nog ${mist} bestanden op` : "de reserve antwoordt nu niet" };
  }
  if (!svc.cfg.domain || !blijft?.ipv4 || !(await zoek(`cloud.${svc.cfg.domain}`).catch(() => [] as string[])).includes(blijft.ipv4)) return { niet: hoofd ? "de DNS-regel van je domein wijst nog niet naar je reserve" : "de DNS-regel van je domein wijst nog niet naar je hoofdcloud" };
  if ((await prov.looseDisks(oudeSchijf(svc.cfg.cluster))).length) return { niet: "er staat nog een oude schijf van de vorige keer" };
  const waarom = await vangnet(svc, n.id, nu);
  if (waarom) return { niet: waarom };
  const titel = `${place(n)} een schone schijf geven?`;
  if (!mag(svc, "schoonmaken", { sleutel: `${n.id}:${n.server_id}`, titel, tekst: hoofd ? `${reden} Je reserve doet zolang het werk; je cloud is een halfuur zonder reserve. De oude schijf blijft bewaard.` : `${reden} Je cloud werkt door, maar is een halfuur zonder reserve. De oude schijf blijft bewaard.` }, nu)) return { vraag: true };
  klaar(svc, `schoonmaken:${n.id}`);
  await job(svc, "move", { nodeId: n.id, kind: "data", zelfde: true });
  vertel(svc, "schoonmaken", { sleutel: `${n.id}:${nu}`, titel: `${place(n)} krijgt een schone schijf`, tekst: "Je cloud werkt door. De oude schijf blijft bewaard tot je zegt dat hij weg mag." });
  return { begonnen: true };
}

export const VANUIT_GITHUB = ["reserve-herstarten", "reserve-vervangen", "reserve-schone-schijf", "hoofd-schone-schijf"] as const;
/** Onderhoud vraagt vanuit GitHub om een ingreep. Je cloud kijkt zelf of het nodig en veilig is, en houdt zich aan de keuze van de eigenaar. */
export async function opVerzoek(svc: ClusterService, wat: (typeof VANUIT_GITHUB)[number], nu = Date.now()): Promise<{ begonnen?: true; vraag?: true; niet?: string }> {
  if (wat === "hoofd-schone-schijf") {
    // Het verzoek kan nog eens aankomen bij de reserve, die net de leiding kreeg omdat het al loopt: die is zelf niet aan de beurt.
    if (loopt(svc, ["move"])) return { begonnen: true };
    const zelf = svc.nodes("status = 'ready' AND kind = 'data'").find((x) => x.id === svc.self.id);
    return zelf ? schoonmaken(svc, zelf, "Zo krijgt hij de nieuwste inrichting, met versleuteling waar dat kan.", undefined, nu) : { niet: "je cloud is nog aan het opstarten" };
  }
  // Met meer dan één reserve gaat het om die het nodig heeft: de volste, of die het langst niets liet horen.
  const infos = nodeInfos(svc), vrij = (x: NodeRow) => { const r = infos[x.id]?.ruimte; return r ? r.vrij / r.totaal : 1; }, contact = (x: NodeRow) => svc.raft.peers.get(x.id)?.lastContact ?? 0;
  const n = svc.nodes("status = 'ready' AND kind = 'data'").filter((x) => x.id !== svc.self.id).sort((a, b) => (wat === "reserve-schone-schijf" ? vrij(a) - vrij(b) : 0) || contact(a) - contact(b))[0];
  if (!n?.server_id) return { niet: "er is geen reserve" };
  if (wat === "reserve-schone-schijf") return schoonmaken(svc, n, "Zijn schijf zit vol met iets waar je cloud zelf niet bij kan.", undefined, nu);
  if (nu - Math.max(svc.raft.peers.get(n.id)?.lastContact ?? 0, svc.raft.status().leaderSince ?? nu) < grenzen(svc).herstart * MIN) return { niet: "de reserve liet kort geleden nog van zich horen; dit is niet nodig" };
  if (loopt(svc, ["spawn", "move", "remove", "update"])) return { niet: "je cloud is nog met een server bezig" };
  if (wat === "reserve-herstarten") {
    const prov = svc.provider(n.provider), keer = `${n.id}:${Math.floor(nu / UUR)}`;
    if (!prov.restart) return { niet: "je cloud kan deze server niet zelf opnieuw starten" };
    if (!mag(svc, "herstarten", { sleutel: keer, titel: `${place(n)} opnieuw starten?`, tekst: `Hij geeft al langer dan ${grenzen(svc).herstart} minuten geen antwoord. Er wordt niets gewist.` }, nu)) return { vraag: true };
    await prov.restart(n.server_id, true);
    svc.event("onderhoud", `${place(n)} is opnieuw gestart omdat hij niet antwoordde`, "warn");
    vertel(svc, "herstarten", { sleutel: keer, titel: `${place(n)} is opnieuw gestart`, tekst: "Hij gaf te lang geen antwoord. Er is niets gewist." });
    return { begonnen: true };
  }
  const { choosePlacement } = await import("../cluster/jobs.js"), naar = choosePlacement(svc, n.kind, { provider: n.provider, region: n.region });
  if (!naar) return { niet: "er is geen plek ingesteld voor een nieuwe server" };
  const waarom = await vangnet(svc, n.id, nu);
  if (waarom) return { niet: waarom };
  if (!(await magVervangen(svc, n, place(naar), nu))) return { vraag: true };
  klaar(svc, `vervangen:${n.id}`);
  await job(svc, "move", { nodeId: n.id, to: naar, kind: n.kind, bewaar: true });
  vertel(svc, "vervangen", { sleutel: `${n.id}:${n.server_id}`, titel: `${place(n)} wordt vervangen`, tekst: "Je cloud werkt gewoon door. De schijf van de oude server blijft zo mogelijk bewaard." });
  return { begonnen: true };
}

/** Elke paar minuten, alleen op de leider. */
export async function ingreepRonde(svc: ClusterService, nu = Date.now(), zoek?: (h: string) => Promise<string[]>, vraagInfo: Vraag = fetchNodeInfo) {
  if (svc.getSetting("cluster_mode") === "sleeping") return;
  // Een reserve die vol blijft, ook nadat hij zelf opruimde.
  const infos = nodeInfos(svc), vol = svc.nodes("status = 'ready' AND kind = 'data'").find((n) => { const r = infos[n.id]?.ruimte; return n.id !== svc.self.id && !!r && r.vrij < r.totaal * VOL; });
  const [id, sinds] = (svc.getSetting(SETTING) || ":").split(":");
  if (vol?.id !== (id || undefined)) svc.setSettingRaw(SETTING, vol ? `${vol.id}:${nu}` : "");
  else if (vol && nu - Number(sinds) >= VOL_NA) await schoonmaken(svc, vol, "Hij heeft al een dag bijna geen ruimte meer.", zoek, nu);
  await oudeSchijven(svc, nu, vraagInfo);
}

type Info = { mist?: number; kwijt?: number; aan?: number };
type Vraag = (svc: ClusterService, n: NodeRow) => Promise<Info>;
const PROEF = "proefstart";
const eigen = (svc: ClusterService): Info => ({ aan: localNodeInfo().aan, mist: svc.ontbreekt(), kwijt: svc.kwijt().length });
/**
 * Kwam deze server al eens vanzelf terug na opnieuw starten? Pas dan is zeker dat hij zijn (versleutelde) schijf zelf open krijgt. Zo niet,
 * dan start hij nu opnieuw, hooguit eens per dag; leidt hij, dan geeft hij eerst de leiding door. Geeft pas ja als hij terug is, en
 * "begonnen" als er nu iets start of van leiding wisselt: dan blijven de andere servers met rust tot de volgende ronde.
 */
async function kwamTerug(svc: ClusterService, n: NodeRow, info: Info, nu: number): Promise<"ja" | "nee" | "begonnen"> {
  let wanneer: Record<string, number> = {};
  try { wanneer = JSON.parse(svc.getSetting(PROEF) || "{}"); } catch { /* dan opnieuw */ }
  const prov = svc.provider(n.provider), sinds = wanneer[n.id] ?? 0, onthoud = (sleutel: string) => svc.setSettingRaw(PROEF, JSON.stringify({ ...wanneer, [sleutel]: nu }));
  if (info.aan === undefined || !prov.restart || !n.server_id) return "nee";
  if (sinds && info.aan > sinds) return "ja";
  if (nu - sinds < 24 * UUR) return "nee";
  if (n.id === svc.self.id) {
    const ander = opvolger(svc, { nu });
    if (!ander || nu - (wanneer[`leiding:${n.id}`] ?? 0) <= UUR) return "nee";
    onthoud(`leiding:${n.id}`);
    svc.event("transfer", `Leiding naar ${place(ander)}, zodat ${place(n)} één keer opnieuw kan starten`);
    await svc.raft.transferTo(ander.id);
    return "begonnen"; // de nieuwe leider gaat verder
  }
  onthoud(n.id);
  svc.event("onderhoud", `${place(n)} start één keer opnieuw, om zeker te weten dat hij vanzelf terugkomt voordat de oude schijf weggaat`);
  await prov.restart(n.server_id);
  return "begonnen";
}

/** Bewaarde schijven kosten geld. Weg mag alleen na een ja, en alleen als er minstens twee servers met al je gegevens zijn. */
async function oudeSchijven(svc: ClusterService, nu: number, vraagInfo: Vraag) {
  if (loopt(svc, ["spawn", "move", "remove", "update"])) return;
  for (const naam of new Set(svc.nodes("status IN ('ready','removed')").map((n) => n.provider))) {
    const prov = svc.cfg.providers[naam] ? svc.provider(naam) : null;
    if (!prov?.looseDisks || !prov.deleteDisk) continue;
    // Geeft de ene aanbieder geen antwoord, dan gaat de andere gewoon door. Niet weten wat er staat is nooit een reden om iets te doen.
    const schijven = await prov.looseDisks(oudeSchijf(svc.cfg.cluster)).catch((e) => { console.error(`oude schijven bij ${naam}:`, (e as Error).message); return null; });
    if (!schijven) continue;
    // Mag de sleutel geen kopieën zien, dan gaat het voor de schijven gewoon door.
    if (prov.oudeKopieen) schijven.push(...await prov.oudeKopieen(svc.nodes("status = 'removed'").filter((n) => n.provider === naam).map((n) => n.id)).catch((e) => { console.error(`oude kopieën bij ${naam}:`, (e as Error).message); return []; }));
    if (!svc.raft.isLeader()) return;
    if (!schijven.length) { klaar(svc, `wissen:${naam}:`); continue; }
    for (const s of schijven) {
      const plek = naam.charAt(0).toUpperCase() + naam.slice(1);
      if (!mag(svc, "wissen", { sleutel: `${naam}:${s}`, titel: s.endsWith("/kopie") ? `Kopie van een oude schijf bij ${plek} weggooien?` : `Oude schijf bij ${plek} weggooien?`, tekst: "Hij is van een server die is vervangen en kost geld zolang hij er staat. Na je ja is hij voorgoed weg." }, nu)) continue;
      const data = svc.nodes("status = 'ready' AND kind = 'data'"), last = lastSeq(svc.db!);
      const bij = data.filter((n) => n.id === svc.self.id || (nu - (svc.raft.peers.get(n.id)?.lastContact ?? 0) < MIN && (svc.raft.peers.get(n.id)?.ackSeq ?? 0) >= last - 100));
      if (svc.kwijt().length) continue; // misschien staat het nog op deze schijf
      if (bij.length < 2 || await vangnet(svc, "", nu)) continue; // later opnieuw; het ja blijft staan
      // Ook elk bestand, en de server die ervoor in de plaats kwam moet al eens vanzelf zijn teruggekomen.
      const infos = await Promise.all(data.map((n) => (n.id === svc.self.id ? eigen(svc) : vraagInfo(svc, n).catch((): Info => ({})))));
      if (infos.some((i) => i.mist === undefined || i.mist > (i.kwijt ?? 0))) continue;
      const nieuw = data.findIndex((n) => n.provider === naam);
      const terug = nieuw < 0 ? "ja" : await kwamTerug(svc, data[nieuw], infos[nieuw], nu);
      if (terug === "begonnen") return; // nooit twee servers tegelijk
      if (terug === "nee") continue;
      if (!svc.raft.isLeader()) return;
      await prov.deleteDisk(s);
      klaar(svc, `wissen:${naam}:${s}`);
      svc.event("onderhoud", `De oude schijf bij ${plek} is weggegooid, zoals je vroeg`);
    }
  }
}
