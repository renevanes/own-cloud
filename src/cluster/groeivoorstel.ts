/**
 * Op tijd voorstellen om een server groter te maken. Is een schijf binnen 30 dagen vol en helpt verplaatsen niet genoeg, dan komt er één melding met wat
 * het per maand extra kost. Er gebeurt niets tot de eigenaar op Doen tikt. Dat gaat zoals Groter maken (vergroten.ts): vlak ervoor haalt je cloud de
 * prijs opnieuw op, en is die hoger, dan begint er niets.
 *
 * Koos de eigenaar zelf voor vanzelf (groeikeuze.ts), en mag het binnen zijn grens (groeivanzelf.ts), dan hoort hij het een dag van tevoren en kan hij
 * het tegenhouden. Vlak voor het begint, en nog eens vlak voor er iets besteld wordt, leest je cloud zijn keuze en zijn grens opnieuw.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { kostenGrens, STIJGT, type Uitgave } from "../kostengrens.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { komtNog } from "../opslag/onderweg.js";
import { vult } from "../opslag/verloop.js";
import { eersteVol, type Meting } from "../opslag/voorspelling.js";
import { noteer } from "../security/logboek.js";
import { OWNER_ID } from "../users.js";
import { adresDomein, adresVanzelf } from "./adreshand.js";
import { beheerd, fout } from "./clouds.js";
import { euro, r2 } from "./costs.js";
import { GROEI_FEATURE, GROEI_STANDEN, leesGroei, zetGroei, type GroeiStand } from "./groeikeuze.js";
import { leesKrimp } from "./groeikeuze.js";
import { krimpKeuze, zetKrimpKeuze } from "./krimpvoorstel.js";
const leesKrimpSafe = (svc: ClusterService) => leesKrimp(svc).stand;
import { TEGEN, anderBetaalt, nietTeKrijgen, waaromVragen } from "./groeivanzelf.js";
import { place } from "./places.js";
import { voorkeur, werk } from "./profiel.js";
import { ruimteOveral } from "./ruimtestand.js";
import { runtime } from "./runtime.js";
import { alsGb, schijfNodig } from "./schijfnodig.js";
import type { ClusterService, NodeRow } from "./service.js";
import { noteerKeuze } from "./soortenroutes.js";
import { FEATURES, nodeInfos } from "./updates.js";
import { tempo } from "./verdelen.js";
import { metRust } from "./servermaat.js";
import { groter, kanGroter, maakGroter, samenMet, uitgaveVan, type Maatkeuze } from "./vergroten.js";

FEATURES.push(GROEI_FEATURE);
const DAG = 864e5, KEY = "plaats_groei";
/** Vanaf wanneer je cloud het voorstelt. Een voorstel dat er staat gaat pas weg als het ruim beter wordt, anders komt en gaat het elke dag. */
const DAGEN = 30, WEG = 45, VOORUIT = 90;

export interface Voorstel {
  server: string; dagen: number; at: number;
  /** null: op deze plek is er geen grotere server. */ keus: Maatkeuze | null; /** Zo groot moet de schijf worden (GB). */ doel: number;
  nu: { schijf: number | null; bedrag: number | null };
  /** Per maand erbij; null als niet bekend is wat de server nu kost. */ extra: number | null;
  /** Je hele cloud kost dan zoveel, en dat is meer dan je grens. */ boven?: { totaal: number; grens: number; /** Zo hoog moet je grens zijn om dit te laten passen. */ naar?: number };
  /** Zoveel bytes kunnen er ook van deze server af, zonder extra kosten. */ eraf?: number;
  gemeld?: number; /** Later: tot dan vraagt je cloud het niet. */ later?: number;
  /** Wat je hele cloud dan kost, en eenmalig. */ uitgave?: Uitgave; /** Formaten die de aanbieder net niet kon leveren. */ niet?: string[];
  /** Je cloud doet dit zelf na `op`, voor hooguit deze prijs. */ vooraf?: { op: number; bedrag: number };
  /** De eigenaar hield het tegen. */ tegen?: true; /** Vanzelf staat aan, maar hier vraagt je cloud het toch: waarom. */ reden?: string;
}
const lees = (svc: Pick<ClusterService, "getSetting">): Voorstel | null => { try { return JSON.parse(svc.getSetting(KEY) || "null") as Voorstel | null; } catch { return null; } };
const zet = (svc: ClusterService, v: Voorstel | null) => { const s = v ? JSON.stringify(v) : ""; if ((svc.getSetting(KEY) ?? "") !== s) svc.setSettingRaw(KEY, s); };

