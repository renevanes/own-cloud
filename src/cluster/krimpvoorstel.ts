/**
 * Voorstellen om een server kleiner te maken als er lang ruimte is. Is er 60 dagen minder dan de helft in gebruik, en scheelt kleiner minstens € 3
 * per maand, dan komt er één melding. Op de kleinere schijf blijft minstens 30% vrij. Er gebeurt niets tot de eigenaar op Doen tikt.
 *
 * Koos hij zelf voor vanzelf (groeikeuze.ts), dan hoort hij het een dag van tevoren en kan hij het tegenhouden. Vlak voor het begint, en nog eens
 * vlak voor er iets besteld wordt, leest je cloud zijn keuze en zijn grens opnieuw. Groter worden gaat voor: is een server bijna vol, dan krimpt er niets.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { kostenGrens, STIJGT, type Uitgave } from "../kostengrens.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { noteer } from "../security/logboek.js";
import { OWNER_ID } from "../users.js";
import { adresDomein, adresVanzelf } from "./adreshand.js";
import { fout } from "./clouds.js";
import { euro, r2 } from "./costs.js";
import { KRIMP_FEATURE, leesKrimp, zetKrimp, type GroeiStand } from "./groeikeuze.js";
import { beheerd } from "./clouds.js";
import { huurt } from "./huurt.js";
import { RUIM, TEGEN, waaromKrimp } from "./krimpvanzelf.js";
import { place } from "./places.js";
import { voorkeur, werk } from "./profiel.js";
import { runtime } from "./runtime.js";
import type { ClusterService, NodeRow } from "./service.js";
import { noteerKeuze } from "./soortenroutes.js";
import { FEATURES } from "./updates.js";
import { metRust } from "./servermaat.js";
import { kanGroter, kleiner, krimpNodig, maakKleiner, samenMet, uitgaveVan, type Maatkeuze } from "./vergroten.js";

FEATURES.push(KRIMP_FEATURE);
const DAG = 864e5, KEY = "plaats_krimp", RUIMTE = "krimpen_ruim";

export interface Krimp {
  server: string; dagen: number; at: number; nodig: number;
  keus: Maatkeuze | null; nu: { schijf: number | null; bedrag: number | null };
  /** Per maand minder; null als de prijs van nu niet bekend is. */ scheelt: number | null;
  boven?: { totaal: number; grens: number };
  uitgave?: Uitgave; gemeld?: number; later?: number;
  vooraf?: { op: number; bedrag: number }; tegen?: true; reden?: string;
}
const lees = (svc: Pick<ClusterService, "getSetting">): Krimp | null => { try { return JSON.parse(svc.getSetting(KEY) || "null") as Krimp | null; } catch { return null; } };
const zet = (svc: ClusterService, v: Krimp | null) => { const s = v ? JSON.stringify(v) : ""; if ((svc.getSetting(KEY) ?? "") !== s) svc.setSettingRaw(KEY, s); };
const ruim = (svc: Pick<ClusterService, "getSetting">): Record<string, number> => { try { return JSON.parse(svc.getSetting(RUIMTE) || "{}") as Record<string, number>; } catch { return {}; } };

registreerSoort({ id: "cloud.krimpen", onderdeel: "cloud", naam: "Een server kan kleiner", uitleg: "Als er twee maanden lang minder dan de helft van de schijf in gebruik is. Je ziet wat een kleinere server scheelt. Er verandert niets zonder jou, behalve als je bij Opslag en kosten koos dat het vanzelf mag.", eigenaar: true,
  doen: (m) => m.sleutel?.startsWith("plaats:krimpen:vooraf") ? ["Vind je het goed? Dan hoef je niets te doen.", "Wil je het niet? Open Opslag en tik op Tegenhouden."] : ["Open Opslag. Daar staat het voorstel met de prijs.", "Tik op Doen of op Later."], knop: "Naar Opslag", naar: "instellingen/opslaggebruik",
  nu: () => (krimpStand.lees() ? null : { klaar: true, tekst: "Dit speelt niet meer." }) });
const krimpStand = { lees: (): Krimp | null | true => true };

