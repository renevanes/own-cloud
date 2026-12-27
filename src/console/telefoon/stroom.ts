/** Het kleine deel van node:stream dat de console nodig heeft: iets wat je in een lus uitleest, en een bewerking op iets wat al helemaal in het geheugen staat. */
import { Buffer } from "buffer";

type Klaar = (fout?: Error | null) => void;
type Luister = (x: any) => void;

export class Readable { static from<T>(x: AsyncIterable<T>) { return x; } }

/** Stukken gaan er één voor één door; bij `end` de rest. Remt niet af, dus niet voor bestanden die niet in het geheugen passen. */
export class Transform {
  private rij: Promise<void> = Promise.resolve();
  private kapot = false;
  private wie: Record<string, Luister[]> = {};
  /** Wat er al uitkwam voordat iemand luisterde. */
  private vroeg: Buffer[] = [];
  _transform(_d: Buffer, _e: string, klaar: Klaar) { klaar(); }
  _flush(klaar: Klaar) { klaar(); }
  on(wat: string, f: Luister) { (this.wie[wat] ??= []).push(f); if (wat === "data") for (const d of this.vroeg.splice(0)) f(d); return this; }
  once(wat: string, f: Luister) { return this.on(wat, f); }
  private meld(wat: string, x?: unknown) { for (const f of this.wie[wat] ?? []) f(x); }
  push(d: Buffer) { if (this.wie.data) this.meld("data", d); else this.vroeg.push(d); return true; }
  destroy(fout?: Error) { if (!this.kapot) { this.kapot = true; if (fout) this.meld("error", fout); } return this; }
  private stap(doe: (klaar: Klaar) => void, na?: Klaar) {
    this.rij = this.rij.then(() => new Promise<void>((verder) => {
      const klaar: Klaar = (fout) => { if (fout) this.destroy(fout); na?.(fout); verder(); };
      if (this.kapot) return verder();
      try { doe(klaar); } catch (e) { klaar(e as Error); }
    }));
  }
  write(d: Uint8Array, na?: Klaar) { this.stap((klaar) => this._transform(Buffer.from(d), "buffer", klaar), na); return true; }
  end(d?: Uint8Array) {
    if (d) this.write(d);
    this.stap((klaar) => this._flush(klaar), (fout) => { if (!fout) this.meld("end"); });
    return this;
  }
}
export const pipeline = () => { throw new Error("Een stroom kan niet op de telefoon"); };
export default { Readable, Transform, pipeline };
