/** Van foto's en gesproken zinnen één mp4 maken. Beelden gaan regel voor regel naar ffmpeg; wat stilstaat kost daar bijna niets. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import sharp from "sharp";
import { BALK, BREED, HOOG, type Moment, type Opgenomen } from "./opname.js";

const PER_S = 25, WISSEL = 5, NADER = 7, DRUK = 9, VOOR = 0.3, NA = 0.65;
/** De tijd die een moment minstens duurt. */
const minstens = (m: Moment) => (m.soort === "tik" ? (NADER + DRUK) / PER_S : m.duur);

/** Eén stap in de tijd: wanneer hij begint, hoelang hij duurt en hoeveel tijd er over is om te verdelen. */
export function tijden(stappen: Moment[][], zinnen: number[]) {
  let begin = 0; return stappen.map((s, i) => { const nodig = s.reduce((n, m) => n + minstens(m), 0), duur = Math.max(VOOR + zinnen[i] + NA, nodig + 0.6), uit = { begin, duur, over: duur - nodig }; begin += duur; return uit; });
}

const meng = (van: Buffer, naar: Buffer, deel: number) => { const uit = Buffer.allocUnsafe(naar.length), w = Math.round(deel * 256); for (let i = 0; i < uit.length; i++) uit[i] = van[i] + (((naar[i] - van[i]) * w) >> 8); return uit; };
/** Een rondje op het beeld: vol (de vinger) of open (de tik). */
function rondje(foto: Buffer, [mx, my]: [number, number], straal: number, sterk: number, dik = 0): Buffer {
  const uit = Buffer.from(foto), r = Math.ceil(straal) + 2;
  for (let y = Math.max(0, Math.round(my) - r); y < Math.min(HOOG, my + r); y++) for (let x = Math.max(0, Math.round(mx) - r); x < Math.min(BREED, mx + r); x++) {
    const ver = Math.hypot(x - mx, y - my), rand = Math.min(1, Math.max(0, straal - ver)), gat = dik ? Math.min(1, Math.max(0, ver - straal + dik)) : 1, a = rand * gat * sterk; if (!a) continue;
    const p = (y * BREED + x) * 3; for (let k = 0; k < 3; k++) uit[p + k] = Math.round(uit[p + k] * (1 - a) + [16, 25, 22][k] * a);
  }
  return uit;
}

/** Alle beelden op volgorde, met hoelang ze blijven staan (in beeldjes). */
function* beelden(o: Opgenomen, tijd: ReturnType<typeof tijden>): Generator<{ balk: Buffer; foto: Buffer; keer: number }> {
  let foto = o.eerste, gedaan = 0; // in beeldjes, zodat afronden nergens optelt
  for (const [i, stap] of o.stappen.entries()) {
    const { begin, duur, over } = tijd[i], balk = o.balken[i], eind = Math.round((begin + duur) * PER_S), rekken = stap.filter((m) => m.soort === "beeld" && m.rek).length;
    let rest = over; const eerst = Math.round((stap.length ? Math.min(1.6, over * (rekken ? 0.4 : 1)) : over) * PER_S); rest -= eerst / PER_S;
    const zet = function* (f: Buffer, keer: number, b = balk) { if (keer > 0) { gedaan += keer; yield { balk: b, foto: f, keer }; } };
    if (i) for (let k = 1; k <= WISSEL; k++) yield* zet(foto, 1, meng(o.balken[i - 1], balk, k / (WISSEL + 1)));
    yield* zet(foto, eerst - (i ? WISSEL : 0));
    // Het laatste beeld van een stap krijgt de meeste tijd: dan is te zien wat er gebeurd is.
    let nr = 0; const delen = rekken + 1;
    for (const m of stap) {
      if (m.soort === "tik") {
        for (let k = 1; k <= NADER; k++) yield* zet(rondje(foto, m.plek, 34 - (8 * k) / NADER, (0.42 * k) / NADER), 1);
        for (let k = 1; k <= DRUK; k++) yield* zet(rondje(rondje(foto, m.plek, 26, 0.42 * (1 - k / DRUK)), m.plek, 26 + (44 * k) / DRUK, 0.6 * (1 - k / DRUK), 7), 1);
        continue;
      }
      const nieuw = m.vinger ? rondje(m.foto, m.vinger, 28, 0.42) : m.foto, extra = m.rek ? (rest * (++nr === rekken ? 2 : 1)) / delen : 0; let keer = Math.max(1, Math.round((m.duur + extra) * PER_S));
      if (m.vloei && !nieuw.equals(foto)) for (let k = 1; k <= WISSEL && keer > 1; k++, keer--) yield* zet(meng(foto, nieuw, k / (WISSEL + 1)), 1);
      yield* zet(nieuw, keer); foto = m.foto;
    }
    yield* zet(foto, eind - gedaan);
  }
}