/** Houd bij sinds wanneer elke server minder dan half vol is. Een dag erboven, en de telling begint opnieuw. */
function telRuimte(svc: ClusterService, l: { id: string; ruimte: { totaal: number; vrij: number } | null }[], nu: number) {
  const was = ruim(svc), nieuw: Record<string, number> = {};
  for (const s of l) if (s.ruimte && s.ruimte.totaal > 0 && (s.ruimte.totaal - s.ruimte.vrij) / s.ruimte.totaal < 0.5) nieuw[s.id] = was[s.id] ?? nu;
  if (JSON.stringify(nieuw) !== JSON.stringify(was)) svc.setSettingRaw(RUIMTE, JSON.stringify(nieuw));
  return nieuw;
}

async function prijs(svc: ClusterService, n: NodeRow, nodig: number): Promise<Pick<Krimp, "keus" | "nu" | "scheelt" | "boven" | "uitgave">> {
  const g = await kleiner(svc, n, nodig), keus = g.keus, samen = g.grens && keus ? samenMet(g.grens, keus) : 0;
  return { keus, nu: { schijf: g.nu.schijf, bedrag: g.nu.bedrag }, scheelt: keus && g.nu.bedrag !== null ? r2(g.nu.bedrag - keus.bedrag) : null, boven: g.grens && samen > g.grens.max ? { totaal: samen, grens: g.grens.max } : undefined, ...(keus ? { uitgave: uitgaveVan(g, keus) } : {}) };
}

export async function weegKrimp(svc: ClusterService, nu = Date.now()): Promise<Krimp | null> {
  const l = (await runtime.ruimtes()) ?? [], sinds = telRuimte(svc, l, nu);
  // Een server die bijna vol is gaat voor. Dan krimpt er niets.
  if (svc.getSetting("plaats_groei")) return null;
  const klaar = l.filter((s) => s.ruimte && sinds[s.id] && nu - sinds[s.id] >= RUIM * DAG).sort((a, b) => (a.ruimte!.totaal - a.ruimte!.vrij) / a.ruimte!.totaal - (b.ruimte!.totaal - b.ruimte!.vrij) / b.ruimte!.totaal);
  for (const s of klaar) {
    const n = svc.nodes("status = 'ready'").find((x) => x.id === s.id); if (!n || !kanGroter(svc, n) || !s.ruimte || metRust(svc, n.id)) continue;
    const nodig = krimpNodig(s.ruimte.totaal, s.ruimte.vrij), p = await prijs(svc, n, nodig);
    if (!p.keus) continue;
    return { server: s.id, dagen: Math.floor((nu - sinds[s.id]) / DAG), at: nu, nodig, ...p };
  }
  return null;
}

export function krimpTekst(v: Krimp) {
  const kost = !v.keus ? "Op de plek van je server is er geen kleinere die genoeg scheelt." : v.scheelt === null ? `Een kleinere server kost ongeveer ${euro(v.keus.bedrag)} per maand.` : `Dat scheelt ongeveer ${euro(v.scheelt)} per maand.`;
  const ruimZin = `Al ${v.dagen} dagen is minder dan de helft van een server in gebruik.`, u = v.uitgave;
  if (v.vooraf) return { titel: "Je cloud maakt morgen een server kleiner", tekst: [ruimZin, "Je cloud doet dat morgen zelf.", kost, ...(u?.straks ? [`Je hele cloud kost dan ongeveer ${euro(u.straks)} per maand.`, ...(u.stijgt ? [STIJGT] : [])] : []), ...(u?.eenmalig ? [`Eenmalig komt er ongeveer ${euro(u.eenmalig)} bij, omdat oude en nieuwe servers even naast elkaar draaien.`] : []), "Wil je dat niet, houd het dan tegen bij Opslag."].join(" ") };
  return { titel: "Een server kan kleiner", tekst: [ruimZin, kost, ...(v.reden ? [v.reden] : []), "Er gebeurt niets tot je ja zegt."].join(" ") };
}

const rustig = (svc: ClusterService) => !svc.db || !svc.raft.isLeader() || svc.getSetting("cluster_mode") === "sleeping" || ["bij", "kijk", "weg", "los"].includes(werk(svc)?.fase ?? "");
let loopt: Promise<void> | null = null;
const eerder = (svc: ClusterService, v: Krimp) => { const was = lees(svc); return was?.server === v.server ? was : null; };
const zoGezegd = (was: Krimp | null, v: Krimp) => !!was?.vooraf && !!v.keus && was.keus?.size === v.keus.size && was.keus.schijf === v.keus.schijf && v.keus.bedrag <= was.vooraf.bedrag + 0.5;
const vers = (v: Krimp, nu: number) => v.at === nu;

