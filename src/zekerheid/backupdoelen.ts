/**
 * De vijf doelen van de back-uptests op het scherm Back-uptests: per doel hoe het ervoor staat, per opslagplaats de laatste uitslag, het ritme en "Nu testen".
 * Wat er getest wordt en wanneer staat in cluster/backupdoelen.ts.
 */
import type { FastifyInstance } from "fastify";
import { integer, object } from "../apiContract.js";
import { archiefProefVan } from "../cluster/archiefproef.js";
import { beurt, DOELEN, eigenRitme, perPlek, ritme, RITME, SOORT, standaard, volgende, zetRitme, type Doel, type DoelRij, type HackWaarom, type Toen, type Uit } from "../cluster/backupdoelen.js";
import { dekking } from "../cluster/backupheel.js";
import { hackBeurt, lopend, testNu } from "../cluster/backupronde.js";
import { lopendeTest, testStand } from "../cluster/backuptest.js";
import { beginOefening, grens, GRENZEN, kan, kosten, oefening, stopOefening, volgendeKeer, zetGrens, type Fase, type Waarom } from "../cluster/oefening/regie.js";
import { place } from "../cluster/places.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import { plekNaam, type PlekNaam } from "./opslagplek.js";

const PER_KEER = 10, DAG = 864e5;

/** nooit = nog niet gedaan; deels = nog niet voor elke opslagplaats; oud = te lang geleden. De rest is de slechtste uitslag van de plekken. */
export type Stand = Uit | "nooit" | "deels" | "oud";
type Getallen = Partial<Pick<DoelRij, "totaal" | "mist" | "stuk" | "hersteld" | "onderweg" | "achter" | "archief" | "later" | "bytes">>;
export interface PlekNu extends Getallen { naam: string; land: string | null; stand: Uit | null; /** Voor het laatst goed. */ gelukt: number | null; at: number | null; /** Alleen bij `heel`: hoeveel er binnen de gekozen tijd is nagekeken, van 0 tot en met 1. */ deel?: number; /** Alleen bij `heel`: de laatste steekproef uit het archief. */ archiefproef?: { at: number; goed: number; mis: number }; /** Alleen bij `hack` (cluster/backupdoelen.ts). */ waarom?: HackWaarom; /** Alleen bij `ramp`: zo lang kon er niets worden opgeslagen toen de eerste server uitviel (ms). */ stil?: number }
export interface DoelNu {
  id: Doel; stand: Stand; /** Voor het laatst bewezen. */ gelukt: number | null; dagen: number; standaard: number; eigen: boolean; keuzes: number[];
  /** De volgende keer; 0 = zo meteen, null = nog niet te zeggen. `plek`: welke opslagplaats dan aan de beurt is. */ volgende: number | null; plek: string | null;
  bezig: { sinds: number; naam: string | null; gedaan: number | null; van: number | null } | null; plekken: PlekNu[];
}

