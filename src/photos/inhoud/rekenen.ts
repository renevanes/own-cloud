/**
 * Het rekenwerk van foto's zoeken op inhoud: van een foto of een zoekzin 768 getallen maken die op elkaar lijken als de foto
 * laat zien wat de zin zegt. SigLIP 2 van Google (Apache-2.0), dat ook Nederlands kent. Draait in een eigen proces (kind.ts).
 */
import sharp from "sharp";
import { Woordstukjes } from "./woordstukjes.js";

const MAAT = 256;
type Ort = typeof import("onnxruntime-node");
type Sessie = import("onnxruntime-node").InferenceSession;

export interface Bestanden { beeld: string; tekst: string; woorden: string }
export class Rekenaar {
  private ort?: Ort; private beeld?: Sessie; private tekst?: Sessie; private woorden?: Woordstukjes;
  constructor(private readonly bestanden: Bestanden, private readonly maat = MAAT) {}

  private async open(bestand: string): Promise<Sessie> {
    if (!this.ort) { const m = await import("onnxruntime-node"); this.ort = ((m as { default?: Ort }).default ?? m) as Ort; }
    // Zuinig met geheugen: geen voorraad aanhouden en de gewichten niet nog een keer omzetten.
    return this.ort.InferenceSession.create(bestand, {
      logSeverityLevel: 3, intraOpNumThreads: 1, interOpNumThreads: 1, executionProviders: ["cpu"], enableCpuMemArena: false, enableMemPattern: false,
      extra: { session: { disable_prepacking: "1", use_device_allocator_for_initializers: "1" } },
    });
  }

  /** Eén van de twee tegelijk in het geheugen: samen passen ze niet op de kleinste server. */
  private async neem(wat: "beeld" | "tekst"): Promise<Sessie> {
    const ander = wat === "beeld" ? "tekst" : "beeld", weg = this[ander];
    if (weg) { this[ander] = undefined; await weg.release(); }
    return (this[wat] ??= await this.open(this.bestanden[wat]));
  }

  private async draai(sessie: Sessie, invoer: InstanceType<Ort["Tensor"]>): Promise<Float32Array> {
    const uit = await sessie.run({ [sessie.inputNames[0]]: invoer });
    const v = Float32Array.from((uit.pooler_output ?? uit[sessie.outputNames.at(-1)!]).data as Float32Array);
    let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
    return v.map((x) => x / n);
  }

  async foto(bestand: string): Promise<Float32Array> {
    const { data } = await sharp(bestand, { failOn: "none", limitInputPixels: 100_000_000, sequentialRead: true }).rotate()
      .resize(this.maat, this.maat, { fit: "fill", kernel: "linear" }).flatten({ background: "#ffffff" }).toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    const vlak = this.maat * this.maat, invoer = new Float32Array(3 * vlak);
    for (let i = 0; i < vlak; i++) for (let k = 0; k < 3; k++) invoer[k * vlak + i] = data[i * 3 + k] / 127.5 - 1;
    const s = await this.neem("beeld");
    return this.draai(s, new this.ort!.Tensor("float32", invoer, [1, 3, this.maat, this.maat]));
  }

  async zin(zin: string): Promise<Float32Array> {
    this.woorden ??= new Woordstukjes(this.bestanden.woorden);
    const s = await this.neem("tekst"), ids = this.woorden.voorModel(zin);
    return this.draai(s, new this.ort!.Tensor("int64", ids, [1, ids.length]));
  }
}
