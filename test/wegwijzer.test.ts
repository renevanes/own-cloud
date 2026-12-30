/** De wegwijzer: elk scherm en elke instelling is te vinden, in beide talen, en alleen voor wie het is. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wegwijzer-"));
process.env.DATA_DIR = tmp;
const { db } = await import("../src/db.js");
const { wijzers, zoekWijzer } = await import("../src/wegwijzer/index.js");
const { soorten } = await import("../src/meldingen/soorten.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const eigenaar = { eigenaar: true, kosten: true, app: false, taal: "nl" }, lid = { ...eigenaar, eigenaar: false, kosten: false }, engels = { ...eigenaar, taal: "en" };
const eerste = (vraag: string, streng = true, k = eigenaar) => zoekWijzer(vraag, k, streng).slice(0, 3).map(({ w }) => `${w.naar} ${w.titel}`);

test("de lijst komt uit de schermen en is in elke taal even lang", () => {
  const nl = wijzers(eigenaar), en = wijzers(engels);
  assert.equal(nl.length, en.length); assert.ok(nl.length > 250, `${nl.length}`);
  for (const w of [...nl, ...en]) { assert.match(w.titel, /\p{L}{2}/u); assert.doesNotMatch(JSON.stringify(w), /[\ue000-\uf8ff]|<\/?\w|\$\{|undefined/, w.titel); assert.match(w.naar, /^(#\w|\/)/); assert.ok(w.pad.length || w.soort === "scherm", w.titel); }
  // Elk onderdeel van Instellingen en elke soort melding staat erin.
  const html = fs.readFileSync("web/index.html", "utf8"), naar = new Set(nl.map((w) => w.naar));
  for (const m of html.matchAll(/<a href="(#instellingen\/\w+)" data-sec=/g)) assert.ok(naar.has(m[1]), m[1]);
  for (const s of soorten()) assert.equal(nl.some((w) => w.titel === s.naam), !s.deel, s.naam);
  assert.ok(wijzers({ ...eigenaar, delen: ["team"] }).some((w) => w.naar === "#deel/team/verlof"), "wat bij een onderdeel hoort, staat er pas als dat aan is");
});

test("gewone woorden vinden de goede instelling, ook met een ander woord en in het Engels", () => {
  for (const [vraag, goed] of [["stille uren", /#instellingen\/meldingen Stille uren/], ["wachtwoord veranderen", /wachtwoord/i], ["2fa", /#instellingen\/\w+ /], ["dark mode", /donker|kleur|weergave|licht/i], ["taal", /Taal/], ["vakantie", /afwezig|weg|vakantie/i]] as const)
    assert.ok(eerste(vraag).some((x) => goed.test(x)), `${vraag}: ${eerste(vraag)}`);
  assert.ok(eerste("quiet hours", true, engels).some((x) => /Quiet hours/i.test(x)));
  assert.ok(eerste("quiet hours").some((x) => /Stille uren/.test(x)), "zoeken gaat in alle talen, tonen in de jouwe");
  assert.deepEqual(eerste("bestaatnietwoord"), []);
});

test("een vraag aan de assistent wijst de weg, een vraag over je gegevens niet", () => {
  assert.ok(eerste("Waar zet ik meldingen uit?", false)[0].startsWith("#instellingen/meldingen"), `${eerste("Waar zet ik meldingen uit?", false)}`);
  assert.ok(eerste("How do I change my password?", false, engels).some((x) => /password/i.test(x)));
  assert.deepEqual(eerste("Wanneer komt de monteur voor de cv-ketel?", false), []);
});

test("wat alleen voor de eigenaar is, ziet een ander niet", () => {
  const voor = wijzers(lid), alles = wijzers(eigenaar);
  assert.ok(alles.length > voor.length); assert.ok(!voor.some((w) => w.als.includes("eigenaar") || w.als.includes("kosten")));
  const geheim = alles.filter((w) => w.als.includes("eigenaar"));
  for (const w of geheim.slice(0, 40)) assert.ok(!zoekWijzer(w.titel, lid, true).some((x) => x.w.als.includes("eigenaar")), w.titel);
});

test("technisch beheer: de eigenaar vindt waar hij het geeft, de beheerder wat hij kan doen, en een ander niets", () => {
  const van = (k: object) => wijzers({ ...lid, ...k }).filter((w) => w.naar === "#instellingen/techniek" && w.soort !== "hulp").map((w) => w.titel), baas = van({ eigenaar: true, techniek: true }), beheer = van({ techniek: true });
  assert.ok(baas.includes("Wat het extra mag kosten") && !baas.includes("Servers") && !baas.includes("Versie"), baas.join(", ")); assert.ok(beheer.includes("Versie") && beheer.includes("Servers") && !beheer.includes("Wat het extra mag kosten"), beheer.join(", "));
  assert.deepEqual(van({}).filter((t) => t !== "Wie het technisch beheer doet"), []);
});
