/**
 * Wat een vervoerder over een zending zegt, in één vorm. DHL heeft een openbare volgdienst; PostNL, DPD en GLS geven wat hun eigen
 * volgpagina gebruikt. Verandert een vervoerder dat, dan lukt het lezen niet meer en blijft de link naar de volgpagina werken.
 */
import { wallToUtc } from "../../calendar/recurrence.js";
import { code, land, postcode, type Vervoerder } from "./code.js";

export const FASES = ["voorgemeld", "onderweg", "bezorger", "afhaalpunt", "bezorgd", "probleem", "retour", "onbekend"] as const;
export type Fase = (typeof FASES)[number];
export interface Gebeurtenis { t: number; tekst: string; plek: string; /** Zonder tekst van de vervoerder zelf: wat het betekent. */ fase?: Fase }
export interface Stand { fase: Fase; /** In de woorden van de vervoerder; leeg = alleen de fase. */ tekst: string; van: number; tot: number; bezorgd: number; gebeurtenissen: Gebeurtenis[] }
const NL = "Europe/Amsterdam", MAX = 40;
type J = Record<string, any>;

export function vraagAdres(v: Vervoerder, c0: string, pc0: string, l0: string): string {
  const c = code(c0), pc = postcode(pc0), l = land(l0) || "NL";
  if (!c) return "";
  if (v === "dhl") return `https://api-gw.dhlparcel.nl/track-trace?key=${c}${pc ? `%2B${pc}` : ""}`;
  if (v === "postnl") return pc && `https://jouw.postnl.nl/track-and-trace/api/trackAndTrace/${c}-${l}-${pc}?language=nl`;
  if (v === "dpd") return `https://tracking.dpd.de/rest/plc/nl_NL/${c}`;
  return pc && `https://apm.gls.nl/api/tracktrace/v1/${c}/postalcode/${pc}/details/nl-NL`;
}

