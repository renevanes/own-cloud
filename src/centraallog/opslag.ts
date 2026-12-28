/**
 * De regels van het centrale logboek. Elke server heeft zijn eigen bestand (logboek.sqlite), los van de database van je cloud: juist als die niet
 * open kan, geen leider heeft of teruggehaald wordt, moet er nog iets op te schrijven zijn. De servers geven hun regels aan elkaar door
 * (delen.ts), dus elke server heeft alles. Valt er een uit, dan staat bij de andere wat hij als laatste meldde.
 *
 * Elke regel heeft een bron (de server die hem schreef) en een nummer. Verandert een regel, omdat hetzelfde nog eens gebeurt, dan krijgt hij een
 * nieuw nummer; zo is "alles na nummer 812" genoeg om bij te blijven.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { plat } from "../plat.js";

export type Niveau = "info" | "warn" | "error";
/** cloud: iets wat met je servers gebeurde. taak: werk op de achtergrond. techniek: wat het programma zelf opschreef. */
export type Soort = "cloud" | "taak" | "techniek";
const NIVEAUS = new Set(["info", "warn", "error"]), SOORTEN = new Set(["cloud", "taak", "techniek"]);

export interface Regel { id: string; bron: string; nr: number; at: number; /** Laatste keer; gelijk aan `at` als het één keer was. */ tot: number; niveau: Niveau; soort: Soort; tekst: string; keer: number }
/** Wat een server van elke bron al heeft: tot en met welk nummer. */
export type Stand = Record<string, number>;
export interface Pakket { regels: Regel[]; /** Welke server bij welke bron hoort. */ bronnen: Record<string, string>; meer: boolean }

const MIN = 60_000;
/** Dezelfde fout binnen tien minuten is dezelfde regel, maar hooguit een uur lang: dan is te zien of het de hele nacht duurde. */
const SAMEN_MS = 10 * MIN, HOOGUIT_MS = 60 * MIN;
/** Zoveel keer per minuut schrijven we hooguit iets op, en zoveel regels houden we per bron. Wat het programma gewoon vertelt mag een deel daarvan zijn, zodat dat een fout nooit verdringt. */
export const PER_MINUUT = 120, GEWOON_PER_MINUUT = 60, MAX_PER_BRON = 20_000, MAX_GEWOON = 5000, PER_PAKKET = 300, MAX_TEKST = 4000;

export class Logdoos {
  private db: Database.Database;
  readonly bron: string;
  private nr: number;
  private open = new Map<string, { id: string; at: number; tot: number }>();
  private minuut = 0; private geschreven = 0; private over = 0;

  constructor(map: string, public server = "") {
    const bestand = path.join(map, "logboek.sqlite");
    try { this.db = maakOpen(bestand); } catch {
      // Beschadigd: een logboek is geen reden om niet te starten. Opnieuw beginnen; de andere servers geven terug wat zij hebben.
      for (const s of ["", "-wal", "-shm"]) fs.rmSync(bestand + s, { force: true });
      this.db = maakOpen(bestand);
    }
    const al = this.db.prepare("SELECT bron, nr FROM bronnen WHERE eigen = 1").get() as { bron: string; nr: number } | undefined;
    this.bron = al?.bron ?? crypto.randomBytes(6).toString("hex"); this.nr = al?.nr ?? 0;
    if (!al) this.db.prepare("INSERT INTO bronnen (bron, server, nr, eigen) VALUES (?, ?, 0, 1)").run(this.bron, server);
    else if (server) this.heet(server);
  }

  /** Bij het opstarten is de naam van de server soms nog niet bekend. */
  heet(server: string) { this.server = server; this.db.prepare("UPDATE bronnen SET server = ? WHERE eigen = 1").run(server); }

