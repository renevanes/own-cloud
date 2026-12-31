/**
 * Op tijd voorstellen om een server groter te maken. Is een schijf binnen 30 dagen vol en helpt verplaatsen niet genoeg, dan komt er één melding met wat
 * het per maand extra kost. Er gebeurt niets tot de eigenaar op Doen tikt. Dat gaat zoals Groter maken (vergroten.ts): vlak ervoor haalt je cloud de
 * prijs opnieuw op, en is die hoger, dan begint er niets.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { kostenGrens } from "../kostengrens.js";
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
import { place } from "./places.js";
import { voorkeur, werk } from "./profiel.js";
import { ruimteOveral } from "./ruimtestand.js";
import { runtime } from "./runtime.js";
import { alsGb, schijfNodig } from "./schijfnodig.js";
import type { ClusterService, NodeRow } from "./service.js";
import { nodeInfos } from "./updates.js";
import { tempo } from "./verdelen.js";
import { groter, kanGroter, maakGroter, type Maatkeuze } from "./vergroten.js";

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
}
const lees = (svc: Pick<ClusterService, "getSetting">): Voorstel | null => { try { return JSON.parse(svc.getSetting(KEY) || "null") as Voorstel | null; } catch { return null; } };
const zet = (svc: ClusterService, v: Voorstel | null) => { const s = v ? JSON.stringify(v) : ""; if ((svc.getSetting(KEY) ?? "") !== s) svc.setSettingRaw(KEY, s); };

registreerSoort({ id: "cloud.groeien", onderdeel: "cloud", naam: "Je cloud heeft binnenkort meer ruimte nodig", uitleg: "Als een server binnen een maand vol is. Je ziet wat een grotere schijf kost. Er verandert niets zonder jou.", eigenaar: true,
  doen: ["Open Opslag. Daar staat het voorstel met de prijs.", "Tik op Doen, op Later of op Andere mogelijkheden."], knop: "Naar Opslag", naar: "instellingen/opslaggebruik",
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
  const l = await metingen(svc), komt = komtNog(), grens = was ? WEG : DAGEN, m = eersteVol(l, komt);
  // Zegt de server van het voorstel nu even niets, dan weten we niets nieuws. Anders verdwijnt het en komt morgen dezelfde melding.
  if (was && !l.some((x) => x.id === was.server) && svc.nodes("kind = 'data' AND status IN ('syncing','ready')").some((x) => x.id === was.server)) return was;
  if (!m || m.dagen > grens) return null;
  const n = svc.nodes("status = 'ready'").find((x) => x.id === m.id); if (!n || !kanGroter(svc, n)) return null;
  // Verplaatsen kost niets extra. Doet je cloud dat al en is het genoeg, dan is er niets te vragen.
  const eraf = await verplaatsen.eraf(svc, m.id), daarna = eersteVol([{ ...m, vrij: m.vrij + eraf }], komt);
  const genoeg = !daarna || daarna.dagen > grens; if (genoeg && verplaatsen.aan(svc)) return null;
  const ruim = m.totaal * 1.1, nodig = schijfNodig(svc)(voorkeur(svc)).straks, doel = nodig * 1e9 > ruim ? nodig : alsGb(Math.max(ruim, m.totaal - m.vrij + komt + (m.perDag ?? 0) * VOORUIT), 5);
  return { server: m.id, dagen: m.dagen, at: nu, doel, ...(await prijs(svc, n, doel)), ...(eraf >= 1e9 ? { eraf } : {}) };
}
/** Wat een schijf van `doel` GB hier kost, naast wat de server nu kost en je grens. */
async function prijs(svc: ClusterService, n: NodeRow, doel: number): Promise<Pick<Voorstel, "keus" | "nu" | "extra" | "boven">> {
  const g = await groter(svc, n, undefined, doel), keus = g.keuzes.find((k) => k.past) ?? null, samen = g.grens && keus ? r2(g.grens.rest + keus.bedrag * g.grens.keer) : 0;
  return { keus, nu: { schijf: g.nu.schijf, bedrag: g.nu.bedrag }, extra: keus && g.nu.bedrag !== null ? r2(keus.bedrag - g.nu.bedrag) : null, boven: g.grens && samen > g.grens.max ? { totaal: samen, grens: g.grens.max } : undefined };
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
  return { titel: "Je cloud heeft binnenkort meer ruimte nodig", tekst: `${v.dagen < 2 ? "Als het zo doorgaat is een server binnen twee dagen vol." : `Als het zo doorgaat is een server over ongeveer ${v.dagen} dagen vol.`} ${kost} Er gebeurt niets tot je ja zegt.` };
}

