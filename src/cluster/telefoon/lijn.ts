/**
 * De lijn met een telefoon die mee kan stemmen. Een telefoon is niet te bellen: hij zit achter een ander netwerk en slaapt meestal. Daarom belt hij
 * zelf, naar elke server met gegevens, en laat die vraag openstaan. Heeft de server iets te vragen, dan is dat het antwoord op die open vraag; wat de
 * telefoon ervan vindt komt mee met zijn volgende vraag. Zo is er bijna geen verkeer, en is hij toch binnen een paar tellen wakker.
 *
 * De telefoon kent de sleutel van de servers niet. Hij krijgt alleen te zien wat hij nodig heeft om te stemmen, nooit een wijziging of een bestand.
 */
import type { Member } from "../config.js";
import type { Telefoonlijnen } from "../raft.js";

export interface Antwoord { nr: number; uit: unknown }
export interface Bericht { nr: number; m: unknown }
interface Vraag { nr: number; m: unknown; term: number; klaar: (uit: unknown) => void; fout: (e: Error) => void }
interface Lijn { sinds: number; laatst: number; begon: number; wacht: ((b: Bericht[]) => void) | null; rij: Vraag[]; onderweg: Map<number, Vraag> }

/** Langer dan dit houdt een server de vraag van een telefoon niet open. */
export const LANGST = 10 * 60_000;
/** Zo veel hartslagen mag er tussen twee vragen van de telefoon zitten; daarna is de lijn weg. */
const PAUZE = 30;

/** Alleen wat een telefoon nodig heeft om te stemmen. */
function uitgekleed(m: Record<string, unknown>) {
  if (m.type === "append") return { type: m.type, term: m.term, leaderId: m.leaderId, durableSeq: m.durableSeq, members: (m.members as Member[]).map(({ id, voter }) => ({ id, voter })) };
  return { type: m.type, term: m.term, candidateId: m.candidateId, lastSeq: m.lastSeq, ...(m.peil ? { peil: true } : {}) };
}

/** Wat een telefoon terugstuurt is van buiten: alleen de velden die we kennen, en geen termijn die nergens op slaat. */
function nagekeken(uit: unknown, term: number) {
  const u = (uit ?? {}) as Record<string, unknown>;
  if (!Number.isSafeInteger(u.term) || (u.term as number) < 0 || (u.term as number) > term + 1000) throw new Error("onleesbaar antwoord van een telefoon");
  return { term: u.term as number, ok: u.ok === true, accepted: u.accepted === true, granted: u.granted === true, lastSeq: 0 };
}

export class Lijnen implements Telefoonlijnen {
  private lijnen = new Map<string, Lijn>();
  private nr = 0;

  constructor(private t: () => { heartbeat: number }) {}

  /** De telefoon belt: hij levert zijn antwoorden in en wacht op de volgende vraag. `weg`: de verbinding is verbroken. */
  meld(id: string, antwoorden: Antwoord[], wachtMs: number, weg: AbortSignal): Promise<Bericht[]> {
    const nu = Date.now(), l = this.lijnen.get(id) ?? { sinds: nu, laatst: 0, begon: 0, wacht: null, rij: [], onderweg: new Map() };
    if (!this.isOpen(l, nu)) l.sinds = nu;
    this.lijnen.set(id, l);
    l.wacht?.([]); // een nieuwe vraag vervangt de oude: die verbinding is hij kwijt
    l.begon = l.laatst = nu;
    for (const a of antwoorden) { const v = l.onderweg.get(a.nr); l.onderweg.delete(a.nr); try { v?.klaar(nagekeken(a.uit, v.term)); } catch (e) { v!.fout(e as Error); } }
    return new Promise((klaar) => {
      const af = (b: Bericht[]) => {
        if (l.wacht !== af) return;
        l.wacht = null; l.laatst = Date.now(); clearTimeout(tot); weg.removeEventListener("abort", stop); klaar(b);
      };
      const stop = () => af([]), tot = setTimeout(stop, Math.max(0, Math.min(wachtMs, LANGST)));
      l.wacht = af; weg.addEventListener("abort", stop);
      if (weg.aborted) stop(); else this.geef(l);
    });
  }

  /** Staat er iets te vragen en hangt hij aan de lijn, dan gaat het nu mee. */
  private geef(l: Lijn) {
    if (!l.wacht || !l.rij.length) return;
    const mee = l.rij.splice(0); for (const v of mee) l.onderweg.set(v.nr, v);
    l.wacht(mee.map(({ nr, m }) => ({ nr, m })));
  }

  vraag<T>(id: string, bericht: unknown, maxMs: number): Promise<T> {
    const l = this.lijnen.get(id), m = bericht as Record<string, unknown>;
    if (!l || !this.isOpen(l, Date.now())) return Promise.reject(new Error("geen lijn met de telefoon"));
    return new Promise<T>((goed, slecht) => {
      const v: Vraag = { nr: ++this.nr, m: uitgekleed(m), term: Number(m.term), klaar: (uit) => { clearTimeout(op); goed(uit as T); }, fout: (e) => { clearTimeout(op); slecht(e); } };
      const op = setTimeout(() => {
        // Hij kreeg de vraag en zegt niets terug, of hij hing er al niet meer aan: dan is de lijn dood, ook al merkte niemand dat nog.
        l.rij = l.rij.filter((x) => x !== v); l.onderweg.delete(v.nr); l.laatst = 0; l.wacht?.([]); l.laatst = 0;
        slecht(new Error("de telefoon antwoordt niet"));
      }, maxMs);
      l.rij.push(v); this.geef(l);
    });
  }

  private isOpen(l: Lijn, nu: number) { return !!l.wacht || nu - l.laatst < PAUZE * this.t().heartbeat; }

  open() { const nu = Date.now(); return new Map([...this.lijnen].filter(([, l]) => this.isOpen(l, nu)).map(([id, l]) => [id, l.sinds])); }

  net(id: string) { const l = this.lijnen.get(id); return !!l?.wacht && Date.now() - l.begon < 3 * this.t().heartbeat; }

  /** De server stopt: laat elke telefoon meteen los, dan belt hij zo weer. */
  sluit() { for (const id of [...this.lijnen.keys()]) this.vergeet(id); }

  /** Deze telefoon hoort niet meer bij de cloud. */
  vergeet(id: string) {
    const l = this.lijnen.get(id); if (!l) return;
    this.lijnen.delete(id); l.wacht?.([]); for (const v of [...l.rij, ...l.onderweg.values()]) v.fout(new Error("deze telefoon is losgekoppeld"));
  }
}
