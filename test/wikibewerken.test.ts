/** Wat er met een wikipagina gebeurt als je typt, op Enter drukt, iets weghaalt of plakt (web/uitbreidingen/wiki/bewerken.js). Zonder scherm. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// In de app staat wat uit /shared komt in de bundel; hier wijst het naar het bestand zelf.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wikibewerken-")); after(() => fs.rmSync(tmp, { recursive: true, force: true }));
fs.writeFileSync(path.join(tmp, "bewerken.mjs"), fs.readFileSync("web/uitbreidingen/wiki/bewerken.js", "utf8").replaceAll('"/shared/', `"${pathToFileURL(path.resolve("web/shared"))}/`));
const b = await import(pathToFileURL(path.join(tmp, "bewerken.mjs")).href), { CODE, CURSIEF, VET, leesRegel, zonderTekst } = await import("../web/shared/wikitekst.js" as string);
type Uit = { regels: string[]; van: { r: number; o: number }; tot: { r: number; o: number }; kies?: boolean };
/** Een pagina met | waar de cursor staat, of ⟦ ⟧ om wat gekozen is. Zo leest een proef als wat je ziet. */
const lees = (t: string) => { const regels = t.split("\n"), zoek = (k: string) => { const r = regels.findIndex((x) => x.includes(k)); if (r < 0) return null; const i = regels[r].indexOf(k); regels[r] = regels[r].replace(k, ""); return { r, i }; }, a = zoek("⟦") ?? zoek("‸")!, z = zoek("⟧") ?? a, o = (p: { r: number; i: number }) => ({ r: p.r, o: b.vanTeken(regels[p.r], p.i) }); return { regels, van: o(a), tot: o(z) }; };
const toon = (u: Uit) => { const regels = u.regels.slice(), zet = (p: { r: number; o: number }, k: string) => { const i = b.naarTeken(regels[p.r], p.o); regels[p.r] = regels[p.r].slice(0, i) + k + regels[p.r].slice(i); }; if (u.van.r === u.tot.r && u.van.o === u.tot.o) zet(u.van, "‸"); else { zet(u.tot, "⟧"); zet(u.van, "⟦"); } return regels.join("\n"); };
const doe = (t: string, f: (x: Uit) => Uit) => toon(f(lees(t)));
const enter = (t: string, zacht = false) => doe(t, (x) => b.enter(x.regels, x.van, zacht)), weg = (t: string) => doe(t, (x) => b.weg(x.regels, x.van, x.tot)), terug = (t: string) => doe(t, (x) => b.terug(x.regels, x.van.r)), vooruit = (t: string) => doe(t, (x) => b.vooruit(x.regels, x.van.r));

test("Enter: een lijst gaat door, een lege regel stopt ermee, en na een kop komt gewone tekst", () => {
  assert.equal(enter("een‸twee"), "een\n‸twee"); assert.equal(enter("- een‸"), "- een\n- ‸"); assert.equal(enter("- [x] klaar‸"), "- [x] klaar\n- [ ] ‸"); assert.equal(enter("1. a‸b"), "1. a\n1. ‸b");
  assert.equal(enter("- een\n  - ‸"), "- een\n- ‸"); assert.equal(enter("- een\n- ‸"), "- een\n‸"); assert.equal(enter("## Kop‸"), "## Kop\n‸"); assert.equal(enter("## ‸Kop"), "\n## ‸Kop"); assert.equal(enter("## Ko‸p"), "## Ko\n‸p");
  assert.equal(enter(">i let op‸"), ">i let op\n>i ‸"); assert.equal(enter(">i let op\n>i ‸"), ">i let op\n‸"); assert.equal(enter(">i - ‸"), ">i ‸"); assert.equal(enter("- een‸", true), "- een\n‸"); assert.equal(enter("---‸"), "---\n‸");
  assert.equal(enter("__ve‸t__ na"), "__ve__\n‸__t__ na"); assert.equal(enter("\tcode‸"), "\tcode\n\t‸"); assert.equal(enter("\tcode\n\t‸"), "\tcode\n‸");
  assert.equal(enter("| a | b‸ |"), "| a | b |\n|  | ‸ |"); assert.equal(enter("| a‸ | b |\n| c | d |"), "| a | b |\n| ‸c | d |"); assert.equal(enter("| a | b |\n| ‸ |  |"), "| a | b |\n‸");
});

