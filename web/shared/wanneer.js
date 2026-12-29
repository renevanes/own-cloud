import { tijd } from "./weergave.js";

export const groot = (s) => s.replace(/^./, (c) => c.toUpperCase());
/** Wanneer iets is dat niet vandaag is, met een hoofdletter: "Morgen om 09:00", "Donderdag om 13:30". */
export function wanneer(ms, d) {
  const eind = new Date(d.begin).setHours(24, 0, 0, 0); return ms < new Date(eind).setHours(24, 0, 0, 0) ? `Morgen om ${tijd(ms)}` : `${groot(new Date(ms).toLocaleDateString("nl-NL", { weekday: "long" }))} om ${tijd(ms)}`;
}
