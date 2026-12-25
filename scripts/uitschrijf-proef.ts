/** Schrijft het proefgesprek uit zoals de server dat doet, en telt fouten, tijd en geheugen: tsx scripts/uitschrijf-proef.ts <model> <hoogste deel fouten>. */
import fs from "node:fs";
process.env.DATA_DIR ??= "/tmp/uitschrijf-proef";
const { schrijfUit } = await import("../src/persoonlijk/uitschrijven/luisteraar.js");

const [model, grens] = process.argv.slice(2), wav = "/tmp/gesprek.wav"; fs.copyFileSync("proef/gesprek.wav", wav);
const duur = ((fs.statSync(wav).size - 44) / 32_000) * 1000, begin = Date.now();
const zinnen = await schrijfUit({ wav, model: `proef/${model}.bin`, taal: "nl", duur, voortgang: () => {} }), ms = Date.now() - begin;
const woorden = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean);
const goed = woorden((JSON.parse(fs.readFileSync("proef/zinnen.json", "utf8")) as string[]).join(" ")), kreeg = woorden(zinnen.map((z) => z[1]).join(" "));
let rij = kreeg.map((_, i) => i + 1); rij.unshift(0);
for (let i = 1; i <= goed.length; i++) { const oud = rij; rij = [i]; for (let j = 1; j <= kreeg.length; j++) rij[j] = Math.min(oud[j] + 1, rij[j - 1] + 1, oud[j - 1] + (goed[i - 1] === kreeg[j - 1] ? 0 : 1)); }
const fouten = rij.at(-1)! / goed.length, piek = (() => { try { return Math.round(Number(fs.readFileSync("/sys/fs/cgroup/memory.peak", "utf8")) / 1024 ** 2); } catch { return null; } })();
for (const [van, t] of zinnen) console.log(`${(van / 1000).toFixed(1).padStart(6)}  ${t}`);
console.log(`\n${model}: ${(duur / 1000).toFixed(0)} s geluid in ${(ms / 1000).toFixed(0)} s, ${(fouten * 100).toFixed(0)}% van de woorden fout, geheugen hooguit ${piek} MB (met modelbestand en node)`);
if (fouten > Number(grens)) process.exit(1);
