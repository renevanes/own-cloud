/**
 * Je eigen opslag als scheidsrechter. In de opslag ligt één klein bestand met wie de leiding heeft. Een opslag kan zelf niet nadenken: de server die
 * iets vraagt past de regels van een scheidsrechter toe op wat er staat, en schrijft het terug onder de voorwaarde "alleen als er nog precies staat wat
 * ik las". Schrijven er twee tegelijk, dan lukt het er één; de ander leest opnieuw. Zo is de opslag een derde stem (raft.ts) die nooit twee keer stemt.
 *
 * Waarom er nooit twee leiders tegelijk schrijven:
 * - De leider mag schrijven tot LEASE na het moment waarop hij een vraag verstuurde die een meerderheid bevestigde. Bij de opslag is die bevestiging een
 *   gelukte wijziging van het bestand, dus altijd later dan dat moment.
 * - Een ander krijgt de stem alleen als hij op zijn eigen klok minstens STICKY (langer dan LEASE) zag dat het bestand hetzelfde bleef, en zijn
 *   wijziging dan nog lukt. Elke wijziging heeft een eigen nummer en dus een ander merk. In die tijd bevestigde de opslag dus niets aan de leider.
 *   Er worden geen klokken van verschillende machines vergeleken.
 * - Daarna is de termijn hoger, en weigert elke vraag van de oude leider: die treedt dan af.
 * Hiervoor hoeft lezen niet eens het nieuwste te geven. Alleen het voorwaardelijk schrijven moet kloppen; dat bewijst elke server eerst (proef.ts).
 */
import crypto from "node:crypto";
import { openJson, sealJson } from "../crypto.js";
import type { Member } from "../config.js";
import type { ObjectStore } from "../stores.js";

export const BESTAND = "stem.enc";
export type Voorwaardelijk = Required<Pick<ObjectStore, "leesMet" | "zetAls">>;
export interface Stand {
  /** Bij welk begin van je cloud dit hoort (opvolging.ts). */
  begin: number;
  /** In welke opslag dit hoort. Een bestand dat uit een andere opslag is meegekopieerd, telt nergens voor mee: daar kan intussen verder gestemd zijn. */
  waar: string;
  term: number;
  votedFor: string | null;
  leider: string | null;
  /** Wie er meebeslist. Staat de opslag er zelf niet bij, dan stemt hij niet. */
  stemmers: string[];
  knownDurable: number;
  /** Elke wijziging heeft een eigen nummer, zodat hetzelfde merk nooit terugkomt. */
  n: string;
  op: number;
}
export type Uit = { term: number; ok?: boolean; accepted?: boolean; granted?: boolean; lastSeq: number };
type Append = { term: number; leaderId: string; durableSeq: number; members: Pick<Member, "id" | "voter">[] };
type Vote = { term: number; candidateId: string; lastSeq: number; peil?: boolean };
interface Gelezen { etag: string; stand: Stand; /** Sinds wanneer deze server weet dat dit er staat, op zijn eigen klok. */ sinds: number }

export interface Opties {
  sleutel: Buffer;
  begin: () => number;
  /** Kenmerk van deze opslag (stores.ts). */
  waar: string;
  tijden: () => { lease: number; sticky: number };
  /** Hoe deze opslag het merk wil hebben (proef.ts). */
  kaal: () => boolean;
  /** Milliseconden die nooit terugspringen. */
  klok?: () => number;
}

export class Opslagstem {
  private bekend: Gelezen | null = null;
  /** Kan er intussen iets anders staan dan `bekend`? Dan eerst opnieuw lezen. */
  private oud = true;
  /** Een eigen wijziging waarvan we niet weten of hij aankwam. Was het de onze, dan hoorde de leider in de tussentijd niets. */
  private onzeker: { n: string; sinds: number } | null = null;
  private rij: Promise<unknown> = Promise.resolve();
  private klok: () => number;
  /** Wanneer deze server er voor het laatst zelf in schreef; 0 als dat nog niet gebeurde. */
  geschreven = 0;

  constructor(readonly id: string, private opslag: Voorwaardelijk, private o: Opties) { this.klok = o.klok ?? (() => performance.now()); }

  /** Eén ding tegelijk: anders haalt een oude lezing een nieuwe wijziging in. */
  private naElkaar<T>(f: () => Promise<T>): Promise<T> { const p = this.rij.then(f, f); this.rij = p.catch(() => {}); return p; }

  /** Een bericht van raft.ts, zoals aan een echte scheidsrechter. Een fout telt als geen antwoord. */
  vraag(m: { type: string } & Record<string, unknown>, maxMs: number): Promise<Uit> {
    const tot = this.klok() + maxMs;
    return this.naElkaar(() => (m.type === "append" ? this.hoor(m as unknown as Append, tot) : m.type === "vote" ? this.stem(m as unknown as Vote, tot) : Promise.reject(new Error("onbekende vraag aan je opslag"))));
  }

  /** Wat staat er nu? Null als er nog niets staat. `klopt`: het hoort bij je cloud zoals hij nu draait. */
  kijk(maxMs: number): Promise<{ stand: Stand; klopt: boolean } | null> {
    const tot = this.klok() + maxMs;
    return this.naElkaar(async () => { const b = await this.lees(tot); return b && { stand: b.stand, klopt: b.stand.begin === this.o.begin() }; });
  }

  private over(tot: number) { const ms = tot - this.klok(); if (ms <= 0) throw new Error("je opslag antwoordt te traag"); return ms; }