/** Alle zinnen op hun plek in één geluidsspoor, als wav. */
function geluid(zinnen: Float32Array[], tijd: ReturnType<typeof tijden>, hz: number): Buffer {
  const laatste = tijd.at(-1)!, n = Math.round((laatste.begin + laatste.duur) * hz), uit = Buffer.alloc(44 + n * 2);
  uit.write("RIFF", 0); uit.writeUInt32LE(36 + n * 2, 4); uit.write("WAVEfmt ", 8); uit.writeUInt32LE(16, 16); uit.writeUInt16LE(1, 20); uit.writeUInt16LE(1, 22); uit.writeUInt32LE(hz, 24); uit.writeUInt32LE(hz * 2, 28); uit.writeUInt16LE(2, 32); uit.writeUInt16LE(16, 34); uit.write("data", 36); uit.writeUInt32LE(n * 2, 40);
  zinnen.forEach((z, i) => { const van = Math.round((tijd[i].begin + VOOR) * hz); z.forEach((v, k) => { if (van + k < n) uit.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + (van + k) * 2); }); });
  return uit;
}

export async function monteer(o: Opgenomen, zinnen: Float32Array[], hz: number, ffmpeg: string, doel: string) {
  const tijd = tijden(o.stappen, zinnen.map((z) => z.length / hz)), wav = `${doel}.wav`; fs.writeFileSync(wav, geluid(zinnen, tijd, hz));
  const p = spawn(ffmpeg, ["-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${BREED}x${BALK + HOOG}`, "-r", String(PER_S), "-i", "-", "-i", wav,
    "-c:v", "libx264", "-preset", "slow", "-crf", "28", "-tune", "animation", "-pix_fmt", "yuv420p", "-g", "250", "-c:a", "aac", "-b:a", "48k", "-ac", "1", "-map_metadata", "-1", "-movflags", "+faststart", "-shortest", doel], { stdio: ["pipe", "ignore", "inherit"] });
  const klaar = once(p, "exit"); p.stdin.on("error", () => undefined);
  try {
    for (const b of beelden(o, tijd)) { const heel = Buffer.concat([b.balk, b.foto]); for (let k = 0; k < b.keer; k++) if (!p.stdin.write(heel)) await once(p.stdin, "drain"); }
    p.stdin.end(); const [code] = await klaar; if (code) throw new Error(`ffmpeg stopte met ${code}`);
  } finally { fs.rmSync(wav, { force: true }); }
  const laatste = tijd.at(-1)!;
  return { duur: Math.round(laatste.begin + laatste.duur), begin: tijd.map((t) => Math.round(t.begin * 10) / 10) };
}

const plaat = (balk: Buffer, foto: Buffer) => sharp(Buffer.concat([balk, foto]), { raw: { width: BREED, height: BALK + HOOG, channels: 3 } });
/** Het stilstaande plaatje op de site: de titel, met het beeld van een van de stappen eronder. */
export const plaatje = (o: Opgenomen, stap: number, doel: string) => plaat(o.titelbalk, laatste(o, stap)).webp({ quality: 82 }).toFile(doel);
const laatste = (o: Opgenomen, tot: number) => { let f = o.eerste; for (const s of o.stappen.slice(0, tot + 1)) for (const m of s) if (m.soort === "beeld") f = m.foto; return f; };
/** Alle stappen naast elkaar op één plaat, om snel te zien of het klopt. */
export async function schets(o: Opgenomen, doel: string) {
  const b = 360, h = 740, stuks = await Promise.all([plaat(o.titelbalk, o.eerste), ...o.stappen.map((_, i) => plaat(o.balken[i], laatste(o, i)))].map((p) => p.png().toBuffer().then((x) => sharp(x).resize(b, h).png().toBuffer())));
  const rij = Math.min(5, stuks.length), rijen = Math.ceil(stuks.length / rij);
  await sharp({ create: { width: rij * (b + 12), height: rijen * (h + 12), channels: 3, background: "#777" } }).composite(stuks.map((input, i) => ({ input, left: (i % rij) * (b + 12) + 6, top: Math.floor(i / rij) * (h + 12) + 6 }))).png().toFile(doel);
}
