/**
 * Wanneer een foto gemaakt is. Een camera schrijft op hoe laat het op zijn klok was ("12:00"), en lang niet altijd in welke tijdzone. Lees je dat
 * als UTC, dan staat een foto uit Nederland een of twee uur te laat. Daarom kijken we eerst of de foto zijn tijdzone zelf noemt, dan naar de plek
 * waar hij gemaakt is, en anders geldt de tijdzone van de eigenaar.
 */
import zoneBij from "@photostructure/tz-lookup";
import { wallToUtc } from "../calendar/recurrence.js";
import { bekendeZone } from "../calendar/tijdzone.js";
import { leesExif } from "./exif.js";

type Velden = Record<string, unknown>;
export interface Opname {
  /** Het echte tijdstip. */
  moment: number;
  /** De klok van de camera, gelezen alsof het UTC was. */
  klok: number;
}
interface Plek { lat?: number | null; lon?: number | null }
/** Wat een ander over de foto zegt; `google` = het tijdstip komt van Google. */
interface Gezegd extends Plek { takenAt?: number; google?: boolean }

const TIJDEN = ["DateTimeOriginal", "CreateDate", "OffsetTimeOriginal", "OffsetTimeDigitized", "OffsetTime"];
// Breedte- en lengtegraad rekent exifr uit de GPS-velden uit; die moeten dus zelf ook in de lijst staan.
const PLEK = ["GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef"];
/** Datum, plek en camera uit een foto. De tijden blijven tekst: exifr zou ze lezen op de klok van de server. */
export const fotoVelden = (file: string): Promise<Velden | undefined> => leesExif(file, { gps: true, reviveValues: false, pick: [...TIJDEN, ...PLEK, "Make", "Model"] });

/** "2026:07:01 12:00:00" */
function klokVan(tekst: unknown): number | undefined {
  const [, j, m, d, uur, min, sec] = (typeof tekst === "string" && /^\s*(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?/.exec(tekst) || []).map(Number);
  const op = Date.UTC(j, m - 1, d, uur, min, sec || 0);
  // Een camera zonder datum schrijft nullen; de maand of dag klopt dan niet.
  return new Date(op).getUTCMonth() === m - 1 ? op : undefined;
}
/** "+02:00" in milliseconden. */
function verschil(tekst: unknown): number | undefined {
  const m = typeof tekst === "string" ? /^\s*(?:(Z)|([+-])(\d\d):?(\d\d))/.exec(tekst) : null; if (!m) return undefined;
  const ms = m[1] ? 0 : (m[2] === "-" ? -1 : 1) * (Number(m[3]) * 60 + Number(m[4])) * 60_000;
  return ms >= -12 * 36e5 && ms <= 14 * 36e5 ? ms : undefined;
}
function zoneOp({ lat, lon }: Plek): string | null {
  if (typeof lat !== "number" || typeof lon !== "number" || (!lat && !lon)) return null; // 0,0 is een camera die het niet wist
  try { return bekendeZone(zoneBij(lat, lon)); } catch { return null; }
}

/** undefined = er staat geen datum in de foto. `zone` is die van de eigenaar, `plek` wat we buiten de foto om van de plek weten. */
export function opnameUit(velden: Velden | undefined, zone: string, plek: Plek = {}): Opname | undefined {
  const klok = klokVan(velden?.DateTimeOriginal) ?? klokVan(velden?.CreateDate); if (!velden || klok === undefined) return undefined;
  const zelf = verschil(velden.OffsetTimeOriginal) ?? verschil(velden.OffsetTimeDigitized); if (zelf !== undefined) return { klok, moment: klok - zelf };
  const daar = zoneOp({ lat: velden.latitude as number, lon: velden.longitude as number }) ?? zoneOp(plek); if (daar) return { klok, moment: wallToUtc(klok, daar) };
  // Deze hoort bij de laatste wijziging. Meestal is dat op dezelfde plek, maar zeker is het niet.
  const later = verschil(velden.OffsetTime); return { klok, moment: later !== undefined ? klok - later : wallToUtc(klok, zone) };
}

/** Het tijdstip dat telt. Noemt Google precies de klok van de camera, dan wist het de tijdzone ook niet. */
export function tijdVan(velden: Velden | undefined, zone: string, meta: Gezegd): number | undefined {
  const opname = opnameUit(velden, zone, meta);
  return opname && meta.google && meta.takenAt === opname.klok ? opname.moment : meta.takenAt ?? opname?.moment;
}
