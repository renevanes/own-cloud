/**
 * Zwaar lezen naast de cloud, in plaats van erin.
 *
 * Alles van je cloud loopt in één draad: zolang een vraag aan de database duurt, krijgt niemand antwoord, en na een paar tellen neemt de reserve
 * het over. Hoelang een vraag duurt hangt niet alleen van de vraag af, maar vooral van de schijf: vlak na een herstart staat er niets in het
 * geheugen, en dan duurt wat anders een halve seconde soms een halve minuut. Een vraag die veel berichten leest, gaat daarom naar een eigen draad
 * met een eigen verbinding die alleen kan lezen. De cloud antwoordt intussen gewoon door.
 *
 *   const n = await ernaast("SELECT COUNT(*) FROM messages WHERE …").pluck<number>().get(me);
 *
 * Het werkt als `db.prepare(…)`, maar je wacht op het antwoord. Wat al is opgeslagen, ziet hij meteen. Gebruik het voor alles wat meer leest dan een
 * index of een kleine tabel: zoeken in tekst, tellen over de berichten zelf, alles van een klant. `test/hoofddraad.test.ts` meet elk scherm hierop.
 * Eigen functies in SQL kent de draad niet, op `plat` na.
 */
import path from "node:path";
import { Worker } from "node:worker_threads";
import { paths } from "./config.js";

export interface Vraag { sql: string; params: unknown[]; hoe: "all" | "get"; vorm?: "pluck" | "raw" }
export type Antwoord = { goed: unknown } | { fout: string; code?: string };

/** Voor de proef te veranderen. `mensen` en `achtergrond`: langer mag één vraag niet duren. `stil`: zo lang blijft een draad staan als er niets te doen is. */
export const grenzen = { mensen: 2 * 60_000, achtergrond: 15 * 60_000, stil: 10 * 60_000 };

interface Beurt { vraag: Vraag; goed: (uit: unknown) => void; mis: (fout: Error) => void }
class Baan {
  /** Draden die niets doen, met de klok waarop ze stoppen. */
  private vrij = new Map<Worker, NodeJS.Timeout>();
  private aantal = 0;
  private rij: Beurt[] = [];
  constructor(private soort: "mensen" | "achtergrond", private plaatsen: number) {}

  stel(vraag: Vraag): Promise<unknown> {
    return new Promise((goed, mis) => { this.rij.push({ vraag, goed, mis }); this.verder(); });
  }
  private verder() {
    while (this.rij.length) {
      const w = this.pak() ?? (this.aantal < this.plaatsen ? this.begin() : null); if (!w) return;
      this.geef(w, this.rij.shift()!);
    }
  }
  private pak(): Worker | undefined {
    const eerste = this.vrij.entries().next().value; if (!eerste) return undefined;
    clearTimeout(eerste[1]); this.vrij.delete(eerste[0]); return eerste[0];
  }
  private leg(w: Worker) {
    w.unref(); // een draad die niets doet, houdt het stoppen van de cloud niet tegen
    const rust = setTimeout(() => { if (this.vrij.delete(w)) void w.terminate(); }, grenzen.stil); rust.unref(); this.vrij.set(w, rust);
  }
  private begin(): Worker {
    // Dezelfde uitgang als dit bestand: .ts tijdens het ontwikkelen, .js als het gebouwd is.
    const w = new Worker(new URL(`./leesdraadwerk${path.extname(import.meta.url)}`, import.meta.url), { workerData: paths.db, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    this.aantal++;
    w.once("exit", () => { this.aantal--; clearTimeout(this.vrij.get(w)); this.vrij.delete(w); this.verder(); });
    w.on("error", () => { /* wie wacht hoort het hieronder; daarna volgt "exit" */ });
    return w;
  }
  private geef(w: Worker, { vraag, goed, mis }: Beurt) {
    const klaar = (doe: () => void, weer: boolean) => {
      clearTimeout(tijd); w.off("message", antwoord); w.off("error", fout); w.off("exit", weg);
      if (weer) this.leg(w); else void w.terminate();
      doe(); this.verder();
    };
    const antwoord = (a: Antwoord) => klaar(() => ("fout" in a ? mis(Object.assign(new Error(a.fout), { code: a.code })) : goed(a.goed)), true);
    const fout = (e: Error) => klaar(() => mis(e), false), weg = () => klaar(() => mis(new Error("De leesdraad stopte")), false);
    const tijd = setTimeout(() => klaar(() => mis(Object.assign(new Error("Je cloud heeft hier nu te lang voor nodig. Probeer het over een paar minuten nog eens."), { statusCode: 503 })), false), grenzen[this.soort]);
    w.ref(); w.on("message", antwoord); w.on("error", fout); w.on("exit", weg);
    w.postMessage(vraag);
  }
}
/** Voor mensen: twee tegelijk, dan houdt één lange vraag de volgende niet op. Voor vast werk op de achtergrond: apart, zodat het niemand in de weg zit. */
const banen = { mensen: new Baan("mensen", 2), achtergrond: new Baan("achtergrond", 1) };

export class Ernaast<T> {
  constructor(private sql: string, private baan: keyof typeof banen, private vorm?: Vraag["vorm"]) {}
  pluck<W>() { return new Ernaast<W>(this.sql, this.baan, "pluck"); }
  raw<W>() { return new Ernaast<W>(this.sql, this.baan, "raw"); }
  all(...params: unknown[]) { return banen[this.baan].stel({ sql: this.sql, params, hoe: "all", vorm: this.vorm }) as Promise<T[]>; }
  get(...params: unknown[]) { return banen[this.baan].stel({ sql: this.sql, params, hoe: "get", vorm: this.vorm }) as Promise<T | undefined>; }
}
export const ernaast = <T = Record<string, unknown>>(sql: string, baan: keyof typeof banen = "mensen") => new Ernaast<T>(sql, baan);
