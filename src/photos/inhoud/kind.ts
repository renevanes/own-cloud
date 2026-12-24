/** Het eigen proces voor het zoekmodel: raakt het geheugen op, dan stopt dit en niet je cloud. Zie proces.ts. */
import { Rekenaar, type Bestanden } from "./rekenen.js";

const rekenaar = new Rekenaar(JSON.parse(process.argv[2]) as Bestanden);
let rij: Promise<unknown> = Promise.resolve();
process.on("message", (m: { nr: number; foto?: string; zin?: string }) => {
  rij = rij.then(async () => {
    try {
      const v = m.foto !== undefined ? await rekenaar.foto(m.foto) : await rekenaar.zin(m.zin ?? "");
      process.send!({ nr: m.nr, v: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") });
    } catch (e) { process.send!({ nr: m.nr, fout: (e as Error).message }); }
  });
});
process.on("disconnect", () => process.exit(0));