interface Rij { id: number; ts: number; level: string; data: string | null }
type Uitkomst = Partial<DoelRij> & { tijden?: { stil?: number } };
const lijst = (data: string | null): Uitkomst[] => { try { const l = JSON.parse(data ?? "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
const getallen = (r: Partial<DoelRij>): Getallen => Object.fromEntries((["totaal", "mist", "stuk", "hersteld", "onderweg", "achter", "archief", "later", "bytes"] as const).flatMap((k) => (typeof r[k] === "number" ? [[k, r[k]]] : [])));
const laatsteRij = (svc: ClusterService, doel: Doel) => svc.db!.prepare("SELECT id, ts, level, data FROM cluster_events WHERE kind = ? ORDER BY id DESC LIMIT 1").get(SOORT[doel]) as Rij | undefined;

function standVan(doel: Doel, plekken: PlekNu[], gelukt: number | null, dagen: number, nu: number): Stand {
  for (const s of ["mis", "stil", "wacht", "leeg"] as const) if (plekken.some((p) => p.stand === s)) return s;
  if (!plekken.length || !plekken.some((p) => p.gelukt)) return "nooit";
  if (plekken.some((p) => !p.gelukt)) return "deels";
  const laatst = doel === "terug" ? Math.max(...plekken.map((p) => p.gelukt!)) : gelukt!;
  return nu - laatst > ((doel === "heel" ? 1 : dagen) * 2 + 1) * DAG ? "oud" : "goed";
}

/** De oefening op tijdelijke servers zegt iets over de hele cloud, niet over elke plek apart. */
function ramp(svc: ClusterService, noem: PlekNaam, nu: number): Pick<DoelNu, "stand" | "gelukt" | "plekken" | "volgende" | "plek" | "bezig"> {
  const r = laatsteRij(svc, "ramp"), dagen = ritme(svc, "ramp"), gelukt = (svc.db!.prepare("SELECT MAX(ts) FROM cluster_events WHERE kind = ? AND level = 'info'").pluck().get(SOORT.ramp) as number | null) ?? null;
  const plekken = lijst(r?.data ?? null).map((x): PlekNu => ({ ...noem(String(x.store ?? "")), stand: x.ok ? "goed" : "mis", gelukt: x.ok ? r!.ts : null, at: r!.ts, ...getallen(x), ...(x.tijden?.stil ? { stil: x.tijden.stil } : {}) }));
  const s = oefening(svc);
  return { stand: !r ? "nooit" : r.level !== "info" ? "mis" : dagen && nu - r.ts > dagen * 1.5 * DAG ? "oud" : "goed", gelukt, plekken, volgende: volgendeKeer(svc), plek: null,
    bezig: s && { sinds: s.begin, naam: noem(s.bron).naam, gedaan: s.gedaan ?? null, van: s.van ?? null } };
}

/** De hackoefening: één back-up die het doorstaat is genoeg. Wat niet mee kan doen staat er wel bij, met waarom. */
function hack(svc: ClusterService, noem: PlekNaam, nu: number, licht: ReturnType<typeof lopend>): Pick<DoelNu, "stand" | "gelukt" | "plekken" | "volgende" | "plek" | "bezig"> {
  const r = laatsteRij(svc, "hack"), dagen = ritme(svc, "hack"), eerder = perPlek(svc, "hack");
  const plekken = lijst(r?.data ?? null).map((x): PlekNu => { const p = eerder.find((e) => e.store === x.store), { naam, land } = noem(String(x.store ?? "")); return { naam, land, stand: x.stand ?? "mis", gelukt: p?.gelukt ?? null, at: r!.ts, ...getallen(x), ...(x.waarom ? { waarom: x.waarom } : {}) }; });
  const gelukt = Math.max(0, ...eerder.map((p) => p.gelukt ?? 0)) || null, er = (s: Uit) => plekken.some((p) => p.stand === s);
  return { stand: !r ? "nooit" : er("mis") ? "mis" : er("stil") ? "stil" : !er("goed") ? "leeg" : dagen && nu - r.ts > dagen * 1.5 * DAG ? "oud" : "goed", gelukt, plekken, volgende: hackBeurt(svc), plek: null,
    bezig: licht?.doel === "hack" ? { sinds: licht.begin, naam: licht.store ? noem(licht.store).naam : null, gedaan: null, van: null } : null };
}

function steekproef(svc: ClusterService, store: string) {
  const s = svc.stores.find((x) => x.name === store), p = s && archiefProefVan(svc, s.config);
  return p?.at ? { archiefproef: { at: p.at, goed: p.goed ?? 0, mis: p.mis ?? 0 } } : {};
}

export function doelenNu(svc: ClusterService, nu = Date.now()): DoelNu[] {
  const noem = plekNaam(svc), licht = lopend(svc, nu), proef = testStand(svc), eigen = eigenRitme(svc), pol = svc.policy(), b = beurt(svc);
  return DOELEN.map((id): DoelNu => {
    const dagen = ritme(svc, id), basis = { id, dagen, standaard: standaard(id, pol), eigen: eigen[id] !== undefined, keuzes: RITME[id].keuzes, bezig: null };
    if (id === "ramp") return { ...basis, ...ramp(svc, noem, nu) };
    if (id === "hack") return { ...basis, ...hack(svc, noem, nu, licht) };
    const deel = id === "heel" ? dekking(svc, nu) : null, laatste = id === "terug" ? [] : lijst(laatsteRij(svc, id)?.data ?? null);
    const plekken = perPlek(svc, id).map((p): PlekNu => {
      const { naam, land } = noem(p.store), d = deel?.find((x) => x.store === p.store)?.deel;
      return { naam, land, stand: p.laatst?.uit ?? null, gelukt: p.gelukt, at: p.laatst?.at ?? null, ...getallen(laatste.find((r) => r.store === p.store) ?? {}), ...(d === undefined ? {} : { deel: d, ...steekproef(svc, p.store) }) };
    });
    const goed = plekken.map((p) => p.gelukt ?? 0), gelukt = (id === "terug" ? Math.max(0, ...goed) : Math.min(...goed, Infinity)) || null;
    return { ...basis, stand: standVan(id, plekken, gelukt, dagen, nu), gelukt: gelukt === Infinity ? null : gelukt, plekken,
      volgende: id === "terug" ? b?.at ?? null : volgende(svc, id), plek: id === "terug" && b ? noem(b.store).naam : null,
      bezig: id === "terug" ? (proef && { sinds: proef.sinds, naam: proef.nu ? noem(proef.nu.store).naam : null, gedaan: proef.nu?.gedaan ?? null, van: proef.nu?.van ?? null }) : licht?.doel === id ? { sinds: licht.begin, naam: licht.store ? noem(licht.store).naam : null, gedaan: licht.gedaan ?? null, van: licht.van ?? null } : null };
  });
}

export interface Eerder { id: number; at: number; stand: Uit; toen: Toen | null; plekken: (Getallen & { naam: string; land: string | null; stand: Uit; duur: number | null; waarom?: HackWaarom })[] }
const ERGST: Uit[] = ["mis", "stil", "wacht", "leeg", "goed"];
function eerder(r: Rij, noem: PlekNaam): Eerder {
  const l = lijst(r.data), standen = l.map((x) => x.stand ?? (x.ok ? "goed" : "mis"));
  return { id: r.id, at: r.ts, stand: ERGST.find((s) => standen.includes(s)) ?? "mis", toen: l[0]?.toen ?? null,
    plekken: l.map((x, i) => { const { naam, land } = noem(String(x.store ?? "")); return { naam, land, stand: standen[i], duur: x.durationMs ?? null, ...getallen(x), ...(x.waarom ? { waarom: x.waarom } : {}) }; }) };
}

/** De oefening die nu loopt, en of je er nu een kunt beginnen. */
export interface OefeningNu {
  bezig: { fase: Fase; stap: string | null; begin: number; tot: number; bron: string; plek: string; gedaan: number | null; van: number | null } | null;
  /** Waarom het nu niet kan; null = het kan. */ waarom: Waarom | null; plek: string | null; /** Wat het ongeveer kost, in euro. Loopt hij, dan wat hij hooguit kost. */ prijs: number | null; grens: number; grenzen: number[];
}
export async function oefeningNu(svc: ClusterService): Promise<OefeningNu> {
  const s = oefening(svc), vast = { grens: grens(svc), grenzen: GRENZEN };
  if (s) return { ...vast, waarom: "bezig", plek: null, prijs: kosten(s.uren, s.uurprijs), bezig: { fase: s.fase, stap: s.stap ?? null, begin: s.begin, tot: s.tot, bron: plekNaam(svc)(s.bron).naam, plek: place(s.plek), gedaan: s.gedaan ?? null, van: s.van ?? null } };
  const k = await kan(svc);
  return { ...vast, bezig: null, ...("waarom" in k ? { waarom: k.waarom, plek: null, prijs: k.prijs ?? null } : { waarom: null, plek: place(k.plek), prijs: k.prijs }) };
}
const LICHT = ["compleet", "heel", "hack"] as const, nee = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
const klaar = () => { const svc = clusterService(); if (!svc?.db) throw nee(400, "Deze cloud draait op één losse server. Daar zijn geen back-uptests."); return svc; };

/** Achter `requireOwner` (backuptests.ts). */
export function doelRoutes(app: FastifyInstance) {
  /** Eerdere uitslagen van een dagelijkse test. Die van de volledige proeven staan in de lijst op het scherm zelf. */
  app.get<{ Params: { doel: (typeof LICHT)[number] }; Querystring: { voor?: number } }>("/api/backuptests/:doel", { schema: { params: object({ doel: { enum: [...LICHT] } }, ["doel"]), querystring: object({ voor: integer(1) }) } }, async (req) => {
    const svc = klaar(), soort = SOORT[req.params.doel], noem = plekNaam(svc);
    const l = svc.db!.prepare("SELECT id, ts, level, data FROM cluster_events WHERE kind = ? AND id < ? ORDER BY id DESC LIMIT ?").all(soort, req.query.voor ?? Number.MAX_SAFE_INTEGER, PER_KEER) as Rij[];
    return { aantal: svc.db!.prepare("SELECT COUNT(*) FROM cluster_events WHERE kind = ?").pluck().get(soort) as number, tests: l.map((r) => eerder(r, noem)) };
  });
  /** Hoe vaak. `null`: weer volgens het profiel. `grens`: wat een oefening hooguit mag kosten, in euro. */
  app.patch<{ Params: { doel: Doel }; Body: { dagen?: number | null; grens?: number } }>("/api/backuptests/:doel", { schema: { params: object({ doel: { enum: [...DOELEN] } }, ["doel"]), body: object({ dagen: { type: ["integer", "null"] }, grens: { type: "number" } }) } }, async (req) => {
    const svc = klaar(), { doel } = req.params, { dagen, grens: euro } = req.body;
    if ((dagen != null && !RITME[doel].keuzes.includes(dagen)) || (euro !== undefined && (doel !== "ramp" || !GRENZEN.includes(euro)))) throw nee(400, "Kies een van de mogelijkheden.");
    if (dagen !== undefined) zetRitme(svc, doel, dagen);
    if (euro !== undefined) zetGrens(svc, euro);
    return { ok: true };
  });
  app.get("/api/backuptests/oefening", async () => oefeningNu(klaar()));
  app.post("/api/backuptests/ramp/nu", async () => {
    const waarom = await beginOefening(klaar(), false);
    if (waarom) throw nee(409, waarom === "opslag" ? "Geen van je opslagplaatsen neemt nu iets aan. Probeer het later nog eens." : "De oefening kan nu niet beginnen. Bij de vraag zelf staat waarom.");
    return { ok: true };
  });
  app.post("/api/backuptests/ramp/stop", async () => { if (!stopOefening(klaar())) throw nee(409, "Er loopt nu geen oefening."); return { ok: true }; });
  app.post<{ Params: { doel: Exclude<Doel, "ramp"> } }>("/api/backuptests/:doel/nu", { schema: { params: object({ doel: { enum: [...LICHT, "terug"] } }, ["doel"]) } }, async (req) => {
    const svc = klaar(), { doel } = req.params;
    if (!svc.stores.length) throw nee(409, "Er is nog geen back-up gekoppeld.");
    if (doel === "terug" && lopendeTest(svc.db!)) return { ok: true };
    if (!testNu(svc, doel)) throw nee(409, "Je cloud is al met een back-uptest of een update bezig. Probeer het straks nog eens.");
    return { ok: true };
  });
}
