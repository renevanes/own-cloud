/**
 * Samen typen: één ding (nu een notitie) dat één of meer mensen tegelijk open hebben. De server houdt de tekst bij in Yjs en is de baas: hij kijkt
 * bij elk stukje of diegene nog mag, stuurt het door naar de anderen en bewaart het. Zonder routes; die staan in index.ts.
 *
 * Wat elders wijzigt (een regel van Automatisch, een app, een toestel dat net weer verbinding heeft) komt als verschil in de open tekst terecht,
 * zodat niemand iets kwijtraakt. De server maakt dat stukje altijd op precies dezelfde manier, uit de bewaarde staat en de nieuwe tekst: neemt een
 * andere server het halverwege over, dan maakt die hetzelfde stukje en staat er niets dubbel. Daarom wordt de staat daarna ook meteen bewaard.
 */
import crypto from "node:crypto";
import * as Y from "yjs";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";

export interface Tekst { velden: Record<string, string>; versie: number }
export interface Staat { reeks: string; staat: Uint8Array; versie: number }
export interface Soort {
  /** De stukken tekst, met hoe lang ze mogen zijn. */
  velden: Record<string, number>;
  /** Eén regel, zoals een titel: zonder nieuwe regels, en spaties aan de randen tellen niet. */
  regel?: string[];
  mag(id: number, wie: number, schrijven: boolean): boolean;
  /** null = het bestaat niet (meer), of ligt in de prullenbak. */
  lees(id: number): Tekst | null;
  leesStaat(id: number): Staat | null;
  /** Bewaart de tekst en geeft de nieuwe versie. Loopt in een transactie. `door` = wie er iets aan veranderde. */
  schrijf(id: number, velden: Record<string, string>, door: number[]): number;
  /** null = weg ermee: de volgende keer begint er een schone. */
  schrijfStaat(id: number, s: Staat | null): void;
  /** Onderdeel in src/stand.ts: verandert daar iets, dan kijken open kamers of dat over hen gaat. */
  onderdeel: string;
}
export interface Mens { id: string; wie: number; naam: string; schrijven: boolean; stuur(o: object): void; plek: string | null; typte: number }

// Dezelfde rekenregels als in de webapp en de service worker.
const { wijzigingen } = (await import(new URL("../../web/shared/tekstverschil.js", import.meta.url).href)) as { wijzigingen(a: string, b: string): { van: number; tot: number; erin: string }[] };

const BEWAAR = 1_500, HOOGSTENS = 10_000, GROOT = 200_000, LEEG = 30_000, HERSTEL = 3_000;
/** Zoveel ruimte mag de geschiedenis in een staat kosten voor we met een schone beginnen. */
const OPRUIMEN = 100_000;
export const b64 = (u: Uint8Array) => Buffer.from(u.buffer, u.byteOffset, u.byteLength).toString("base64");
const ongeldig = () => Object.assign(new Error("Ongeldig verzoek"), { statusCode: 400 });

export class Kamer {
  readonly nummer = crypto.randomBytes(6).toString("base64url");
  /** Wie hem open heeft, per open lijn (src/lijn). */
  readonly mensen = new Map<string, Mens>();
  /** Het hoeveelste stukje dit was, en tot welk stukje alles veilig bewaard is. */
  nr = 0; tot = 0;
  reeks: string; versie: number;
  private doc = new Y.Doc();
  /** De staat zoals bewaard: hierop zetten we wat er elders veranderde. */
  private basis: Uint8Array;
  private vuil = false; private vuilSinds = 0; private door = new Set<number>(); private dicht = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private bevestigt: Promise<boolean> | null = null;

  constructor(private readonly s: Soort, readonly id: number, tekst: Tekst, private readonly klaar: (k: Kamer) => void) {
    for (const v of Object.keys(s.velden)) this.doc.getText(v);
    const staat = s.leesStaat(id); this.versie = tekst.versie;
    if (staat) { this.reeks = staat.reeks; this.basis = staat.staat; Y.applyUpdate(this.doc, staat.staat); if (staat.versie !== tekst.versie) db.transaction(() => this.elders(tekst)).immediate(); }
    else {
      // Ook een schone staat is overal precies dezelfde: neemt een andere server het over voor hij bewaard is, dan past alles nog in elkaar.
      const sleutel = crypto.createHash("sha256").update(JSON.stringify([id, tekst.versie, tekst.velden])).digest(); this.reeks = sleutel.toString("base64url", 0, 15);
      const eigen = this.doc.clientID; this.doc.clientID = sleutel.readUInt32BE(16); this.zet(this.doc, tekst.velden); this.doc.clientID = eigen; this.basis = Y.encodeStateAsUpdate(this.doc);
    }
    this.rust();
  }

