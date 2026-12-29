// taal: niet vertalen (praat met de browser)
/**
 * Praten met de browser. Dat gaat over twee buizen tussen de cloud en het programma zelf, dus er staat geen poort open waar iets anders bij zou kunnen.
 * Elk bericht is JSON met een nul erachter (Chrome DevTools Protocol, --remote-debugging-pipe).
 */
import type { Readable, Writable } from "node:stream";

export type Params = Record<string, unknown>;
interface Bericht { id?: number; method?: string; params?: Params; result?: Params; error?: { message: string }; sessionId?: string }
type Luister = (params: Params, sessie?: string) => void;

export class Lijn {
  private id = 0; private buf: Buffer[] = []; dood = false;
  private wacht = new Map<number, { ok: (r: Params) => void; mis: (e: Error) => void; t: NodeJS.Timeout }>();
  private horen = new Map<string, Set<Luister>>();

  constructor(private naar: Writable, van: Readable) {
    naar.on("error", () => this.sluit()); van.on("error", () => this.sluit()); van.on("close", () => this.sluit());
    van.on("data", (d: Buffer) => {
      for (let i; (i = d.indexOf(0)) >= 0; d = d.subarray(i + 1)) { this.buf.push(d.subarray(0, i)); const heel = Buffer.concat(this.buf); this.buf = []; this.lees(heel); }
      if (d.length) this.buf.push(d);
    });
  }
  private lees(b: Buffer) {
    let m: Bericht; try { m = JSON.parse(b.toString("utf8")) as Bericht; } catch { return; }
    if (m.id !== undefined) { const w = this.wacht.get(m.id); if (!w) return; this.wacht.delete(m.id); clearTimeout(w.t); if (m.error) w.mis(new Error(m.error.message)); else w.ok(m.result ?? {}); return; }
    for (const f of this.horen.get(m.method ?? "") ?? []) f(m.params ?? {}, m.sessionId);
  }
  /** Een opdracht aan de browser, of aan één pagina (`sessie`). */
  stuur<T = Params>(method: string, params: Params = {}, sessie?: string, ms = 20_000): Promise<T> {
    if (this.dood) return Promise.reject(new Error("de browser is gestopt"));
    const id = ++this.id;
    return new Promise<Params>((ok, mis) => {
      const t = setTimeout(() => { this.wacht.delete(id); mis(new Error(`de browser antwoordt niet (${method})`)); }, ms); t.unref();
      this.wacht.set(id, { ok, mis, t });
      this.naar.write(`${JSON.stringify({ id, method, params, ...(sessie ? { sessionId: sessie } : {}) })}\0`);
    }) as Promise<T>;
  }
  bij(method: string, f: Luister) { const s = this.horen.get(method) ?? new Set(); s.add(f); this.horen.set(method, s); return () => void s.delete(f); }
  sluit() { if (this.dood) return; this.dood = true; for (const w of this.wacht.values()) { clearTimeout(w.t); w.mis(new Error("de browser is gestopt")); } this.wacht.clear(); }
}
