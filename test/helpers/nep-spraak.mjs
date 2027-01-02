#!/usr/bin/env node
// Nagebootst spraakprogramma: leest net als whisper.cpp een wav van stdin en geeft tekst op stdout. Een harde toon geeft een vraag, stilte
// geeft wat een echt model bij stilte verzint. Net als het echte zwijgt hij zonder -otxt. Staat er een bestand in EIGEN_SPRAAK_LOG, dan schrijft hij daar waarmee hij gestart is.
// Met -oj schrijft hij dezelfde tekst als JSON naast het wav-bestand, zoals whisper bij het uitschrijven van een gesprek.
import fs from "node:fs";
const a = process.argv.slice(2), van = (n) => a[a.indexOf(n) + 1];
const wav = a.includes("-oj") ? fs.readFileSync(van("-f")) : fs.readFileSync(0);
if ((!a.includes("-oj") && (van("-f") !== "-" || !a.includes("-otxt"))) || wav.toString("latin1", 0, 4) !== "RIFF" || wav.readUInt32LE(24) !== 16_000 || wav.readUInt32LE(40) !== wav.length - 44 || van("-m").includes("stuk")) process.exit(3);
if (process.env.EIGEN_SPRAAK_LOG) fs.writeFileSync(process.env.EIGEN_SPRAAK_LOG, JSON.stringify({ taal: van("-l"), venster: a.includes("-ac") ? Number(van("-ac")) : 0, bytes: wav.length - 44 }));
let piek = 0; for (let i = 44; i < wav.length - 1; i += 2) piek = Math.max(piek, Math.abs(wav.readInt16LE(i)));
const tekst = piek > 2000 ? " Wat is de code van de wifi\n in het vakantiehuis?\n" : " [Muziek]\n Ondertitels ingediend door de Amara.org gemeenschap\n";
if (a.includes("-oj")) fs.writeFileSync(`${van("-of")}.json`, JSON.stringify({ transcription: tekst.trim().split("\n").map((t, i) => ({ offsets: { from: i * 1500 }, text: t })) }));
else process.stdout.write(tekst);
