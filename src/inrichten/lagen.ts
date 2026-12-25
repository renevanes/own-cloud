/**
 * Wat de lagen boven iemand (src/beleid) zeggen over stille uren en het beginscherm. src/inrichten/index.ts vult dit in; dit bestand
 * haalt zelf niets op, zodat meldingen en indeling het kunnen gebruiken zonder dat bestanden elkaar over en weer nodig hebben.
 */
export type Rust = "altijd" | "nacht" | "avond";
export interface Vooraf<T> { waarde: T; /** Iemand kan er zelf niet van afwijken. */ vast: boolean }
export const lagen: { rust: (userId: number) => Vooraf<Rust> | null; start: (userId: number) => Vooraf<string> | null } = { rust: () => null, start: () => null };

/** De stille uren die bij een keuze horen, elke dag. */
export const RUST: Record<Rust, { aan: boolean; van: string; tot: string; dagen: number[] }> = {
  altijd: { aan: false, van: "22:00", tot: "07:00", dagen: [0, 1, 2, 3, 4, 5, 6] },
  nacht: { aan: true, van: "22:00", tot: "07:00", dagen: [0, 1, 2, 3, 4, 5, 6] },
  avond: { aan: true, van: "19:00", tot: "08:00", dagen: [0, 1, 2, 3, 4, 5, 6] },
};
