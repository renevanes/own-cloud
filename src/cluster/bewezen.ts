/**
 * Wat een server met je gegevens van een ander aanneemt. Een scheidsrechter beslist mee wie de leider is, en neemt mail aan als je servers er even niet zijn. Wijzigingen,
 * bestanden, updates en de vraag om een stem komen alleen van een server die je gegevens zelf heeft, of van Beheer: die sturen het bewijs mee uit transport.ts.
 */
import type { Member } from "./config.js";
import { vraagMet } from "./transport.js";

/** Mag zonder dat bewijs: aansluiten (met een eigen, eenmalige code), mail doorgeven, vragen hoe het gaat, en wat Beheer zelf al ondertekent (verifyAdminProof). */
const VRIJ = new Set(["join", "deliverMail", "status", "clusterSummary", "nodeInfo", "adminJob", "adminConfig", "beheerStand", "setPolicy"]);
export const magZonder = (type: string) => VRIJ.has(type);

/**
 * Draait er nog een server met je gegevens op een versie die het bewijs niet kent? Tijdens een update, of na teruggaan naar een vorige versie, mag je reserve die niet
 * kwijtraken. We geloven het niet op zijn woord, maar vragen het elke server zelf, op het adres dat we van hem kennen.
 */
export class Ouderen {
  private op = 0; private uit: Promise<boolean> = Promise.resolve(false);
  constructor(private key: Buffer, private leden: () => Member[], private elkeMs = 3000) {}
  er(): Promise<boolean> {
    if (Date.now() - this.op < this.elkeMs) return this.uit;
    this.op = Date.now();
    return this.uit = Promise.all(this.leden().map((m) => vraagMet(this.key, m.clusterUrl, { type: "status" }, 1000).then((r) => !r.bewezen, () => false))).then((l) => l.includes(true));
  }
}