test("Backspace aan het begin: eerst de opmaak eraf, dan pas aan de regel erboven vast", () => {
  assert.equal(terug("een\n‸twee"), "een‸twee"); assert.equal(terug("  - ‸x"), "- ‸x"); assert.equal(terug("- ‸x"), "‸x"); assert.equal(terug("# ‸x"), "‸x"); assert.equal(terug("a\n>i ‸x"), "a\n‸x"); assert.equal(terug(">i a\n>i ‸x"), ">i a‸x"); assert.equal(terug(">i - ‸x"), ">i ‸x");
  assert.equal(terug("\n# ‸x"), "\n‸x"); assert.equal(terug("‸x"), "‸x"); assert.equal(terug("\ta\n\t‸b"), "\ta‸b"); assert.equal(terug("| a | b |\n‸"), "| a | b‸ |"); assert.equal(terug("| a | b |\n‸x"), "| a | b‸ |\nx"); assert.equal(terug("| ‸ |  |"), "‸"); assert.equal(terug("- a __b__\n‸c"), "- a __b‸__c");
  const x = b.terug(["---", "x"], 1); assert.deepEqual([x.regels, x.van, x.kies], [["---", "x"], { r: 0, o: 0 }, true], "eerst kiezen, dan pas weg"); assert.deepEqual(b.terug(["---", ""], 1).regels, ["---"]);
  assert.equal(vooruit("een‸\ntwee"), "een‸twee"); assert.equal(vooruit("‸\n# Kop"), "# ‸Kop"); assert.equal(vooruit("a‸\n| b | c |"), "a‸\n| b | c |"); assert.equal(vooruit("- a‸\n- b"), "- a‸b"); assert.deepEqual(b.regelWeg(["---"], 0).regels, [""]);
});

test("weghalen over regels heen, ook door een tabel, en een kop blijft een kop", () => {
  assert.equal(weg("a⟦b\nc⟧d"), "a‸d"); assert.equal(weg("⟦a\n# K⟧op"), "# ‸op"); assert.equal(weg("# K⟦op\na⟧b"), "# K‸b"); assert.equal(weg("- a⟦\n- b\n- c⟧"), "- a‸"); assert.equal(weg("a __b⟦c__ d⟧e"), "a __b‸__e"); assert.equal(weg("a⟦a\n---\nb⟧b"), "a‸b");
  assert.equal(weg("| a⟦a | b | c⟧c |"), "| a‸ |  | c |"); assert.equal(weg("x⟦y\n| a | b⟧b |"), "x‸\n|  | b |"); assert.equal(weg("| a | b⟦b | c |\nxx⟧y"), "| a | b‸ |  |\ny"); assert.equal(weg("| a | b⟦b |\n| c⟧c | d |"), "| a | b‸ |\n| c | d |");
  assert.equal(weg("⟦| a | b |\n| c | d⟧ |"), "‸"); assert.equal(weg("x⟦y\n| a | b |\n| c | d⟧ |\nz"), "x‸\nz"); assert.equal(weg("| a | b |\n⟦| c | d |\n| e | f⟧ |"), "| a | b |\n‸|  |  |\n|  |  |".replace("‸|  |  |", "| ‸ |  |"));
  assert.deepEqual(b.weg(["![x](bijlage:3)", "a"], { r: 0, o: 0 }, { r: 1, o: 1 }).regels, [""]);
});

