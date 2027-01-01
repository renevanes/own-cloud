/** Een website kan een venster openen met een knop die dat venster weer sluit. De browser antwoordt dan soms nooit meer op de tik; de taak moet toch gewoon verder. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { nepWebsite } from "./helpers/nep-website.js";
import { maakHok } from "./helpers/webbrowser.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webvenster-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { Browser, bron, kanNiet } = await import("../src/webtaken/browser.js");
const { Lijn, VensterDicht } = await import("../src/webtaken/cdp.js");
const { nagebootst } = await import("../src/webtaken/poortwachter.js");

const er = maakHok(tmp); if (er) Object.assign(bron, er); bron.geheugen = () => ({ vrij: 3000, totaal: 4000 });
const skip = !er ? "geen browser op deze computer" : kanNiet() === "slot" ? "deze computer kan het hok niet maken" : false;
if (skip && process.env.CI) throw new Error(`de proeven met webtaken draaien niet: ${skip}`);

test("gaat een venster dicht, dan wacht niets meer op een antwoord uit dat venster; de rest loopt door", async () => {
  const naar = new PassThrough(), van = new PassThrough(), l = new Lijn(naar, van), zeg = (o: object) => van.write(`${JSON.stringify(o)}\0`);
  const uit = (p: Promise<unknown>) => p.then(() => "goed", (e: Error) => (e instanceof VensterDicht ? `dicht ${e.aangekomen}` : e.message));
  const weg = uit(l.stuur("a", {}, "S1")), blijft = uit(l.stuur("b", {}, "S2")), browser = uit(l.stuur("c")), laat = uit(l.stuur("d", {}, "S1"));
  zeg({ id: 4, error: { code: -32001, message: "Session with given id not found." } }); zeg({ method: "Target.detachedFromTarget", params: { sessionId: "S1" } });
  assert.deepEqual([await laat, await weg], ["dicht false", "dicht true"]);
  zeg({ id: 2, result: {} }); zeg({ id: 3, error: { code: -32000, message: "iets anders" } }); assert.deepEqual([await blijft, await browser], ["goed", "iets anders"]); l.sluit();
});

/** Wat we van de binnenkant nodig hebben om het zwijgen na te bootsen. */
interface Binnen { bladen: { sessie: string }[]; lijn: { lees: (b: Buffer) => void; stuur: <T>(method: string, params: object, sessie?: string) => Promise<T> } }

test("een knop die zijn eigen venster sluit: de tik telt, ook als de browser daarna zwijgt, en er wordt niet nog eens geklikt", { skip, timeout: 60_000 }, async (t) => {
  const site = await nepWebsite(); nagebootst.poort = site.poort;
  const b = await Browser.start({ sessie: { opslag: {}, koekjes: [{ name: "ingelogd", value: "ja", domain: "leverancier.test", path: "/", expires: -1, httpOnly: false, secure: false, session: true }] } }), x = b as unknown as Binnen;
  t.after(async () => { await b.stop(); await site.sluit(); fs.rmSync(tmp, { recursive: true, force: true }); });
  // Op een drukke computer komt het antwoord af en toe niet. Hier nooit: na `nog` antwoorden uit het tweede venster (de muis erheen en indrukken) raakt de rest weg.
  let doof = "", nog = 0; const lees = x.lijn.lees.bind(x.lijn); x.lijn.lees = (ruw) => { const m = JSON.parse(ruw.toString()) as { id?: number; sessionId?: string }; if (!doof || m.id === undefined || m.sessionId !== doof || nog-- > 0) lees(ruw); };
  const open = async () => {
    doof = ""; await x.lijn.stuur("Runtime.evaluate", { userGesture: true, expression: "window.open('/venster', '_blank', 'width=300,height=300')" }, x.bladen[0].sessie);
    for (const eind = Date.now() + 10_000; x.bladen.length < 2;) { assert.ok(Date.now() < eind, "er kwam geen venster"); await new Promise((k) => setTimeout(k, 20)); }
    await b.rust(); return x.bladen[1].sessie;
  };
  const dicht = async (wat: string) => { assert.equal((await b.rust()).titel, "Overzicht", wat); assert.equal(x.bladen.length, 1, wat); };
  await b.ga("http://leverancier.test/overzicht"); await b.rust();

  const s = await open(), { result } = await x.lijn.stuur<{ result: { value: { x: number; y: number } } }>("Runtime.evaluate", { returnByValue: true, expression: "(() => { const r = document.querySelector('button').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()" }, s);
  doof = s; nog = 2; await b.tik(result.value.x, result.value.y); await dicht("zelf getikt");

  const s2 = await open(); await b.robot("zoek", { rol: "knop", plek: "button<body", nr: 0, tekst: "Sluiten" }, "deze"); doof = s2; nog = 0;
  assert.deepEqual(await b.robot("klik", { rol: "knop", plek: "button<body", nr: 0, tekst: "Sluiten" }), { ok: true }); await dicht("nagedaan door je server");
});