registreerSoort({ id: "cloud.groeien", onderdeel: "cloud", naam: "Je cloud heeft binnenkort meer ruimte nodig", uitleg: "Als een server binnen een maand vol is. Je ziet wat een grotere schijf kost. Er verandert niets zonder jou, behalve als je bij Opslag en kosten koos dat het vanzelf mag.", eigenaar: true,
  doen: (m) => m.sleutel?.startsWith("plaats:groeien:vooraf") ? ["Vind je het goed? Dan hoef je niets te doen.", "Wil je het niet? Open Opslag en tik op Tegenhouden."] : ["Open Opslag. Daar staat het voorstel met de prijs.", "Tik op Doen, op Later of op Andere mogelijkheden."], knop: "Naar Opslag", naar: "instellingen/opslaggebruik",
  nu: () => (groeiStand.lees() ? null : { klaar: true, tekst: "Dit speelt niet meer. Er is weer genoeg ruimte, of je cloud wordt al groter." }) });
/** De meldingen kennen het cluster niet. Zonder cluster weten we niet of het nog speelt. */
const groeiStand = { lees: (): Voorstel | null | true => true };

/** Hoeveel er op elke server vrij is en hoe hard hij groeit. Wie geen antwoord geeft telt niet mee. */
async function metingen(svc: ClusterService): Promise<Meting[]> {
  const infos = nodeInfos(svc);
  return ((await runtime.ruimtes()) ?? []).flatMap((s): Meting[] => { const perDag = s.hier ? vult()?.perDag : infos[s.id]?.vult?.perDag; return s.ruimte ? [{ id: s.id, naam: s.naam, ...s.ruimte, ...(perDag === undefined ? {} : { perDag }) }] : []; });
}
/** Te vervangen in tests: dit gaat langs alle bestanden van een server. */
export const verplaatsen = {
  /** Zoveel bytes kunnen er nog van deze server af. */
  async eraf(svc: ClusterService, id: string) { const s = (await ruimteOveral(svc, true)).find((x) => x.id === id); return s?.mee ? s.stand?.kan?.gewoon ?? 0 : 0; },
  /** Gaan grote oude bestanden hier al vanzelf van de servers? */
  aan: (svc: ClusterService) => !!tempo(svc)(`files/aa/${"a".repeat(64)}`),
};

export async function weegGroei(svc: ClusterService, nu = Date.now(), was = lees(svc)): Promise<Voorstel | null> {
  const l = (await metingen(svc)).filter((x) => !metRust(svc, x.id)), komt = komtNog(), grens = was ? WEG : DAGEN, m = eersteVol(l, komt);
  // Zegt de server van het voorstel nu even niets, dan weten we niets nieuws. Anders verdwijnt het en komt morgen dezelfde melding.
  if (was && !l.some((x) => x.id === was.server) && svc.nodes("kind = 'data' AND status IN ('syncing','ready')").some((x) => x.id === was.server)) return was;
  if (!m || m.dagen > grens) return null;
  const n = svc.nodes("status = 'ready'").find((x) => x.id === m.id); if (!n || !kanGroter(svc, n)) return null;
  // Verplaatsen kost niets extra. Doet je cloud dat al en is het genoeg, dan is er niets te vragen.
  const eraf = await verplaatsen.eraf(svc, m.id), daarna = eersteVol([{ ...m, vrij: m.vrij + eraf }], komt);
  const genoeg = !daarna || daarna.dagen > grens; if (genoeg && verplaatsen.aan(svc)) return null;
  const ruim = m.totaal * 1.1, nodig = schijfNodig(svc)(voorkeur(svc)).straks, doel = nodig * 1e9 > ruim ? nodig : alsGb(Math.max(ruim, m.totaal - m.vrij + komt + (m.perDag ?? 0) * VOORUIT), 5);
  const niet = nietTeKrijgen(svc, nu);
  return { server: m.id, dagen: m.dagen, at: nu, doel, ...(await prijs(svc, n, doel, niet)), ...(eraf >= 1e9 ? { eraf } : {}) };
}
/** Wat een schijf van `doel` GB hier kost, naast wat de server nu kost en je grens. */
async function prijs(svc: ClusterService, n: NodeRow, doel: number, niet: string[] = []): Promise<Pick<Voorstel, "keus" | "nu" | "extra" | "boven" | "uitgave" | "niet">> {
  const g = await groter(svc, n, undefined, doel, niet), keus = g.keuzes.find((k) => k.past) ?? null, samen = g.grens && keus ? samenMet(g.grens, keus) : 0;
  return { keus, nu: { schijf: g.nu.schijf, bedrag: g.nu.bedrag }, extra: keus && g.nu.bedrag !== null ? r2(keus.bedrag - g.nu.bedrag) : null, boven: g.grens && samen > g.grens.max ? { totaal: samen, grens: g.grens.max } : undefined, ...(keus ? { uitgave: uitgaveVan(g, keus) } : {}), ...(niet.length ? { niet } : {}) };
}

