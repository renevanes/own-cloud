/** Hoe een wikipagina is opgeschreven: lezen en weer schrijven geeft altijd hetzelfde, ook bij rommel. */
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error gewone JavaScript, dezelfde code als in de webapp
import * as W from "../web/shared/wikitekst.js";

const rond = (r: string): string => { const b = W.leesRegel(r); return W.schrijfRegel(b, b.soort === "rij" ? W.leesVakken(r).map((c: { s: string }) => W.leesStukjes(c.s, true)) : W.stukjesVan(r, b)); };

test("elke soort regel blijft bij lezen en schrijven precies wat hij was", () => {
  for (const r of ["", "tekst", "# Kop", "### K __vet__", "- punt", "  - [x] klaar *nu*", "    1. diep", ">i let __op__", ">! - punt in een vak", "> citaat", "\tcode * [x]", "|= a | b |", "| __a__ | b \\| c |  |", "---", "{inhoud}", "![on\\]der](bijlage:12 breed)",
    "[tekst __vet__](https://a.nl/x_y__z)", "[[#deel/wiki/12 Naam \\] x]] en", "\\- geen punt", "\\# x", "`co*de` a\\_b", "\\1. x"]) assert.equal(rond(r), r);
  assert.deepEqual(W.leesRegel("  - [x] klaar"), { soort: "vink", vak: "", diep: 1, voor: 8, aan: true }); assert.equal(W.leesRegel(">v ## Goed").soort, "kop2"); assert.equal(W.leesRegel(">v ## Goed").vak, "goed");
});

test("wat niet klopt is gewone tekst, en een gevaarlijk adres wordt nooit een link", () => {
  assert.deepEqual(W.leesStukjes("a * b __ c").map((x: any) => [x.t, x.m]), [["a * b __ c", 0]]);
  for (const s of ["[x](javascript:alert(1))", "[x](data:text/html,y)", "[x](//kwaad.test)"]) assert.deepEqual(W.leesStukjes(s).map((x: any) => [x.t, x.l]), [[s, ""]]);
  assert.deepEqual(W.leesStukjes("a__b *c__ d*").map((x: any) => [x.t, x.m]), [["a", 0], ["b ", 1], ["c", 3], [" d", 2]]);
});

test("gewone tekst, kopjes, verwijzingen, bijlagen en vinkjes", () => {
  assert.equal(W.kaleTekst(W.uitGewoon("- a\n# b * _\n1. x\n---\n| y")), "- a\n# b * _\n1. x\n---\n| y"); assert.ok(W.uitGewoon("- a\n# b").split("\n").every((r: string) => W.leesRegel(r).soort === "tekst"));
  assert.equal(W.kaleTekst("# a\n- [x] b __c__ [[#deel/wiki/1 Jan]]\n| a | b |\n![plaat](bijlage:3)\n---"), "a\nb c Jan\na  b\nplaat\n");
  assert.deepEqual(W.kopjes("# Een\ntekst\n### Drie *x*\n#geen"), [{ diep: 1, tekst: "Een", regel: 0 }, { diep: 3, tekst: "Drie x", regel: 2 }]);
  assert.deepEqual(W.adressenIn("[a](#taken/3) [[#deel/wiki/12 x]] `[b](#taken/4)` [c](https://a.nl/#x)\n| [d](#notities/5) |"), ["#taken/3", "#deel/wiki/12", "#notities/5"]);
  assert.deepEqual(["#deel/wiki/12", "#taken/3", "#deel/tickets/7", "#instellingen/delen", "#deel/chat"].map(W.dingVan), [{ soort: "wiki", id: "12" }, { soort: "taken", id: "3" }, { soort: "tickets", id: "7" }, null, null]);
  assert.deepEqual(W.bijlagenIn("![a](bijlage:3 breed) [b](bijlage:4) ![c](bijlage:3)"), [3, 4]);
  assert.equal(W.zetVink(">i   - [ ] ab", true), ">i   - [x] ab"); assert.equal(W.zetVink("gewoon", true), null);
});

test("duizenden willekeurige teksten: niets raakt kwijt en alles komt hetzelfde terug", () => {
  const L = ["a", "b ", " ", "*", "_", "`", "~", "[", "]", "|", "\\", "#", "-", "1", ".", "é", "😀", ")", "(", "x", ">"]; let zaad = 7; const rnd = (n: number) => (zaad = (zaad * 1103515245 + 12345) % 2147483648) % n;
  const woord = (n: number) => Array.from({ length: n }, () => L[rnd(L.length)]).join("");
  for (let k = 0; k < 20_000; k++) {
    const st = Array.from({ length: rnd(5) }, () => (rnd(9) === 0 ? { t: W.LOS, m: rnd(8), l: "", b: "[[#deel/wiki/3 n\\|\\]m]]" } : { t: woord(1 + rnd(4)), m: rnd(16), l: rnd(4) === 0 ? "https://x.nl/a__b" : "" }));
    const b = [{ soort: "tekst", vak: "" }, { soort: "punt", vak: "", diep: 1 }, { soort: "tekst", vak: "info" }, { soort: "kop2", vak: "" }, { soort: "rij", vak: "" }][rnd(5)], s = W.schrijfRegel(b, b.soort === "rij" ? [st, []] : st);
    assert.equal(W.leesRegel(s).soort, b.soort, s); assert.equal(rond(s), s);
    const zie = (x: any[]) => W.netjes(x).map((y: any) => [y.m & 8 && !y.b ? y.t.replaceAll("`", "'") : y.t, y.b ? y.m & 7 : y.m, y.l]); if (b.soort !== "rij") assert.deepEqual(zie(W.stukjesVan(s)), zie(st), s);
    const rommel = woord(rnd(14)); for (const x of W.leesStukjes(rommel)) assert.equal(rommel.slice(x.van, x.van + x.s.length), x.s); rond(rommel);
  }
});

test("een rare regel zonder eind is meteen gelezen, hoe lang hij ook is", () => {
  const vul = (s: string) => s.repeat(Math.ceil(200_000 / s.length)), begin = performance.now();
  for (const s of ["[" + vul("`Z`"), vul("[[#"), vul("[[#a b"), vul("]("), vul("[`"), vul("[a` "), vul("`a` "), vul("** "), vul("~~_"), vul("[x](https://a"), "| " + vul("\\|a`|`"), "# " + vul("[`x"), "![" + vul("\\a"), vul("(bijlage:1")]) { W.kaleTekst(s); W.adressenIn(s); W.bijlagenIn(s); W.kopjes(s); }
  assert.ok(performance.now() - begin < 10_000);
});