  /** Wat een toestel nog niet heeft, en waarmee het zelf kan uitrekenen wat wij nog niet hebben. */
  verschil(kent?: Uint8Array) { try { return { stuk: b64(Y.encodeStateAsUpdate(this.doc, kent)), kent: b64(Y.encodeStateVector(this.doc)) }; } catch { throw ongeldig(); } }
  tekst(): Record<string, string> { return Object.fromEntries(Object.keys(this.s.velden).map((v) => [v, this.doc.getText(v).toString()])); }
  private schoon(veld: string, t: string) { return this.s.regel?.includes(veld) ? t.replace(/[\r\n]/g, "") : t.replace(/\r\n?/g, "\n"); }
  private gelijk(veld: string, a: string, b: string) { const x = this.schoon(veld, a), y = this.schoon(veld, b); return this.s.regel?.includes(veld) ? x.trim() === y.trim() : x === y; }
  /** Zet deze tekst erin, met alleen wat er anders is. */
  private zet(doc: Y.Doc, velden: Record<string, string>) {
    doc.transact(() => {
      for (const v of Object.keys(this.s.velden)) {
        const t = doc.getText(v), was = t.toString(); if (this.gelijk(v, was, velden[v] ?? "")) continue;
        for (const w of wijzigingen(was, this.schoon(v, velden[v] ?? "")).reverse()) { if (w.tot > w.van) t.delete(w.van, w.tot - w.van); if (w.erin) t.insert(w.van, w.erin); }
      }
    });
  }
  /** Buiten deze kamer om gewijzigd: het verschil met de bewaarde staat komt erbij. Geeft dat stukje terug. Aanroepen in een transactie. */
  private elders(nu: Tekst): string {
    const los = new Y.Doc(); Y.applyUpdate(los, this.basis); const voor = Y.encodeStateVector(los);
    los.clientID = crypto.createHash("sha256").update(`${this.reeks}:${nu.versie}`).digest().readUInt32BE(0);
    this.zet(los, nu.velden);
    const erbij = Y.encodeStateAsUpdate(los, voor), staat = Y.encodeStateAsUpdate(los); los.destroy();
    this.s.schrijfStaat(this.id, { reeks: this.reeks, staat, versie: nu.versie });
    Y.applyUpdate(this.doc, erbij); this.basis = staat; this.versie = nu.versie; return b64(erbij);
  }

  // ───────── Wie er is ─────────
  bij(lijn: string, m: Mens) { this.mensen.set(lijn, m); if (!this.vuil) this.stop(); this.meldMensen(); }
  weg(lijn: string) {
    if (!this.mensen.delete(lijn)) return;
    this.meldMensen(); if (this.vuil) this.bewaar(); this.rust();
  }
  private stop() { clearTimeout(this.timer); this.timer = undefined; }
  private wek(over: number, f: () => void) { this.stop(); this.timer = setTimeout(() => { this.timer = undefined; f(); }, over); this.timer.unref(); }
  /** Niemand meer: nog even blijven staan voor wie zo terugkomt. */
  private rust() { if (!this.dicht && !this.mensen.size && !this.vuil) this.wek(LEEG, () => { this.ruim(); this.sluit(); }); }
  sluit() { if (this.dicht) return; this.dicht = true; this.stop(); this.mensen.clear(); this.klaar(this); this.doc.destroy(); }
  wie() { return [...this.mensen.values()].map(({ id, wie, naam, plek, typte }) => ({ id, wie, naam, plek, typte })); }
  private meldMensen() { this.stuur({ mensen: this.wie() }); }
  /** Naar iedereen die het nu nog mag zien; wie dat niet meer mag, gaat eruit. */
  stuur(o: object, behalve?: string) {
    let minder = false;
    for (const [lijn, m] of [...this.mensen]) {
      if (!this.s.mag(this.id, m.wie, false)) { this.mensen.delete(lijn); m.stuur({ weg: true }); minder = true; }
      else if (lijn !== behalve) m.stuur(o);
    }
    if (minder) queueMicrotask(() => { this.meldMensen(); this.rust(); });
  }

