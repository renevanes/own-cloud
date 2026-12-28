/** Wat de eigenaar voor alle onkosten kiest. */
import { runtime } from "../cluster/runtime.js";
import { getSetting, setSetting } from "../db.js";

export const DEEL = "onkosten", ONKOSTEN_FEATURE = "onkosten-v1";
export const onkostenDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(ONKOSTEN_FEATURE) ? "Je servers worden nog bijgewerkt. Onkosten kunnen zodra alle dataservers de nieuwste versie draaien." : null);

/** Bedragen in centen. `bonVanaf`: vanaf dit bedrag moet er een bon bij (null = nooit). `vanzelf`: tot en met dit bedrag keurt de cloud zelf goed (0 = nooit). `zaak`: in welke administratie, als de eigenaar er meer heeft. */
export interface Regels { km: number; bonVanaf: number | null; vanzelf: number; zaak: number | null }
/** 25 cent per kilometer is in 2026 en 2027 het onbelaste bedrag (Belastingdienst). */
export const STANDAARD: Regels = { km: 25, bonVanaf: null, vanzelf: 0, zaak: null };
export function regels(): Regels { try { return { ...STANDAARD, ...JSON.parse(getSetting("onkosten:regels") ?? "{}") as Partial<Regels> }; } catch { return STANDAARD; } }
export function zetRegels(r: Partial<Regels>): Regels { setSetting("onkosten:regels", JSON.stringify({ ...regels(), ...r })); return regels(); }
