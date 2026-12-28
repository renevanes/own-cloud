/**
 * De korte filmpjes bij de hulp op de openbare site. Een filmpje is één bestand in scripts/films/film/: wat er in de cloud staat, wat je doet en welke
 * zin erbij hoort, in het Nederlands en Engels. De app wordt echt bediend, dus na een nieuwe weergave of een andere knop maak je ze gewoon opnieuw.
 *
 *   npm run films                       alles opnieuw
 *   npm run films -- mail kluis         alleen deze (de naam van het bestand)
 *   npm run films -- mail --taal=en     alleen in deze taal
 *   npm run films -- beelden            de losse beelden van de app op de voorpagina (scripts/films/beelden.ts)
 *   npm run films -- mail --schets      geen filmpje, maar alle stappen op één plaat in /tmp (een paar seconden)
 *
 * Komt in site/video/hulp/ met een lijst per taal, die scripts/hulp.ts leest. Uitleg: site/LEESMIJ.md.
 */
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import hulp from "../site/hulp.js";
import sharp from "sharp";
import { BEELDHOOG, beelden } from "./films/beelden.js";
import type { Film, Taal } from "./films/film.js";
import { gereedschap, stem } from "./films/gereedschap.js";
import { monteer, plaatje, schets } from "./films/monteer.js";
import { BREED, neemOp } from "./films/opname.js";
import type { Film as OpSite } from "./hulp.js";

const BEELD = "beeld-", DOEL = "site/video/hulp", MAP = "scripts/films/film", TALEN: Taal[] = ["nl", "en"];
const lees = async (naam: string): Promise<Film> => (await import(path.resolve(MAP, `${naam}.ts`))).default;