/** Je grens zoals hij nu is: verhoogde de eigenaar hem net, dan past het voorstel. Een grens die nu lager is telt pas bij de volgende ronde. */
function bovenNu(svc: ClusterService, b: Voorstel["boven"]): Voorstel["boven"] {
  const grens = b && kostenGrens((k) => svc.getSetting(k)).bedrag; if (!b || typeof grens !== "number" || b.totaal <= grens) return undefined;
  return { ...b, grens, naar: Math.ceil(b.totaal / 5) * 5 };
}

/** Hele zinnen, zodat ze te vertalen zijn. */
export function groeiTekst(v: Voorstel) {
  const kost = !v.keus ? "Op de plek van je server is er geen grotere. Je ziet bij Opslag wat je wel kunt doen." : v.extra === null ? `Een grotere server kost ongeveer ${euro(v.keus.bedrag)} per maand.`
    : v.extra > 0 ? `Dat kost ongeveer ${euro(v.extra)} per maand extra.` : "Dat kost niets extra.";
  const vol = v.dagen < 2 ? "Als het zo doorgaat is een server binnen twee dagen vol." : `Als het zo doorgaat is een server over ongeveer ${v.dagen} dagen vol.`, u = v.uitgave;
  if (v.vooraf) return { titel: "Je cloud maakt morgen een server groter", tekst: [vol, "Je cloud lost dat morgen zelf op, binnen je grens.", kost, ...(u?.straks ? [`Je hele cloud kost dan ongeveer ${euro(u.straks)} per maand.`, ...(u.stijgt ? [STIJGT] : [])] : []), ...(u?.eenmalig ? [`Eenmalig komt er ongeveer ${euro(u.eenmalig)} bij, omdat oude en nieuwe servers even naast elkaar draaien.`] : []), "Wil je dat niet, houd het dan tegen bij Opslag."].join(" ") };
  return { titel: "Je cloud heeft binnenkort meer ruimte nodig", tekst: [vol, kost, ...(v.reden ? [v.reden] : []), "Er gebeurt niets tot je ja zegt."].join(" ") };
}

const rustig = (svc: ClusterService) => !svc.db || !svc.raft.isLeader() || beheerd(svc) || svc.getSetting("cluster_mode") === "sleeping" || ["bij", "kijk", "weg", "los"].includes(werk(svc)?.fase ?? "");
let loopt: Promise<void> | null = null;
/** Opnieuw uitrekenen, en melden als dat nog niet gebeurde. */
const bekijk = (svc: ClusterService, nu: number) => (loopt ??= (async () => {
  if (leesGroei(svc).stand === "uit") return zet(svc, null);
  const v = await weegGroei(svc, nu); if (rustig(svc)) return; // intussen is een andere server de leider, of begon er iets
  if (v && await begonnen(svc, v, nu)) return zet(svc, null);
  if (!rustig(svc)) legVoor(svc, v, nu);
})().finally(() => { loopt = null; }));

const eerder = (svc: ClusterService, v: Voorstel) => { const was = lees(svc); return was?.server === v.server ? was : null; };
/** Is dit nog wat er aangekondigd is, en niet duurder? Een paar cent verschil komt van de wisselkoers. */
const zoGezegd = (was: Voorstel | null, v: Voorstel) => !!was?.vooraf && !!v.keus && was.keus?.size === v.keus.size && was.keus.schijf === v.keus.schijf && v.keus.bedrag <= was.vooraf.bedrag + 0.5;
/** Gaf de server net antwoord? Zonder verse meting begint je cloud nergens zelf aan. */
const vers = (v: Voorstel, nu: number) => v.at === nu;

/** De dag na de aankondiging: begin, als alles nog zo is als toen gezegd is. */
async function begonnen(svc: ClusterService, v: Voorstel, nu: number): Promise<boolean> {
  const was = eerder(svc, v), n = svc.nodes("status = 'ready'").find((x) => x.id === v.server);
  if (!n || !vers(v, nu) || !was?.vooraf || was.vooraf.op > nu || !zoGezegd(was, v) || waaromVragen(svc, { ...v, tegen: was.tegen }, nu)) return false;
  try {
    await maakGroter(svc, n, { ...v.keus!, bedrag: was.vooraf.bedrag }, { doel: v.doel, niet: v.niet, zelf: (uitgave) => { const nog = eerder(svc, v); return nog?.vooraf ? waaromVragen(svc, { ...v, uitgave, tegen: nog.tegen }, nu)?.reden ?? null : TEGEN; } });
    return true;
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode !== 409) throw e;
    Object.assign(v, { boven: undefined, uitgave: undefined }, await prijs(svc, n, v.doel, v.niet)); return false;
  }
}

