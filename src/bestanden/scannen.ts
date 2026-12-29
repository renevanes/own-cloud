/**
 * Papier scannen: van foto's van een brief of bon wordt één pdf in Bestanden.
 *
 * De telefoon doet het zware beeldwerk (randen zoeken, rechtzetten, ophelderen: web/features/scanbeeld.js) en stuurt per
 * bladzijde één afbeelding. De pdf staat daarna meteen in de map. De tekst herkent de server op de achtergrond met Tesseract:
 * één scan tegelijk, op één kern en met lage voorrang. Dan komt dezelfde pdf met een onzichtbare tekstlaag ervoor in de
 * plaats, en staat de tekst in file_text, zodat zoeken hem vindt. Er gaat niets naar een dienst van buiten.
 */
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { db } from "../db.js";
import { hulp } from "../hulp.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { getUser } from "../users.js";
import { boundedWork, reserveSpace, spoolUpload } from "../work.js";
import { access } from "./delen.js";
import { addFile, cleanName, liveFolder, uploadDir } from "./store.js";
import { bestandErbij } from "../delen/erbij.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { blocked, fail, getFile } from "./basis.js";
import { SCAN_FEATURE } from "./scanfunctie.js";

export const MAX_BLADEN = 40;
const MAX_PIXELS = 50_000_000, LANGE_KANT = 3508, MAX_POGINGEN = 3;
const A4 = { kort: 595.28, lang: 841.89 };
const scanBlocked = () => blocked() ?? (runtime.featureMissing(SCAN_FEATURE) ? "Je servers worden nog bijgewerkt. Scannen kan zodra alle dataservers de nieuwste versie draaien." : null);

registreerSoort({ id: "cloud.scan", onderdeel: "cloud", naam: "Tekst in een scan niet herkend", uitleg: "De scan zelf staat dan wel in Bestanden, maar je vindt hem alleen op zijn naam.", standaard: { telefoon: false, computer: false, belang: "stil" },
  doen: ["Geef de scan een duidelijke naam, dan vind je hem terug.", "Wil je op de tekst kunnen zoeken? Scan hem dan opnieuw, recht en met genoeg licht."], knop: "Naar de map" });

// ───────── De pdf ─────────

interface Blad { file: string; width: number; height: number; grijs: boolean }

/** Een bladzijde past altijd op A4, staand of liggend; een lange bon wordt een smalle bladzijde. */
const dpi = (b: { width: number; height: number }) => Math.max(b.width / (b.width > b.height ? A4.lang : A4.kort), b.height / (b.width > b.height ? A4.kort : A4.lang)) * 72;

