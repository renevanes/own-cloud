import { spawn } from "node:child_process";
import readline from "node:readline";
import { proeven, keuze, LEEST } from "./proef-webtaken.mjs";
const [motor, model, kernen = "1", ...extra] = process.argv.slice(2);
const p = spawn(motor, ["-m", model, "-c", "4096", "-t", kernen, "--nothink", ...extra], { stdio: ["pipe", "pipe", "ignore"] });
let tekst = "", klaar; readline.createInterface({ input: p.stdout }).on("line", (l) => { const j = JSON.parse(l); if (j.t) tekst += j.t; else klaar?.(j); });
const wacht = () => new Promise((r) => { klaar = r; }); await wacht();
const vraag = async (messages) => { tekst = ""; const t = Date.now(); p.stdin.write(JSON.stringify({ op: "chat", messages, max: 6, temp: 0 }) + "\n"); const d = await wacht(); if (d.error) throw new Error(d.error); return Date.now() - t; };
for (const [naam, van] of [["op volgorde van de regels", (x) => x.rij], ["op volgorde van de pagina", (x) => x.lijst]]) {
  let goed = 0, geen = 0, geenN = 0, ms = 0, met = 0, samen = 0; console.log(`\n=== ${naam}`);
  for (const x of proeven) { const l = van(x); ms += await vraag(x.vraag(l)); const i = keuze(tekst, l.length), koos = l[i]?.tekst ?? ""; if (x.goed) { met++; if (koos === x.goed) goed++; if (koos === x.goed || x.rij[0].tekst === x.goed) samen++; } else { geenN++; if (!koos) geen++; } console.log(koos === x.goed ? "goed" : "MIS ", `${x.oud} => ${x.goed || "geen"} | koos: ${koos || "geen"} [${tekst.trim()}]`); }
  console.log(`UITSLAG ${naam}: goed ${goed} van ${met}, geen herkend ${geen} van ${geenN}, AI of regels ${samen}, ${(ms / proeven.length / 1000).toFixed(1)} s per vraag`);
}
p.stdin.end();
