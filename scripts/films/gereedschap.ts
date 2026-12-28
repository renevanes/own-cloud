/**
 * Wat er nodig is om een filmpje te maken en niet in de repository hoort: ffmpeg en de stem. Beide komen in een vaste versie uit npm, en blijven in
 * ~/.cache/eigen-cloud-films staan (samen zo'n 400 MB). De stem is Supertonic 3 (licentie BigScience Open RAIL-M: gebruiken mag, als er maar bij staat
 * dat het een computerstem is; dat staat onderaan elke pagina van de site). Alles draait op deze computer; er gaat geen tekst naar buiten.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const MAP = process.env.EIGEN_FILMS_MAP || path.join(os.homedir(), ".cache/eigen-cloud-films"), MODULES = path.join(MAP, "node_modules"), MODEL = path.join(MAP, "stem"), STEM = "@3sln/donki-lle-voice-multi";
const PAKKETTEN = ["sherpa-onnx-node@2.0.4", "sherpa-onnx-linux-x64@2.0.4", "@ffmpeg-installer/linux-x64@4.1.0", `${STEM}@0.1.1`, `${STEM}-2@0.1.1`, `${STEM}-3@0.1.1`];

/** Haalt op wat er nog niet is. `ffmpeg` is het pad van het programma. */
export function gereedschap(): { ffmpeg: string } {
  if (process.platform !== "linux" || process.arch !== "x64") throw new Error("Filmpjes maken kan alleen op Linux met een gewone 64-bits processor (zie PAKKETTEN in scripts/films/gereedschap.ts).");
  const ffmpeg = path.join(MODULES, "@ffmpeg-installer/linux-x64/ffmpeg"), klaar = path.join(MODEL, "klaar");
  if (!fs.existsSync(ffmpeg) || !fs.existsSync(path.join(MODULES, `${STEM}-3`))) {
    console.log("ffmpeg en de stem ophalen…"); fs.mkdirSync(MAP, { recursive: true });
    execFileSync("npm", ["install", "--prefix", MAP, "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock", "--no-save", ...PAKKETTEN], { stdio: ["ignore", "ignore", "inherit"] });
  }
  fs.chmodSync(ffmpeg, 0o755);
  if (!fs.existsSync(klaar)) uitpakken(klaar);
  return { ffmpeg };
}

/** De stem zit in stukken in de pakketten: `voice.js` zegt welke stukken samen één bestand zijn, en hoe groot dat hoort te zijn. */
function uitpakken(klaar: string) {
  const lijst = fs.readFileSync(path.join(MODULES, STEM, "voice.js"), "utf8"); fs.mkdirSync(MODEL, { recursive: true });
  for (const [, naam, maat, delen] of lijst.matchAll(/"([\w.]+)": \{\s*"size": (\d+),\s*"parts": \[([^\]]*)\]/g)) {
    const inhoud = Buffer.concat([...delen.matchAll(/"(@3sln\/[\w-]+)@[\d.]+\/(c\/\d+\.js)"/g)].map(([, pakket, stuk]) => Buffer.from(fs.readFileSync(path.join(MODULES, pakket, stuk), "utf8").split('"')[1], "base64")));
    if (inhoud.length !== Number(maat)) throw new Error(`De stem is niet compleet: ${naam}`);
    fs.writeFileSync(path.join(MODEL, naam), inhoud);
  }
  fs.writeFileSync(klaar, "");
}

export interface Stem { hz: number; zeg: (tekst: string, taal: string) => Float32Array }
/** De stem uit de filmpjes: "Vrouw 1", door Rene gekozen. Praat Nederlands en Engels. */
export function stem(): Stem {
  const pad = (naam: string) => path.join(MODEL, naam), { OfflineTts } = createRequire(path.join(MODULES, "x.js"))("sherpa-onnx-node");
  const tts = new OfflineTts({ maxNumSentences: 1, model: { numThreads: 2, provider: "cpu", supertonic: {
    durationPredictor: pad("duration_predictor.onnx"), textEncoder: pad("text_encoder.onnx"), vectorEstimator: pad("vector_estimator.onnx"), vocoder: pad("vocoder.onnx"),
    ttsJson: pad("tts.json"), unicodeIndexer: pad("unicode_indexer.bin"), voiceStyle: pad("voice.bin"),
  } } });
  return { hz: tts.sampleRate, zeg: (tekst, taal) => netjes(tts.generate({ text: tekst, sid: 1, speed: 0.94, enableExternalBuffer: false, generationConfig: { sid: 1, speed: 0.94, numSteps: 16, extra: { lang: taal } } }).samples, tts.sampleRate) };
}

/** Stilte aan begin en eind eraf, overal even hard, en zonder tik aan het begin of eind. */
function netjes(x: Float32Array, hz: number): Float32Array {
  const hoorbaar = (v: number) => Math.abs(v) > 0.01, van = Math.max(0, x.findIndex(hoorbaar) - Math.round(0.03 * hz)), tot = Math.min(x.length, x.findLastIndex(hoorbaar) + Math.round(0.12 * hz)), y = Float32Array.from(x.subarray(van, tot));
  let som = 0, n = 0; for (const v of y) if (hoorbaar(v)) { som += v * v; n++; }
  const hard = 0.09 / Math.sqrt(som / Math.max(1, n)), rand = Math.round(0.01 * hz);
  return y.map((v, i) => v * hard * Math.min(1, i / rand, (y.length - 1 - i) / rand));
}