  noteer(niveau: Niveau, soort: Soort, tekst: string, nu = Date.now()) {
    const kort = tekst.trim().slice(0, MAX_TEKST); if (!kort) return;
    if (nu - this.minuut >= MIN) {
      const over = this.over; this.minuut = nu; this.geschreven = 0; this.over = 0;
      if (over) this.zet("warn", "techniek", `Er kwam zoveel tegelijk dat ${over} regels niet zijn opgeschreven.`, nu);
    }
    if (this.geschreven >= (soort === "techniek" && niveau === "info" ? GEWOON_PER_MINUUT : PER_MINUUT)) { this.over++; return; }
    this.geschreven++;
    // Wat er gebeurde is elke keer een eigen regel. Een fout die zich herhaalt telt op.
    const sleutel = soort === "techniek" || niveau !== "info" ? `${niveau}|${soort}|${kort.split("\n", 1)[0].replace(/\d+/g, "#")}` : "";
    const al = sleutel ? this.open.get(sleutel) : undefined;
    if (al && nu - al.tot < SAMEN_MS && nu - al.at < HOOGUIT_MS) {
      al.tot = nu;
      const nr = this.volgend();
      if (this.db.prepare("UPDATE regels SET keer = keer + 1, tot = ?, nr = ?, tekst = ? WHERE id = ?").run(nu, nr, kort, al.id).changes) return;
    }
    const id = this.zet(niveau, soort, kort, nu);
    if (!sleutel) return;
    if (this.open.size > 500) for (const [k, v] of this.open) if (nu - v.tot > SAMEN_MS) this.open.delete(k);
    this.open.set(sleutel, { id, at: nu, tot: nu });
  }
  private volgend() { this.db.prepare("UPDATE bronnen SET nr = ? WHERE eigen = 1").run(++this.nr); return this.nr; }
  private zet(niveau: Niveau, soort: Soort, tekst: string, nu: number) {
    const nr = this.volgend(), id = `${this.bron}-${nr}`;
    this.db.prepare("INSERT INTO regels (id, bron, nr, at, tot, niveau, soort, tekst, keer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)").run(id, this.bron, nr, nu, nu, niveau, soort, tekst);
    return id;
  }

  // ───────── Doorgeven ─────────

  stand(): Stand { return Object.fromEntries((this.db.prepare("SELECT bron, nr FROM bronnen").all() as { bron: string; nr: number }[]).map((b) => [b.bron, b.nr])); }

  /** Wat de ander nog niet heeft, ook van servers die er zelf niet meer zijn. */
  geef(heeft: Stand): Pakket {
    const regels: Regel[] = [], bronnen: Record<string, string> = {};
    for (const b of this.db.prepare("SELECT bron, server FROM bronnen").all() as { bron: string; server: string }[]) {
      bronnen[b.bron] = b.server;
      const na = Number(heeft[b.bron]) || 0;
      if (regels.length <= PER_PAKKET) regels.push(...(this.db.prepare("SELECT * FROM regels WHERE bron = ? AND nr > ? ORDER BY nr LIMIT ?").all(b.bron, na, PER_PAKKET + 1 - regels.length) as Regel[]));
    }
    return { regels: regels.slice(0, PER_PAKKET), bronnen, meer: regels.length > PER_PAKKET };
  }

  /** Regels van een andere server. Wat niet klopt slaan we over; over onszelf nemen we niets aan. Geeft terug hoeveel er nieuw was. */
  neem(p: Pakket): number {
    const zet = this.db.prepare(`INSERT INTO regels (id, bron, nr, at, tot, niveau, soort, tekst, keer) VALUES (@id, @bron, @nr, @at, @tot, @niveau, @soort, @tekst, @keer)
      ON CONFLICT(id) DO UPDATE SET nr = excluded.nr, tot = excluded.tot, tekst = excluded.tekst, keer = excluded.keer WHERE excluded.nr > nr`);
    const bij = this.db.prepare("INSERT INTO bronnen (bron, server, nr, eigen) VALUES (?, ?, ?, 0) ON CONFLICT(bron) DO UPDATE SET nr = MAX(nr, excluded.nr), server = CASE WHEN excluded.server = '' THEN server ELSE excluded.server END WHERE eigen = 0");
    let n = 0;
    this.db.transaction(() => {
      for (const r of p.regels ?? []) {
        if (!klopt(r) || r.bron === this.bron) continue;
        n += zet.run({ ...r, tekst: r.tekst.slice(0, MAX_TEKST) }).changes;
        bij.run(r.bron, naam(p.bronnen?.[r.bron]), r.nr);
      }
    })();
    return n;
  }

  // ───────── Lezen en opruimen ─────────