const onbekend = () => Object.assign(new Error("De vervoerder kent deze code (nog) niet"), { statusCode: 400 });
export const schoon = (s: unknown, max = 300) => (typeof s === "string" ? s : "").slice(0, 2000).replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, max);
/** ISO-tijd; zonder zone is het Nederlandse tijd. 0 = niet te lezen. */
export function tijd(s: unknown): number {
  const m = typeof s === "string" && /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?/.exec(s.trim());
  if (!m) return 0;
  const zone = m[3] && (m[3].length === 5 ? `${m[3].slice(0, 3)}:${m[3].slice(3)}` : m[3]), t = Date.parse(`${m[1]}T${m[2]}${zone ?? "Z"}`);
  return Number.isNaN(t) ? 0 : zone ? t : wallToUtc(t, NL);
}
/** "02-12-2026, 14:05" of "2.12.2026", in Nederlandse tijd. */
export function dagTijd(s: unknown): number {
  const m = typeof s === "string" && /(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if (!m) return tijd(s);
  const p = (x = "0") => x.padStart(2, "0");
  return tijd(`${m[3]}-${p(m[2])}-${p(m[1])}T${p(m[4])}:${p(m[5])}`);
}

function maak(fase: Fase, tekst: string, o: { van?: number; tot?: number; bezorgd?: number }, lijst: Gebeurtenis[]): Stand {
  const van = fase === "bezorgd" ? 0 : o.van ?? 0;
  return { fase, tekst, van, tot: van && (o.tot ?? 0) > van ? o.tot! : 0, bezorgd: fase === "bezorgd" ? o.bezorgd ?? 0 : 0, gebeurtenissen: lijst.sort((a, b) => b.t - a.t).slice(0, MAX) };
}
const laatste = (l: Gebeurtenis[]) => l.reduce<Gebeurtenis | null>((a, b) => (!a || b.t >= a.t ? b : a), null);

export function dhlFase(cat: string, st: string): Fase {
  const punt = /PARCELSHOP|PARCEL_SHOP|SERVICEPOINT|SERVICE_POINT|PICKUP_POINT|PICK_UP_POINT|LOCKER|PS_/.test(st);
  if (st.includes("RETURN")) return "retour";
  if (cat.startsWith("DELIVERED") || st.startsWith("DELIVERED")) return punt && !/PICKED|COLLECTED|HANDED/.test(st) ? "afhaalpunt" : "bezorgd";
  if (cat === "EXCEPTION" || cat === "PROBLEM") return "probleem";
  if (punt && /READY|AVAILABLE|ARRIVED|AT_/.test(st)) return "afhaalpunt";
  if (/OUT_FOR_DELIVERY|IN_DELIVERY|ON_ROUTE|EN_ROUTE/.test(st)) return "bezorger";
  if (cat.startsWith("DATA") || cat === "LEG" || st.includes("PRENOTIFICATION")) return "voorgemeld";
  return cat === "UNKNOWN" ? "onbekend" : "onderweg";
}
function dhl(r: any, c: string): Stand {
  const lijst = (Array.isArray(r) ? r : [r]).filter((x) => x && typeof x === "object") as J[], z = lijst.find((x) => String(x.barcode).toUpperCase() === c) ?? lijst[0];
  if (!z) throw onbekend();
  const g: Gebeurtenis[] = []; let van = 0, tot = 0, bij = -1;
  for (const e of (z.events ?? []) as J[]) {
    const t = tijd(e.localTimestamp) || tijd(e.timestamp), cat = String(e.category ?? "").toUpperCase(), st = String(e.status ?? "").toUpperCase();
    g.push({ t, tekst: "", plek: "", fase: dhlFase(cat, st) });
    const [a, b] = String(e.plannedDeliveryTimeframe ?? "").split("/").map(tijd);
    if (a && t >= bij) [van, tot, bij] = [a, b, t];
  }
  const bezorgd = tijd(z.deliveredAt), l = laatste(g); let fase = l?.fase ?? "voorgemeld";
  if (bezorgd && fase !== "afhaalpunt") fase = "bezorgd";
  return maak(fase, "", { van, tot, bezorgd: bezorgd || l?.t }, g);
}
function postnl(r: any, c: string): Stand {
  const colli = r?.colli as J | undefined, z = colli && ((colli[c] ?? Object.values(colli)[0]) as J | undefined);
  if (!z) throw onbekend();
  const bron = (z.observations?.length ? z.observations : z.analyticsInfo?.allObservations ?? []) as J[];
  const g = bron.map((o) => ({ t: tijd(o.observationDate), tekst: schoon(o.description), plek: "" })).filter((x) => x.tekst), l = laatste(g), laag = l?.tekst.toLowerCase() ?? "", nr = Number(z.statusPhase?.index) || 0;
  const fase: Fase = z.isDelivered ? "bezorgd" : laag.includes("retour") ? "retour" : /afhalen|ligt klaar|postnl-punt|pakketautomaat|pakketpunt/.test(laag) ? "afhaalpunt" : nr >= 4 ? "bezorgd"
    : /niet bezorgd|niet thuis|niemand thuis|probleem|vertraging|beschadigd/.test(laag) ? "probleem" : nr === 3 ? "bezorger" : nr === 2 || !nr && g.length ? "onderweg" : "voorgemeld";
  return maak(fase, schoon(z.statusPhase?.message) || (l?.tekst ?? ""), { van: tijd(z.eta?.start), tot: tijd(z.eta?.end), bezorgd: tijd(z.deliveryDate) || l?.t }, g);
}
function dpd(r: any): Stand {
  const stappen = ((r?.parcellifecycleResponse?.parcelLifeCycleData?.statusInfo ?? []) as J[]);
  if (!stappen.length) throw onbekend();
  const bereikt = stappen.filter((s) => s.statusHasBeenReached), nu = bereikt.filter((s) => s.isCurrentStatus).at(-1) ?? bereikt.at(-1), st = String(nu?.status ?? "").toUpperCase();
  const g = bereikt.map((s) => ({ t: dagTijd(s.date), tekst: schoon(s.label), plek: schoon(s.location, 120) })).filter((x) => x.tekst);
  const fase: Fase = st === "DELIVERED" ? "bezorgd" : st.includes("RETURN") ? "retour" : /PARCELSHOP|PICKUP_POINT|PICKUP_SHOP/.test(st) && !st.includes("CONSIGNOR") ? "afhaalpunt"
    : st === "OUT_FOR_DELIVERY" ? "bezorger" : st === "ACCEPTED" || !st ? "voorgemeld" : /PROBLEM|NOT_DELIVERED/.test(st) ? "probleem" : "onderweg";
  return maak(fase, schoon(nu?.label), { bezorgd: dagTijd(nu?.date) }, g);
}
function gls(r: any): Stand {
  if (!r || typeof r !== "object" || !("state" in r)) throw onbekend();
  const g = ((r.scans ?? []) as J[]).map((s) => ({ t: tijd(s.dateTime), tekst: schoon(s.eventReasonDescr), plek: schoon(s.depotName, 120).replace(/^-$/, "") })).filter((x) => x.tekst), l = laatste(g);
  const fase = ({ 0: "voorgemeld", 1: "onderweg", 2: "onderweg", 3: "bezorger", 4: [3, 7].includes(r.subState) ? "afhaalpunt" : "bezorgd", 5: "probleem", 6: "retour", 7: "afhaalpunt" } as Record<number, Fase>)[r.state] ?? "onbekend";
  return maak(fase, l?.tekst ?? "", { van: tijd(r.deliveryStatus?.etaTimestamp), bezorgd: tijd(r.deliveryScanInfo?.dateTime) || l?.t }, g);
}
export function leesStand(v: Vervoerder, json: string, c: string): Stand {
  let r: unknown;
  try { r = JSON.parse(json); } catch { throw Object.assign(new Error("De vervoerder gaf geen leesbaar antwoord"), { statusCode: 400 }); }
  return v === "dhl" ? dhl(r, c) : v === "postnl" ? postnl(r, c) : v === "dpd" ? dpd(r) : gls(r);
}

export const dagVan = (t: number) => new Date(t).toLocaleDateString("sv-SE", { timeZone: NL });
/**
 * Wat er tussen twee standen belangrijk veranderde: het bezorgmoment is bekend of schoof meer dan een uur, de bezorger is onderweg,
 * het ligt klaar, het is bezorgd, er is een probleem, of het gaat terug. De tekst is ook de sleutel: elk moment komt één keer.
 */
export function momenten(oud: Stand | null, nieuw: Stand): string[] {
  const uit: string[] = [];
  if (nieuw.van && (!oud?.van || Math.abs(nieuw.van - oud.van) > 36e5 || dagVan(nieuw.van) !== dagVan(oud.van))) uit.push(`eta:${dagVan(nieuw.van)}:${Math.floor(nieuw.van / 36e5)}`);
  if (nieuw.fase !== oud?.fase) {
    if (["bezorger", "afhaalpunt", "bezorgd", "retour"].includes(nieuw.fase)) uit.push(nieuw.fase);
    if (nieuw.fase === "probleem") uit.push(`probleem:${nieuw.gebeurtenissen[0]?.t ?? 0}`);
  }
  return uit;
}
