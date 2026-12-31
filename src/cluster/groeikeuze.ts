/**
 * Mag een server vanzelf groter worden? De eigenaar kiest dat zelf bij Opslag en kosten. Wie niets koos, krijgt eerst de vraag. Je cloud zet hier zelf
 * nooit "vanzelf" neer, hooguit terug naar "vraag" als de eigenaar iets terugdraait. Wie ervoor leest krijgt de stand van dat moment: vlak voor er iets
 * besteld wordt kijkt je cloud dus nog een keer (jobs.ts).
 *
 * Dit bestand is de enige plek waar de keuze staat, met GET en PUT /api/cluster/groeien/keuze ervoor. Een ander scherm dat hem laat zien gebruikt die ook.
 * `zelf` bij Profiel is een andere vraag: mag je cloud verhuizen naar wat bij je profiel past? Een volle schijf is daar nooit een reden voor (weeg,
 * metRuimte). De een zet de ander nooit aan of uit, en een ander profiel kiezen verandert hier niets.
 */
import { kostenGrens, waaromNietUitgeven, type Uitgave } from "../kostengrens.js";

export const GROEI_STANDEN = ["vanzelf", "vraag", "uit"] as const;
export type GroeiStand = (typeof GROEI_STANDEN)[number];
/** Tot elke server dit kent, is "vanzelf" niet te kiezen: een oudere leider zou bestellen zonder nog eens te kijken. */
export const GROEI_FEATURE = "groei-vanzelf-v1";
const KEY = "groei_vanzelf";

type Lees = { getSetting: (key: string) => string | null | undefined };
type Zet = { setSettingRaw: (key: string, value: string) => void };

/** Niet te lezen telt als eerst vragen. `sinds`: wat daarvoor misging, telt niet meer. */
export function leesGroei(svc: Lees): { stand: GroeiStand; sinds: number } {
  try {
    const v = JSON.parse(svc.getSetting(KEY) || "null") as { stand?: GroeiStand; sinds?: number } | null;
    if (v && GROEI_STANDEN.includes(v.stand!)) return { stand: v.stand!, sinds: Number(v.sinds) || 0 };
  } catch { /* dan eerst vragen */ }
  return { stand: "vraag", sinds: 0 };
}
export const zetGroei = (svc: Zet, stand: GroeiStand, nu = Date.now()) => svc.setSettingRaw(KEY, JSON.stringify({ stand, sinds: nu }));

/** Waarom je cloud dit nu niet zelf mag bestellen, of null als het mag. */
export const nietBestellen = (svc: Lees, u: Uitgave): string | null =>
  leesGroei(svc).stand !== "vanzelf" ? "Vanzelf groter worden staat niet meer aan." : waaromNietUitgeven(kostenGrens((k) => svc.getSetting(k)), u);

/**
 * Kleiner worden hoort bij dezelfde keuze, naast groter worden. Wie niets koos, krijgt eerst de vraag. Je cloud zet hier zelf nooit "vanzelf".
 * De twee staan naast elkaar en zetten elkaar niet aan of uit.
 */
export const KRIMP_FEATURE = "krimpen-vanzelf-v1";
const KRIMP = "krimpen_vanzelf";
export function leesKrimp(svc: Lees): { stand: GroeiStand; sinds: number } {
  try {
    const v = JSON.parse(svc.getSetting(KRIMP) || "null") as { stand?: GroeiStand; sinds?: number } | null;
    if (v && GROEI_STANDEN.includes(v.stand!)) return { stand: v.stand!, sinds: Number(v.sinds) || 0 };
  } catch { /* dan eerst vragen */ }
  return { stand: "vraag", sinds: 0 };
}
export const zetKrimp = (svc: Zet, stand: GroeiStand, nu = Date.now()) => svc.setSettingRaw(KRIMP, JSON.stringify({ stand, sinds: nu }));
export const nietKrimpen = (svc: Lees, u: Uitgave): string | null =>
  leesKrimp(svc).stand !== "vanzelf" ? "Vanzelf kleiner worden staat niet meer aan." : waaromNietUitgeven(kostenGrens((k) => svc.getSetting(k)), u);
