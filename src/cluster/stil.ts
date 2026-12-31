/**
 * Een server die niet meer antwoordt. De leider houdt dat bij en
 *  - vertelt het de eigenaar na vijf minuten, ook wat je cloud er zelf aan doet, en nog eens als het voorbij is;
 *  - start hem na tien minuten opnieuw bij de aanbieder. Daarbij wordt niets gewist. Hooguit drie keer per etmaal, met een half uur ertussen.
 *    De eigenaar kan deze drie getallen anders kiezen (onderhoud/grenzen.ts).
 * Een server die zijn gegevens terughaalt (`bezig` op /cluster/health, zie opstart.ts) laten we met rust: opnieuw starten zou dat werk
 * van voren af aan laten beginnen. Vervangen door een nieuwe server (die de oude wist) blijft bij `autoReplaceAfterMin` in het beleid.
 *
 * Sinds wanneer hij stil is staat in de instellingen: wisselt de leiding, dan telt de volgende leider gewoon door.
 */
import { meld } from "../meldingen/index.js";
import { registreerSoort, type Rij } from "../meldingen/soorten.js";
import { getSetting } from "../db.js";
import { OWNER_ID } from "../users.js";
import { grenzen } from "../onderhoud/grenzen.js";
import { keuze, klaar, mag, vertel } from "../onderhoud/keuze.js";
import { vraagStand } from "./opstart.js";
import { place } from "./places.js";
import type { ClusterService } from "./service.js";

const MIN = 60_000, ETMAAL = 24 * 60 * MIN;
const TUSSEN = 30 * MIN;
/** Zo lang laten we een server met rust die zegt dat hij gegevens terughaalt. */
const TERUGHALEN_MAX = 4 * 60 * MIN;
/** Korter dan dit niets gehoord telt nog niet. */
const STIL_NA = 30_000;
const SETTING = "stille_servers", ONRUST = "stil_onrust";

/** De sleutel is server:<id>:<sinds>, met :vol of :weer erachter, of onrust:<wanneer>. */
const serverDoen = ({ sleutel }: Rij) => (sleutel?.endsWith(":weer") ? ["Je hoeft niets te doen.", "Valt deze server vaker weg? Kijk dan bij Servers of je hem beter kunt vervangen."]
  : sleutel?.endsWith(":vol") ? ["Geef deze server een grotere schijf bij de aanbieder, of vervang hem door een grotere.", "Daarna haalt hij zelf je gegevens terug. Je hoeft niets opnieuw te starten."]
  : sleutel?.startsWith("onrust:") ? ["Kijk bij Bewaking of het werkgeheugen of de processor bijna vol zit.", "Zet dan zwaar werk stil bij Op de achtergrond, of neem een grotere server."]
  : ["Wacht eerst even. Je cloud laat het weten zodra de server weer werkt.", "Duurt het langer dan een uur? Kijk bij de aanbieder of de server aanstaat en of er genoeg tegoed is."]);
const serverNu = ({ sleutel }: Rij) => {
  const id = /^server:(.+?):\d+(?::vol)?$/.exec(sleutel ?? "")?.[1];
  if (!id) return null;
  let s: Stil | undefined; try { s = (JSON.parse(getSetting(SETTING) || "{}") as Stand)[id]; } catch { return null; }
  return s && !s.weer ? { klaar: false, tekst: "Deze server doet nog niet mee." } : { klaar: true, tekst: "Dit is voorbij." };
};
registreerSoort({ id: "cloud.server", onderdeel: "cloud", naam: "Een van je servers valt weg", uitleg: "Als hij een paar minuten geen antwoord geeft. Je cloud probeert het zelf op te lossen, en je leest het als hij weer werkt.", eigenaar: true, techniek: true,
  doen: serverDoen, knop: "Naar Bewaking", nu: serverNu });

interface Stil { sinds: number; gemeld?: boolean; /** Wanneer opnieuw gestart. */ herstart?: number[]; /** Laatst gehoord dat hij gegevens terughaalt. */ terughalen?: number; /** Laatst gehoord dat daar geen ruimte voor is. */ vol?: number; volGemeld?: boolean; /** Hij werkt weer sinds. */ weer?: number }
type Stand = Record<string, Stil>;
const lees = (svc: ClusterService): Stand => { try { return JSON.parse(svc.getSetting(SETTING) || "{}") as Stand; } catch { return {}; } };

