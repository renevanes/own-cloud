/**
 * De hoofdlus van de leider doet alles na elkaar: wijzigingen naar de opslag, opdrachten, een kapotte server vervangen, bijwerken. Eén stap die
 * blijft hangen of uren duurt, hield zo al het andere op. Daarom wacht de lus hooguit een minuut op een stap. Duurt hij langer, dan loopt hij
 * ernaast verder en gaat de rest door. Dezelfde stap begint pas opnieuw als hij klaar is, dus niets loopt dubbel.
 */
import { isNotLeader } from "./fence.js";

export interface Stap { naam: string; titel: string; sinds: number; /** De lus wacht er niet meer op. */ los: boolean }

/** Alleen voor proeven korter. */
const wacht = () => Number(process.env.EIGEN_STAP_MS ?? 60_000);

export class Doorloop {
  private lopend = new Map<string, Stap>();
  constructor(private bericht: (s: Stap, wat: "los" | "klaar") => void) {}

  loopt(naam: string) { return this.lopend.has(naam); }
  /** Waar de lus niet meer op wacht, het langst lopende eerst. */
  los(): Stap[] { return [...this.lopend.values()].filter((s) => s.los).sort((a, b) => a.sinds - b.sinds); }

  /** Doet de stap, of slaat hem over als hij nog loopt. Gaat hij binnen de minuut mis, dan hoort de lus dat gewoon. */
  async stap(naam: string, titel: string, werk: () => Promise<unknown> | unknown): Promise<void> {
    if (this.lopend.has(naam)) return;
    const s: Stap = { naam, titel, sinds: Date.now(), los: false };
    this.lopend.set(naam, s);
    let klok: NodeJS.Timeout | undefined;
    const klaar = (async () => { await werk(); })().finally(() => { clearTimeout(klok); this.lopend.delete(naam); });
    const teLang = new Promise<true>((r) => { klok = setTimeout(() => r(true), wacht()); });
    if (!(await Promise.race([klaar.then(() => false), teLang]))) return;
    s.los = true;
    this.zeg(s, "los");
    klaar.then(() => this.zeg(s, "klaar"), (e) => { if (!isNotLeader(e)) console.error(`${titel}:`, (e as Error).message); });
  }

  /** Is de leiding intussen weg, dan mag er niets meer in de database; de stap zelf gaat voor. */
  private zeg(s: Stap, wat: "los" | "klaar") { try { this.bericht(s, wat); } catch (e) { if (!isNotLeader(e)) console.error("doorloop:", (e as Error).message); } }
}
