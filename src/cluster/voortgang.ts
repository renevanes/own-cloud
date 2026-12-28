/**
 * Hoe ver een update is: per server en per stap, en hoelang het nog duurt. Voor het scherm Voortgang van updates
 * (web/features/voortgang.js) en de strook onderin (bijwerkstand.ts).
 *
 * De update-taak (updates.ts) houdt in zijn stand bij wanneer elk onderdeel begon (`verloop`). Dat gaat mee als de leiding wisselt en blijft na
 * afloop bewaard. Uit de laatste updates komt hoelang een stap meestal duurt; tot die er zijn, rekenen we met een schatting (`GOK`).
 * Ander werk houdt een update niet op (doorloop.ts), dus duurt het lang, dan komt dat door de stap zelf.
 */
import { db } from "../db.js";
import { place } from "./places.js";
import { loopt, proefDuur, type Proef } from "./proef.js";
import type { NodeRow } from "./service.js";

/**
 * begin = voorbereiden, vaak met een back-up; ophalen = de nieuwe versie downloaden; terughalen = gegevens uit de back-up; kopie = de nieuwe versie
 * ook in je eigen opslag zetten; bijhalen = gemiste wijzigingen; kijken = een tijdje kijken of alles goed gaat; stil = hij antwoordt niet;
 * wissel = een andere server neemt het over; terug = je hoofdserver neemt het weer over.
 */
export type Fase = "begin" | "backup" | "extra" | "ophalen" | "herstart" | "terughalen" | "kopie" | "vervangen" | "bijhalen" | "kijken" | "stil" | "wissel" | "proef" | "terug";
/** Vanaf `om` is de update hiermee bezig, op server `n`. */
export interface Stuk { f: Fase; n?: string; om: number }
type S = Record<string, any>;
/** Op welke servers de update nog wacht. Alleen in het geheugen van de leider: verzoeken komen altijd bij hem terecht. */
export interface Achter { id: string; /** Zoveel wijzigingen nog op te halen; null = hij antwoordt nu niet. */ aantal: number | null }
export const bijhalen: { achter: Achter[] } = { achter: [] };

/** Wat de update doet volgens zijn stand. null = een tussenmoment: dan geldt het vorige nog. */
export function faseVan(s: S): Omit<Stuk, "om"> | null {
  if (s.step === "backup" || s.step === "extra") return { f: s.step };
  if (s.step === "waiting") return { f: s.fase ?? "ophalen", n: s.current };
  if (s.step === "moving") return { f: "vervangen", n: s.current };
  if (s.step !== "next") return null;
  if (s.klaar) return { f: s.bij ? "kijken" : "bijhalen", n: s.vorige };
  if (loopt(s.proef)) return { f: "proef", n: s.proef.naar };
  return s.geenAntwoord ? { f: "stil", n: s.queue?.[0] } : null;
}

/** Zet in de stand dat er iets nieuws begon. Is er niets nieuws, dan blijft hij gelijk. */
export function noteer<T extends S>(s: T, fase = faseVan(s), nu = Date.now()): T {
  const l: Stuk | undefined = s.verloop?.at(-1);
  if (!fase || (l && l.f === fase.f && l.n === fase.n)) return s;
  return { ...s, verloop: [...(s.verloop ?? []), { ...fase, om: nu }] };
}

