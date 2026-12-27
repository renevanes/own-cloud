#!/usr/bin/env node
// Nagebootste AI-motor: hetzelfde protocol als motor/llm.cpp, zonder model. Hij antwoordt met wat er onder "Gegevens" stond;
// staat er "traag" in de vraag, dan komt er elke 50 ms een woord bij tot hij gestopt wordt.
import readline from "node:readline";
const zeg = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let stop = false;
zeg({ ready: true, ctx: 4096 });
readline.createInterface({ input: process.stdin }).on("line", async (l) => {
  const j = JSON.parse(l);
  if (j.op === "cancel") { stop = true; return; }
  const tekst = j.messages.at(-1).content, vraag = tekst.split("Vraag: ").at(-1);
  stop = false;
  // Samenvatten: geeft terug hoe lang de tekst was, het eerste en het laatste woord, zodat een test ziet wat er gelezen is.
  if (tekst.startsWith("Tekst:\n")) { const w = tekst.slice(7, tekst.lastIndexOf("\n\n")).trim().split(/\s+/); zeg({ t: `Kort: ${w[0]} tot ${w.at(-1)}` }); return zeg({ done: true, n: 5, ms: 10, cancelled: false }); }
  if (vraag.includes("crash")) process.exit(3);
  if (vraag.includes("traag")) { for (let i = 0; i < 400 && !stop; i++) { zeg({ t: "woord " }); await new Promise((r) => setTimeout(r, 50)); } return zeg({ done: true, n: 1, ms: 1, cancelled: stop }); }
  // Klaarzetten (src/assistent/klaartekst.ts): een overzicht in eigen woorden, en een antwoord met een aanhef, groet en tijd die er niet horen.
  const klaar = /Schrijf het overzicht|Write the overview/.test(tekst) ? `Rustig dagje. ${tekst.split("\n").filter((r) => r.startsWith("- ")).map((r) => r.slice(2)).join(" ")}${tekst.includes("verzin") ? " Om 03:33 komt de koning." : ""}`
    : /Schrijf nu het antwoord|Now write the reply/.test(tekst) ? `Hoi jij,\n\n${/antwoorden: "?(.*?)"?$|wants to reply: "?(.*?)"?$/m.exec(tekst)?.slice(1).find(Boolean)}${tekst.includes("taart") ? " Ik neem om 14:15 taart mee." : ""}\n\nGroetjes,\nHet model` : "";
  if (klaar) { for (const d of klaar.match(/[^]{1,12}/g)) zeg({ t: d }); return zeg({ done: true, n: 5, ms: 10, cancelled: false }); }
  const regels = tekst.split("\n").filter((r) => r.startsWith("- ")).slice(0, 3);
  for (const d of (regels.length ? `Dit vond ik:\n${regels.join("\n")}` : "Dat kan ik niet vinden.").match(/.{1,12}/gs)) zeg({ t: d });
  zeg({ done: true, n: 5, ms: 10, cancelled: false });
}).on("close", () => process.exit(0));
