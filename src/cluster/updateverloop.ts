/**
 * Wat een update aan het doen is, en sinds wanneer. updates.ts zet dat in de stand van zijn taak (`verloop`); voortgang.ts maakt er het scherm van.
 * Hier komt de database niet aan te pas: een server die zichzelf redt (redding.ts) gebruikt updates.ts al voordat die open mag.
 */
import { loopt } from "./proef.js";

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
