/**
 * Draait in het gebouwde server-image: werkt alles wat de cloud van de basis (Debian en Node) nodig heeft? De Node-tests draaien op
 * Ubuntu en zien niet dat er in het image een hulpprogramma of een stukje daarvan ontbreekt.
 *   docker run --rm -v "$PWD/test/fixtures:/proef:ro" -v "$PWD/scripts/serverbeeld.mjs:/app/proef.mjs:ro" <image> node proef.mjs
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import "onnxruntime-node";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proef-")), draai = (wat, ...a) => execFileSync(wat, a, { encoding: "utf8", timeout: 60_000 });
let fout = 0;
async function proef(naam, werk) {
  try { console.log(`goed   ${naam}: ${await werk()}`); } catch (e) { fout++; console.log(`FOUT   ${naam}: ${String(e.stderr || e.message).trim().slice(0, 600)}`); }
}
const moet = (klopt, wat) => { if (!klopt) throw new Error(wat); return wat; };

await proef("basis", () => `Node ${process.version}, ${fs.readFileSync("/etc/os-release", "utf8").match(/PRETTY_NAME="(.*)"/)[1]}`);
await proef("database", () => new Database(path.join(tmp, "x.db")).prepare("SELECT sqlite_version()").pluck().get());
await proef("HEIC-foto", async () => { const uit = path.join(tmp, "foto.jpg"); draai("heif-convert", "-q", "95", "/proef/foto.heic", uit); const m = await sharp(uit).metadata(); return moet(m.width > 0 && m.format === "jpeg", `${m.width} × ${m.height}`); });
await proef("foto verkleinen", async () => (await sharp("/proef/astronaut.jpg").resize(64).webp().toBuffer()).length + " bytes");
await proef("video", async () => {
  const film = path.join(tmp, "film.mp4"), beeld = path.join(tmp, "beeld.jpg");
  draai("ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=1:size=320x240:rate=10", "-pix_fmt", "yuv420p", film);
  draai("ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-i", film, "-frames:v", "1", beeld); return moet((await sharp(beeld).metadata()).width === 320, "beeld uit een video");
});
await proef("tekst in een foto", () => moet(/[a-z]{4}/i.test(draai("tesseract", "/proef/ocr.png", "stdout", "-l", "eng+nld")), "gelezen in Nederlands en Engels"));
await proef("tekst in een pdf", () => { const v = spawnVersie("pdftotext", "-v"); return moet(/poppler|version/i.test(v), v.split("\n")[0]); });
const MOTOR = { x64: "motor/linux-x64/llm", arm64: "motor/jni/arm64-v8a/libllm.so" }[process.arch];
await proef("taalmodel", () => moet(fs.existsSync(MOTOR) && !/not found|cannot open/i.test(spawnVersie(MOTOR, "--help")), "programma start"));
await proef("spraak naar tekst", () => moet(/usage/i.test(spawnVersie(`spraak/whisper-${process.arch}`, "--help")), "programma start"));
// Een Raspberry Pi 5 deelt zijn geheugen in blokken van 16 kB in plaats van 4. Een programma dat daar niet op gebouwd is, start er niet.
if (process.arch === "arm64") await proef("grote geheugenblokken", () => { const { aantal, klein } = blokken(["/app/node_modules", "/app/motor/jni", "/app/spraak", "/usr/local/bin", "/usr/bin", "/usr/lib"]); return moet(aantal > 50 && !klein.length, klein.length ? `te klein: ${klein.slice(0, 5).join(", ")}` : `${aantal} programma's en bibliotheken in orde`); });
await proef("de cloud start", async () => {
  const p = spawn("node", ["dist/main.js"], { env: { ...process.env, DATA_DIR: path.join(tmp, "data"), SESSION_SECRET: "geheim-alleen-voor-deze-proef-van-het-image", MAIL_DOMAINS: "proef.test" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; p.stdout.on("data", (d) => (log += d)); p.stderr.on("data", (d) => (log += d));
  try {
    for (let i = 0; i < 60 && p.exitCode === null; i++) { await new Promise((r) => setTimeout(r, 500)); if (await fetch("http://127.0.0.1:3000/healthz").then((r) => r.ok, () => false)) return "antwoordt"; }
    throw new Error(`geen antwoord\n${log.slice(-500)}`);
  } finally { p.kill("SIGKILL"); }
});
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fout ? `${fout} mislukt` : "alles werkt");
process.exit(fout ? 1 : 0);

/** Alle ARM-programma's in deze mappen, en welke daarvan op blokken van 4 kB rekenen (de uitlijning van hun stukken in de ELF-kop). */
function blokken(mappen) {
  let aantal = 0; const klein = [], kop = Buffer.alloc(8192);
  for (const map of mappen) for (const f of fs.readdirSync(map, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const p = path.join(f.parentPath, f.name), fd = fs.openSync(p, "r"), n = fs.readSync(fd, kop, 0, kop.length, 0); fs.closeSync(fd);
    if (n < 64 || kop.readUInt32BE(0) !== 0x7f454c46 || kop.readUInt16LE(18) !== 183) continue;
    const begin = Number(kop.readBigUInt64LE(32)), maat = kop.readUInt16LE(54), hoeveel = kop.readUInt16LE(56); if (!hoeveel) continue;
    aantal++;
    for (let i = 0; i < hoeveel; i++) { const o = begin + i * maat; if (o + 56 > n) break; if (kop.readUInt32LE(o) === 1 && kop.readBigUInt64LE(o + 48) < 16384n) { klein.push(p); break; } }
  }
  return { aantal, klein };
}

/** Een programma dat zijn uitleg op het foutkanaal zet, of met een foutcode stopt. */
function spawnVersie(wat, vlag) {
  const r = spawnSync(wat, [vlag], { encoding: "utf8", timeout: 20_000 });
  if (r.error) throw r.error;
  return `${r.stdout}${r.stderr}`.trim() || "gestart";
}
