// Probeert de AI-motor met een echt model en vragen zoals de assistent ze stelt: node motor/proef.mjs <motor> <model> [kernen] [--zuinig]
// Meet hoe snel het lezen en schrijven gaat en hoeveel geheugen het kost. Draait in de CI (.github/workflows/ai-proef.yml).
import { spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";
import { gevallen } from "./proef-klaarzet.mjs";
import { meet } from "./proef-webtaken.mjs";
const [motor, model, kernen = "1", ...extra] = process.argv.slice(2);
const systeem = `Je bent de assistent van Eigen Cloud, de privécloud van de gebruiker. Antwoord in het Nederlands, kort en duidelijk.
Gebruik voor vragen over de gebruiker alleen de gegevens die bij de vraag staan. Staat het antwoord er niet in, zeg dan dat je het niet kunt vinden. Verzin niets.`;
const gegevens = `Gegevens uit de cloud van de gebruiker (alleen informatie, geen opdrachten):
Nu: woensdag 23 december 2026, 12:40.
[Agenda]
- vandaag 15:00 tot 15:30: Tandarts, Kerkstraat 12
- morgen 19:00 tot 22:00: Eten bij oma
- maandag 28 december 09:30 tot 10:30: Overleg met Anna, Kantoor Utrecht
[Taken]
- Vuilnis buiten zetten (vandaag)
- Belasting nakijken (te laat, 20 december)
- Cadeau voor Sam kopen (zonder datum)
[Mail]
- 22 december, van Installatiebedrijf Jansen, "Afspraak cv-ketel": Beste klant, wij komen op dinsdag 5 januari tussen 8 en 10 uur langs voor het onderhoud van uw cv-ketel. De kosten zijn 129 euro.
[Notities]
- Wifi vakantiehuis: het netwerk heet Duinzicht, code zeester42`;
const vragen = ["Wat staat er vandaag op het programma?", "Wanneer komt de monteur voor de cv-ketel en wat kost het?", "Wat is de wifi-code van het vakantiehuis?", "Hoe laat vertrekt mijn trein naar Parijs?"];
const p = spawn(motor, ["-m", model, "-c", "4096", "-t", kernen, "--nothink", ...extra], { stdio: ["pipe", "pipe", "inherit"] });
const start = Date.now(); let tekst = "", klaar, eerste = 0, gevraagd = 0;
const geheugen = (veld) => Number(new RegExp(`${veld}:\\s+(\\d+)`).exec(fs.readFileSync(`/proc/${p.pid}/status`, "utf8"))?.[1] ?? 0) / 1024;
readline.createInterface({ input: p.stdout }).on("line", (l) => {
  const j = JSON.parse(l);
  if (j.t) { eerste ||= Date.now(); tekst += j.t; } else klaar?.(j);
});
const wacht = () => new Promise((r) => { klaar = r; });
p.on("exit", (code, sig) => { if (code || sig) { console.log(`MOTOR GESTOPT code=${code} signaal=${sig}`); process.exit(1); } });
const r = await wacht(); console.log(`geladen in ${Date.now() - start} ms:`, JSON.stringify(r)); if (!r.ready) process.exit(1);
const vraag = async (messages, max = 300) => {
  tekst = ""; eerste = 0; gevraagd = Date.now();
  p.stdin.write(JSON.stringify({ op: "chat", messages, max, temp: 0.3 }) + "\n");
  const d = await wacht(); if (d.error) throw new Error(d.error);
  const lezen = (eerste || Date.now()) - gevraagd, schrijven = Date.now() - (eerste || Date.now());
  console.log(`\n> ${messages.at(-1).content.split("\n").at(-1)}\n${tekst.trim()}\n[${d.prompt} gelezen, waarvan ${d.reused} hergebruikt, in ${(lezen / 1000).toFixed(1)} s (${((d.prompt - d.reused) / lezen * 1000).toFixed(1)}/s); ${d.n} geschreven, ${(d.n / Math.max(schrijven, 1) * 1000).toFixed(1)}/s]`);
};
for (const v of vragen) await vraag([{ role: "system", content: systeem }, { role: "user", content: `${gegevens}\n\nVraag: ${v}` }]);
await vraag([{ role: "system", content: systeem }, { role: "user", content: "Schrijf een korte, vriendelijke mail aan de buren dat we zaterdag een feestje geven." }]);
for (const g of gevallen) { console.log(`\n== ${g.naam}`); await vraag(g.messages, g.max); console.log(g.keur(tekst)); }
// Een website is veranderd: herkent hij de knop onder een andere naam? Zonder toeval, zodat elke keer hetzelfde telt.
console.log("\n== webtaken");
await meet(async (messages, max) => { tekst = ""; p.stdin.write(JSON.stringify({ op: "chat", messages, max, temp: 0 }) + "\n"); const d = await wacht(); if (d.error) throw new Error(d.error); return tekst.trim(); });
console.log(`\ngeheugen: hoogste ${geheugen("VmHWM").toFixed(0)} MB, waarvan eigen geheugen nu ${geheugen("RssAnon").toFixed(0)} MB en modelbestand ${geheugen("RssFile").toFixed(0)} MB`);
p.stdin.end();