  /** Het nieuwste eerst. `voor`: alleen wat daarvoor voor het laatst gebeurde. */
  lees(o: { voor?: number; aantal: number; soorten: Soort[]; mis?: boolean; /** Ook wat het programma opschreef zonder dat er iets mis was. */ alles?: boolean; server?: string; zoek?: string }): (Regel & { server: string })[] {
    const waar = ["r.tot < ?", `r.soort IN (${o.soorten.map(() => "?").join(",")})`], p: (string | number)[] = [o.voor ?? Number.MAX_SAFE_INTEGER, ...o.soorten];
    if (o.mis) waar.push("r.niveau IN ('warn', 'error')"); else if (!o.alles) waar.push("(r.niveau IN ('warn', 'error') OR r.soort IN ('cloud', 'taak'))");
    if (o.server) { waar.push("b.server = ?"); p.push(o.server); }
    if (o.zoek) { waar.push("instr(plat(r.tekst), ?)"); p.push(plat(o.zoek)); }
    return this.db.prepare(`SELECT r.*, b.server FROM regels r JOIN bronnen b ON b.bron = r.bron WHERE ${waar.join(" AND ")} ORDER BY r.tot DESC, r.id DESC LIMIT ?`).all(...p, o.aantal) as (Regel & { server: string })[];
  }
  /** Welke servers iets opschreven, en wanneer voor het laatst. */
  servers(): { server: string; laatst: number | null }[] {
    return this.db.prepare("SELECT b.server, MAX(r.tot) AS laatst FROM bronnen b LEFT JOIN regels r ON r.bron = b.bron WHERE b.server != '' GROUP BY b.server ORDER BY b.server").all() as { server: string; laatst: number | null }[];
  }
  ruimOp(voor: number) {
    this.db.prepare("DELETE FROM regels WHERE tot < ?").run(voor);
    for (const { bron } of this.db.prepare("SELECT bron FROM bronnen").all() as { bron: string }[]) for (const [welke, max] of [["soort IN ('techniek') AND niveau IN ('info')", MAX_GEWOON], ["1 = 1", MAX_PER_BRON]] as const)
      this.db.prepare(`DELETE FROM regels WHERE bron = ? AND ${welke} AND nr <= (SELECT nr FROM regels WHERE bron = ? AND ${welke} ORDER BY nr DESC LIMIT 1 OFFSET ?)`).run(bron, bron, max);
  }

  /** Loopt het programma nog, of stopte het netjes? Geeft terug hoe het de vorige keer eindigde; null is de eerste keer. */
  begin(): "netjes" | "plotseling" | null {
    const was = this.db.prepare("SELECT loopt FROM bronnen WHERE eigen = 1").pluck().get() as number | null;
    this.db.prepare("UPDATE bronnen SET loopt = 1 WHERE eigen = 1").run();
    return was === null ? null : was ? "plotseling" : "netjes";
  }
  einde() { this.db.prepare("UPDATE bronnen SET loopt = 0 WHERE eigen = 1").run(); }
  sluit() { this.db.close(); }
}

function maakOpen(bestand: string): Database.Database {
  const db = new Database(bestand, { timeout: 2000 });
  try {
    db.pragma("journal_mode = WAL"); db.pragma("synchronous = NORMAL");
    db.function("plat", { deterministic: true }, (s: unknown) => plat(s));
    db.exec(`
      CREATE TABLE IF NOT EXISTS regels (id TEXT PRIMARY KEY, bron TEXT NOT NULL, nr INTEGER NOT NULL, at INTEGER NOT NULL, tot INTEGER NOT NULL, niveau TEXT NOT NULL, soort TEXT NOT NULL, tekst TEXT NOT NULL, keer INTEGER NOT NULL DEFAULT 1);
      CREATE INDEX IF NOT EXISTS regels_nr ON regels (bron, nr);
      CREATE INDEX IF NOT EXISTS regels_tot ON regels (tot);
      CREATE TABLE IF NOT EXISTS bronnen (bron TEXT PRIMARY KEY, server TEXT NOT NULL DEFAULT '', nr INTEGER NOT NULL DEFAULT 0, eigen INTEGER NOT NULL DEFAULT 0, loopt INTEGER);`);
    return db;
  } catch (e) { db.close(); throw e; }
}

const heel = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const naam = (x: unknown) => (typeof x === "string" ? x.slice(0, 80) : "");
const klopt = (r: Regel) => !!r && typeof r.id === "string" && r.id.length < 80 && typeof r.bron === "string" && r.id.startsWith(`${r.bron}-`) && typeof r.tekst === "string"
  && heel(r.nr) && heel(r.at) && heel(r.tot) && heel(r.keer) && NIVEAUS.has(r.niveau) && SOORTEN.has(r.soort);