test("opmaak aan en uit, ook over regels, en in code en tabellen niet kapot", () => {
  const merk = (t: string, bit: number) => doe(t, (x) => b.merk(x.regels, x.van, x.tot, bit));
  assert.equal(merk("a ⟦b⟧ c", VET), "a ⟦__b⟧__ c"); assert.equal(merk("a⟦b\n- c⟧d", CURSIEF), "a⟦*b*\n- *c⟧*d"); assert.equal(merk("a __⟦b⟧__ c", VET), "a ⟦b⟧ c"); assert.equal(merk("__a__⟦ b⟧", VET), "__a⟦ b⟧__"); assert.equal(merk("| ⟦a | b⟧ |", CODE), "| ⟦`a` | `b⟧` |"); assert.equal(merk("\t⟦x⟧", VET), "\t⟦x⟧");
  assert.equal(b.merkVan(["__a__ b"], { r: 0, o: 1 }, { r: 0, o: 1 }), VET); assert.equal(b.merkVan(["__a__ b"], { r: 0, o: 0 }, { r: 0, o: 3 }), 0);
  assert.equal(doe("zie ⟦hier⟧ nu", (x) => b.koppel(x.regels, x.van, x.tot, "https://a.nl")), "zie ⟦[hier⟧](https://a.nl) nu"); assert.deepEqual(b.linkBij(["zie [hi__er__](https://a.nl) nu"], { r: 0, o: 6 }), { adres: "https://a.nl", van: { r: 0, o: 4 }, tot: { r: 0, o: 8 }, tekst: "hier" }); assert.equal(b.linkBij(["zie [hier](https://a.nl) nu"], { r: 0, o: 10 }), null);
  const soort = (t: string, s: string) => doe(t, (x) => b.soort(x.regels, x.van, x.tot, s)); assert.equal(soort("⟦a\nb⟧", "punt"), "- ⟦a\n- b⟧"); assert.equal(soort("- ⟦a\n- b⟧", "punt"), "⟦a\nb⟧"); assert.equal(soort(">i ‸a", "kop2"), ">i ## ‸a"); assert.equal(soort("__a__‸ b", "code"), "\ta‸ b"); assert.equal(soort("| a‸ |", "kop1"), "| a‸ |");
  assert.equal(doe("a‸", (x) => b.vak(x.regels, x.van, x.tot, "let")), ">! a‸"); assert.equal(doe(">! a‸", (x) => b.vak(x.regels, x.van, x.tot, "let")), "a‸");
  assert.equal(doe("- a\n- ‸b", (x) => b.dieper(x.regels, x.van, x.tot, 1)), "- a\n  - ‸b"); assert.equal(doe("- ‸a", (x) => b.dieper(x.regels, x.van, x.tot, 1)), "- ‸a", "de eerste kan niet dieper"); assert.equal(b.dieper(["a"], { r: 0, o: 0 }, { r: 0, o: 0 }, 1), null);
});

test("wat je typt wordt vanzelf een lijst, een kop of een link", () => {
  const van = (t: string) => { const x = lees(t), u = b.vanzelf(x.regels, x.van); return u && toon(u); };
  assert.equal(van("\\- ‸"), "- ‸"); assert.equal(van("\\* ‸"), "- ‸"); assert.equal(van("\\1. ‸"), "1. ‸"); assert.equal(van("\\## ‸Kop"), "## ‸Kop"); assert.equal(van("\\[\\] ‸a"), "- [ ] ‸a"); assert.equal(van("- \\[ \\] ‸a"), "- [ ] ‸a"); assert.equal(van("\\> ‸"), "> ‸"); assert.equal(van("  - x\n\\- ‸"), "  - x\n  - ‸"); assert.equal(van("a - ‸"), null); assert.equal(van("2. ‸"), null);
  const link = (t: string) => { const x = lees(t), u = b.vanzelfLink(x.regels, x.van); return u && toon(u); };
  assert.equal(link("kijk op https://a.nl/b?c=1‸ nu"), "kijk op [https://a.nl/b?c=1‸](https://a.nl/b?c=1) nu"); assert.equal(link("(www.a.nl‸"), "([www.a.nl‸](https://www.a.nl)"); assert.equal(link("https://a‸"), null); assert.equal(link("[https://a.nl](https://a.nl)‸"), null);
});

