/** Rijen en kolommen in Excel, tabellen en plaatjes in Word, en beginnen vanaf een sjabloon (web/shared/bladschuif.js, wordvorm.js, documentsjablonen.js). */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";

const errors: string[] = [];
test.beforeEach(async ({ request, page }) => {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.locator('[data-tab="bestanden"]').click(); await expect(page.locator("#fileList")).toContainText("Nog geen bestanden");
});
test.afterEach(() => expect(errors).toEqual([]));
const rij = (page: Page, naam: string) => page.locator("#fileList .file-row", { hasText: naam }), knop = (page: Page) => page.locator("#fileViewer [data-bewerk]"), venster = (page: Page) => page.locator("dialog.bewerk-vraag");
const zet = async (page: Page, name: string, van: string) => { await page.locator("#filesInput").setInputFiles([{ name, mimeType: "application/octet-stream", buffer: fs.readFileSync(van) }]); await rij(page, name).click(); await expect(knop(page)).toHaveText("Bewerken"); await knop(page).click(); };
const bewaar = async (page: Page, naam: string) => {
  await knop(page).click(); await expect(knop(page)).toHaveText("Opgeslagen"); if (!process.env.SHOTS) return;
  const b = await page.evaluate(async (n) => { const l = await (await fetch("/api/bestanden?q=" + encodeURIComponent(n))).json(); return [...new Uint8Array(await (await fetch(`/api/bestanden/${l.items[0].id}/inhoud/x`)).arrayBuffer())]; }, naam); fs.writeFileSync(`${process.env.SHOTS}/${naam}`, Buffer.from(b));
};
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
const delen = (page: Page, naam: string, ...welke: string[]) => page.evaluate(async ([n, w]) => {
  const { Zip } = await import("/shared/zip.js" as string), lijst = await (await fetch("/api/bestanden?q=" + encodeURIComponent(n as string))).json(), z = Zip.lees(await (await fetch(`/api/bestanden/${lijst.items[0].id}/inhoud/x`)).arrayBuffer());
  return Promise.all((w as string[]).map(async (d) => (d === "?" ? [...z.delen.keys()].join() : (await z.tekst(d)) ?? "")));
}, [naam, welke] as const);
const vorm = async (page: Page, cel: string, wat: string, n = 1) => { await page.locator(`.blad td[data-p="${cel}"]`).click(); await page.locator("[data-vorm]").click(); if (n > 1) await venster(page).locator("[name=n]").fill(String(n)); await venster(page).locator(`[data-v="${wat}"]`).click(); await expect(venster(page)).toHaveCount(0); };

