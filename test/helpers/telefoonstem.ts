/**
 * Een nagebootste telefoon die meestemt: dezelfde regels als `Scheidsrechter.java` (android/core). `test/telefoon-java.test.ts` legt beide naast elkaar.
 * De klok komt van buiten, want op een echte telefoon moet die ook doorlopen als hij slaapt.
 */
export interface Bewaard { term: number; votedFor: string | null; members: { id: string; voter: boolean }[]; knownDurable: number }
export type Uit = { term: number; ok?: boolean; accepted?: boolean; granted?: boolean };

export class Telefoonstem {
  /** Wanneer hij het laatst een leider hoorde of zijn stem gaf. Bij het starten weet hij dat niet meer, en telt het begin. */
  private gehoord: number;
  constructor(readonly id: string, private klok: () => number, private sticky: number, private bewaar: (b: Bewaard) => void, public b: Bewaard = { term: 0, votedFor: null, members: [], knownDurable: 0 }) { this.gehoord = klok(); }

  antwoord(m: Record<string, unknown>): Uit {
    const oud = JSON.stringify(this.b), uit = m.type === "append" ? this.hoor(m) : m.type === "vote" ? this.stem(m) : { term: this.b.term };
    if (JSON.stringify(this.b) !== oud) this.bewaar(this.b); // eerst bewaren, dan pas antwoorden
    return uit;
  }

  private hoor(m: Record<string, unknown>): Uit {
    const b = this.b, term = Number(m.term);
    if (term < b.term) return { term: b.term, ok: false, accepted: false };
    if (term > b.term) this.b = { ...b, term, votedFor: null };
    this.gehoord = this.klok();
    this.b = { ...this.b, members: (m.members as Bewaard["members"]).map(({ id, voter }) => ({ id, voter })), knownDurable: Math.max(this.b.knownDurable, Number(m.durableSeq)) };
    return { term, ok: true, accepted: true };
  }

  private stem(m: Record<string, unknown>): Uit {
    const term = Number(m.term), van = String(m.candidateId), bij = Number(m.lastSeq) >= this.b.knownDurable, nee = () => ({ term: this.b.term, granted: false });
    if (term < this.b.term) return nee();
    // Pas nog een leider gehoord, of net gestart (dan weet hij dat niet meer): dan krijgt een ander zijn stem niet.
    if (this.klok() - this.gehoord < this.sticky) return nee();
    if (![van, this.id].every((id) => this.b.members.some((x) => x.id === id && x.voter))) return nee();
    if (m.peil) return bij ? { term: this.b.term, granted: true } : nee();
    if (term > this.b.term) this.b = { ...this.b, term, votedFor: null };
    if ((this.b.votedFor !== null && this.b.votedFor !== van) || !bij) return nee();
    this.b = { ...this.b, votedFor: van }; this.gehoord = this.klok();
    return { term, granted: true };
  }
}
