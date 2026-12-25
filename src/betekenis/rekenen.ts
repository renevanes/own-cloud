/**
 * Van een stuk tekst of een zoekvraag 384 getallen maken die op elkaar lijken als ze over hetzelfde gaan. Multilingual E5 small van
 * Microsoft (MIT), dat ook Nederlands kent. Draait in een eigen proces (kind.ts).
 */
import { Stukjes } from "./stukjes.js";

type Ort = typeof import("onnxruntime-node");
export interface Bestanden { tekst: string; woorden: string }
export class Rekenaar {
  private ort?: Ort; private sessie?: import("onnxruntime-node").InferenceSession; private stukjes?: Stukjes;
  constructor(private readonly bestanden: Bestanden) {}

  /** Het model leerde het verschil tussen een vraag en een stuk tekst aan het eerste woord. */
  async reken(soort: "vraag" | "stuk", tekst: string): Promise<Float32Array> {
    if (!this.ort) { const m = await import("onnxruntime-node"); this.ort = ((m as { default?: Ort }).default ?? m) as Ort; }
    this.stukjes ??= new Stukjes(this.bestanden.woorden);
    this.sessie ??= await this.ort.InferenceSession.create(this.bestanden.tekst, {
      logSeverityLevel: 3, intraOpNumThreads: 1, interOpNumThreads: 1, executionProviders: ["cpu"], enableCpuMemArena: false, enableMemPattern: false,
      extra: { session: { disable_prepacking: "1", use_device_allocator_for_initializers: "1" } },
    });
    const ids = this.stukjes.voorModel(`${soort === "vraag" ? "query" : "passage"}: ${tekst}`), maat = [1, ids.length], T = this.ort.Tensor;
    const alles = { input_ids: ids, attention_mask: new BigInt64Array(ids.length).fill(1n), token_type_ids: new BigInt64Array(ids.length) };
    const uit = await this.sessie.run(Object.fromEntries(this.sessie.inputNames.map((n) => [n, new T("int64", alles[n as keyof typeof alles], maat)])));
    const h = uit[this.sessie.outputNames[0]], d = h.data as Float32Array, breed = h.dims.at(-1)!, v = new Float32Array(breed);
    for (let i = 0; i < d.length; i++) v[i % breed] += d[i];
    let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
    return v.map((x) => x / n);
  }
}