test("rijen en kolommen weghalen: alles wat ernaar wijst schuift mee, en het kan terug", async ({ page }) => {
  await zet(page, "schuif.xlsx", "test/fixtures/schuif.xlsx"); const cel = (p: string) => page.locator(`.blad td[data-p="${p}"]`), inv = page.locator(".cel-in");
  await page.locator('.blad td[data-p="2:0"]').click(); await page.locator("[data-vorm]").click(); await expect(venster(page)).toContainText("Rij 3 verwijderen"); await venster(page).locator("[name=n]").fill("2"); await expect(venster(page)).toContainText("Rij 3 tot en met 4 verwijderen"); await foto(page, "blad-vraag"); await venster(page).locator("[name=n]").fill("1");
  await venster(page).locator('[data-v="rij-weg"]').click(); await expect(cel("2:0")).toHaveText("Kers"); await cel("6:3").click(); await expect(inv).toHaveValue("=SOM(D2:D5)"); await expect(cel("6:3")).toHaveText("24,5");
  await expect(cel("7:3")).toHaveText("D3"); await cel("7:3").click(); await expect(inv).toHaveValue('=ALS(D7>10;"D3";#REF!)');
  // Terug en opnieuw.
  await page.locator("[data-terug]").click(); await expect(cel("2:0")).toHaveText("Peer"); await cel("7:3").click(); await expect(inv).toHaveValue("=SOM(D2:D6)"); await expect(cel("7:3")).toHaveText("30,5");
  await vorm(page, "2:0", "rij-weg"); await vorm(page, "0:4", "links"); await vorm(page, "3:0", "onder", 2);
  await foto(page, "blad-na"); await bewaar(page, "schuif.xlsx");
  const [een, twee, werk, briefjes, grafiek, lijst] = await delen(page, "schuif.xlsx", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/workbook.xml", "xl/comments/comment1.xml", "xl/charts/chart1.xml", "?");
  expect(een).toContain("<f>SUM(D2:D7)</f>"); expect(een).toContain('ref="A11:C12"'); expect(een).toMatch(/sqref="B2:B7"[\s\S]*?<formula>\$G\$9<\/formula>/); expect(een).toMatch(/sqref="A3:A7"[\s\S]*?<formula>C3>1|sqref="A3:A7"[\s\S]*?<formula>C3&gt;1/); expect(een).toMatch(/sqref="F2:F7"[\s\S]*?<formula1>\$A\$2:\$A\$7/); expect(een).toContain('<autoFilter ref="A1:F7"');
  expect(twee).toContain("<f>'Mijn blad'!D9</f>"); expect(twee).toContain("<f>SUM('Mijn blad'!B3:B3)</f>"); expect(twee).toContain("<f>#REF!</f>"); expect(twee).toContain("<f>SUM('Mijn blad'!C:C)</f>"); expect(twee).toContain("<f>'Mijn blad'!C3</f>");
  expect(werk).toContain("'Mijn blad'!$C$2:$C$7"); expect(werk).toContain("'Mijn blad'!$A$1:$G$12"); expect(werk).toContain("'Mijn blad'!$1:$1");
  expect(briefjes).toContain('ref="A4"'); expect(briefjes).not.toContain("Weg"); expect(grafiek).toContain("'Mijn blad'!$D$2:$D$7"); expect(lijst).toContain("xl/drawings/");
});

test("een tabel in Excel: een kolom mag weg, de kop niet, en dan verandert er niets", async ({ page }) => {
  await zet(page, "tabel.xlsx", "test/fixtures/schuif.xlsx"); const cel = (p: string) => page.locator(`.blad td[data-p="${p}"]`); await page.getByRole("tab", { name: "Tabel" }).click();
  await vorm(page, "0:0", "rij-weg"); await expect(page.locator(".bewerk-bericht")).toContainText("hoort bij de kop"); await expect(cel("0:0")).toHaveText("Naam"); await expect(page.locator("[data-terug]")).toBeDisabled();
  await vorm(page, "0:2", "kolom-weg"); await expect(cel("0:2")).toHaveText("Som"); await vorm(page, "2:0", "rij-weg"); await expect(cel("0:4")).toHaveText("4");
  await bewaar(page, "tabel.xlsx"); const [t, drie] = await delen(page, "tabel.xlsx", "xl/tables/table1.xml", "xl/worksheets/sheet3.xml");
  expect(t.match(/ref="A1:C3"/g)).toHaveLength(2); expect(t).toContain('<tableColumns count="3">'); expect(t).not.toContain('name="Aantal"'); expect(drie).toContain("<f>B2*#REF!</f>"); expect(drie).toContain("<f>SUM(B2:B3)</f>");
});

test("een tabel en een foto in een Word-document, met rijen en kolommen erbij en eraf", async ({ page }) => {
  await zet(page, "verslag.docx", "test/fixtures/verslag.docx"); const vel = page.locator("#fileViewer .vel"), nieuw = vel.locator("table").nth(1), kies = (v: string) => venster(page).locator(`[data-v="${v}"]`).click(), terug = page.locator("[data-terug]"), tabel = page.locator("[data-tabel]");
  await vel.getByText("Einde van het verslag.").click(); await page.keyboard.press("End"); await expect(tabel).toBeHidden(); await page.locator("[data-invoegen]").click(); await foto(page, "invoegen"); await venster(page).locator("[name=r]").fill("2"); await kies("tabel");
  await expect(nieuw.locator("td")).toHaveCount(6); await page.keyboard.type("Naam"); await expect(nieuw.locator("td").first()).toHaveText("Naam"); await expect(tabel).toBeVisible();
  await tabel.click(); await foto(page, "tabel-vraag"); await kies("onder"); await page.keyboard.type("Bert"); await expect(nieuw.locator("tr").nth(1).locator("td").first()).toHaveText("Bert");
  await tabel.click(); await kies("kolom-weg"); await expect(nieuw.locator("td")).toHaveCount(6); await expect(vel).not.toContainText("Bert"); await terug.click(); await expect(nieuw.locator("td")).toHaveCount(9); await expect(nieuw).toContainText("Bert");
  await nieuw.locator("tr").nth(2).locator("td").nth(2).click(); await tabel.click(); await kies("rechts"); await page.keyboard.type("Extra"); await expect(nieuw.locator("tr").nth(2).locator("td")).toHaveCount(4); await tabel.click(); await kies("rij-weg"); await expect(nieuw.locator("tr")).toHaveCount(2);
  // Ook in een tabel die al in het bestand stond.
  await vel.locator("table").first().locator("td").nth(2).click(); await tabel.click(); await kies("boven"); await page.keyboard.type("Tussen"); await expect(vel.locator("table").first().locator("td")).toHaveCount(6);
  // Een foto op de regel onder de tabel, half zo breed.
  await vel.locator("table").nth(1).locator("xpath=following-sibling::p[1]").click(); await page.locator("[data-invoegen]").click(); const wacht = page.waitForEvent("filechooser"); await kies("foto"); await (await wacht).setFiles("test/fixtures/astronaut.jpg");
  const beeld = vel.locator("img").last(); await expect(vel.locator("img")).toHaveCount(2); const voor = (await beeld.getAttribute("width"))!; await beeld.click(); await foto(page, "plaatje-vraag"); await kies("0.5"); await expect(beeld).not.toHaveAttribute("width", voor); await page.keyboard.type("Onderschrift");
  await foto(page, "word-na"); await bewaar(page, "verslag.docx"); const [doc, soorten, rels, lijst] = await delen(page, "verslag.docx", "word/document.xml", "[Content_Types].xml", "word/_rels/document.xml.rels", "?");
  expect(doc.match(/<w:tbl>/g)).toHaveLength(2); expect(doc).toContain("Tussen"); expect(doc).toContain('r:embed="rIdEC1"'); expect(doc).toContain("Onderschrift"); expect(doc.match(/<w:gridCol /g)).toHaveLength(6); expect(soorten).toContain('Extension="jpeg"'); expect(rels).toContain('Target="media/eigen1.jpeg"'); expect(lijst).toContain("word/media/eigen1.jpeg");
  // Weer openen toont hetzelfde; het plaatje weghalen haalt het ook uit het bestand als het net was ingevoegd.
  await vel.locator("img").last().click(); await kies("weg"); await expect(vel.locator("img")).toHaveCount(1); await page.keyboard.press("Control+z"); await expect(vel.locator("img")).toHaveCount(2); await page.keyboard.press("Control+Shift+z"); await expect(vel.locator("img")).toHaveCount(1);
  await knop(page).click(); await expect(knop(page)).toHaveText("Opgeslagen"); expect((await delen(page, "verslag.docx", "?"))[0]).not.toContain("eigen1"); await page.locator("#fileViewer [data-shut]").click(); await rij(page, "verslag.docx").click(); await expect(vel.locator("table")).toHaveCount(2); await expect(vel).toContainText("Tussen");
});

test("beginnen vanaf een sjabloon, ook een eigen", async ({ page }) => {
  const dlg = page.locator(".files-dlg"), vel = page.locator("#fileViewer .vel"), weg = async () => { await page.locator("#fileViewer [data-shut]").click(); await expect(page.locator("#fileViewer")).toBeHidden(); };
  const maak = async (soort: string, naam: string, eigen?: string) => { await page.locator("#filesNew").click(); await dlg.getByRole("button", { name: soort, exact: true }).click(); await dlg.locator("select").selectOption({ label: naam }); if (eigen) await dlg.locator("input").fill(eigen); else await expect(dlg.locator("input")).toHaveValue(naam); await foto(page, "nieuw-sjabloon"); await dlg.locator("button.primary").click(); await expect(knop(page)).toHaveText("Opslaan"); };
  for (const n of ["Brief", "Opzegbrief", "Verslag van een vergadering", "Cv"]) { await maak("Document", n); await expect(vel).toContainText("["); await foto(page, `s-${n}`); await vel.locator("p").last().click(); await page.keyboard.type("x"); await bewaar(page, `${n}.docx`); await weg(); }
  for (const [n, p, v] of [["Begroting per maand", "3:1", "1000"], ["Urenlijst", "4:3", "7,5"], ["Kosten delen", "4:2", "30"]] as const) {
    await maak("Rekenblad", n); await page.locator(`.blad td[data-p="${p}"]`).click(); await page.locator(".cel-in").fill(v); await page.locator(".cel-in").press("Enter");
    if (n === "Begroting per maand") await expect(page.locator('.blad td[data-p="21:1"]')).toHaveText(/€\s*1000,00|€\s*1\.000,00/);
    await foto(page, `s-${n}`); await bewaar(page, `${n}.xlsx`); await weg();
  }
  // Je eigen brief als sjabloon bewaren en er een nieuwe mee beginnen.
  await page.getByRole("button", { name: "Meer voor Brief.docx", exact: true }).click(); await dlg.locator("[data-act=template]").click(); await expect(page.locator("#filesNote")).toContainText("Staat bij je sjablonen");
  await expect(rij(page, "Sjablonen")).toBeVisible(); await maak("Document", "Brief", "eerst"); await weg();
  await page.locator("#filesNew").click(); await dlg.getByRole("button", { name: "Document", exact: true }).click(); await dlg.locator("optgroup option").waitFor({ state: "attached" }); await dlg.locator("select").selectOption(await dlg.locator("optgroup option").getAttribute("value") as string); await expect(dlg.locator("input")).toHaveValue("Brief"); await dlg.locator("input").fill("Mijn brief"); await dlg.locator("button.primary").click(); await expect(vel).toContainText("x");
});

test("samengevoegde cellen in een Word-tabel blijven kloppen als er een rij of kolom weggaat of bij komt", async ({ page }) => {
  const uit = await page.evaluate(async () => {
    const { Word, leegWord } = await import("/shared/word.js" as string), { vormTabel } = await import("/shared/wordvorm.js" as string);
    const c = (t: string, pr = "") => `<w:tc><w:tcPr>${pr}</w:tcPr><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`, lijf = `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="2000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr>${c("kop", '<w:gridSpan w:val="2"/>')}${c("c1")}</w:tr><w:tr>${c("a", '<w:vMerge w:val="restart"/>')}${c("b2")}${c("c2")}</w:tr><w:tr>${c("", "<w:vMerge/>")}${c("b3")}${c("c3")}</w:tr></w:tbl><w:p/>`;
    const doe = async (rij: number, cel: number, wat: string) => {
      const w = await Word.lees(await (await leegWord(lijf)).arrayBuffer()), vel = document.createElement("div"); w.teken(vel); vormTabel(w, vel.querySelector("table")!.rows[rij]!.cells[cel], wat);
      const na = await Word.lees(await (await w.blob()).arrayBuffer()), kids = (e: Element, n: string) => [...e.getElementsByTagNameNS("*", n)];
      return [kids(na.doc, "gridCol").map((g) => na.val(g, "w")).join(), ...kids(na.doc, "tr").map((r) => kids(r, "tc").map((x) => x.textContent + (kids(x, "gridSpan")[0] ? `x${na.val(kids(x, "gridSpan")[0])}` : "") + (kids(x, "vMerge")[0] ? `|${na.val(kids(x, "vMerge")[0]) ?? "loopt"}` : "")).join(" "))];
    };
    return { rij: await doe(1, 1, "rij-weg"), kolom: await doe(1, 1, "kolom-weg"), links: await doe(1, 1, "links"), onder: await doe(1, 1, "onder"), breed: await doe(0, 0, "kolom-weg") };
  });
  expect(uit.rij).toEqual(["1000,2000,3000", "kopx2 c1", "|restart b3 c3"]); expect(uit.kolom).toEqual(["1500,4500", "kop c1", "a|restart c2", "|loopt c3"]);
  expect(uit.links).toEqual(["750,1500,1500,2250", "kopx3 c1", "a|restart  b2 c2", "|loopt  b3 c3"]); expect(uit.onder).toEqual(["1000,2000,3000", "kopx2 c1", "a|restart b2 c2", "|loopt  ", "|loopt b3 c3"]); expect(uit.breed).toEqual(["6000", "c1", "c2", "c3"]);
});