test("plakken: tekst in de regel, hele regels ertussen, en in een tabel alleen de tekst", () => {
  const zet = (t: string, ...erin: string[]) => doe(t, (x) => b.zetRegels(x.regels, x.van, erin));
  assert.equal(zet("a‸b", "__x__"), "a__x‸__b"); assert.equal(zet("- a‸b", "x", "y"), "- ax\ny‸b"); assert.equal(zet("‸", "# K", "- x"), "# K\n- x‸"); assert.equal(zet("a‸b", "- x"), "a\n- x‸b"); assert.equal(zet("a‸", "---"), "a\n‸---\n"); assert.equal(zet("‸", "| a | b |"), "| a | b‸ |\n"); assert.equal(zet("a‸b", "| x | y |"), "a\n| x | y‸ |\nb");
  assert.equal(zet("| a‸ | b |", "x", "- y"), "| ax y‸ | b |"); assert.equal(zet("\ta‸b", "__x__", "y"), "\tax\n\ty‸b"); assert.equal(doe("a ‸b", (x) => b.zetLos(x.regels, x.van, "[[#deel/wiki/2 Twee]]")), "a [[#deel/wiki/2 Twee]]‸b"); assert.equal(doe("---\n‸", (x) => b.typ(x.regels, { r: 0, o: 0 }, "z")), "---\nz‸\n");
  assert.deepEqual(b.stuk(["# Kop", "a __bc__", "- x"], { r: 1, o: 2 }, { r: 1, o: 3 }), ["__b__"]); assert.deepEqual(b.stuk(["# Kop", "a", "- xy"], { r: 0, o: 0 }, { r: 2, o: 1 }), ["# Kop", "a", "- x"]); assert.deepEqual(b.stuk(["# Kop"], { r: 0, o: 0 }, { r: 0, o: 3 }), ["Kop"], "woorden uit een kop zijn gewone woorden");
});

test("een tabel: rijen en kolommen erbij en weg, en met Tab verder", () => {
  const t = "voor\n|= a | b |\n| c‸ | d |\nna", op = (f: any) => doe(t, (x) => f(x.regels, x.van)); assert.deepEqual(b.nieuweTabel(2, 2), ["|=  |  |", "|  |  |"]);
  assert.equal(op(b.kolomErbij), "voor\n|= a |  | b |\n| c | ‸ | d |\nna"); assert.equal(op(b.kolomWeg), "voor\n|= b |\n| ‸d |\nna"); assert.equal(op(b.rijErbij), "voor\n|= a | b |\n| c | d |\n| ‸ |  |\nna"); assert.equal(op(b.rijWeg), "voor\n|= ‸a | b |\nna"); assert.equal(op(b.kopRij), "voor\n| a | b |\n| c‸ | d |\nna"); assert.equal(op(b.tabelWeg), "voor\n‸\nna");
  assert.equal(doe(t, (x) => b.volgendVak(x.regels, x.van, 1)), "voor\n|= a | b |\n| c | ⟦d⟧ |\nna"); assert.equal(doe(t, (x) => b.volgendVak(x.regels, x.van, -1)), "voor\n|= a | ⟦b⟧ |\n| c | d |\nna"); assert.equal(doe("| a | b‸ |", (x) => b.volgendVak(x.regels, x.van, 1)), "| a | b |\n| ‸ |  |");
});

