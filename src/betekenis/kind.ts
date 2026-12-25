/** Het eigen proces voor het zoekmodel: raakt het geheugen op, dan stopt dit en niet je cloud. Zie src/zoekmodel/proces.ts. */
import { Rekenaar, type Bestanden } from "./rekenen.js";

const rekenaar = new Rekenaar(JSON.parse(process.argv[2]) as Bestanden);
let rij: Promise<unknown> = Promise.resolve();
process.on("message", (m: { nr: number; soort: "vraag" | "stuk"; tekst: string }) => {
  rij = rij.then(async () => {
    try { const v = await rekenaar.reken(m.soort, m.tekst); process.send!({ nr: m.nr, v: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") }); }
    catch (e) { process.send!({ nr: m.nr, fout: (e as Error).message }); }
  });
});
process.on("disconnect", () => process.exit(0));
