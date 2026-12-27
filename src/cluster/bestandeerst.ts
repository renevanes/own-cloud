/**
 * Eerst het bestand, dan de regel.
 *
 * Een mail of foto bestaat uit een regel in de database en een bestand op de schijf. De regel is binnen een tel bij de andere server, het
 * bestand doet er langer over. Valt de leider daartussen weg, dan wijst de regel naar een bestand dat nergens meer staat, en denkt een
 * lopende import dat hij die mail al heeft. Daarom laat de leider een wijziging pas de deur uit (naar de andere servers én naar de opslag)
 * als het bestand dat erin genoemd wordt op een tweede plek staat. Wat daarna komt wacht mee, want de volgorde moet kloppen. Valt de leider
 * dan weg, dan weet de nieuwe leider niets van die mail, en haalt de import hem gewoon opnieuw op.
 *
 * Wat samen is opgeslagen gaat ook samen: een mail gaat nooit zonder de lijst met zijn bijlagen. Kwam die mail wel aan en de lijst niet, dan
 * zou de import hem overslaan en bleven de bijlagen weg.
 *
 * Het wachten heeft een einde: staat een bestand na `GEDULD` nog nergens anders terwijl er wel verbinding is, dan gaat de rest vast door.
 * Eén groot of geweigerd bestand mag niet alles ophouden. Wie de bestanden wegbrengt staat in service/eerstekopie.ts.
 */
import path from "node:path";
import type Database from "better-sqlite3";
import { staatHier } from "../ingepakt.js";
import { blobRefs, entriesAfter, lastSeq, type Entry } from "./changelog.js";

/** Zo lang wacht een wijziging hooguit op zijn bestand. */
export const GEDULD = 60_000;

export interface Omgeving {
  db: () => Database.Database | undefined;
  dataDir: string;
  /** Bestanden uit de wachtrij die al op een tweede plek staan. */
  veilig: Set<string>;
  /** Is er nu een andere server of een opslag waar iets heen kan? */
  open: () => boolean;
  /** Er wacht iets op een bestand: niet op de volgende ronde wachten. */
  haast: () => void;
  /** Dit bestand staat nog nergens anders, maar de rest gaat door. */
  losgelaten: () => void;
}

export class BestandEerst {
  /** Hier wacht nu een wijziging op. Deze bestanden gaan voor. */
  readonly voorrang = new Set<string>();
  /** Wat er wel heen kon maar niet werd aangenomen, en sinds wanneer. */
  readonly geweigerd = new Map<string, number>();
  /** Het laatste moment dat er nergens iets heen kon. Tot dan telt het wachten niet: zodra het weer kan, gaat het bestand eerst. */
  private dicht = Date.now();
  /** Na deze wijziging kon het niet verder, vanwege dit bestand. */
  private stop: { na: number; rel: string } | null = null;
  /** Na welke wijzigingen iets af was, van oud naar nieuw. Opslaan gaat altijd in één keer door, dus wat hier als laatste staat hoort nooit half bij iets. */
  private af: number[] = [];

  constructor(private o: Omgeving) {}

  /** Elke seconde. */
  tik(nu = Date.now()) {
    this.isAf();
    if (!this.o.open()) this.dicht = nu;
    for (const rel of this.voorrang) if (!this.wacht(rel, nu)) this.voorrang.delete(rel);
    for (const rel of this.geweigerd.keys()) if (this.o.veilig.has(rel) || !this.sinds(rel)) this.geweigerd.delete(rel);
  }

  /** Hoe vaker, hoe kleiner de stukjes waarin wijzigingen kunnen gaan. */
  isAf() {
    const db = this.o.db();
    if (!db || db.inTransaction) return;
    const seq = lastSeq(db);
    while (this.af.length && this.af.at(-1)! > seq) this.af.pop(); // na terughalen begint de telling lager
    if (this.af.at(-1) !== seq) this.af.push(seq);
    if (this.af.length > 10_000) this.af.splice(0, 5000);
  }
  /** De laatste plek tot en met `seq` waar iets af was, of `na` als die onbekend is. */
  private afTot(na: number, seq: number) {
    for (let i = this.af.length - 1; i >= 0 && this.af[i] > na; i--) if (this.af[i] <= seq) return this.af[i];
    return na;
  }

  private sinds(rel: string) { return this.o.db()?.prepare("SELECT added FROM blob_queue WHERE rel = ?").pluck().get(rel) as number | undefined; }

  /** Moet wat naar dit bestand verwijst nog wachten? Zo ja, dan staat het alleen hier. */
  wacht(rel: string, nu = Date.now()): boolean {
    if (this.o.veilig.has(rel)) return false;
    const sinds = this.sinds(rel);
    // Is het hier ook weg, dan helpt wachten niet: de andere servers en de opslag worden dan gevraagd (service/bestanden.ts).
    if (sinds === undefined || !staatHier(path.join(this.o.dataDir, rel))) return false;
    if (nu - Math.max(sinds, this.dicht) <= GEDULD && nu - (this.geweigerd.get(rel) ?? nu) <= GEDULD) return true;
    this.o.losgelaten();
    return false;
  }

  /** De wijzigingen na `na` die de server uit mogen: alles tot aan de eerste waarvan het bestand nog alleen hier staat. */
  wijzigingen(na: number, max = 500): Entry[] {
    const db = this.o.db()!;
    this.isAf();
    if (this.stop?.na === na && this.wacht(this.stop.rel)) { this.o.haast(); return []; }
    const l = entriesAfter(db, na, max), laatste = l.at(-1)?.seq ?? na;
    const tot = (seq: number) => l.filter((e) => e.seq <= seq);
    if (l.length && db.prepare("SELECT 1 FROM blob_queue LIMIT 1").get()) for (const e of l) for (const rel of blobRefs(e)) if (this.wacht(rel)) {
      const uit = tot(this.afTot(na, e.seq - 1));
      this.stop = { na: uit.at(-1)?.seq ?? na, rel }; this.voorrang.add(rel); this.o.haast();
      return uit;
    }
    // Paste niet alles erin, dan ook hier niet midden in iets ophouden. Is dat ene ding zo groot dat het niet anders kan, dan wel.
    const heel = laatste < lastSeq(db) ? this.afTot(na, laatste) : laatste;
    return heel > na ? tot(heel) : l;
  }

  /** Tot en met welke wijziging een andere server nu bij kan zijn. */
  tot(laatste: number) { return this.stop && this.stop.na < laatste && this.wacht(this.stop.rel) ? this.stop.na : laatste; }
}