/** Een zin die al eens gezegd is, komt van de schijf: dan klinkt hij hetzelfde als vorige keer en gaat het sneller. */
function zeggen(zinnen: string[], taal: Taal) {
  const map = path.join(os.homedir(), ".cache/eigen-cloud-films/zinnen"); fs.mkdirSync(map, { recursive: true }); let s: ReturnType<typeof stem> | undefined;
  return zinnen.map((z) => {
    const f = path.join(map, `${createHash("sha256").update(`1 0.94 16 ${taal} ${z}`).digest("hex").slice(0, 24)}.f32`);
    if (!fs.existsSync(f)) { s ??= stem(); const x = s.zeg(z, taal); fs.writeFileSync(f, Buffer.from(x.buffer, x.byteOffset, x.byteLength)); }
    const b = fs.readFileSync(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  });
}

/** Eén filmpje in één taal. */
async function maak(naam: string, taal: Taal, alleenSchets: boolean): Promise<OpSite> {
  if (naam.startsWith(BEELD)) {
    const n = naam.slice(BEELD.length), { eerste } = await neemOp(n, { pagina: "", titel: { nl: n, en: n }, stappen: [], plaatje: 0, ...beelden[n] }, taal, BEELDHOOG), map = path.join("site/beeld", taal === "nl" ? "" : taal); fs.mkdirSync(map, { recursive: true });
    await sharp(eerste, { raw: { width: BREED, height: BEELDHOOG, channels: 3 } }).webp({ quality: 88 }).toFile(path.join(map, `${n}.webp`)); return { naam, pagina: "", titel: n, duur: 0, stappen: [] };
  }
  const film = await lees(naam), o = await neemOp(naam, film, taal);
  if (alleenSchets) { await schets(o, `/tmp/film-${naam}-${taal}.png`); return { naam, pagina: film.pagina, titel: film.titel[taal], duur: 0, stappen: [] }; }
  const { ffmpeg } = gereedschap(), basis = path.join(DOEL, `${naam}-${taal}`); fs.mkdirSync(DOEL, { recursive: true });
  const { duur, begin } = await monteer(o, zeggen(film.stappen.map((s) => s[taal]), taal), 44100, ffmpeg, `${basis}.mp4`);
  await plaatje(o, film.plaatje, `${basis}.webp`);
  return { naam, pagina: film.pagina, titel: film.titel[taal], duur, stappen: film.stappen.map((s, i) => [begin[i], s[taal]]) };
}

const opties = process.argv.slice(2), alles = fs.readdirSync(MAP).filter((f) => f.endsWith(".ts")).map((f) => f.slice(0, -3)), lossen = Object.keys(beelden).map((n) => BEELD + n), wil = opties.filter((x) => !x.startsWith("--")).flatMap((x) => (x === "beelden" ? lossen : [x])), alleenSchets = opties.includes("--schets");
const talen = TALEN.filter((t) => { const een = opties.find((x) => x.startsWith("--taal=")); return !een || een === `--taal=${t}`; });
for (const n of wil) if (![...alles, ...lossen].includes(n)) throw new Error(`Er is geen filmpje "${n}". Wel: ${alles.join(", ")}, en beelden`);
if (opties.includes("--een")) { process.send!(await maak(wil[0], talen[0], alleenSchets), () => process.exit(0)); await new Promise(() => undefined); }

// Elk filmpje in een eigen proces, twee tegelijk.
if (!alleenSchets) gereedschap();
const klaar = new Map<string, OpSite>(), werk = (wil.length ? wil : [...alles, ...lossen]).flatMap((naam) => talen.map((taal) => ({ naam, taal }))), mis: string[] = [];
await Promise.all([0, 1].map(async () => {
  for (let w = werk.shift(); w; w = werk.shift()) {
    const { naam, taal } = w, t0 = Date.now();
    const kind = fork("scripts/films.ts", [naam, `--taal=${taal}`, "--een", ...(alleenSchets ? ["--schets"] : [])], { execArgv: ["--import", "tsx"], env: { ...process.env, TZ: "Europe/Amsterdam" }, stdio: ["ignore", "ignore", "pipe", "ipc"] }); let fout = "";
    kind.stderr!.on("data", (d) => { fout += d; }); kind.on("message", (m) => klaar.set(`${naam}-${taal}`, m as OpSite)); const [code] = await once(kind, "exit"), f = klaar.get(`${naam}-${taal}`);
    if (code || !f) { mis.push(`${naam} (${taal})`); console.error(`${naam} (${taal}) ging mis:\n${fout.slice(-1500)}`); }
    else console.log(`${naam} (${taal}) klaar in ${Math.round((Date.now() - t0) / 1000)} s${alleenSchets ? `: /tmp/film-${naam}-${taal}.png` : f.duur ? `, ${f.duur} s lang` : ""}`);
  }
}));

if (!alleenSchets) for (const taal of talen) {
  // De lijst op de volgorde van de hulppagina's. Wat er al stond blijft; een filmpje dat niet meer bestaat gaat weg.
  const f = path.join(DOEL, `${taal}.json`), oud: OpSite[] = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : [], plek = (x: OpSite) => (hulp.groepen as { paginas?: { id: string }[]; apps?: string[] }[]).flatMap((g) => [...(g.paginas ?? []).map((p) => p.id), ...(g.apps ?? [])]).indexOf(x.pagina);
  const nieuw = alles.map((n) => klaar.get(`${n}-${taal}`) ?? oud.find((x) => x.naam === n)).filter((x): x is OpSite => !!x).sort((a, b) => plek(a) - plek(b) || a.naam.localeCompare(b.naam));
  fs.writeFileSync(f, `${JSON.stringify(nieuw, null, 1)}\n`);
  for (const x of fs.readdirSync(DOEL)) if (new RegExp(`-${taal}\\.(mp4|webp)$`).test(x) && !nieuw.some((y) => x.startsWith(`${y.naam}-${taal}.`))) fs.rmSync(path.join(DOEL, x));
}
if (mis.length) { console.error(`Niet gelukt: ${mis.join(", ")}`); process.exit(1); }