  // ───────── Typen ─────────
  /** Een stukje van iemand die mag schrijven. false = er mist iets wat hieraan voorafging; de app stuurt dan alles wat wij nog niet hebben. */
  stukje(stuk: Uint8Array, wie: number, lijn?: string): boolean {
    try { Y.applyUpdate(this.doc, stuk); } catch { this.opnieuw(); throw ongeldig(); }
    if ([...this.doc.share.keys()].some((k) => !(k in this.s.velden))) { this.opnieuw(); throw ongeldig(); }
    const m = lijn ? this.mensen.get(lijn) : undefined; if (m) m.typte = Date.now();
    this.stuur({ stuk: b64(stuk), ...(m ? { van: { id: m.id, plek: m.plek, typte: m.typte } } : {}) }, lijn);
    // Met zijn tweeën samen te lang: het einde valt eraf, bij iedereen.
    for (const [v, max] of Object.entries(this.s.velden)) {
      const t = this.doc.getText(v), over = t.length - max; if (over <= 0) continue;
      const voor = Y.encodeStateVector(this.doc); t.delete(max, over); this.stuur({ stuk: b64(Y.encodeStateAsUpdate(this.doc, voor)) });
    }
    this.nr++; this.door.add(wie); if (!this.vuil) { this.vuil = true; this.vuilSinds = Date.now(); }
    // Even na het laatste stukje bewaren. Typt iemand door, dan hooguit eens per tien seconden (een heel lange tekst per twintig): elke keer gaat alles mee.
    this.wek(Math.max(0, Math.min(BEWAAR, this.vuilSinds + HOOGSTENS * (this.basis.length > GROOT ? 2 : 1) - Date.now())), () => this.bewaar());
    return !this.doc.store.pendingStructs && !this.doc.store.pendingDs;
  }
  /** Iedereen begint opnieuw, vanaf wat er bewaard is. De apps sturen dan zelf wat ze nog niet bevestigd kregen. */
  private opnieuw() { this.vuil = false; this.stuur({ opnieuw: true }); this.sluit(); }

  // ───────── Bewaren ─────────
  /** Zet de tekst in de database. false = dat kan nu niet: deze server is de leider niet meer, of de schijf is vol. */
  bewaar(): boolean {
    if (this.vuil) try {
      this.stop(); let erbij = "", nu: Tekst | null = null;
      db.transaction(() => {
        nu = this.s.lees(this.id); if (!nu) return;
        if (nu.versie !== this.versie) erbij = this.elders(nu);
        const velden = this.tekst(), oud = nu.velden, versie = Object.keys(velden).some((v) => !this.gelijk(v, velden[v], oud[v])) ? this.s.schrijf(this.id, velden, [...this.door]) : nu.versie;
        const staat = Y.encodeStateAsUpdate(this.doc); this.s.schrijfStaat(this.id, { reeks: this.reeks, staat, versie });
        this.basis = staat; this.versie = versie;
      }).immediate();
      this.vuil = false; this.door.clear(); if (!nu) return this.verdwenen();
      if (erbij) this.stuur({ stuk: erbij });
    } catch (e) {
      if (isNotLeader(e)) { this.opnieuw(); return false; }
      console.error("samen:", (e as Error).message); this.wek(HERSTEL, () => this.bewaar()); return false;
    }
    void this.bevestig(); return true;
  }
  /** Pas "Opgeslagen" zeggen als het ook op een tweede plek staat. */
  bevestig(): Promise<boolean> {
    return this.bevestigt ??= (async () => {
      while (!this.dicht && !this.vuil && this.tot < this.nr) {
        const nr = this.nr, gewijzigd = this.versie;
        if (await runtime.waitDurable().catch(() => false)) { this.tot = nr; this.stuur({ bewaard: nr, gewijzigd }); continue; }
        if (!runtime.isLeader()) return false;
        await new Promise((r) => setTimeout(r, HERSTEL).unref());
      }
      return !this.dicht && this.tot >= this.nr;
    })().finally(() => { this.bevestigt = null; if (!this.timer) this.rust(); });
  }
  /** Is er veel meer geschiedenis dan tekst en is iedereen weg, dan begint de volgende met een schone staat. */
  private ruim() { try { if (this.basis.length > OPRUIMEN + 3 * Object.values(this.tekst()).join("").length) this.s.schrijfStaat(this.id, null); } catch { /* een volgende keer */ } }

  private verdwenen() { this.vuil = false; for (const m of this.mensen.values()) m.stuur({ weg: true }); this.sluit(); return false; }
  /** Er veranderde iets in dit onderdeel. Gaat het over deze tekst, of over wie hem mag zien? */
  kijk() {
    const nu = this.s.lees(this.id); if (!nu) return void this.verdwenen();
    if (nu.versie !== this.versie) { if (this.vuil) this.bewaar(); else this.stuur({ stuk: db.transaction(() => this.elders(nu)).immediate(), gewijzigd: nu.versie }); }
    for (const [lijn, m] of [...this.mensen]) {
      if (!this.s.mag(this.id, m.wie, false)) { this.mensen.delete(lijn); m.stuur({ weg: true }); this.meldMensen(); this.rust(); continue; }
      const schrijven = this.s.mag(this.id, m.wie, true); if (schrijven !== m.schrijven) { m.schrijven = schrijven; m.stuur({ schrijven }); }
    }
  }
}