export type Soort = "begin" | "extra" | "server" | "wissel" | "proef" | "terug";
export interface Stap {
  soort: Soort; naam: string | null; rol: "scheidsrechter" | "reserve" | "hoofdserver" | "tijdelijk" | null;
  stand: "klaar" | "bezig" | "wacht" | "stil";
  /** Zo lang duurde deze stap, of is hij al bezig. null = niet bijgehouden. */
  duur: number | null;
}
export interface Voortgang {
  versie: string | null; van: string | null; terug: boolean; begon: number;
  /** Zonder het proefdraaien; dat kiest iemand zelf. */
  bezig: number;
  procent: number;
  /** Zoveel milliseconden nog, ongeveer. */
  nog: number;
  /** De stap die nu loopt, duurt veel langer dan normaal. */
  traag: boolean;
  nu: { fase: Fase; naam: string | null; sinds: number; tot?: number } | null;
  /** Servers die nog niet alles hebben. */
  achter: { naam: string; aantal: number | null }[];
  /** De laatste poging lukte niet; hij probeert het opnieuw. */
  fout: string | null;
  /** Een andere server neemt het over terwijl er een opnieuw start. */
  reserve: boolean;
  stappen: Stap[];
}
export interface Eerder { id: string; versie: string | null; van: string | null; terug: boolean; begon: number; duur: number; ok: boolean; fout: string | null; stappen: { soort: Soort; naam: string | null; duur: number; delen: { fase: Fase; duur: number }[] }[] }

const SEC = 1000, MIN = 60 * SEC;
/** Tot er eigen metingen zijn. */
const GOK: Record<string, number> = { begin: 20 * SEC, extra: 6 * MIN, "server:witness": 2.5 * MIN, "server:data": 3.5 * MIN, wissel: 10 * SEC, terug: 10 * SEC };

interface Taak { id: string; params: string; state: string; status: string; error: string | null; created: number; updated: number }
const lees = (t: string | null | undefined): S => { try { return JSON.parse(t || "{}") ?? {}; } catch { return {}; } };
const midden = (l: number[]) => (l.length ? [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)] : null);
const soortVan = (f: Fase): Soort => (f === "begin" || f === "backup" ? "begin" : f === "extra" || f === "wissel" || f === "proef" || f === "terug" ? f : "server");
const sleutel = (x: { f: Fase; n?: string }) => { const s = soortVan(x.f); return s === "server" ? `server:${x.n}` : s; };

/** Het hele verloop met hoelang elk stuk duurde. Van een update van vóór deze versie weten we alleen het begin. */
function stukken(t: Taak, s: S, tot: number): (Stuk & { duur: number })[] {
  const l: Stuk[] = [{ f: "begin", om: t.created }, ...(s.verloop ?? [])];
  return l.map((x, i) => ({ ...x, duur: Math.max(0, (l[i + 1]?.om ?? tot) - x.om) }));
}
const servers = () => new Map((db.prepare("SELECT * FROM nodes").all() as NodeRow[]).map((n) => [n.id, n]));
const getuigeEerst = (a: NodeRow, b: NodeRow) => Number(b.kind === "witness") - Number(a.kind === "witness");
const naamVan = (alle: Map<string, NodeRow>, id?: string) => { const n = id && alle.get(id); return n ? place(n) : id ?? null; };

/** Hoelang elke stap meestal duurt, uit de laatste vijf updates die lukten. */
function gemeten(alle: Map<string, NodeRow>) {
  const rijen = db.prepare("SELECT * FROM cluster_jobs WHERE type = 'update' AND status = 'done' ORDER BY created DESC LIMIT 5").all() as Taak[], per: Record<string, number[]> = {};
  const heel = midden(rijen.map((t) => t.updated - t.created - proefDuur(lees(t.state).proef)));
  for (const t of rijen) {
    const s = lees(t.state), som: Record<string, number> = {};
    if (!s.verloop) continue;
    for (const x of stukken(t, s, t.updated)) som[sleutel(x)] = (som[sleutel(x)] ?? 0) + x.duur;
    for (const [k, ms] of Object.entries(som)) { const id = k.startsWith("server:") ? k.slice(7) : null; (per[id ? `server:${alle.get(id)?.kind ?? "data"}` : k] ??= []).push(ms); }
  }
  return { heel, per };
}

export const updateTaak = () => db.prepare("SELECT * FROM cluster_jobs WHERE type = 'update' AND status IN ('pending','running')").get() as Taak | undefined;

