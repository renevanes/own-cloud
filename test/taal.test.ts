import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import { parse } from "acorn";
import { vertaalJs, vertaalTekst } from "../src/taal/bron.js";
import { taalSchermen, taalVan, TALEN, vertaalBestand } from "../src/taal/index.js";
import { kapot, ontbreekt, teksten } from "../src/taal/nakijken.js";
import { TALEN as KEUZE } from "../web/shared/talen.js";
import { icoonBij } from "../web/shared/knopiconen.js";

test("elke tekst heeft in elke taal een vertaling", () => {
  const mist = ontbreekt(), lijst = mist.slice(0, 40).map((m) => `  ${m.taal}  ${m.bestand}: ${m.sleutel}`).join("\n");
  const uitleg = `${mist.length} teksten zonder vertaling. Draai: npm run taal -- bij, en vul ze in (taal/LEESMIJ.md).\n${lijst}`;
  // Bij een voorstel en op je eigen computer telt het mee. Een uitgave houden we er niet voor tegen: die tekst staat dan even in het Nederlands.
  if (process.env.GITHUB_ACTIONS && process.env.GITHUB_EVENT_NAME !== "pull_request") { if (mist.length) console.warn(uitleg); return; }
  assert.equal(mist.length, 0, uitleg);
});

test("vertalingen houden de ingevulde waarden en de opmaak", () => assert.deepEqual(kapot(), []));

test("de keuzelijst kent dezelfde talen als de map taal", () => assert.deepEqual(KEUZE.map(([code]) => code).sort(), [...TALEN].sort()));

test("elk scherm is ook vertaald geldige code", () => {
  for (const bestand of teksten().keys()) for (const taal of TALEN) {
    const uit = vertaalBestand(taal, bestand, fs.readFileSync(bestand, "utf8"));
    if (bestand.endsWith(".js")) assert.doesNotThrow(() => parse(uit, { ecmaVersion: "latest", sourceType: "module" }), `${taal} ${bestand}`);
  }
});

const EN: Record<string, string> = {
  "Van {0} tot {1}": "From {0} to {1}", "Zie <a>deze pagina</a> voor {0}.": "For {0}, see <a>this page</a>.", "Weggooien": "Discard", "{0} {1}": "x", "taak": "task", "taken": "tasks", "Titel": "Title", "'s": "s", "foto{0}": "photo{0}",
};
const js = (bron: string) => vertaalJs(bron, (s) => EN[s], "en-GB");

test("alleen tekst wordt vertaald, code en gegevens niet", () => {
  assert.equal(js('zeg("Weggooien")'), 'zeg("Discard")');
  assert.equal(js("a = `Van ${x} tot ${y}`"), "a = `From ${x} to ${y}`");
  assert.equal(js('a = "Van " + x + " tot " + y'), "a = `From ${x} to ${y}`");
  assert.equal(js('a = `${n} ${n === 1 ? "taak" : "taken"}`'), 'a = `${n} ${n === 1 ? "task" : "tasks"}`');
  assert.equal(js('a = `<i class="${x ? "taak" : "taken"}">Weggooien</i>`'), 'a = `<i class="${x ? "taak" : "taken"}">Discard</i>`', "een class is geen tekst");
  assert.equal(js("a = `Zie <a href=\"${u}\">deze pagina</a> voor ${n}.`"), "a = `For ${n}, see <a href=\"${u}\">this page</a>.`", "andere volgorde");
  assert.equal(js('a = `<b title="Titel">${esc(onderwerp)}</b>`'), 'a = `<b title="Title">${esc(onderwerp)}</b>`');
  assert.equal(js("a = `foto${n === 1 ? \"\" : \"'s\"}`"), 'a = `photo${n === 1 ? "" : "s"}`');
  for (const zelfde of ['x === "taak"', 'knop("taak", x)', 'localStorage.setItem("k", x ? "taak" : "taken")', '({ taak: 1 })', '["taak"].includes(x)', 'icoon("taken")', 'import "Weggooien"', "// taal: niet vertalen\nzeg(\"Weggooien\")"]) assert.equal(js(zelfde), zelfde);
  assert.equal(js('d.toLocaleDateString("nl-NL") + n.toFixed(2).replace(".", ",")'), 'd.toLocaleDateString("en-GB") + n.toFixed(2).replace(".", ".")');
  assert.equal(vertaalTekst("<p>Weggooien</p><!-- Weggooien --><style>a{}</style>", (s) => EN[s]), "<p>Discard</p><!-- Weggooien --><style>a{}</style>");
});

test("de taal komt van de keuze, anders van het toestel, anders Nederlands", () => {
  const t = (accept?: string, cookie?: string) => taalVan({ headers: { "accept-language": accept, cookie } });
  assert.equal(t(), "nl");
  assert.equal(t("en-US,en;q=0.9"), "en");
  assert.equal(t("nl-NL,nl;q=0.9,en;q=0.8"), "nl");
  assert.equal(t("de-DE,de;q=0.9,en;q=0.8,nl;q=0.5"), "en");
  assert.equal(t("fr"), "nl");
  assert.equal(t("en", "a=1; taal=nl"), "nl");
  assert.equal(t("nl", "taal=xx"), "nl");
});

test("schermen gaan in de taal van de kijker de deur uit", async () => {
  const app = Fastify();
  taalSchermen(app, path.resolve("web"), "web");
  app.get("/*", async () => "gewoon");
  const haal = (url: string, headers: Record<string, string> = {}) => app.inject({ url, headers });
  const en = await haal("/", { "accept-language": "en" });
  assert.match(en.body, /<html lang="en"/); assert.match(en.body, />Sign in</); assert.equal(en.headers.vary, "Accept-Language, Cookie");
  assert.equal((await haal("/", { "accept-language": "en", "if-none-match": String(en.headers.etag) })).statusCode, 304);
  assert.equal((await haal("/", { "accept-language": "nl" })).body, "gewoon", "Nederlands is het bestand zelf");
  assert.equal((await haal("/..%2fpackage.json.js", { "accept-language": "en" })).body, "gewoon");
  assert.match(String((await haal("/taal/kies/en")).headers["set-cookie"]), /^taal=en; Path=\/; Max-Age=31536000/);
  assert.match(String((await haal("/taal/kies/auto")).headers["set-cookie"]), /Max-Age=0/);
  assert.equal((await haal("/taal/kies/xx")).statusCode, 404);
  await app.close();
});

test("Engelse knoppen krijgen ook een icoon", () => {
  const g = globalThis as { document?: unknown }, was = g.document;
  g.document = { documentElement: { lang: "en" } };
  try { for (const [knop, icoon] of [["Reply all", "allen"], ["Reply", "antwoord"], ["Delete", "prullenbak"], ["Move to inbox", "inbox"], ["Sign out", "uit"], ["Turn on notifications", "aanuit"], ["Save", "bewaar"], ["New appointment", "plus"]]) assert.equal(icoonBij(knop), icoon, knop); }
  finally { g.document = was; }
});