test("wat je ook doet: elke regel blijft leesbaar en de cursor staat ergens waar hij kan staan", () => {
  let zaad = 7; const kans = (n: number) => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return Math.floor(zaad / 65536) % n; }, een = <T>(x: T[]) => x[kans(x.length)];
  const REGELS = ["", "gewoon __vet__ *a* ~~b~~", "# Kop [link](https://a.nl)", "- punt `co\\|de`", "  - dieper", "1. een", "- [x] klaar", ">i vak __x__", ">! - lijst", "|= a | __b__ |", "| c \\| d | `e` |", "|  |  |", "\tcode __x__", "---", "{inhoud}", "![foto](bijlage:3 breed)", "zie [[#deel/wiki/2 Twee \\] x]] nu", "\\- geen lijst", "\\1. ook niet", "\\*\\*x"];
  const doen: [string, (r: string[], a: any, z: any) => Uit | null][] = [["weg", b.weg], ["typ", (r, a) => b.typ(r, a, een(["x", "- ", "|", "]"]), een([0, VET, CODE]))], ["enter", (r, a) => b.enter(r, a, !kans(4))], ["terug", (r, a) => b.terug(r, a.r)], ["vooruit", (r, a) => b.vooruit(r, a.r)], ["regelWeg", (r, a) => b.regelWeg(r, a.r)], ["merk", (r, a, z) => b.merk(r, a, z, een([VET, CURSIEF, 4, CODE]))], ["kaal", b.kaal], ["koppel", (r, a, z) => b.koppel(r, a, z, een(["https://b.nl", ""]))],
    ["soort", (r, a, z) => b.soort(r, a, z, een(["kop1", "punt", "vink", "nummer", "code", "tekst"]))], ["vak", (r, a, z) => b.vak(r, a, z, een(["", "info", "citaat"]))], ["dieper", (r, a, z) => b.dieper(r, a, z, een([1, -1]))], ["zetRegels", (r, a) => b.zetRegels(r, a, [een(REGELS), ...(kans(2) ? [een(REGELS)] : [])])], ["zetLos", (r, a) => b.zetLos(r, a, "[[#taken/3 Taak]]")], ["vanzelf", b.vanzelf], ["vanzelfLink", b.vanzelfLink],
    ...(["rijErbij", "rijWeg", "kolomErbij", "kolomWeg", "kopRij", "tabelWeg"].map((n) => [n, (r: string[], a: any) => (b.isRij(r[a.r]) ? b[n](r, a) : null)]) as any), ["volgendVak", (r, a) => (b.isRij(r[a.r]) ? b.volgendVak(r, a, een([1, -1])) : null)]];
  for (let ronde = 0; ronde < 1500; ronde++) {
    let regels = Array.from({ length: 1 + kans(6) }, () => een(REGELS)).map((r) => b.dicht(b.open(r)));
    for (let stap = 0; stap < 8; stap++) {
      const p = () => { const r = kans(regels.length); return { r, o: kans(b.lengte(regels[r]) + 1) }; }; let [a, z] = [p(), p()]; if (b.eerder(a, z) > 0) [a, z] = [z, a]; const [naam, f] = een(doen), uit = f(regels, a, z); if (!uit) continue; const hoe = () => JSON.stringify({ naam, regels, a, z, uit });
      assert.ok(uit.regels.length > 0, hoe()); for (const q of [uit.van, uit.tot]) { assert.ok(q.r >= 0 && q.r < uit.regels.length && q.o >= 0 && q.o <= b.lengte(uit.regels[q.r]), hoe()); const i = b.naarTeken(uit.regels[q.r], q.o); if (!zonderTekst(leesRegel(uit.regels[q.r]).soort)) assert.equal(b.vanTeken(uit.regels[q.r], i), q.o, hoe()); }
      for (const r of uit.regels) { assert.ok(!/[\n\r\u001f]/.test(r), hoe()); assert.equal(b.dicht(b.open(r)), r, hoe()); }
      regels = uit.regels;
    }
  }
});