/** null = er loopt geen update. */
export function voortgang(nu = Date.now()): Voortgang | null {
  const t = updateTaak();
  if (!t) return null;
  const p = lees(t.params), s = lees(t.state), alle = servers(), stil: string[] = s.stil ?? [], proef = s.proef as Proef | undefined;
  const ready = [...alle.values()].filter((n) => n.status === "ready"), mee = ready.filter((n) => !stil.includes(n.id)), reserve = mee.filter((n) => n.kind === "data").length > 1;
  const verloop = stukken(t, s, nu), laatste = verloop.at(-1)!, wissels = verloop.some((x) => x.f === "wissel");
  // Een update die begon op een versie zonder `verloop`: dan zegt de stand zelf wat er loopt.
  const fase = s.verloop?.length || !s.step ? laatste : { ...(faseVan(s) ?? { f: "ophalen" as Fase, n: s.queue?.[0] as string | undefined }), om: s.started && s.step === "waiting" ? s.started as number : t.updated, duur: 0 };

  // Elke server in de volgorde waarin hij aan de beurt was of komt: eerst wie klaar is, dan de rij.
  const rij: string[] = Array.isArray(s.queue) ? s.queue : [...mee].sort(getuigeEerst).map((n) => n.id);
  const gedaan = [...new Set(verloop.flatMap((x) => (soortVan(x.f) === "server" && x.n && !rij.includes(x.n) ? [x.n] : [])))];
  const volgorde = [...new Set([...gedaan, ...mee.filter((n) => !rij.includes(n.id)).sort(getuigeEerst).map((n) => n.id), ...rij])].filter((id) => alle.get(id)?.status === "ready" && !stil.includes(id));
  const hoofd = s.leidde ?? s.extra?.van ?? (Array.isArray(s.queue) ? rij.at(-1) : undefined), vast = db.prepare("SELECT value FROM settings WHERE key = 'cluster_hoofd'").pluck().get() as string | undefined, extra = s.extra?.id as string | undefined;

  interface Plan { k: string; soort: Soort; n?: string }
  const plan: Plan[] = [{ k: "begin", soort: "begin" }];
  if (s.extra && (s.step === "extra" || extra)) plan.push({ k: "extra", soort: "extra" });
  for (const id of volgorde) {
    if (id === hoofd && reserve) { plan.push({ k: "wissel", soort: "wissel" }); if (proef) plan.push({ k: "proef", soort: "proef" }); }
    plan.push({ k: `server:${id}`, soort: "server", n: id });
  }
  if (reserve && hoofd && (vast === hoofd || extra) || verloop.some((x) => x.f === "terug")) plan.push({ k: "terug", soort: "terug" });

  // Tussen twee servers in (geen eigen fase) geldt de laatste stap nog.
  const hier = Math.max(0, plan.findIndex((x) => x.k === sleutel(fase))), som: Record<string, number> = {};
  if (s.verloop) for (const x of verloop) som[sleutel(x)] = (som[sleutel(x)] ?? 0) + x.duur;
  const { heel, per } = gemeten(alle), gok = (x: Plan) => (x.soort === "proef" ? 0 : x.soort === "server" ? GOK[`server:${alle.get(x.n!)?.kind ?? "data"}`] : GOK[x.soort]);
  const schaal = heel ? Math.min(4, Math.max(0.4, heel / plan.reduce((a, x) => a + gok(x), 0))) : 1;
  const duurt = (x: Plan) => midden(per[x.soort === "server" ? `server:${alle.get(x.n!)?.kind ?? "data"}` : x.soort] ?? []) ?? gok(x) * schaal;
  const inStap = fase.f === "proef" ? 0 : som[plan[hier].k] ?? nu - fase.om, normaal = fase.f === "proef" ? 0 : duurt(plan[hier]);
  const klaar = plan.slice(0, hier).reduce((a, x) => a + (x.soort === "proef" ? 0 : duurt(x)), 0), straks = plan.slice(hier + 1).reduce((a, x) => a + duurt(x), 0), deel = Math.min(inStap, normaal * 0.95);
  const proefRest = fase.f === "proef" ? Math.max(0, (proef?.tot ?? nu) - nu) : proef && !proef.klaar && !wissels ? proef.minuten * MIN : 0;

  return {
    versie: p.version ?? null, van: s.vanVersie ?? null, terug: !!p.terug, begon: t.created,
    bezig: Math.max(0, nu - t.created - proefDuur(proef) - (loopt(proef) ? nu - proef.sinds : 0)),
    procent: Math.min(99, Math.max(1, Math.round((100 * (klaar + deel)) / Math.max(1, klaar + normaal + straks)))),
    nog: Math.max(0, normaal - inStap) + straks + proefRest, traag: fase.f !== "proef" && inStap > Math.max(2 * normaal, normaal + 3 * MIN),
    nu: { fase: fase.f, naam: naamVan(alle, fase.n), sinds: fase.om, ...(fase.f === "proef" && proef?.tot ? { tot: proef.tot } : {}) },
    achter: fase.f === "bijhalen" ? bijhalen.achter.map((a) => ({ naam: naamVan(alle, a.id)!, aantal: a.aantal })) : [],
    fout: t.error, reserve,
    stappen: [
      ...plan.map((x, i): Stap => ({
        soort: x.soort, naam: x.soort === "wissel" ? naamVan(alle, verloop.find((y) => y.f === "wissel")?.n ?? volgorde.find((id) => id !== hoofd && alle.get(id)!.kind === "data")) : x.soort === "terug" ? naamVan(alle, extra ? hoofd : vast ?? hoofd) : x.soort === "proef" ? naamVan(alle, proef?.naar) : naamVan(alle, x.n),
        rol: !x.n ? null : x.n === extra ? "tijdelijk" : alle.get(x.n)!.kind === "witness" ? "scheidsrechter" : x.n === hoofd || !reserve ? "hoofdserver" : "reserve",
        stand: i < hier ? "klaar" : i === hier ? "bezig" : "wacht", duur: i <= hier ? som[x.k] ?? null : null,
      })),
      ...ready.filter((n) => stil.includes(n.id)).map((n): Stap => ({ soort: "server", naam: place(n), rol: n.kind === "witness" ? "scheidsrechter" : "reserve", stand: "stil", duur: null })),
    ],
  };
}