/** Leg het voorstel neer: aangekondigd als je cloud het zelf mag doen, en anders als vraag. Wat iemand intussen koos of tikte, geldt. */
function legVoor(svc: ClusterService, v: Voorstel | null, nu: number) {
  const { stand } = leesGroei(svc); if (!v || stand === "uit") return zet(svc, null);
  const was = eerder(svc, v), wacht = !!was?.later && was.later > nu, houd = { ...(was?.tegen ? { tegen: true as const } : {}), ...(wacht ? { later: was!.later } : {}) };
  // Zegt de server nu even niets, dan blijft staan wat er stond.
  if (!vers(v, nu) && was?.vooraf) return;
  let waarom = stand === "vanzelf" ? waaromVragen(svc, { ...v, tegen: was?.tegen }, nu) : { reden: "" };
  const basis = { ...v, vooraf: undefined, reden: undefined, later: undefined, tegen: undefined, gemeld: was?.gemeld };
  if (!waarom && !wacht && vers(v, nu)) {
    if (zoGezegd(was, v)) return zet(svc, { ...basis, vooraf: was!.vooraf });
    const nieuw: Voorstel = { ...basis, gemeld: nu, vooraf: { op: nu + DAG, bedrag: v.keus!.bedrag } };
    // Komt het bericht niet aan, dan weet hij het niet van tevoren. Dan doet je cloud het ook niet.
    if (svc.db!.transaction(() => meld(OWNER_ID, "cloud.groeien", { ...groeiTekst(nieuw), link: "instellingen/opslaggebruik", sleutel: `plaats:groeien:vooraf:${nu}` }, nu) && (zet(svc, nieuw), true))()) return;
    waarom = { reden: "Je zette de melding hierover uit, dus je zou het niet van tevoren horen. Daarom beslis jij." };
  }
  const reden = waarom?.reden || undefined, vraag = !wacht && !waarom?.stil && (!was?.gemeld || !!was.later || !!was.vooraf), voor = { ...basis, reden, ...houd };
  svc.db!.transaction(() => {
    if (vraag) meld(OWNER_ID, "cloud.groeien", { ...groeiTekst(voor), link: "instellingen/opslaggebruik", sleutel: `plaats:groeien:${nu}` }, nu);
    zet(svc, { ...voor, gemeld: vraag ? nu : was?.gemeld });
  })();
}
/** Op de leider, hooguit één keer per dag: uitrekenen gaat langs alle bestanden. */
export async function groeiRonde(svc: ClusterService, nu = Date.now()) {
  groeiStand.lees = () => lees(svc);
  if (rustig(svc)) return;
  const op = lees(svc)?.vooraf?.op; if ((op && op <= nu) || svc.due("groeien", DAG)) await bekijk(svc, nu);
}

/** Over een week of twee, en eerder als de server dan al bijna vol zou zijn. */
const opnieuwOver = (v: Voorstel) => Math.min(14, Math.max(1, Math.floor(v.dagen / 2)));

