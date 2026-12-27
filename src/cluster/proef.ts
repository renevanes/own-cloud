/**
 * Proefdraaien bij een update. De reserve is bijgewerkt en neemt de leiding over; de oude hoofdserver blijft dan een gekozen tijd op de
 * vorige versie staan voordat hij ook aan de beurt is (`proef` in bijwerktijd.ts). Valt de reserve in die tijd weg, dan neemt de oude
 * hoofdserver het over (raft.ts), stopt de update en gaan de andere servers terug naar zijn versie.
 *
 * Het wachten heeft altijd een einde: de gekozen tijd, een knop (nu afronden of terugzetten), haast bij een ernstige fout, of een oude
 * hoofdserver die achterloopt. Dat laatste gebeurt als de nieuwe versie iets opslaat dat de vorige niet kent; hij wordt dan weer
 * reserve door hem ook bij te werken.
 *
 * De stand staat in de update-taak, dus elke leider gaat er na een wissel mee verder.
 */
export interface Proef {
  /** De oude hoofdserver en de reserve die het overneemt. */
  van: string; naar: string;
  minuten: number;
  /** Zo vaak is de leiding overgedragen zonder dat de reserve begon, en daarna zo vaak teruggevraagd. */
  keer: number;
  /** Gezet door de reserve zodra hij de leiding heeft. */
  sinds?: number; tot?: number;
  /** Sinds wanneer de oude hoofdserver achterloopt of niet antwoordt. */
  achter?: number | null;
  /** Voorbij: vanaf nu wordt de oude hoofdserver bijgewerkt. */
  klaar?: number;
}
export type Keuze = "door" | "terug";
/** Zo lang mag de oude hoofdserver achterlopen; daarna is hij geen vangnet meer. */
export const ACHTER_MS = 60_000;

export const loopt = (p?: Proef | null): p is Proef & { tot: number; sinds: number } => !!p?.tot && !p.klaar;

/** Wat doet de reserve die proefdraait nu? */
export function besluit(p: Proef, o: { bij: boolean; haast: boolean; keuze: Keuze | null }, nu: number): "wacht" | "terug" | { door: "tijd" | "knop" | "haast" | "achter" } {
  if (o.keuze === "terug") return "terug";
  if (o.keuze === "door") return { door: "knop" };
  if (o.haast) return { door: "haast" };
  if (nu >= (p.tot ?? 0)) return { door: "tijd" };
  if (!o.bij && p.achter && nu - p.achter >= ACHTER_MS) return { door: "achter" };
  return "wacht";
}

/** Zoveel van de duur van een update was proefdraaien; dat telt niet als bijwerken. */
export const proefDuur = (p?: Proef | null) => (p?.sinds && p.klaar ? Math.max(0, p.klaar - p.sinds) : 0);
