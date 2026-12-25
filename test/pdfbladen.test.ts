/** Bladzijden van een pdf schuiven en erop schrijven (web/shared/pdfbladen.js en pdfschrijven.js), nagelezen met PDF.js. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";

// In de browser staan de bibliotheken op /pdf/; hier wijzen we naar dezelfde bestanden op schijf.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pdfbladen-")); process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
const pdfMap = pathToFileURL(path.resolve("web/pdf")).href;
for (const f of ["pdfbladen", "pdfschrijven"]) fs.writeFileSync(path.join(tmp, `${f}.mjs`), fs.readFileSync(`web/shared/${f}.js`, "utf8").replaceAll('"/pdf/', `"${pdfMap}/`).replace("./pdfbladen.js", "./pdfbladen.mjs"));
const { maak, bereik, vanFoto, vanBeeld, jpegStand, open, getekend } = await import(pathToFileURL(path.join(tmp, "pdfbladen.mjs")).href);
const { schrijf, kwart, kanTekst } = await import(pathToFileURL(path.join(tmp, "pdfschrijven.mjs")).href);
const { PDFDocument, PDFName, PDFString, StandardFonts, degrees } = await import(`${pdfMap}/pdf-lib.min.mjs`);

/** Een pdf met op elke bladzijde haar eigen woord, een invulveld op de eerste en een link van 1 naar 2. */
async function proef(woorden: string[]) {
  const doc = await PDFDocument.create(), letter = await doc.embedFont(StandardFonts.Helvetica); doc.setTitle("Proef");
  for (const w of woorden) doc.addPage([300, 400]).drawText(w, { x: 40, y: 300, size: 20, font: letter });
  const veld = doc.getForm().createTextField("naam"); veld.setText("Ingevuld"); veld.addToPage(doc.getPage(0), { x: 40, y: 200, width: 120, height: 20 });
  if (woorden.length > 1) {
    const link = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 50, 50], Dest: [doc.getPage(1).ref, "Fit"] }));
    const web = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [60, 0, 90, 50], A: { S: "URI", URI: PDFString.of("https://voorbeeld.nl") } }));
    doc.getPage(0).node.addAnnot(link); doc.getPage(0).node.addAnnot(web);
  }
  return doc.save();
}
const pdfjs = await import(`${pdfMap}/pdf.min.mjs`); pdfjs.GlobalWorkerOptions.workerSrc = `${pdfMap}/pdf.worker.min.mjs`;
/** Per bladzijde: de tekst, met plek van elk stuk op de bladzijde zoals je hem ziet. */
async function lees(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), useWasm: false }).promise, uit: any[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i), vp = p.getViewport({ scale: 1 }), { items } = await p.getTextContent();
    uit.push({ breed: Math.round(vp.width), hoog: Math.round(vp.height), draai: p.rotate, tekst: items.map((t: any) => t.str).join(" ").trim(), items: items.filter((t: any) => t.str.trim()).map((t: any) => {
      const [a, b, , , x, y] = t.transform, [u, v] = vp.convertToViewportPoint(x, y), [u2, v2] = vp.convertToViewportPoint(x + a, y + b); return { t: t.str, u, v, richting: Math.round(Math.atan2(v2 - v, u2 - u) * 180 / Math.PI) };
    }), links: (await p.getAnnotations()).filter((a: any) => a.subtype === "Link").map((a: any) => a.url ?? "binnen") });
  }
  await doc.loadingTask.destroy(); return uit;
}
/** Staat dit woord nog ergens in het bestand, ook buiten wat je ziet? */
async function ergens(bytes: Uint8Array, woord: string) {
  const doc = await PDFDocument.load(bytes), hex = Buffer.from(woord, "latin1").toString("hex").toUpperCase(); const zlib = await import("node:zlib");
  return doc.context.enumerateIndirectObjects().some(([, o]: any) => {
    const ruw = o.getContents?.() ?? Buffer.from(String(o), "latin1"); let b = Buffer.from(ruw); try { b = zlib.inflateSync(b); } catch { /* niet ingepakt */ }
    const s = b.toString("latin1"); return s.includes(woord) || s.toUpperCase().includes(hex);
  });
}

test("verplaatsen en draaien houdt het bestand heel: invulvelden en links blijven", async () => {
  const bron = await proef(["EEN", "TWEE", "DRIE"]), uit = await maak([bron], [{ bron: 0, n: 2, draai: 0 }, { bron: 0, n: 0, draai: 1 }, { bron: 0, n: 1, draai: -1 }]), r = await lees(uit);
  assert.deepEqual(r.map((p) => [p.tekst.split(" ")[0], p.breed, p.draai]), [["DRIE", 300, 0], ["EEN", 400, 90], ["TWEE", 400, 270]]);
  assert.deepEqual(r[1].links.sort(), ["binnen", "https://voorbeeld.nl/"]); assert.equal((await open(uit)).getForm().getTextField("naam").getText(), "Ingevuld");
});

test("een weggehaalde bladzijde zit nergens meer in het bestand, ook niet achter een link", async () => {
  const bron = await proef(["EEN", "GEHEIM", "DRIE"]); assert.ok(await ergens(bron, "GEHEIM"));
  const uit = await maak([bron], [{ bron: 0, n: 0, draai: 0 }, { bron: 0, n: 2, draai: 0 }]), r = await lees(uit);
  assert.equal(r.length, 2); assert.match(r[0].tekst, /EEN/); assert.match(r[0].tekst, /Ingevuld/); assert.deepEqual(r[0].links, ["https://voorbeeld.nl/"]); assert.equal(await ergens(uit, "GEHEIM"), false); assert.ok(await ergens(uit, "DRIE"));
  assert.equal((await open(uit)).getTitle(), "Proef");
  await assert.rejects(maak([bron], []), /minstens één/);
});

