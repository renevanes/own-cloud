/**
 * Wat de eigenaar per server koos over de grootte. Die maat blijft de ondergrens voor die server. Groter dan die maat vraagt je cloud
 * eerst. Per server kan hij ook eerst vragen, of de server met rust laten. De rest van de cloud blijft doen wat hij bij Opslag en kosten
 * koos. De automaat schrijft hier nooit in: alleen de eigenaar, en een server die een andere vervangt neemt de keuze mee.
 */
import { FEATURES } from "./updates.js";

export const MAAT_FEATURE = "maat-per-server-v1";
FEATURES.push(MAAT_FEATURE);

export const MAAT_STANDEN = ["vraag", "rust"] as const;
export type MaatStand = (typeof MAAT_STANDEN)[number];
/** `size`: de maat die blijft staan. `stand`: eerst vragen, of met rust laten. Allebei mogen tegelijk. */
export interface ServerMaat { size?: string; schijf?: number | null; cpus?: number; ram?: number; stand?: MaatStand }
const KEY = "plaats_maat";
type Lees = { getSetting: (key: string) => string | null | undefined };
type Zet = Lees & { setSettingRaw: (key: string, value: string) => void };

const alles = (svc: Lees): Record<string, ServerMaat> => { try { return JSON.parse(svc.getSetting(KEY) || "{}") as Record<string, ServerMaat>; } catch { return {}; } };
const bewaar = (svc: Zet, m: Record<string, ServerMaat>) => svc.setSettingRaw(KEY, Object.keys(m).length ? JSON.stringify(m) : "");
const leeg = (m: ServerMaat) => !m.size && !m.stand;

export const leesMaat = (svc: Lees, id: string): ServerMaat | null => alles(svc)[id] ?? null;
export const heeftKeuze = (svc: Lees, id: string) => { const m = leesMaat(svc, id); return !!m && !leeg(m); };
export const metRust = (svc: Lees, id: string) => leesMaat(svc, id)?.stand === "rust";

/** De maat die de eigenaar koos, als ondergrens voor deze server. */
export function zetVloer(svc: Zet, id: string, k: { size: string; schijf: number | null; cpus: number; ram: number }) {
  const was = alles(svc); bewaar(svc, { ...was, [id]: { ...was[id], size: k.size, schijf: k.schijf, cpus: k.cpus, ram: k.ram } });
}
export function zetMaatStand(svc: Zet, id: string, stand: MaatStand | null) {
  const was = alles(svc), nu = { ...was[id] }; if (stand) nu.stand = stand; else delete nu.stand;
  const over = { ...was }; if (leeg(nu)) delete over[id]; else over[id] = nu;
  bewaar(svc, over);
}
export function wisMaat(svc: Zet, id: string) { const { [id]: _, ...over } = alles(svc); bewaar(svc, over); }
/** Een server wordt vervangen: de keuze van de oude geldt ook voor de nieuwe. */
export function erfMaat(svc: Zet, oud: string, nieuw: string | undefined) {
  if (!nieuw || oud === nieuw) return;
  const was = alles(svc); if (!was[oud]) return;
  bewaar(svc, { ...was, [nieuw]: was[oud] });
}

type Maat = { cpus?: number; ram?: number; schijf?: number | null };
const groterDan = (k: Maat, v: ServerMaat) => (k.cpus != null && k.cpus > (v.cpus ?? 0)) || (k.ram != null && k.ram > (v.ram ?? 0)) || (k.schijf != null && k.schijf > (v.schijf ?? 0));
const kleinerDan = (k: Maat, v: ServerMaat) => (k.schijf != null && v.schijf != null && k.schijf + 0.5 < v.schijf) || (k.cpus != null && k.cpus < (v.cpus ?? 0)) || (k.ram != null && k.ram < (v.ram ?? 0));

/** Waarom je cloud deze server niet zelf groter of kleiner maakt, of null als de keuze van de eigenaar dat niet tegenhoudt. */
export function waaromMaat(svc: Lees, id: string, keus: Maat | null): { reden: string } | null {
  const m = leesMaat(svc, id); if (!m) return null;
  if (m.stand === "rust") return { reden: "Je laat deze server met rust. Daarom beslis jij." };
  if (m.stand === "vraag") return { reden: "Voor deze server koos je eerst vragen. Daarom beslis jij." };
  if (!keus || !m.size) return null;
  if (groterDan(keus, m)) return { reden: "Dit is groter dan de maat die je voor deze server koos. Daarom beslis jij." };
  if (kleinerDan(keus, m)) return { reden: "Deze maat blijft voor deze server staan. Daarom maakt je cloud hem niet kleiner." };
  return null;
}

/** Zou een plan van Profiel een server anders maken dan de eigenaar koos? Dan vraagt je cloud het eerst. */
export function waaromPlanMaat(svc: Lees, weg: { nodeId?: string | null; kind?: string }[], erbij: Maat[]): string | null {
  for (const s of weg) {
    if ((s.kind && s.kind !== "data") || !s.nodeId) continue;
    const m = leesMaat(svc, s.nodeId); if (!m) continue;
    if (m.stand === "rust") return "Je laat een server met rust. Daarom beslis jij.";
    if (m.stand === "vraag") return "Voor een server koos je eerst vragen. Daarom beslis jij.";
    if (!m.size) continue;
    if (erbij.some((n) => kleinerDan(n, m))) return "Een server blijft op de maat die je koos. Dit plan maakt hem kleiner. Daarom beslis jij.";
    if (erbij.some((n) => groterDan(n, m))) return "Dit plan maakt een server groter dan de maat die je koos. Daarom beslis jij.";
  }
  return null;
}