/** Sinds wanneer deze server niets laat horen, ook als de leiding intussen wisselde. */
export function stilSinds(svc: ClusterService, id: string): number | null {
  const s = lees(svc)[id];
  return s && !s.weer ? s.sinds : null;
}

const bezig = new WeakSet<ClusterService>();
/** Elke paar seconden, alleen op de leider. */
export async function stilRonde(svc: ClusterService, nu = Date.now(), vraag = vraagStand) {
  if (bezig.has(svc)) return;
  bezig.add(svc);
  try { await ronde(svc, nu, vraag); } finally { bezig.delete(svc); }
}

async function ronde(svc: ClusterService, nu: number, vraag: typeof vraagStand) {
  if (svc.getSetting("cluster_mode") === "sleeping") return;
  const factor = Number(process.env.EIGEN_STIL_FACTOR ?? 1); // alleen voor proeven
  const g = grenzen(svc), stand = lees(svc), nodes = svc.nodes("status = 'ready'");
  const bewaar = () => { const nieuw = JSON.stringify(stand); if (nieuw !== (svc.getSetting(SETTING) || "{}")) svc.setSettingRaw(SETTING, nieuw); };
  const open = svc.db!.prepare("SELECT type, params, state FROM cluster_jobs WHERE status IN ('pending','running')").all() as { type: string; params: string; state: string }[];
  // Een server die wordt bijgewerkt, vervangen of opnieuw gestart, is met reden even weg.
  const metReden = new Set(open.flatMap((j) => (j.type === "update" ? [JSON.parse(j.state || "{}").current] : ["move", "remove", "herstart"].includes(j.type) ? [JSON.parse(j.params || "{}").nodeId] : [])).filter(Boolean) as string[]);
  for (const id of Object.keys(stand)) if (!nodes.some((n) => n.id === id)) delete stand[id];

  for (const n of nodes) {
    const contact = n.id === svc.self.id ? nu : svc.raft.peers.get(n.id)?.lastContact ?? 0, s = stand[n.id];
    if (nu - contact <= STIL_NA * factor) {
      if (!s) continue;
      if (!s.weer) {
        s.weer = nu;
        for (const a of ["herstarten", "vervangen"]) klaar(svc, `${a}:${n.id}:`);
        if (s.gemeld) {
          const min = Math.max(1, Math.round((nu - s.sinds) / MIN));
          svc.event("stil", `${place(n)} werkt weer, na ${min} minuten`);
          meld(OWNER_ID, "cloud.server", { titel: `${place(n)} werkt weer`, tekst: `De server was ${min} minuten weg en doet weer gewoon mee.`, link: "instellingen/bewaking", sleutel: `server:${n.id}:${s.sinds}:weer` });
        }
      }
      // Bewaren hoe vaak hij opnieuw gestart is, anders begint het tellen bij elke hapering opnieuw.
      if (!s.herstart?.some((t) => nu - t < ETMAAL)) delete stand[n.id];
      continue;
    }
    if (metReden.has(n.id)) { if (s) { s.sinds = nu; delete s.gemeld; } continue; }
    if (!s || s.weer) { stand[n.id] = { sinds: contact || nu, ...(s?.herstart ? { herstart: s.herstart } : {}) }; continue; }
    const duur = nu - s.sinds;
    if (duur < 2 * MIN * factor) continue;
    const doet = await vraag(n);
    if (!svc.raft.isLeader()) return;
    if (doet === "terughalen") s.terughalen = nu;
    if (doet === "vol") s.vol = nu; else if (doet) delete s.vol;
    // Tijdens het terughalen antwoordt hij niet elke keer.
    // En duurt het uren, dan zit het vast en helpt opnieuw beginnen.
    // Geen ruimte: opnieuw starten helpt niet, ruimte wel. Zodra die er is gaat hij zelf verder.
    const vol = nu - (s.vol ?? 0) < 3 * MIN;
    const haaltTerug = vol || nu - (s.terughalen ?? 0) < 3 * MIN && duur < TERUGHALEN_MAX * factor;
    if (duur < Math.min(g.meld, g.herstart) * MIN * factor) continue;
    if (vol && !s.volGemeld) {
      s.volGemeld = s.gemeld = true;
      svc.event("stil", `${place(n)} heeft te weinig schijfruimte om je gegevens terug te halen`, "warn");
      meld(OWNER_ID, "cloud.server", { titel: `De schijf van ${place(n)} is te vol`, link: "instellingen/bewaking", sleutel: `server:${n.id}:${s.sinds}:vol`,
        tekst: "Je cloud werkt gewoon door op je andere server. Deze heeft te weinig ruimte om je gegevens terug te halen. Geef hem een grotere schijf, dan gaat hij vanzelf verder. Of laat je cloud een nieuwe server maken." });
    }
    const p = svc.cfg.providers[n.provider] && n.server_id ? svc.provider(n.provider) : null, kan = !!p?.restart;
    if (!s.gemeld) {
      s.gemeld = true;
      svc.event("stil", `${place(n)} geeft al ${Math.round(duur / MIN)} minuten geen antwoord`, "warn");
      meld(OWNER_ID, "cloud.server", { titel: `${place(n)} doet even niet mee`, link: "instellingen/bewaking", sleutel: `server:${n.id}:${s.sinds}`,
        tekst: haaltTerug ? "Je cloud werkt gewoon door. Deze server haalt je gegevens terug en doet daarna vanzelf weer mee."
          : kan && keuze(svc, "herstarten").wijze === "vraag" ? `Je cloud werkt gewoon door. Duurt het langer dan ${g.herstart} minuten, dan vraagt hij of hij deze server opnieuw mag starten.`
          : kan ? `Je cloud werkt gewoon door. Duurt het langer dan ${g.herstart} minuten, dan start hij deze server zelf opnieuw. Er wordt niets gewist.`
          : n.provider === "manual" ? "Je cloud werkt gewoon door. Dit is je eigen server: kijk of hij aanstaat en internet heeft. Daarna doet hij vanzelf weer mee."
          : "Je cloud werkt gewoon door. Deze server kan je cloud niet zelf opnieuw starten; doe dat bij de aanbieder als het lang duurt." });
    }
    const keren = (s.herstart ?? []).filter((t) => nu - t < ETMAAL);
    if (haaltTerug || !kan || duur < g.herstart * MIN * factor || keren.length >= g.keren || nu - (keren.at(-1) ?? 0) < TUSSEN * factor) continue;
    if (!mag(svc, "herstarten", { sleutel: `${n.id}:${s.sinds}`, titel: `${place(n)} opnieuw starten?`, tekst: `Hij geeft al langer dan ${g.herstart} minuten geen antwoord. Er wordt niets gewist.` }, nu)) continue;
    s.herstart = [...keren, nu];
    bewaar(); // eerst onthouden, dan doen: na een wissel van leider start een ander hem niet meteen nog eens
    try {
      await p!.restart!(n.server_id!, keren.length > 0);
      svc.event("stil", `${place(n)} is opnieuw gestart omdat hij niet antwoordde`, "warn");
      vertel(svc, "herstarten", { sleutel: `${n.id}:${nu}`, titel: `${place(n)} is opnieuw gestart`, tekst: "Hij gaf te lang geen antwoord. Er is niets gewist." });
    } catch (e) {
      // Staat hij helemaal uit, dan is aanzetten wat hij nodig heeft.
      const aan = p!.power ? await p!.power(n.server_id!, true).then(() => true, () => false) : false;
      svc.event("stil", aan ? `${place(n)} stond uit en is weer aangezet` : `${place(n)} opnieuw starten lukte niet: ${(e as Error).message}`, "warn");
    }
    if (!svc.raft.isLeader()) return;
  }
  bewaar();

  // Neemt de een het steeds van de ander over, dan is er iets mis dat niemand anders ziet: elke keer is het maar even.
  const vaak = (svc.db!.prepare("SELECT COUNT(*) AS n FROM cluster_events WHERE kind = 'leader' AND level = 'warn' AND message LIKE '%seconden geen antwoord' AND ts > ?").get(nu - 60 * MIN) as { n: number }).n;
  if (vaak >= 4 && nu - Number(svc.getSetting(ONRUST) ?? 0) > ETMAAL) {
    svc.setSettingRaw(ONRUST, String(nu));
    svc.event("stil", "Je servers namen het in een uur vier keer of vaker van elkaar over", "warn");
    meld(OWNER_ID, "cloud.server", { titel: "Je servers wisselen steeds", tekst: "Ze namen het in een uur vier keer of vaker van elkaar over. Je cloud werkt, maar kan traag zijn. Kijk bij Bewaking hoe druk hij het heeft.", link: "instellingen/bewaking", sleutel: `onrust:${nu}` });
  }
}