/** Een pdf met op elke bladzijde één JPEG. Waar de afbeeldingen staan, komt er als commentaar in: zo haalt afbeeldingen() ze er weer uit. */
export function schrijfPdf(doel: string, bladen: Blad[], titel: string) {
  const fd = fs.openSync(doel, "w"), plek: number[] = [], beelden: [number, number][] = [];
  let at = 0;
  const schrijf = (d: string | Buffer) => { const b = typeof d === "string" ? Buffer.from(d, "latin1") : d; fs.writeSync(fd, b); at += b.length; };
  const object = (n: number, inhoud: string) => { plek[n] = at; schrijf(`${n} 0 obj\n${inhoud}\nendobj\n`); };
  try {
    schrijf("%PDF-1.5\n%\xe2\xe3\xcf\xd3\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, `<< /Type /Pages /Count ${bladen.length} /Kids [${bladen.map((_, i) => `${4 + i * 3} 0 R`).join(" ")}] >>`);
    object(3, `<< /Producer (Eigen Cloud) /Title <feff${Buffer.from(titel, "utf16le").swap16().toString("hex")}> >>`);
    bladen.forEach((b, i) => {
      const n = 4 + i * 3, d = dpi(b), w = (b.width / d * 72).toFixed(2), h = (b.height / d * 72).toFixed(2), teken = `q ${w} 0 0 ${h} 0 0 cm /B Do Q`, jpeg = fs.readFileSync(b.file);
      object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /B ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
      object(n + 1, `<< /Length ${teken.length} >>\nstream\n${teken}\nendstream`);
      plek[n + 2] = at;
      schrijf(`${n + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${b.width} /Height ${b.height} /ColorSpace /Device${b.grijs ? "Gray" : "RGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
      beelden.push([at, jpeg.length]);
      schrijf(jpeg); schrijf("\nendstream\nendobj\n");
    });
    schrijf(`%EigenScan ${JSON.stringify(beelden)}\n`);
    const xref = at, aantal = plek.length;
    schrijf(`xref\n0 ${aantal}\n0000000000 65535 f \n${plek.slice(1).map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${aantal} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  } finally { fs.closeSync(fd); }
}

/** De bladzijden uit een pdf van schrijfPdf, als losse JPEG's in `dir`. */
export function afbeeldingen(pdf: string, dir: string): string[] {
  const fd = fs.openSync(pdf, "r");
  try {
    const size = fs.fstatSync(fd).size, staart = Buffer.alloc(Math.min(size, 32_768));
    fs.readSync(fd, staart, 0, staart.length, size - staart.length);
    const beelden = JSON.parse(/%EigenScan (\[[\d,[\]]*\])\n/.exec(staart.toString("latin1"))?.[1] ?? "[]") as [number, number][];
    if (!beelden.length || beelden.length > MAX_BLADEN || beelden.some(([van, lang]) => van + lang > size)) throw new Error("Dit is geen scan");
    return beelden.map(([van, lang], i) => {
      const b = Buffer.alloc(lang), file = path.join(dir, `${i + 1}.jpg`);
      fs.readSync(fd, b, 0, lang, van); fs.writeFileSync(file, b);
      return file;
    });
  } finally { fs.closeSync(fd); }
}

// ───────── Ontvangen ─────────

export function scanRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Per bladzijde één afbeelding (multipart, op volgorde). Het veld heet "grijs" voor een bladzijde in zwart-wit. */
  app.post<{ Querystring: { naam: string; map?: number } }>("/api/bestanden/scan", {
    schema: { querystring: object({ naam: string(200), map: integer(1) }, ["naam"]) },
  }, async (req, reply) => {
    const why = scanBlocked(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
    const map = req.query.map ?? null;
    /** Van wie wordt het bestand? In een gedeelde map van de eigenaar van die map. */
    const eigenaar = () => {
      if (map === null) return uid(req);
      const a = access(map, uid(req));
      if (!a || a.file.deleted_at) throw fail(404, "Deze map bestaat niet meer");
      if (!a.write) throw fail(403, "Je mag hier alleen kijken");
      liveFolder(a.file.user_id, map);
      return a.file.user_id;
    };
    const owner = eigenaar(), titel = cleanName(req.query.naam.replace(/\.pdf$/i, "")), naam = cleanName(`${titel}.pdf`);
    const dir = uploadDir(), bladen: Blad[] = [];
    let release: ReturnType<typeof reserveSpace> | undefined;
    try {
      for await (const part of req.files()) {
        if (bladen.length >= MAX_BLADEN) throw fail(400, `Een scan kan hooguit ${MAX_BLADEN} bladzijden hebben`);
        const n = bladen.length + 1, ruw = path.join(dir, `${n}.ruw`), file = path.join(dir, `${n}.jpg`), grijs = part.fieldname === "grijs";
        (await spoolUpload(part.file, ruw, owner)).release();
        // Altijd opnieuw opslaan: zo komt er alleen een echte afbeelding in de pdf, zonder plaats of andere gegevens van de foto.
        const { width, height } = await boundedWork("scans", 1, async () => {
          try {
            const beeld = sharp(ruw, { limitInputPixels: MAX_PIXELS }).rotate().resize({ width: LANGE_KANT, height: LANGE_KANT, fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" });
            const { data, info } = await beeld.toColourspace(grijs ? "b-w" : "srgb").raw().toBuffer({ resolveWithObject: true });
            // De puntdichtheid bepaalt hoe groot de bladzijde wordt; Tesseract neemt die over.
            return await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).toColourspace(grijs ? "b-w" : "srgb").withDensity(Math.max(70, Math.round(dpi(info)))).jpeg({ quality: 80 }).toFile(file);
          } catch { throw fail(400, `Bladzijde ${n} is geen foto die we kunnen lezen`); }
        });
        fs.rmSync(ruw); bladen.push({ file, width, height, grijs });
      }
      if (!bladen.length) throw fail(400, "Maak eerst een foto");
      const pdf = path.join(dir, "scan.pdf");
      release = reserveSpace(owner, bladen.reduce((som, b) => som + fs.statSync(b.file).size + 1024, 1024));
      schrijfPdf(pdf, bladen, titel);
      const size = fs.statSync(pdf).size, sha256 = crypto.createHash("sha256").update(fs.readFileSync(pdf)).digest("hex");
      if (eigenaar() !== owner) throw fail(404, "Deze map bestaat niet meer");
      const f = db.transaction(() => {
        const r = addFile(pdf, { owner, parent: map, name: naam, size, sha256 }).file, now = Date.now();
        db.prepare("INSERT OR IGNORE INTO file_text (file_id,user_id,sha256,status,created,updated) VALUES (?,?,?,'queued',?,?)").run(r.id, owner, sha256, now, now);
        return r;
      })();
      if (map === null) plaatsNieuw(req, uid(req), "bestand", f.id);
      bestandErbij(f.id, uid(req)); naScan.forEach((doe) => doe(uid(req), f.id));
      return { id: f.id, naam: f.name, bladen: bladen.length };
    } finally { release?.(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

/** Wie iets met een nieuwe scan doet, meldt zich hier aan (src/papieren). */
export const naScan: ((me: number, bestand: number) => void)[] = [];

// ───────── Tekst herkennen ─────────

interface Klus { file_id: number; user_id: number; sha256: string; pogingen: number }

/** Een eigen proces met lage voorrang: op een kleine server blijft de rest van de cloud snel. */
async function tesseract(bladen: string[], dir: string, titel: string) {
  const lijst = path.join(dir, "bladen.txt"), uit = path.join(dir, "uit");
  fs.writeFileSync(lijst, bladen.join("\n") + "\n");
  const bezig = promisify(execFile)(process.env.EIGEN_TESSERACT ?? "tesseract",
    [lijst, uit, "-l", process.env.EIGEN_OCR_LANGUAGES ?? "eng+nld", "-c", `document_title=${titel}`, "pdf", "txt"],
    { timeout: 60_000 * (bladen.length + 1), maxBuffer: 2 * 1024 ** 2, env: { ...process.env, OMP_THREAD_LIMIT: "1" } });
  hulp(bezig.child, "tekst lezen in een scan");
  await bezig;
  return { pdf: `${uit}.pdf`, tekst: fs.readFileSync(`${uit}.txt`, "utf8").replaceAll("\f", "\n").trim().slice(0, 1_000_000) };
}

let bezig = false;
export async function drainScans() {
  if (bezig || !runtime.isLeader() || scanBlocked()) return;
  bezig = true;
  try {
    // Heeft iemand het bestand intussen zelf vervangen, dan is het onze scan niet meer.
    db.prepare("DELETE FROM file_text WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = file_id AND f.sha256 = file_text.sha256)").run();
    const klussen = db.prepare("SELECT t.* FROM file_text t JOIN files f ON f.id = t.file_id WHERE t.status IN ('queued','running') AND (t.pogingen = 0 OR t.updated < ? - t.pogingen * 60000) AND f.deleted_at IS NULL ORDER BY t.created LIMIT 10").all(Date.now()) as Klus[];
    for (const k of klussen) await boundedWork("ocr", 1, () => herken(k));
  } finally { bezig = false; }
}

async function herken(k: Klus) {
  const stand = (status: string) => db.prepare("UPDATE file_text SET status=?, updated=? WHERE file_id=? AND sha256=?").run(status, Date.now(), k.file_id, k.sha256);
  const dir = uploadDir();
  try {
    if (k.pogingen >= MAX_POGINGEN) throw new Error("te vaak geprobeerd");
    db.prepare("UPDATE file_text SET status='running', pogingen=pogingen+1, updated=? WHERE file_id=?").run(Date.now(), k.file_id);
    if (runtime.enabled && !(await runtime.waitDurable())) { db.prepare("UPDATE file_text SET pogingen=pogingen-1 WHERE file_id=?").run(k.file_id); return; }
    const f = getFile(k.file_id), local = f?.path ? await ensureLocal(f.path, { stil: true }) : null;
    if (!f || !local) throw new Error("De scan is nog niet beschikbaar");
    const uit = await tesseract(afbeeldingen(local, dir), dir, f.name.replace(/\.pdf$/i, ""));
    const inhoud = fs.readFileSync(uit.pdf), sha256 = crypto.createHash("sha256").update(inhoud).digest("hex");
    // Vanaf hier zonder wachten: hernoemen, verplaatsen of weggooien kan er niet tussen komen.
    const nu = getFile(k.file_id);
    if (!runtime.isLeader() || !nu || nu.deleted_at || nu.sha256 !== k.sha256 || getUser(nu.user_id)?.status !== "active") return;
    db.transaction(() => {
      addFile(uit.pdf, { owner: nu.user_id, parent: nu.parent_id, name: nu.name, size: inhoud.length, sha256, updated: nu.updated }, "zelfde");
      db.prepare("UPDATE file_text SET status='done', text=?, sha256=?, updated=? WHERE file_id=?").run(uit.tekst, sha256, Date.now(), k.file_id);
    })();
  } catch (e) {
    if (!runtime.isLeader()) return;
    console.error("scan herkennen:", (e as Error).message.split("\n")[0]);
    if ((e as NodeJS.ErrnoException).code !== "ENOENT" && k.pogingen + 1 < MAX_POGINGEN) { stand("queued"); return; }
    stand("failed");
    const f = getFile(k.file_id);
    if (f) meld(k.user_id, "cloud.scan", { titel: "De tekst in een scan is niet herkend", tekst: `${f.name} staat wel in Bestanden. Je vindt hem alleen op zijn naam.`, link: `bestanden${f.parent_id ? `/${f.parent_id}` : ""}`, sleutel: `scan:${f.id}` });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** SQL-voorwaarde: het woord staat in de naam of in de herkende tekst van dit bestand (twee keer hetzelfde woord invullen). */
export const NAAM_OF_TEKST = "instr(plat(files.name), ?) OR EXISTS (SELECT 1 FROM file_text t WHERE t.file_id = files.id AND t.sha256 = files.sha256 AND instr(plat(t.text), ?))";
export const herkendeTekst = (id: number) => (db.prepare("SELECT text FROM file_text WHERE file_id=? AND status='done'").pluck().get(id) as string | undefined) ?? "";
