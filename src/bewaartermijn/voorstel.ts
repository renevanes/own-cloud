/**
 * Een voorstel voor een bewaartermijn, uit de naam van een map of label. Vaste regels, geen model. Waarom staat in het scherm, bij hetzelfde kenmerk. De tijden zijn nagekeken op 29-12-2026:
 *  - administratie en salarissen zeven jaar: belastingdienst.nl, "Hoelang moet u uw administratie bewaren"
 *  - sollicitanten vier weken na het einde, met toestemming tot een jaar: autoriteitpersoonsgegevens.nl, "Sollicitaties"
 *  - de meeste gegevens van iemand die uit dienst is tot twee jaar: autoriteitpersoonsgegevens.nl, "Personnel file"
 */
import { plat } from "../plat.js";
import type { Daarna, Vanaf } from "./kern.js";

export interface Keuze { termijn: string; vanaf: Vanaf; vast: 0 | 1 | 2; daarna: Daarna }
export interface Voorbeeld { id: string; past: RegExp; keuze: Keuze }
export const VOORBEELDEN: Voorbeeld[] = [
  { id: "sollicitanten", past: /\b(sollicit|applicant|job application|kandidat|cv'?s\b)/, keuze: { termijn: "4w", vanaf: "wijziging", vast: 0, daarna: "vraag" } },
  { id: "salaris", past: /\b(salaris|loon|payroll|jaaropgave)/, keuze: { termijn: "84m", vanaf: "jaar", vast: 1, daarna: "vraag" } },
  { id: "uit-dienst", past: /\b(uit dienst|oud[- ]?(medewerker|collega|personeel)|former (staff|employee))/, keuze: { termijn: "24m", vanaf: "wijziging", vast: 0, daarna: "vraag" } },
  { id: "administratie", past: /\b(administratie|boekhoud|factu(ur|ren)|belasting|btw\b|bonnetjes|invoice|bookkeeping|tax(es)?\b)/, keuze: { termijn: "84m", vanaf: "jaar", vast: 1, daarna: "vraag" } },
];
export const voorbeeldVoor = (naam: string) => { const n = plat(naam); return VOORBEELDEN.find((v) => v.past.test(n)); };