/** De updates die voorbij zijn, de nieuwste eerst. `voor`: verder terug dan dit moment. */
export function eerdere(voor = Infinity, aantal = 20): Eerder[] {
  const alle = servers();
  return (db.prepare("SELECT * FROM cluster_jobs WHERE type = 'update' AND status IN ('done','failed') AND created < ? ORDER BY created DESC LIMIT ?").all(Math.min(voor, Number.MAX_SAFE_INTEGER), aantal) as Taak[]).map((t) => {
    const p = lees(t.params), s = lees(t.state), stappen: Eerder["stappen"] = [];
    let was = "";
    if (s.verloop) for (const x of stukken(t, s, t.updated)) {
      const hier = sleutel(x); // op het nummer, want twee servers kunnen dezelfde naam hebben
      if (hier !== was) stappen.push({ soort: soortVan(x.f), naam: naamVan(alle, x.n), duur: 0, delen: [] });
      const stap = stappen.at(-1)!; was = hier;
      const zelfde = stap.delen.find((d) => d.fase === x.f); // na een hapering kan een deel twee keer voorkomen
      stap.duur += x.duur; if (zelfde) zelfde.duur += x.duur; else stap.delen.push({ fase: x.f, duur: x.duur });
    }
    return { id: t.id, versie: p.version ?? null, van: s.vanVersie ?? null, terug: !!p.terug, begon: t.created, duur: t.updated - t.created, ok: t.status === "done", fout: t.status === "failed" ? t.error : null, stappen };
  });
}
