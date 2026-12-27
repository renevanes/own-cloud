/**
 * Welke aanbieders je cloud mag gebruiken, en waarvoor (Profiel, Aanbieders). Zonder keuze mag alles. De keuze geldt voor het advies in het
 * profiel (profiel.ts, afweging.ts) en voor servers die je cloud zelf maakt (choosePlacement in jobs.ts, extraserver.ts).
 *
 * Uitsluiten verplaatst of wist nooit vanzelf iets: wat er al staat blijft werken tot de eigenaar het advies doorvoert. Een oudere server
 * kent de instelling niet en negeert hem. Dit bestand laadt niets, zodat jobs.ts en service.ts het zonder kringetje kunnen gebruiken.
 */
export const KEUZES = ["alles", "servers", "opslag", "niet"] as const;
export type Keuze = (typeof KEUZES)[number];
/** Alleen wat anders is dan "alles" wordt bewaard. */
export type Keuzes = Record<string, Keuze>;
export const AANBIEDERS_INST = "plaats_aanbieders";
/** Het oordeel over een plek die de eigenaar niet wil. Geen enkele trede van `eigendom` laat dat toe. */
export const UITGESLOTEN = "uitgesloten";

export function leesKeuzes(svc: { getSetting(k: string): string | null | undefined }): Keuzes {
  try {
    const v: unknown = JSON.parse(svc.getSetting(AANBIEDERS_INST) || "{}");
    return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, k]) => k !== "alles" && KEUZES.includes(k as Keuze))) as Keuzes : {};
  } catch { return {}; }
}
export const magServers = (k: Keuzes, id: string) => !["opslag", "niet"].includes(k[id]);
export const magOpslag = (k: Keuzes, id: string) => !["servers", "niet"].includes(k[id]);

/**
 * De plekken waar een server mag komen. Blijft er geen over, dan mag een server die uitvalt nog wel bij zijn eigen aanbieder vervangen worden:
 * anders zou je cloud na een storing zonder reserve doordraaien, terwijl je gegevens daar toch al stonden.
 */
export function toegestaan<P extends { provider: string }>(k: Keuzes, plekken: P[], vervangt?: string): P[] {
  const mag = plekken.filter((p) => magServers(k, p.provider));
  return mag.length ? mag : plekken.filter((p) => p.provider === vervangt);
}