test("samenvoegen: bladzijden uit meer bestanden door elkaar, en een bladzijde dubbel", async () => {
  const a = await proef(["A1", "A2"]), b = await proef(["B1", "B2"]), alle = (bron: number) => [0, 1].map((n) => ({ bron, n, draai: 0 }));
  assert.deepEqual((await lees(await maak([a, b], [alle(0)[0], ...alle(1), alle(0)[1]]))).map((p) => p.tekst.split(" ")[0]), ["A1", "B1", "B2", "A2"]);
  assert.deepEqual((await lees(await maak([a, b], [alle(1)[1], alle(0)[1], alle(1)[1]]))).map((p) => p.tekst.split(" ")[0]), ["B2", "A2", "B2"]);
});

test("maat, draaiing en letters die een bladzijde van een hogere map erft, gaan mee", async () => {
  const doc = await PDFDocument.load(await proef(["EEN", "TWEE"])), boom = doc.catalog.Pages(), p = doc.getPage(1).node;
  for (const s of ["MediaBox", "Resources"]) { boom.set(PDFName.of(s), p.get(PDFName.of(s))); p.delete(PDFName.of(s)); } p.delete(PDFName.of("Rotate")); boom.set(PDFName.of("Rotate"), doc.context.obj(90)); doc.getPage(0).setRotation(degrees(0));
  const bron = await doc.save();
  for (const bladen of [[{ bron: 0, n: 1, draai: 0 }], [{ bron: 0, n: 1, draai: 0 }, { bron: 0, n: 0, draai: 0 }]]) { const [r] = await lees(await maak([bron], bladen)); assert.deepEqual([r.tekst, r.breed, r.draai], ["TWEE", 400, 90]); }
});

test("bestanden uit het wild: gewoon, ingepakt, beveiligd en kapot", async (t) => {
  await assert.rejects(open(Buffer.from("geen pdf")), /beschadigd/);
  const doc = await PDFDocument.create(); doc.addPage(); if (typeof doc.encrypt === "function") { doc.encrypt({ userPassword: "x", ownerPassword: "y" }); await assert.rejects(open(await doc.save()), /wachtwoord/); } else t.diagnostic("geen beveiligde pdf te maken");
  const s = await PDFDocument.load(await proef(["EEN"])); assert.equal(getekend(s), false); s.catalog.lookup(PDFName.of("AcroForm")).set(PDFName.of("SigFlags"), s.context.obj(3)); assert.equal(getekend(s), true);
});

test("tekst en een plaatje staan waar je ze zet, ook op een gedraaide bladzijde", async () => {
  const png = await sharp({ create: { width: 20, height: 10, channels: 4, background: "#00f" } }).png().toBuffer();
  for (const draai of [0, 1, 2, 3]) {
    const bron = await maak([await proef(["EEN"])], [{ bron: 0, n: 0, draai }]);
    for (const k of [0, 1, 2, 3]) {
      let d: any = { tekst: "HIER\nook", maat: 10, x: .5, y: .25, b: .2, h: .06 }; for (let i = 0; i < k; i++) d = kwart(d);
      const [r] = await lees(await schrijf(bron, [{ blad: 0, dingen: [d, { png, x: .1, y: .1, b: .2, h: .1 }] }])), hier = r.items.find((i: any) => i.t === "HIER");
      assert.equal(((hier.richting % 360) + 360) % 360, k * 90, `draai ${draai}, k ${k}`);
      const [x, y] = [hier.u / r.breed, hier.v / r.hoog]; assert.ok(x >= d.x - .01 && x <= d.x + d.b + .01 && y >= d.y - .01 && y <= d.y + d.h + .01, `draai ${draai}, k ${k}: ${x} ${y} in ${JSON.stringify(d)}`);
    }
  }
  assert.equal(kanTekst("Café €5 – ja"), true); assert.equal(kanTekst("Łódź"), false);
});

test("foto's worden een bladzijde op A4, en de stand van een foto wordt herkend", async () => {
  const foto = (stand?: number) => { const s = sharp({ create: { width: 60, height: 40, channels: 3, background: "#c80" } }).jpeg(); return (stand ? s.withMetadata({ orientation: stand }) : s).toBuffer(); };
  assert.deepEqual([jpegStand(await foto()), jpegStand(await foto(6)), jpegStand(Buffer.from("png"))], [1, 6, 0]);
  const [r] = await lees(await vanFoto({ jpeg: await foto(), breed: 60, hoog: 40 })); assert.deepEqual([r.breed, r.hoog], [842, 595]);
  const [z] = await lees(await vanBeeld({ jpeg: await foto(), breed: 300, hoog: 200 })); assert.deepEqual([z.breed, z.hoog, z.tekst], [300, 200, ""]);
});

test("een reeks bladzijden kiezen", () => {
  assert.deepEqual(bereik("1-3, 5, 8-", 10), [0, 1, 2, 4, 7, 8, 9]); for (const fout of ["", "0", "3-1", "11", "a"]) assert.equal(bereik(fout, 10), null);
});
