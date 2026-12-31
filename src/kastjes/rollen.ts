/**
 * Wat een kastje thuis voor je cloud kan doen. Een rol erbij: hier een regel, in kastje/host/rollen.py de uitvoering, en de zinnen in web/features/kastjes.js.
 *
 * Het kastje zegt zelf welke rollen het kent en aankan (processor, geheugen); je cloud biedt alleen aan wat hier ook staat. Zo kan een oud kastje nooit een
 * rol krijgen die het niet begrijpt. Zet hier alleen rollen die echt werken: wat hier staat, kan de eigenaar kiezen.
 */
export const ROLLEN = ["kopie"] as const;
export type KastjeRol = (typeof ROLLEN)[number];
export const isRol = (r: unknown): r is KastjeRol => ROLLEN.includes(r as KastjeRol);

/** Welke rollen een schijf voor zichzelf nodig hebben. */
export const MET_SCHIJF: readonly KastjeRol[] = ["kopie"];

/** Ruimte die er op een schijf moet zijn voor een kopie van zoveel bytes: een derde erbij, voor wat blijft staan nadat het in je cloud veranderde. */
export const ruimteVoor = (bytes: number) => Math.round(bytes * 1.33) + 5e9;