async function begonnen(svc: ClusterService, v: Krimp, nu: number): Promise<boolean> {
  const was = eerder(svc, v), n = svc.nodes("status = 'ready'").find((x) => x.id === v.server);
  if (!n || !vers(v, nu) || !was?.vooraf || was.vooraf.op > nu || !zoGezegd(was, v) || waaromKrimp(svc, { ...v, tegen: was.tegen }, nu)) return false;
  try {
    const ruimte = ((await runtime.ruimtes()) ?? []).find((s) => s.id === n.id)?.ruimte, nodig = ruimte ? Math.max(v.nodig, krimpNodig(ruimte.totaal, ruimte.vrij)) : v.nodig;
    await maakKleiner(svc, n, { ...v.keus!, bedrag: was.vooraf.bedrag }, nodig, (uitgave) => { const nog = eerder(svc, v); return nog?.vooraf ? waaromKrimp(svc, { ...v, uitgave, tegen: nog.tegen }, nu)?.reden ?? null : TEGEN; });
    return true;
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode !== 409) throw e;
    Object.assign(v, { boven: undefined, uitgave: undefined }, await prijs(svc, n, v.nodig)); return false;
  }
}

function legVoor(svc: ClusterService, v: Krimp | null, nu: number) {
  const { stand } = leesKrimp(svc); if (!v || stand === "uit") return zet(svc, null);
  const was = eerder(svc, v), wacht = !!was?.later && was.later > nu, houd = { ...(was?.tegen ? { tegen: true as const } : {}), ...(wacht ? { later: was!.later } : {}) };
  if (!vers(v, nu) && was?.vooraf) return;
  let waarom = stand === "vanzelf" ? waaromKrimp(svc, { ...v, tegen: was?.tegen }, nu) : { reden: "" };
  const basis = { ...v, vooraf: undefined, reden: undefined, later: undefined, tegen: undefined, gemeld: was?.gemeld };
  if (!waarom && !wacht && vers(v, nu)) {
    if (zoGezegd(was, v)) return zet(svc, { ...basis, vooraf: was!.vooraf });
    const nieuw: Krimp = { ...basis, gemeld: nu, vooraf: { op: nu + DAG, bedrag: v.keus!.bedrag } };
    if (svc.db!.transaction(() => meld(OWNER_ID, "cloud.krimpen", { ...krimpTekst(nieuw), link: "instellingen/opslaggebruik", sleutel: `plaats:krimpen:vooraf:${nu}` }, nu) && (zet(svc, nieuw), true))()) return;
    waarom = { reden: "Je zette de melding hierover uit, dus je zou het niet van tevoren horen. Daarom beslis jij." };
  }
  const reden = waarom?.reden || undefined, vraag = !wacht && !waarom?.stil && (!was?.gemeld || !!was.later || !!was.vooraf), voor = { ...basis, reden, ...houd };
  svc.db!.transaction(() => {
    if (vraag) meld(OWNER_ID, "cloud.krimpen", { ...krimpTekst(voor), link: "instellingen/opslaggebruik", sleutel: `plaats:krimpen:${nu}` }, nu);
    zet(svc, { ...voor, gemeld: vraag ? nu : was?.gemeld });
  })();
}

const bekijk = (svc: ClusterService, nu: number) => (loopt ??= (async () => {
  if (leesKrimp(svc).stand === "uit") return zet(svc, null);
  const v = await weegKrimp(svc, nu); if (rustig(svc)) return;
  if (v && await begonnen(svc, v, nu)) return zet(svc, null);
  if (!rustig(svc)) legVoor(svc, v, nu);
})().finally(() => { loopt = null; }));

export async function krimpRonde(svc: ClusterService, nu = Date.now()) {
  krimpStand.lees = () => lees(svc);
  // De telling van vrije ruimte loopt ook als er niets te vragen is.
  if (svc.db && svc.raft.isLeader()) telRuimte(svc, (await runtime.ruimtes()) ?? [], nu);
  if (rustig(svc)) return;
  const op = lees(svc)?.vooraf?.op; if ((op && op <= nu) || svc.due("krimpen", DAG)) await bekijk(svc, nu);
}

