import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { eml, msg, zip } from "./helpers/leesmail.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leesmail-"));
process.env.DATA_DIR = dir; process.env.CLUSTER_SECRET = "leesmail-geheim";
const { leesDocument, platteTekst } = await import(new URL("../web/shared/leesdoc.js", import.meta.url).href);
const { documentTekst } = await import("../src/documenttekst.js");
const lees = (b: Buffer, naam: string) => leesDocument(b, naam, { beelden: true });
const plaatje = await sharp({ create: { width: 80, height: 40, channels: 3, background: "#c33" } }).png().toBuffer();

test("een bewaarde e-mail: koppen, tekst uit de opgemaakte versie, plaatje in de mail en bijlagen", async () => {
  const d = await lees(eml(plaatje), "Fwd.eml"), t = platteTekst(d);
  assert.equal(d.blokken[0].stukken[0].t, "Één offerte voor café Łódź"); assert.match(t, /Van: Jan Jansen <jan@voorbeeld\.nl>/); assert.match(t, /Datum: 24 december 2026/);
  assert.match(t, /Beste René,/); assert.ok(!t.includes("alleen platte tekst") && !t.includes("alert") && !t.includes("color:red"));
  assert.equal(d.blokken.find((b: any) => b.stukken?.some((x: any) => x.b && x.t === "vijf")).soort, "alinea"); assert.deepEqual(d.blokken.filter((b: any) => b.soort === "punt").map((b: any) => b.stukken[0].t), ["een", "twee"]);
  const links = d.blokken.flatMap((b: any) => b.stukken ?? []).filter((x: any) => x.link).map((x: any) => x.link); assert.deepEqual(links, ["https://voorbeeld.nl/a?b=1&c=2"]);
  assert.deepEqual(d.blokken.filter((b: any) => b.soort === "beeld").map((b: any) => b.type), ["image/png"]); // die van internet niet
  assert.deepEqual(d.bestanden.map((b: any) => b.naam), ["Prijs €.txt", "bericht.eml"]); assert.equal(Buffer.from(await d.bestanden[0].haal()).toString(), "Prijs: 12");
  const binnen = await lees(Buffer.from(await d.bestanden[1].haal()), "bericht.eml"); assert.match(platteTekst(binnen), /Eerder bericht[\s\S]*Tot morgen/);
  const f = path.join(dir, "x.eml"); fs.writeFileSync(f, eml(plaatje)); assert.match(await documentTekst(f, "x.eml"), /Beste René/);
});

test("een bericht uit Outlook", async () => {
  const d = await lees(msg(), "Overleg.msg"), t = platteTekst(d); assert.match(t, /^Overleg dinsdag\nVan: Jan Jansen <jan@voorbeeld\.nl>\nAan: René/); assert.match(t, /Datum: 24 december 2026/); assert.match(t, /Tot dan\./);
  assert.deepEqual(d.bestanden.map((b: any) => b.naam), ["agenda.txt"]); assert.equal(Buffer.from(await d.bestanden[0].haal()).toString(), "punt 1");
});

test("een zip toont wat erin zit, een webpagina alleen de tekst", async () => {
  const z = await lees(await zip({ "map/b.txt": "tweede", "a10.txt": "x", "a2.txt": "eerste", "__MACOSX/a2.txt": "rommel" }), "Stukken.zip");
  assert.deepEqual(z.bestanden.map((b: any) => b.naam), ["a2.txt", "a10.txt", "map/b.txt"]); assert.equal(Buffer.from(await z.bestanden[2].haal()).toString(), "tweede");
  const w = platteTekst(await lees(Buffer.from(`<html><head><meta charset="iso-8859-1"><title>T</title></head><body><h1>Caf\u00e9</h1><p>a &lt;b&gt;\n   c<br>d</p><pre>x  y</pre></body>`, "latin1"), "p.html")); assert.equal(w, "Café\na <b> c\nd\nx  y");
});

test("plaatjes in een presentatie en een OpenDocument", async () => {
  const dia = `<p:sld><p:sp><a:p><a:r><a:t>Met foto</a:t></a:r></a:p></p:sp><p:pic><a:blip r:embed="rId2"/></p:pic></p:sld>`, rel = `<Relationships><Relationship Id="rId2" Target="../media/foto.png"/></Relationships>`;
  const p = await lees(await zip({ "ppt/slides/slide1.xml": dia, "ppt/slides/_rels/slide1.xml.rels": rel, "ppt/media/foto.png": plaatje }), "a.pptx"); assert.deepEqual(p.blokken.map((b: any) => b.soort), ["sectie", "alinea", "beeld"]); assert.equal(p.blokken[2].bytes.length, plaatje.length);
  const o = await lees(await zip({ "content.xml": `<office:body><text:p>Een<draw:frame><draw:image xlink:href="Pictures/f.png"/></draw:frame></text:p><text:p><draw:image xlink:href="https://buiten.nl/x.png"/>Twee</text:p></office:body>`, "Pictures/f.png": plaatje }), "a.odt"); assert.deepEqual(o.blokken.map((b: any) => b.soort), ["beeld", "alinea", "alinea"]);
  assert.ok(!(await leesDocument(await zip({ "ppt/slides/slide1.xml": dia, "ppt/slides/_rels/slide1.xml.rels": rel, "ppt/media/foto.png": plaatje }), "a.pptx")).blokken.some((b: any) => b.soort === "beeld"));
});

test("een kwaadaardig bestand loopt niet vast", async () => {
  const kop = "From: a@b.nl\r\nSubject: x\r\nContent-Type: text/html\r\n\r\n", begin = Date.now();
  for (const rommel of ["<a \"", "<!", "<a b='", "&#", "=?utf-8?b?", "<div>"]) await lees(Buffer.from(kop + rommel.repeat(300_000)), "x.eml").catch((e: Error) => assert.ok(!(e instanceof TypeError)));
  await lees(Buffer.from(`From: a@b.nl\r\nContent-Type: multipart/mixed; boundary=a\r\n\r\n${"--a\r\n".repeat(300_000)}`), "x.eml"); assert.ok(Date.now() - begin < 15_000, `${Date.now() - begin} ms`);
  const heel = msg(); let zaad = 3; const kans = () => (zaad = (zaad * 1103515245 + 12345) & 0x7fffffff);
  for (let keer = 0; keer < 40; keer++) { const b = Buffer.from(heel); for (let i = 0; i < 20; i++) b[kans() % b.length] = kans() & 255; await lees(b, "x.msg").catch((e: Error) => assert.ok(!(e instanceof TypeError || e instanceof RangeError), e.stack)); }
  await assert.rejects(lees(Buffer.from("zomaar iets"), "x.eml"), /beschadigd/);
});
