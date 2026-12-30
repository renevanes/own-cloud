/**
 * De opslag van je cloud die mee kan beslissen, gezien vanaf deze server. Voor raft.ts is dat hetzelfde als een telefoon: iets wat er wel of niet is, en
 * dat alleen meetelt zolang de hoofdserver én de reserve het bereiken. Elke server kijkt dat zelf: eerst een proef (proef.ts), daarna elke minuut even lezen.
 *
 * In rust wordt er bijna niets geschreven, hooguit eens per uur. In opslag met versiebeheer of een slot blijft elke versie namelijk staan.
 */
import type { Telefoonlijnen } from "../raft.js";
import { kenmerk, type ObjectStore } from "../stores.js";
import { proef, type Uitslag } from "./proef.js";
import { Opslagstem, type Voorwaardelijk } from "./stem.js";

export interface Omgeving {
  zelf: string; sleutel: Buffer; begin: () => number;
  tijden: () => { heartbeat: number; lease: number; sticky: number };
  /** Welke opslag meedoet of mee kan doen; ook wie nu nog meetelt en net is uitgezet. */
  bronnen: () => { id: string; opslag: ObjectStore }[];
  /** Als deze server de leiding heeft: zijn termijn. */
  leider: () => { term: number; id: string } | null;
  /** Telt deze opslag nu mee, of nog mee, bij het kiezen van een leider? */
  telt: (id: string) => boolean;
  /** Deze opslag deed het eerst goed en nu niet meer. */
  afgekeurd?: (id: string, naam: string) => void;
  /** Wanneer de eigenaar voor het laatst om een nieuwe proef vroeg (Date.now()). */
  gevraagd?: () => number;
}
interface Rij { id: string; opslag: ObjectStore; stem: Opslagstem; /** Sinds wanneer hij steeds te bereiken is; 0 = nu niet. */ sinds: number; goed: number; mis: number; volgende: number; bezig: boolean }
interface Gemeten { uitslag: Uitslag; tot: number; op: number }

/** Zoveel hartslagen (500 ms) tussen twee kijkjes. */
export const RITME = { kijk: 120 };
const UUR = 3600e3, OPNIEUW = { goed: 7 * 24 * UUR, slecht: 24 * UUR, /** Een druk moment, geen gebrek. */ traag: UUR };
/** Bijna elke aanbieder rekent met versies, dus een eigen vaste naam per server en niet elke keer een nieuwe. */
const proefbestand = (server: string) => `stemproef/${server}.txt`;
export const kanVoorwaardelijk = (s: ObjectStore): s is ObjectStore & Voorwaardelijk => !!s.leesMet && !!s.zetAls;

export class Opslagstemmen implements Telefoonlijnen {
  private rijen = new Map<string, Rij>();
  private gemeten = new Map<string, Gemeten>();
  private timer?: NodeJS.Timeout;
  private klok = () => performance.now();

  constructor(private o: Omgeving) {}

  start() { this.timer ??= setInterval(() => this.ronde(), 2 * this.o.tijden().heartbeat); this.timer.unref(); }
  stop() { clearInterval(this.timer); this.timer = undefined; }

  private uitslag(s: ObjectStore) { return this.gemeten.get(kenmerk(s.config))?.uitslag; }

  /** De proef doen, of de uitslag van laatst. Een fout betekent: nu niet te bereiken, dus geen uitslag. */
  async meet(s: ObjectStore, opnieuw = false): Promise<Uitslag> {
    if (!kanVoorwaardelijk(s)) return { goed: false, reden: "weigert" };
    const k = kenmerk(s.config), was = this.gemeten.get(k);
    if (was && !opnieuw && this.klok() < was.tot && (was.uitslag.goed || was.op >= (this.o.gevraagd?.() ?? 0))) return was.uitslag;
    let uitslag: Uitslag;
    try { uitslag = await proef(s, proefbestand(this.o.zelf), this.o.tijden().lease / 4); }
    catch (e) { if (!was || opnieuw) throw e; was.tot = this.klok() + UUR; return was.uitslag; } // hij was goed en is er nu even niet: later nog eens
    this.gemeten.set(k, { uitslag, op: Date.now(), tot: this.klok() + OPNIEUW[uitslag.goed ? "goed" : uitslag.reden === "traag" ? "traag" : "slecht"] });
    if (was?.uitslag.goed && !uitslag.goed) this.o.afgekeurd?.(`opslag-${s.name}`, s.name);
    return uitslag;
  }