export function krimpRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/krimpen", staat = () => { const svc = kern(), v = svc?.db && !rustig(svc) ? lees(svc) : null; if (!svc || !v) throw fout(409, "Dit voorstel geldt niet meer. Kijk bij Opslag hoeveel er nog vrij is."); return { svc, v }; };
  app.get(pad, { preHandler: requireOwner }, async () => {
    const svc = kern(), v = svc?.db && !rustig(svc) ? lees(svc) : null, n = v && svc!.nodes("status = 'ready'").find((x) => x.id === v.server);
    return { voorstel: v && n ? { ...v, naam: place(n), hand: !adresVanzelf(svc!), domein: !!adresDomein(svc!) } : null };
  });
  app.post<{ Body: { size: string; schijf: number | null; bedrag: number } }>(`${pad}/doen`, { preHandler: requireOwner, schema: { body: object({ size: string(200), schijf: { type: ["number", "null"] }, bedrag: { type: "number" } }, ["size", "schijf", "bedrag"]) } }, async (req) => {
    const { svc, v } = staat(), n = svc.nodes("status = 'ready'").find((x) => x.id === v.server); if (!n) throw fout(409, "Deze server is er niet meer.");
    const ruimte = ((await runtime.ruimtes()) ?? []).find((s) => s.id === n.id)?.ruimte, nodig = ruimte ? Math.max(v.nodig, krimpNodig(ruimte.totaal, ruimte.vrij)) : v.nodig;
    try { await maakKleiner(svc, n, req.body, nodig); } catch (e) { if ((e as { statusCode?: number }).statusCode === 409) zet(svc, { ...v, nodig, ...(await prijs(svc, n, nodig).catch(() => ({}))) }); throw e; }
    zet(svc, null); noteer(uid(req), "server-kleiner", { ip: req.ip, ua: req.headers["user-agent"], detail: place(n) });
    return { ok: true };
  });
  app.post(`${pad}/later`, { preHandler: requireOwner }, async () => {
    const { svc, v } = staat(); zet(svc, { ...v, vooraf: undefined, later: Date.now() + 14 * DAG }); return { dagen: 14 };
  });
  app.post(`${pad}/tegen`, { preHandler: requireOwner }, async () => {
    const { svc, v } = staat(); if (!v.vooraf) throw fout(409, "Je cloud doet dit niet meer vanzelf. Kijk bij Opslag wat er nu staat.");
    zet(svc, { ...v, vooraf: undefined, tegen: true, reden: TEGEN, later: Date.now() + 14 * DAG }); return { dagen: 14 };
  });
}

/** De keuze voor kleiner staat bij die voor groter, in hetzelfde antwoord. */
export function krimpKeuze(svc: ClusterService) {
  const { bedrag, bevestigd } = kostenGrens((k) => svc.getSetting(k));
  return { krimpen: leesKrimp(svc).stand, grens: { bedrag, bevestigd }, hand: !adresVanzelf(svc), anderBetaalt: beheerd(svc) || huurt(svc.getSetting("dienst_report")) };
}
export function zetKrimpKeuze(svc: ClusterService, stand: GroeiStand) {
  if (stand === "vanzelf") {
    if (beheerd(svc) || huurt(svc.getSetting("dienst_report"))) throw fout(409, "Je aanbieder betaalt je servers. Daarom kan dit hier niet vanzelf.");
    if (runtime.featureMissing(KRIMP_FEATURE)) throw fout(409, "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien.");
    if (!kostenGrens((k) => svc.getSetting(k)).bevestigd) throw fout(409, "Bevestig eerst bij Kosten je grens per maand. Zonder grens koopt je cloud niets zelf.");
  }
  if (stand === leesKrimp(svc).stand) return;
  const v = lees(svc);
  zetKrimp(svc, stand);
  zet(svc, v && stand !== "uit" ? { ...v, vooraf: undefined, tegen: undefined, reden: undefined, ...(stand === "vanzelf" ? { later: undefined } : {}) } : null);
}
