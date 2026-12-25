/** Veilig openen: nagemaakte namen, trucs in een adres, en links vinden in een bericht. De gevallen komen uit René Tools. */
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error gewone webmodule
import { controleer, gemengd, leesbaar, skelet, tikfouten, zoekLinks } from "../web/uitbreidingen/veilig-openen/controle.js";

interface B { soort: string; ernst: string; merk?: string; echt?: string; domein?: string }
const bev = (u: string, soort: string) => (controleer(u).bevindingen as B[] | undefined)?.find((b) => b.soort === soort);
const heeft = (u: string, soort: string, ernst?: string) => { const b = bev(u, soort); assert.ok(b, `${u} → ${soort}: ${JSON.stringify(controleer(u))}`); if (ernst) assert.equal(b.ernst, ernst, u); };
const niet = (u: string, soort: string) => assert.equal(bev(u, soort), undefined, `${u} zonder ${soort}`);

test("eigen adressen van bekende organisaties zijn schoon", () => {
  for (const u of ["https://www.rabobank.nl/particulieren", "https://mijn.ing.nl/login", "https://www.belastingdienst.nl/", "https://www.google.be/", "https://www.bol.com/nl/nl/", "https://login.microsoftonline.com/", "https://www.postnl.nl/track-and-trace/", "https://wetten.overheid.nl/", "https://www.dhl.fr/", "https://nl.wikipedia.org/wiki/Phishing"])
    assert.equal(controleer(u).oordeel, "geen", u);
  assert.equal(controleer("https://www.rabobank.nl/").officieel, "Rabobank"); assert.equal(controleer("https://rabobank.github.io/").officieel, undefined);
  for (const [u, s] of [["https://www.revolution.com/", "merknaam"], ["https://www.revolution.com/", "lijkt"], ["https://live.nl/", "lijkt"], ["https://boi.com/", "lijkt"], ["https://www.abnormal.nl/", "merknaam"]]) niet(u, s);
});

test("nagemaakte namen", () => {
  heeft("https://rabobank.nl.secure-login.com/", "merkvoor", "hoog"); heeft("https://www.ing.nl.evil.example/", "merkvoor", "hoog");
  for (const u of ["https://rab0bank.nl/", "https://rabobank.xyz/", "https://paypa1.com/", "https://rnenzis.nl/"]) heeft(u, "lijkt", "hoog");
  heeft("https://raboban.nl/", "lijkt"); heeft("https://finance.com/", "lijkt", "midden"); heeft("https://ideal-living.com/", "merknaam", "midden"); heeft("https://p0stnl-pakket.nl/", "merklijkt", "hoog");
  for (const u of ["https://paypallogin.com/", "https://mijn-rabo-veilig.nl/", "https://postnl-bezorging.top/", "https://rabobankhulp.nl/", "https://dhl-pakket.web.app/"]) heeft(u, "merknaam", "hoog");
  const b = bev("https://rabobank.nl.secure-login.com/", "merkvoor")!; assert.deepEqual([b.merk, b.echt, b.domein], ["Rabobank", "rabobank.nl", "secure-login.com"]);
  assert.equal(skelet("раypal"), skelet("paypal")); assert.ok(gemengd("аpple") && !gemengd("apple") && !gemengd("москва")); assert.equal(tikfouten("rabobank", "raboabnk"), 1);
  assert.equal(leesbaar("xn--mnchen-3ya.de"), "münchen.de"); assert.equal(leesbaar("xn--pple-43d.com"), "аpple.com");
});

test("trucs in een adres", () => {
  for (const [u, s, e] of [["https://www.rabobank.nl@evil.example/", "apenstaart", "hoog"], ["http://3232235777/", "ipverstopt", "hoog"], ["http://192.168.1.1/", "ipintern", "midden"], ["http://8.8.8.8/", "ip", "midden"], ["http://example.org/", "http", "midden"],
    ["https://example.org:8443/", "poort", "midden"], ["https://bit.ly/3abcd", "verkorter", "midden"], ["https://iemand.github.io/inloggen", "platform", "laag"], ["https://example.top/", "extensie", "laag"], ["https://setup.zip/", "bestandsnaam", "midden"],
    ["https://example.org/app/update.apk", "app", "hoog"], ["https://example.org/Factuur.exe", "programma", "midden"], ["https://example.org/foto.zip", "archief", "laag"], ["https://example.org/r?url=https://evil.example/x", "doorsturen", "midden"],
    ["https://xn--pple-43d.com/", "alfabet", "hoog"], ["https://xn--mnchen-3ya.de/", "internationaal", "laag"], ["https://exa\u200bmple.org/", "onzichtbaar", "hoog"], ["https://ex%61mple.org/", "procent", "hoog"], ["https://a.b.c.d.e.example.org/", "lang", "midden"],
    ["https://router.local/", "ipintern", "midden"], ["https://inloggen-bank.nl/", "lokwoord", "laag"], ["https:\\\\example.org\\x", "schuin", "midden"]]) heeft(u, s, e);
  niet("https://example.org/r?url=https://www.example.org/x", "doorsturen");
  assert.deepEqual([controleer("javascript:alert(1)").reden, controleer("intent://scan/#Intent").reden, controleer("https://").reden], ["geen-web", "geen-web", "ongeldig"]);
  assert.equal(controleer("rabo-veilig.nl/inloggen").url, "https://rabo-veilig.nl/inloggen"); assert.equal(controleer("https://www.ing.nl@evil.example/").url, "https://evil.example/");
  assert.equal(controleer("rabobank.nl:443/x").url, "https://rabobank.nl/x");
});

test("links in een bericht", () => {
  assert.deepEqual(zoekLinks("Uw pakket ligt klaar: https://postnl-bezorging.top/track?id=12. Groet, PostNL"), ["https://postnl-bezorging.top/track?id=12"]);
  assert.deepEqual(zoekLinks("Ga naar rabo-veilig.nl/inloggen en bevestig je pas."), ["rabo-veilig.nl/inloggen"]);
  assert.deepEqual(zoekLinks("Log in op rabobank.nl.pas-check.example/nu."), ["rabobank.nl.pas-check.example/nu"]);
  const z = zoekLinks("zie (https://nl.wikipedia.org/wiki/Phishing_(fraude)) en www.ing.nl, of mijn.ing.nl"); assert.equal(z.length, 3); assert.ok(z[0].endsWith("Phishing_(fraude)"));
  assert.deepEqual(zoekLinks("Om 10.30 uur bijv.dit, factuur.pdf en jan@voorbeeld.nl"), []); assert.deepEqual(zoekLinks(""), []);
  assert.equal(zoekLinks(Array.from({ length: 30 }, (_, i) => `https://x${i}.nl`).join(" ")).length, 10);
  const t = Date.now(); for (const s of ["a.".repeat(10_000), "https://".repeat(2500), "-a".repeat(10_000), "a-".repeat(10_000)]) { zoekLinks(s); controleer(s); } assert.ok(Date.now() - t < 3000, `snel genoeg (${Date.now() - t} ms)`);
});