export function groeiRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/groeien", staat = () => { const svc = kern(), v = svc?.db && !rustig(svc) ? lees(svc) : null; if (!svc || !v) throw fout(409, "Dit voorstel geldt niet meer. Kijk bij Opslag hoeveel er nog vrij is."); return { svc, v }; };
  app.get(pad, { preHandler: requireOwner }, async () => {
    const svc = kern(), v = svc?.db && !rustig(svc) ? lees(svc) : null, n = v && svc!.nodes("status = 'ready'").find((x) => x.id === v.server);
    return { voorstel: v && n ? { ...v, boven: bovenNu(svc!, v.boven), naam: place(n), hand: !adresVanzelf(svc!), domein: !!adresDomein(svc!) } : null };
  });
  app.post<{ Body: { size: string; schijf: number | null; bedrag: number } }>(`${pad}/doen`, { preHandler: requireOwner, schema: { body: object({ size: string(200), schijf: { type: ["number", "null"] }, bedrag: { type: "number" } }, ["size", "schijf", "bedrag"]) } }, async (req) => {
    const { svc, v } = staat(), n = svc.nodes("status = 'ready'").find((x) => x.id === v.server); if (!n) throw fout(409, "Deze server is er niet meer.");
    try { await maakGroter(svc, n, req.body, { doel: v.doel, niet: v.niet }); } catch (e) { if ((e as { statusCode?: number }).statusCode === 409) zet(svc, { ...v, ...(await prijs(svc, n, v.doel, v.niet).catch(() => ({}))) }); throw e; }
    zet(svc, null); noteer(uid(req), "server-groter", { ip: req.ip, ua: req.headers["user-agent"], detail: place(n) });
    return { ok: true };
  });
  app.post(`${pad}/later`, { preHandler: requireOwner }, async () => {
    const { svc, v } = staat(), dagen = opnieuwOver(v);
    zet(svc, { ...v, vooraf: undefined, later: Date.now() + dagen * DAG }); return { dagen };
  });
  /** Tegenhouden wat aangekondigd is. Je cloud vraagt het later, en doet dit voorstel niet meer zelf. */
  app.post(`${pad}/tegen`, { preHandler: requireOwner }, async () => {
    const { svc, v } = staat(), dagen = opnieuwOver(v); if (!v.vooraf) throw fout(409, "Je cloud doet dit niet meer vanzelf. Kijk bij Opslag wat er nu staat.");
    zet(svc, { ...v, vooraf: undefined, tegen: true, reden: TEGEN, later: Date.now() + dagen * DAG }); return { dagen };
  });

  /** De keuze bij Opslag en kosten. Niet bij een cloud waar een aanbieder over de servers gaat, of waar geen server groter kan. */
  const keuze = `${pad}/keuze`, kan = (svc: ClusterService | null): svc is ClusterService => !!svc?.db && !beheerd(svc) && svc.nodes("status = 'ready'").some((n) => kanGroter(svc, n)), grens = (svc: ClusterService) => { const { bedrag, bevestigd } = kostenGrens((k) => svc.getSetting(k)); return { bedrag, bevestigd }; };
  app.get(keuze, { preHandler: requireOwner }, async () => {
    const svc = kern(); if (!kan(svc)) return { enabled: false };
    return { enabled: true, stand: leesGroei(svc).stand, ...krimpKeuze(svc), grens: grens(svc), hand: !adresVanzelf(svc), anderBetaalt: anderBetaalt(svc), /** Zelf doorvoeren bij Profiel; null zonder profiel. */ profiel: voorkeur(svc)?.zelf ?? null };
  });
  app.put<{ Body: { stand: GroeiStand; krimpen?: GroeiStand } }>(keuze, { preHandler: requireOwner, schema: { body: object({ stand: { type: "string", enum: [...GROEI_STANDEN] }, krimpen: { type: "string", enum: [...GROEI_STANDEN] } }, ["stand"]) } }, async (req) => {
    const svc = kern(), { stand, krimpen } = req.body; if (!kan(svc)) throw fout(409, "Je cloud kan hier zelf geen server groter maken.");
    if (!svc.raft.isLeader()) throw fout(409, "Even geduld: het cluster wisselt van leider");
    if (stand === "vanzelf" || krimpen === "vanzelf") {
      if (anderBetaalt(svc)) throw fout(409, "Je aanbieder betaalt je servers. Daarom kan dit hier niet vanzelf.");
      if (stand === "vanzelf" && runtime.featureMissing(GROEI_FEATURE)) throw fout(409, "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien.");
      if (!grens(svc).bevestigd) throw fout(409, "Bevestig eerst bij Kosten je grens per maand. Zonder grens koopt je cloud niets zelf.");
    }
    if (krimpen) { const was = leesKrimpSafe(svc); zetKrimpKeuze(svc, krimpen); if (krimpen !== was) noteerKeuze(uid(req), [{ wat: "krimpen", naar: krimpen }]); }
    if (stand === leesGroei(svc).stand) return { ok: true };
    const v = lees(svc);
    svc.db!.transaction(() => {
      zetGroei(svc, stand); noteerKeuze(uid(req), [{ wat: "groeien", naar: stand }]);
      zet(svc, v && stand !== "uit" ? { ...v, vooraf: undefined, tegen: undefined, reden: undefined, ...(stand === "vanzelf" ? { later: undefined } : {}) } : null);
    })();
    // Raakt er al een server vol, dan hoort hij meteen wat er gebeurt, en niet pas morgen.
    if (stand !== "uit" && !rustig(svc)) void bekijk(svc, Date.now()).catch((e: Error) => console.error("voorstel om te groeien:", e.message));
    return { ok: true };
  });
}