  ronde() {
    let bronnen: { id: string; opslag: ObjectStore }[]; try { bronnen = this.o.bronnen(); } catch { return; } // de database is even dicht
    for (const id of this.rijen.keys()) if (!bronnen.some((b) => b.id === id)) this.rijen.delete(id);
    for (const { id, opslag } of bronnen) {
      if (!kanVoorwaardelijk(opslag)) continue;
      let r = this.rijen.get(id);
      // Is het intussen een andere bucket, dan is het een andere opslag.
      if (!r || kenmerk(r.opslag.config) !== kenmerk(opslag.config)) {
        const stem = new Opslagstem(id, opslag, { sleutel: this.o.sleutel, begin: this.o.begin, waar: kenmerk(opslag.config), tijden: this.o.tijden, kaal: () => { const u = this.uitslag(opslag); return !!u?.goed && u.kaal; } });
        this.rijen.set(id, (r = { id, opslag, stem, sinds: 0, goed: 0, mis: 0, volgende: 0, bezig: false }));
      }
      if (!r.bezig && this.klok() >= r.volgende) void this.kijk(r);
    }
  }

  private async kijk(r: Rij) {
    r.bezig = true;
    const tussen = RITME.kijk * this.o.tijden().heartbeat, maxMs = this.o.tijden().lease / 2;
    try {
      const u = await this.meet(r.opslag);
      if (!u.goed) { r.sinds = 0; r.volgende = this.klok() + tussen; return; }
      const l = this.o.leider(); let b = await r.stem.kijk(maxMs);
      if (!b?.klopt && l && !this.o.telt(r.id) && await r.stem.klaarzetten(l.term, l.id, maxMs)) b = await r.stem.kijk(maxMs);
      if (!b?.klopt) throw new Error("er staat nog niets voor deze cloud");
      r.goed = this.klok(); r.mis = 0; r.sinds ||= Date.now(); r.volgende = r.goed + tussen;
    } catch { this.gingMis(r); r.volgende = this.klok() + tussen / 6; } finally { r.bezig = false; }
  }
  private gingMis(r: Rij) { if (++r.mis >= 2) r.sinds = 0; }

  async vraag<T>(id: string, bericht: unknown, maxMs: number): Promise<T> {
    const r = this.rijen.get(id);
    if (!r || !this.uitslag(r.opslag)?.goed) throw new Error("deze opslag beslist niet mee");
    try { const uit = await r.stem.vraag(bericht as { type: string }, maxMs); r.mis = 0; r.goed = this.klok(); return uit as T; }
    catch (e) { this.gingMis(r); throw e; }
  }

  open() { const nu = this.klok(), langst = 3 * RITME.kijk * this.o.tijden().heartbeat; return new Map([...this.rijen.values()].filter((r) => r.sinds && nu - r.goed < langst && this.uitslag(r.opslag)?.goed).map((r) => [r.id, r.sinds])); }

  alvast(id: string) { const r = this.rijen.get(id); if (r && !r.bezig) void this.kijk(r); }

  /** Eens per uur bijwerken tot waar je reserve alles heeft. Dat laat ook zien dat schrijven nog mag. */
  net(id: string) { const r = this.rijen.get(id); return !!r && this.klok() - r.stem.geschreven > UUR; }

  /** Voor het scherm: de laatste uitslag van deze server. */
  bekend(s: ObjectStore): Uitslag | null { return this.uitslag(s) ?? null; }
}

/** Telefoons en opslag samen, voor raft.ts. */
export const samen = (telefoons: Telefoonlijnen, opslag: Telefoonlijnen): Telefoonlijnen => {
  const van = (id: string) => (id.startsWith("opslag-") ? opslag : telefoons);
  return { vraag: (id, bericht, maxMs) => van(id).vraag(id, bericht, maxMs), open: () => new Map([...telefoons.open(), ...opslag.open()]), net: (id) => van(id).net(id), alvast: (id) => van(id).alvast?.(id) };
};