  private async lees(tot: number): Promise<Gelezen | null> {
    const r = await this.opslag.leesMet(BESTAND, this.over(tot));
    if (!r) { this.bekend = null; this.oud = true; return null; }
    if (r.etag !== this.bekend?.etag) {
      // Niet te lezen, zoals van een andere cloud, of van een andere opslag: dan telt het nergens voor mee, en mag alleen klaarzetten het vervangen.
      let stand: Stand; try { stand = openJson<Stand>(this.o.sleutel, r.inhoud, "stem"); if (stand.waar !== this.o.waar) throw new Error("uit een andere opslag"); } catch { stand = { begin: -1, waar: "", term: 0, votedFor: null, leider: null, stemmers: [], knownDurable: 0, n: "", op: 0 }; }
      this.bekend = { etag: r.etag, stand, sinds: this.onzeker && stand.n === this.onzeker.n ? this.onzeker.sinds : this.klok() };
    }
    this.onzeker = null; this.oud = false;
    return this.bekend;
  }

  /** Is dit het bestand van deze cloud, zoals hij nu draait? */
  private eigen(b: Gelezen | null): Gelezen {
    if (!b) throw new Error("er staat nog niets in je opslag");
    if (b.stand.begin !== this.o.begin()) throw new Error("wat er in je opslag staat hoort bij een ander begin van je cloud");
    return b;
  }

  /** Lukt het? Dan staat er precies dit. Anders staat er iets anders, en is dat opnieuw gelezen. */
  private async schrijf(stand: Omit<Stand, "n" | "op" | "waar">, was: Gelezen | null, tot: number): Promise<boolean> {
    const nieuw: Stand = { ...stand, waar: this.o.waar, n: crypto.randomUUID(), op: Date.now() };
    this.oud = true; this.onzeker = { n: nieuw.n, sinds: was?.sinds ?? this.klok() };
    const etag = await this.opslag.zetAls(BESTAND, sealJson(this.o.sleutel, nieuw, "stem"), was && { etag: was.etag, kaal: this.o.kaal() }, this.over(tot));
    if (etag) { this.bekend = { etag, stand: nieuw, sinds: this.klok() }; this.oud = false; this.onzeker = null; this.geschreven = this.klok(); return true; }
    // Een verzoek kan onderweg herhaald zijn: dan lukte het de eerste keer, en is de weigering van de tweede.
    const nu = await this.lees(tot), gelukt = nu?.stand.n === nieuw.n;
    if (gelukt) { nu!.sinds = this.klok(); this.geschreven = this.klok(); }
    return gelukt;
  }

  /** Is de leider er nog? Dan staat dat er, met wie er meebeslist. */
  private async hoor(m: Append, uiterlijk: number): Promise<Uit> {
    const tot = Math.min(uiterlijk, this.klok() + this.o.tijden().lease / 2); // later heeft hij er niets meer aan
    for (let net = false; ; net = true) {
      if (this.oud || !this.bekend) { await this.lees(tot); net = true; }
      const b = this.eigen(this.bekend), s = b.stand;
      if (s.term > m.term) { if (net) return { term: s.term, ok: false, accepted: false, lastSeq: 0 }; this.oud = true; continue; }
      const stand = { begin: s.begin, term: m.term, votedFor: s.term === m.term ? s.votedFor : null, leider: m.leaderId, stemmers: m.members.filter((x) => x.voter).map((x) => x.id), knownDurable: Math.max(s.knownDurable, m.durableSeq) };
      if (await this.schrijf(stand, b, tot)) return { term: m.term, ok: true, accepted: true, lastSeq: 0 };
    }
  }

  private async stem(m: Vote, tot: number): Promise<Uit> {
    const b = this.eigen(m.peil || this.oud || !this.bekend ? await this.lees(tot) : this.bekend), s = b.stand, nee = (term = s.term): Uit => ({ term, granted: false, lastSeq: 0 });
    if (m.term < s.term || this.klok() - b.sinds < this.o.tijden().sticky) return nee();
    if (![m.candidateId, this.id].every((id) => s.stemmers.includes(id)) || m.lastSeq < s.knownDurable) return nee();
    if (m.peil) return { term: s.term, granted: true, lastSeq: 0 };
    if (m.term === s.term && s.votedFor !== null) return s.votedFor === m.candidateId ? { term: s.term, granted: true, lastSeq: 0 } : nee();
    if (!(await this.schrijf({ ...s, term: m.term, votedFor: m.candidateId }, b, tot))) return nee(this.bekend?.stand.term);
    // Nog eens kijken of het er echt staat. Bij een opslag die het goed doet is dat altijd zo.
    const mijn = this.bekend!.stand.n, na = await this.lees(tot);
    return na?.stand.n === mijn ? { term: m.term, granted: true, lastSeq: 0 } : nee(na?.stand.term);
  }

  /**
   * Het bestand voor het eerst neerzetten, of na een nieuw begin van je cloud. Alleen door de leider, en alleen zolang de opslag niet meebeslist:
   * verdwijnt het bestand terwijl hij meetelt, dan is niet meer te zeggen wie er al een stem kreeg, en valt de opslag dus af.
   */
  klaarzetten(term: number, leider: string, maxMs: number): Promise<boolean> {
    const tot = this.klok() + maxMs;
    return this.naElkaar(async () => {
      const b = await this.lees(tot), begin = this.o.begin();
      if (b && b.stand.begin >= begin) return b.stand.begin === begin;
      return this.schrijf({ begin, term, votedFor: null, leider, stemmers: [leider], knownDurable: 0 }, b, tot);
    });
  }
}
