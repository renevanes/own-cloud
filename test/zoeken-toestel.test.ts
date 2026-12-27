/** Zoeken zonder verbinding (web/sw-zoeken.js): wat je cloud als eerste aanwijst, staat ook op het toestel bovenaan. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zoeken-toestel-"));
process.env.DATA_DIR = tmp;
const { db } = await import("../src/db.js");
const { wijzers, wijzersMee, zoekWijzer } = await import("../src/wegwijzer/index.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const eigenaar = { eigenaar: true, kosten: true, app: false, taal: "nl" }, lid = { ...eigenaar, eigenaar: false, kosten: false }, engels = { ...eigenaar, taal: "en" };
type Regel = { titel: string; sub: string; tekst: string; naar: string; plek?: string; woorden: string; alleen?: string };
const toestel = vm.createContext({ console });
vm.runInContext(`${fs.readFileSync("web/sw-zoeken.js", "utf8")}\nthis.zoek = (lijst, q) => zoekInApp({ ...lijst, items: lijst.items.map((x) => ({ ...x, p: [plat(x.titel), x.woorden, plat(x.sub), plat(x.tekst)] })) }, plat(q).split(/\\s+/)); this.rond = rondom; this.kaal = zonderOpmaak;`, toestel);
const { zoek, rond, kaal } = toestel as unknown as { kaal: (html: string) => string; zoek: (lijst: object, q: string) => { totaal: number; items: Regel[] }; rond: (tekst: string, woord: string) => string };

test("een gewone vraag wijst op het toestel naar dezelfde instelling als in je cloud, in elke taal", () => {
  for (const [k, vragen] of [[eigenaar, ["stille uren", "handtekening", "wachtwoord", "donker", "taal", "vakantie", "quiet hours", "waar zet ik mijn handtekening", "kosten", "back-up"]], [engels, ["quiet hours", "signature", "password", "dark mode", "where is my backup"]], [lid, ["wachtwoord", "meldingen", "handtekening"]]] as const) {
    const lijst = wijzersMee(k); assert.equal(lijst.items.length, wijzers(k).length);
    for (const v of vragen) {
      const hier = zoek(lijst, v).items.map((x) => `${x.naar} ${x.titel}`), daar = zoekWijzer(v, k, true).map(({ w }) => `${w.naar} ${w.titel}`);
      assert.ok(daar.length, v); assert.ok(hier.slice(0, 4).includes(daar[0]), `${k.taal} ${v}: ${daar[0]} staat niet bij ${JSON.stringify(hier.slice(0, 4))}`);
    }
  }
  assert.equal(zoek(wijzersMee(eigenaar), "bestaatnietwoord").totaal, 0);
});

test("wat alleen voor de eigenaar is, gaat niet mee naar het toestel van iemand anders", () => {
  const adressen = (k: typeof eigenaar) => new Set(wijzersMee(k).items.map((x) => x.naar)); assert.ok(adressen(eigenaar).has("#instellingen/gebruikers")); assert.ok(!adressen(lid).has("#instellingen/gebruikers"));
});

test("van een opgemaakte mail telt alleen de tekst, en elk teken wordt één keer omgezet", () => {
  assert.equal(kaal("<head><title>nee</title></head ><style>p{}</style><p>Jan&#39;s &amp; Els&#x27; caf\u00e9&nbsp;&lt;3 &onzin; </p><script>nee()</script >").trim(), "Jan's & Els' caf\u00e9 <3 &onzin;"); assert.equal(kaal("&amp;#39; &amp;lt;b&amp;gt;"), "&#39; &lt;b&gt;");
});

test("onder een resultaat staat het stukje met het gezochte woord vooraan", () => {
  assert.equal(rond("Kort en Lissabon", "lissabon"), "Kort en Lissabon"); assert.equal(rond(`${"woord ".repeat(30)}naar Lissabón toe`, "lissabon"), "…naar Lissabón toe"); assert.equal(rond(`${"a".repeat(40)}lissabon`, "lissabon"), `${"a".repeat(40)}lissabon`);
});
