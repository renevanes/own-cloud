import { test } from "node:test";
import assert from "node:assert/strict";
import { artikelUit } from "../src/luisteren/artikel.js";
import { blokken, lees, tekens } from "../src/luisteren/tekst.js";

test("tekens, tekensets en een vijandige pagina", () => {
  assert.equal(tekens("Oekra&amp;iuml;ense slagkracht | Ol&amp;eacute;"), "Oekraïense slagkracht | Olé"); assert.equal(tekens("met &amp;#233;&amp;#xE9;n stap &amp;onbekend; blijft"), "met één stap &onbekend; blijft");
  assert.equal(tekens("AT&T"), "AT&T"); assert.equal(tekens("Tom &Jerry"), "Tom &Jerry");
  const latijn = Buffer.from('<?xml version="1.0" encoding="iso-8859-1"?><t>Café</t>', "latin1"); assert.match(lees(latijn, "text/xml"), /Café/);
  assert.match(lees(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<t>Bóm</t>", "utf16le")]), ""), /Bóm/);
  assert.deepEqual(blokken("<h2>Kop</h2><p>Tekst &amp; meer</p><img src=x><blockquote><p>Citaat</p></blockquote><ul><li>een</li></ul><script>slecht()</script>"), [{ s: "h", t: "Kop" }, { s: "p", t: "Tekst & meer" }, { s: "q", t: "Citaat" }, { s: "li", t: "een" }]);
  // Een kapotte of vijandige pagina mag niet blijven hangen.
  for (const x of ["<item>".repeat(50_000), "<![CDATA[".repeat(50_000), "<p ".repeat(100_000)]) { const t = Date.now(); blokken(x); assert.ok(Date.now() - t < 1500, `${Date.now() - t} ms`); }
});

test("artikel uit een pagina: eigen gegevens van de site eerst, anders het artikel zelf", () => {
  assert.deepEqual(artikelUit(`<script type="application/ld+json">{"@graph":[{"articleBody":"Eerste alinea.\\nTweede &amp; laatste."}]}</script><p>Menu</p>`), [{ s: "p", t: "Eerste alinea." }, { s: "p", t: "Tweede & laatste." }]);
  assert.deepEqual(artikelUit("<main><p>Dit is een gewone zin.</p><p>Delen</p></main>"), [{ s: "p", t: "Dit is een gewone zin." }]);
  assert.deepEqual(artikelUit('<script type="application/ld+json">{kapot</script>'), []);
});
