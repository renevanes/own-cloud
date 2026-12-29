/**
 * Via welke opslag een nieuwe server start: daar haalt hij zijn instellingen op, en daar staat het programma. Dat kan elke opslag zijn die er
 * nu is en het doet. Ligt er een stil, dan gaat het via een andere; zo houdt één opslag geen nieuwe server tegen.
 */
import type { ObjectStore } from "./stores.js";

/** Wat het eerst aan de beurt is: wat het nu doet, een aanbieder vóór een eigen machine (die lijn is http), en de gewone opslag vóór de back-up. */
export function opVolgorde<S extends Pick<ObjectStore, "name" | "purpose" | "config">>(stores: S[], stil: (naam: string) => boolean = () => false): S[] {
  const punten = (s: S) => (stil(s.name) ? 4 : 0) + (s.config.eigen ? 2 : 0) + (s.purpose === "replica" ? 0 : 1);
  return [...stores].sort((a, b) => punten(a) - punten(b));
}

/** De eerste die nu echt iets aanneemt. Dit gaat vooraf aan het bestellen, zodat er nooit een server draait die nergens bij kan. */
export async function startOpslag(stores: ObjectStore[], nodeId: string, stil?: (naam: string) => boolean): Promise<ObjectStore> {
  if (!stores.length) throw new Error("Geen opslag ingesteld");
  const fouten: string[] = [], key = `bootstrap/${nodeId}.test`;
  for (const s of opVolgorde(stores, stil)) {
    try { await s.put(key, Buffer.from("eigen-cloud")); if (s.purpose === "replica") await s.delete(key).catch(() => {}); return s; } catch (e) { fouten.push((e as Error).message); }
  }
  throw new Error(`Geen van je opslagplaatsen is te gebruiken. ${fouten.join("; ")}`);
}

/** De startgegevens van een server die klaar of weg is. In een back-up blijven ze staan: die wist niets, en ze zijn op slot. */
export function wisStart(stores: ObjectStore[], nodeId: string) {
  return Promise.all(stores.filter((s) => s.purpose === "replica").map((s) => Promise.all([`${nodeId}.enc`, `${nodeId}.sh`].map((f) => s.delete(`bootstrap/${f}`))).catch((e) => console.error(`startgegevens weghalen (${s.name}):`, (e as Error).message))));
}
