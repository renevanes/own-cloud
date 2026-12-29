/** Wat opslag kost volgens de kostentabel. */
import type { Bundle, CostTable } from "../config.js";

/** Euro per GB per maand voor alle kopieën samen. Een back-up in de goedkopere soort telt met zijn eigen prijs. */
export const perGb = (t: CostTable, storage: Bundle["storage"]) => storage.reduce((n, s) => n + Number((s.zuinig && t.storageZuinigGbMonthly) || t.storageGbMonthly), 0);
