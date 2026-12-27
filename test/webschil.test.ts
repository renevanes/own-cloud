/** De lijsten die vanzelf ontstaan: onderdelen van de webapp, wat offline bewaard wordt, en losse migraties. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webschil-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { webSchil } = await import("../src/webschil.js");
const { laadMigraties } = await import("../src/migrations.js");
const { buildApp } = await import("../src/server.js");
const { db } = await import("../src/db.js");
const app = await buildApp();
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alles wat de webapp inlaadt, wordt ook offline bewaard en bestaat echt", async () => {
  const { bestanden } = webSchil("web").schil;
  assert.ok(bestanden.includes("/") && bestanden.includes("/features/lijst.js") && bestanden.includes("/shared/tokens.css"));
  for (const url of bestanden) assert.equal((await app.inject({ url })).statusCode, 200, url);
  for (const url of bestanden.filter((f) => f.endsWith(".js"))) {
    const code = (await app.inject({ url })).body;
    for (const m of code.matchAll(/(?:from|import)\s*\(?\s*"([./][^"]+)"/g)) {
      const doel = new URL(m[1], `http://x${url}`).pathname;
      if (!doel.startsWith("/pdf/")) assert.ok(bestanden.includes(doel), `${url} gebruikt ${doel}`);
    }
  }
});

test("de server zet de lijst boven sw.js, en browsers vragen steeds of er een nieuwe is", async () => {
  const r = await app.inject({ url: "/sw.js" }), { schil } = webSchil("web");
  assert.match(String(r.headers["content-type"]), /^text\/javascript/); assert.equal(r.headers["cache-control"], "public, max-age=0");
  assert.ok(r.body.startsWith(`self.EIGEN_SCHIL = ${JSON.stringify(schil)};\n`));
  assert.ok(r.body.includes(["sw", "sw-voorraad", "sw-wachtrij", "sw-zoeken"].map((f) => fs.readFileSync(`web/${f}.js`, "utf8")).join("\n"))); assert.ok(r.body.endsWith(fs.readFileSync("web/sw-slot.js", "utf8")));
  assert.doesNotThrow(() => new vm.Script(r.body)); assert.match(r.body, /^const \{ .*\bopenVak\b.* \} = \(\(\) => \{$/m); // het slot uit web/shared, zonder export
});

test("de beginpagina noemt alle modules vooraf en welke verzameling erbij hoort, in elke taal", async () => {
  const namen = new Set<string>();
  for (const taal of ["nl", "en"]) {
    const cookie = `taal=${taal}`, { schil } = webSchil("web", taal), r = await app.inject({ url: "/", headers: { cookie } }), vooraf = [...r.body.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
    assert.equal(r.headers["x-eigen-schil"], schil.naam); namen.add(schil.naam); assert.equal((await app.inject({ url: "/", headers: { cookie, "if-none-match": String(r.headers.etag) } })).statusCode, 304);
    // Alles wat app.js nodig heeft, hoe diep ook: anders ontdekt een telefoon het laag voor laag en duurt het openen langer.
    for (const f of vooraf) for (const m of (await app.inject({ url: f, headers: { cookie } })).body.matchAll(/^(?:import|export)\b(?:[^;"'`]*\bfrom)?\s*"([./][^"]+)"/gm)) assert.ok(vooraf.includes(new URL(m[1], `http://x${f}`).pathname), `${f} gebruikt ${m[1]}`);
    assert.ok(vooraf[0] === "/app.js" && vooraf.length > 100 && vooraf.every((f) => schil.bestanden.includes(f)));
    // Hiermee ziet een toestel of zijn verzameling heel is.
    const som = crypto.createHash("sha256"); for (const f of schil.bestanden.slice(1)) som.update((await app.inject({ url: f, headers: { cookie } })).rawPayload); assert.equal(som.digest("hex"), schil.heel, taal);
  }
  assert.equal(namen.size, 2);
});

test("een nieuw onderdeel verschijnt vanzelf, en elke wijziging geeft een nieuwe verzameling", () => {
  const root = path.join(tmp, "web"); fs.cpSync("web", root, { recursive: true });
  const eerst = webSchil(root); assert.equal(webSchil(root).schil.naam, eerst.schil.naam);
  fs.writeFileSync(path.join(root, "features/iets.js"), "export const onderdeel = { maak: () => ({}) };\n");
  const erbij = webSchil(root);
  assert.match(erbij.lijst, /export \{ onderdeel as iets \} from "\.\/iets\.js";/); assert.ok(erbij.schil.bestanden.includes("/features/iets.js"));
  fs.appendFileSync(path.join(root, "style.css"), "\n");
  assert.equal(new Set([eerst, erbij, webSchil(root)].map((s) => s.schil.naam)).size, 3);
});

test("losse migraties: nummer uit de naam, en een fout of dubbel nummer valt meteen op", async () => {
  const map = path.join(tmp, "migraties"), zet = (naam: string, tekst = 'export default { name: "Proef", sql: "SELECT 1" };') => fs.writeFileSync(path.join(map, naam), tekst);
  assert.deepEqual(await laadMigraties(map), []);
  fs.mkdirSync(map); fs.writeFileSync(path.join(map, "package.json"), '{"type":"module"}'); zet("202612231400-b.js"); zet("202612231300-a.js"); fs.writeFileSync(path.join(map, "LEESMIJ.md"), "");
  assert.deepEqual((await laadMigraties(map)).map((m) => m.id), [202612231300, 202612231400]);
  zet("202612231300-c.js"); await assert.rejects(laadMigraties(map), /Twee migraties/); fs.rmSync(path.join(map, "202612231300-c.js"));
  zet("16-kort.js"); await assert.rejects(laadMigraties(map), /klopt niet/);
  await laadMigraties("src/migraties");
});
