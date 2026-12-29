/**
 * Voorbeelden voor de telefoon die meestemt: reeksen berichten met het antwoord van de regels in test/helpers/telefoonstem.ts, waar de proeven met
 * nagebootste clouds mee draaien. Scheidsrechter.java moet precies hetzelfde zeggen en bewaren (ScheidsTest).
 * Gebruik: npx tsx scripts/android-scheids.ts <uitvoerbestand>
 */
import fs from "node:fs";
import { Telefoonstem } from "../test/helpers/telefoonstem.js";

let z = 20261229; const kans = () => ((z = (z * 48271) % 2147483647) / 2147483647), kies = <X>(l: X[]) => l[Math.floor(kans() * l.length)];
const reeksen = Array.from({ length: 200 }, () => {
  let klok = Math.floor(kans() * 1e6), term = 1; const begin = klok; let stem = new Telefoonstem("t", () => klok, 6000, () => {});
  const stappen = Array.from({ length: 60 }, () => {
    klok += kans() < 0.3 ? Math.floor(kans() * 20_000) : Math.floor(kans() * 900);
    if (kans() < 0.05) { stem = new Telefoonstem("t", () => klok, 6000, () => {}, structuredClone(stem.b)); return { klok, herstart: true, stand: structuredClone(stem.b) }; }
    if (kans() < 0.3) term += kans() < 0.2 ? 3 : 1;
    const t = Math.max(0, term - (kans() < 0.2 ? 1 : 0)), groep = kies([["a"], ["a", "b", "t"], ["a", "b", "t"], ["a", "b"], ["b"]]), wie = kies(["a", "b", "x"]);
    const m = kans() < 0.4 ? { type: "append", term: t, leaderId: wie, durableSeq: Math.floor(kans() * 50), members: ["a", "b", "t"].map((id) => ({ id, voter: groep.includes(id) })) }
      : { type: "vote", term: t, candidateId: wie, lastSeq: Math.floor(kans() * 90), ...(kans() < 0.4 ? { peil: true } : {}) };
    return { klok, m, uit: stem.antwoord(m), stand: structuredClone(stem.b) };
  });
  return { begin, stappen };
});
const ja = reeksen.flatMap((r) => r.stappen).filter((s) => "uit" in s && s.uit?.granted && !(s.m as { peil?: boolean }).peil).length;
if (ja < 100) throw new Error(`te weinig echte stemmen in de voorbeelden (${ja})`);
fs.writeFileSync(process.argv[2], JSON.stringify(reeksen)); console.log(`${reeksen.length} reeksen, ${ja} keer gestemd`);