const rustig = (svc: ClusterService) => !svc.db || !svc.raft.isLeader() || beheerd(svc) || svc.getSetting("cluster_mode") === "sleeping" || ["bij", "kijk", "weg", "los"].includes(werk(svc)?.fase ?? "");
let loopt: Promise<void> | null = null;
/** Opnieuw uitrekenen, en melden als dat nog niet gebeurde. */
const bekijk = (svc: ClusterService, nu: number) => (loopt ??= (async () => {
  const v = await weegGroei(svc, nu); if (rustig(svc)) return; // intussen is een andere server de leider, of begon er iets
  if (!v) return zet(svc, null);
  // Tikte iemand intussen op Later, dan geldt dat.
  const was = lees(svc), zelfde = was?.server === v.server ? was : null, wacht = !!zelfde?.later && zelfde.later > nu, vraag = !wacht && (!zelfde?.gemeld || !!zelfde.later);
  svc.db!.transaction(() => {
    if (vraag) meld(OWNER_ID, "cloud.groeien", { ...groeiTekst(v), link: "instellingen/opslaggebruik", sleutel: `plaats:groeien:${nu}` }, nu);
    zet(svc, { ...v, gemeld: vraag ? nu : zelfde!.gemeld, ...(wacht ? { later: zelfde!.later } : {}) });
  })();
})().finally(() => { loopt = null; }));
/** Op de leider, hooguit één keer per dag: uitrekenen gaat langs alle bestanden. */
export async function groeiRonde(svc: ClusterService, nu = Date.now()) {
  groeiStand.lees = () => lees(svc);
  if (!rustig(svc) && svc.due("groeien", DAG)) await bekijk(svc, nu);
}

export function groeiRoutes(app: FastifyInstance, kern: () => ClusterService | null) {
  const pad = "/api/cluster/groeien", staat = () => { const svc = kern(), v = svc?.db && !rustig(svc) ? lees(svc) : null; if (!svc || !v) throw fout(409, "Dit voorstel geldt niet meer. Kijk bij Opslag hoeveel er nog vrij is."); return { svc, v }; };
  app.get(pad, { preHandler: requireOwner }, async () => {
    const svc = kern(), v = svc?.db && !rustig(svc) ? lees(svc) : null, n = v && svc!.nodes("status = 'ready'").find((x) => x.id === v.server);
    return { voorstel: v && n ? { ...v, boven: bovenNu(svc!, v.boven), naam: place(n), hand: !adresVanzelf(svc!), domein: !!adresDomein(svc!) } : null };
  });
  app.post<{ Body: { size: string; schijf: number | null; bedrag: number } }>(`${pad}/doen`, { preHandler: requireOwner, schema: { body: object({ size: string(200), schijf: { type: ["number", "null"] }, bedrag: { type: "number" } }, ["size", "schijf", "bedrag"]) } }, async (req) => {
    const { svc, v } = staat(), n = svc.nodes("status = 'ready'").find((x) => x.id === v.server); if (!n) throw fout(409, "Deze server is er niet meer.");
    try { await maakGroter(svc, n, req.body, v.doel); } catch (e) { if ((e as { statusCode?: number }).statusCode === 409) zet(svc, { ...v, ...(await prijs(svc, n, v.doel).catch(() => ({}))) }); throw e; }
    zet(svc, null); noteer(uid(req), "server-groter", { ip: req.ip, ua: req.headers["user-agent"], detail: place(n) });
    return { ok: true };
  });
  /** Later: over een week of twee, en eerder als de server dan al bijna vol zou zijn. */
  app.post(`${pad}/later`, { preHandler: requireOwner }, async () => {
    const { svc, v } = staat(), dagen = Math.min(14, Math.max(1, Math.floor(v.dagen / 2)));
    zet(svc, { ...v, later: Date.now() + dagen * DAG }); return { dagen };
  });
}
