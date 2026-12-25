import test from "node:test";
import assert from "node:assert/strict";
const { platteTekst } = await import("../src/platteTekst.js");
test("opgemaakte tekst wordt gewone tekst, zonder scripts en opmaak", () => {
  assert.equal(platteTekst("<head><title>x</title></head><p>Hallo <b>Rene</b></p><p>Tot&nbsp;zo &amp; dag</p>"), "Hallo Rene\nTot zo & dag");
  assert.equal(platteTekst("a<scr<script>x</script>ipt>b<STYLE>p{}</STYLE >c"), "axipt>bc");
  assert.equal(platteTekst("1 < 2 en &lt;b&gt; &#233; &#xE9; &amp;lt; &onzin;"), "1 < 2 en <b> é é &lt; &onzin;");
  assert.equal(platteTekst("open <a href="), "open"); assert.equal(platteTekst("<script>alert(1)"), "");
  const t = Date.now(); platteTekst("<".repeat(300_000)); platteTekst("<head>".repeat(100_000)); assert.ok(Date.now() - t < 2000);
});
