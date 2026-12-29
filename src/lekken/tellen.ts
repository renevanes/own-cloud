/**
 * Hoe vaak je cloud iets vroeg of tegenhield, per maand en zonder namen, adressen of onderwerpen: genoeg om te zien of een regel iets doet, en niets waarmee
 * je iemand kunt volgen. Het scherm Compliance gebruikt deze stand.
 */
import { getSetting, setSetting } from "../db.js";
import { cloudGeldt } from "../beleid/index.js";
import "./regels.js";

export type Uitkomst = "gevraagd" | "toch" | "tegen";
type Maand = Partial<Record<Uitkomst, number>>;
const SLEUTEL = "lekken_teller", MAANDEN = 13;
const lees = (): Record<string, Maand> => { try { return JSON.parse(getSetting(SLEUTEL) || "{}"); } catch { return {}; } };

export function tel(uitkomst: Uitkomst, nu = new Date()) {
  const alles = lees(), maand = nu.toISOString().slice(0, 7), m = (alles[maand] ??= {});
  m[uitkomst] = (m[uitkomst] ?? 0) + 1;
  setSetting(SLEUTEL, JSON.stringify(Object.fromEntries(Object.entries(alles).sort(([a], [b]) => b.localeCompare(a)).slice(0, MAANDEN))));
}
/** Wat er voor de hele cloud ingesteld staat, en hoe vaak het gebeurde. */
export const lekStand = () => ({
  gevoelig: cloudGeldt("lek-gevoelig") as string, verborgen: cloudGeldt("lek-verborgen") as string, adressen: cloudGeldt("lek-adressen") as string, nieuw: cloudGeldt("lek-nieuw") as string,
  maanden: lees(),
});
