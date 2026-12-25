/** Schrijft het proefgesprek uit zoals de server dat doet, en telt fouten, tijd en geheugen: tsx scripts/uitschrijf-proef.ts <model> <hoogste deel fouten>. */
import fs from "node:fs";
process.env.DATA_DIR ??= "/tmp/uitschrijf-proef";
const { schrijfUit, verstaVraag, venster } = await import("../src/persoonlijk/uitschrijven/luisteraar.js");

const [model, grens] = process.argv.slice(2), wav = "/tmp/gesprek.wav"; fs.copyFileSync("proef/gesprek.wav", wav);
const duur = ((fs.statSync(wav).size - 44) / 32_000) * 1000, begin = Date.now();
const zinnen = await schrijfUit({ wav, model: `proef/${model}.bin`, taal: "nl", duur, voortgang: () => {} }), ms = Date.now() - begin;
const woorden = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean);
/** Welk deel van de woorden anders is dan bedoeld. */
function mis(bedoeld: string, gehoord: string) {
  const goed = woorden(bedoeld), kreeg = woorden(gehoord); let rij = kreeg.map((_, i) => i + 1); rij.unshift(0);
  for (let i = 1; i <= goed.length; i++) { const oud = rij; rij = [i]; for (let j = 1; j <= kreeg.length; j++) rij[j] = Math.min(oud[j] + 1, rij[j - 1] + 1, oud[j - 1] + (goed[i - 1] === kreeg[j - 1] ? 0 : 1)); }
  return { fout: rij.at(-1)!, van: goed.length };
}
const f = mis((JSON.parse(fs.readFileSync("proef/zinnen.json", "utf8")) as string[]).join(" "), zinnen.map((z) => z[1]).join(" "));
const fouten = f.fout / f.van, piek = (() => { try { return Math.round(Number(fs.readFileSync("/sys/fs/cgroup/memory.peak", "utf8")) / 1024 ** 2); } catch { return null; } })();
for (const [van, t] of zinnen) console.log(`${(van / 1000).toFixed(1).padStart(6)}  ${t}`);
console.log(`\n${model}: ${(duur / 1000).toFixed(0)} s geluid in ${(ms / 1000).toFixed(0)} s, ${(fouten * 100).toFixed(0)}% van de woorden fout, geheugen hooguit ${piek} MB (met modelbestand en node)`);

// Vragen aan de assistent: met het kleinere venster van verstaVraag hoort hij net zo goed te verstaan als met het hele venster, maar sneller.
const vragen = JSON.parse(fs.readFileSync("proef/vragen.json", "utf8")) as string[], telling = { krap: { fout: 0, van: 0, ms: 0 }, heel: { fout: 0, van: 0, ms: 0 } };
for (const [i, vraag] of vragen.entries()) {
  const heleWav = fs.readFileSync(`proef/vraag${i}.wav`), pcm = heleWav.subarray(heleWav.indexOf("data") + 8);
  for (const soort of ["krap", "heel"] as const) {
    const start = Date.now(), tekst = await verstaVraag({ pcm, model: `proef/${model}.bin`, taal: "nl", ...(soort === "heel" ? { venster: 0 } : {}) }), t = telling[soort], m = mis(vraag, tekst);
    t.ms += Date.now() - start; t.fout += m.fout; t.van += m.van;
    console.log(`${soort} ${String(Date.now() - start).padStart(6)} ms  ${tekst}`);
  }
}
for (const [soort, t] of Object.entries(telling)) console.log(`${model}, vragen, ${soort} venster: ${(t.fout / t.van * 100).toFixed(0)}% van de woorden fout, ${(t.ms / vragen.length / 1000).toFixed(1)} s per vraag`);
const slechter = (telling.krap.fout - telling.heel.fout) / telling.heel.van > 0.08;
if (slechter) console.log(`Het kleinere venster (venster(3) = ${venster(3)}) verstaat vragen duidelijk slechter`);
const doof = telling.krap.fout / telling.krap.van > 0.4;
if (doof) console.log("Vragen worden niet verstaan");
if (fouten > Number(grens) || slechter || doof) process.exit(1);
