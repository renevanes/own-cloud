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
const rij = (page: Page, naam: string) => page.locator("#fileList .file-row", { hasText: naam });
const zet = async (page: Page, name: string, buffer: Buffer) => { await page.locator("#filesInput").setInputFiles([{ name, mimeType: "application/octet-stream", buffer }]); await expect(rij(page, name)).toBeVisible(); };
const knop = (page: Page) => page.locator("#fileViewer [data-bewerk]");
const bewaar = async (page: Page) => { await knop(page).click(); await expect(knop(page)).toHaveText("Opgeslagen"); };
/** Delen uit het opgeslagen bestand. */
const delen = (page: Page, naam: string, ...welke: string[]) => page.evaluate(async ([n, w]) => {
  const { Zip } = await import("/shared/zip.js" as string), lijst = await (await fetch("/api/bestanden?q=" + encodeURIComponent(n as string))).json(), z = Zip.lees(await (await fetch(`/api/bestanden/${lijst.items[0].id}/inhoud/x`)).arrayBuffer());
  return Promise.all((w as string[]).map((d) => z.tekst(d))) as Promise<(string | null)[]>;
}, [naam, welke] as const);
const bewaarVoorNakijken = async (page: Page, naam: string) => { if (!process.env.SHOTS) return; const b = await page.evaluate(async (n) => { const l = await (await fetch("/api/bestanden?q=" + n)).json(); return [...new Uint8Array(await (await fetch(`/api/bestanden/${l.items[0].id}/inhoud/x`)).arrayBuffer())]; }, naam); fs.writeFileSync(`${process.env.SHOTS}/${naam}`, Buffer.from(b)); };
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };

test("een Word-document bekijken, wijzigen en opslaan zonder dat er iets kwijtraakt", async ({ page }) => {
  await zet(page, "verslag.docx", fs.readFileSync("test/fixtures/verslag.docx")); const [voor] = await delen(page, "verslag.docx", "word/document.xml");
  await rij(page, "verslag.docx").click(); const vel = page.locator("#fileViewer .vel");
  await expect(vel.locator('[data-kop="1"]')).toHaveText("Verslag van de vergadering"); await expect(vel.locator("b")).toHaveText("Anna"); await expect(vel.locator('[data-lijst="punt"]')).toHaveCount(2); await expect(vel.locator('[data-lijst="nummer"]')).toHaveCount(2); await expect(vel.locator("td")).toHaveCount(4); await expect(vel.locator("img")).toBeVisible();
  await foto(page, "word-lezen"); await expect(page.locator(".bewerk-balk")).toBeHidden(); await knop(page).click(); await expect(knop(page)).toBeDisabled();
  // Achter een alinea verder typen, een nieuwe alinea eronder, die vet en als lijst.
  await vel.getByText("Einde van het verslag.").click(); await page.keyboard.press("End"); await page.keyboard.type(" Tot ziens"); await page.keyboard.press("Enter"); await page.locator("[data-doe=bold]").click(); await page.keyboard.type("Nieuw <punt> & meer"); await page.locator("[data-lijst=punt].x, .bewerk-balk [data-lijst=punt]").click();
  await expect(page.locator(".bewerk-balk [data-lijst=punt]")).toHaveAttribute("aria-pressed", "true");
  await vel.locator("td").nth(3).click(); await page.keyboard.press("End"); await page.keyboard.type("50");
  await vel.getByText("Zaal boeken").click(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await page.keyboard.type("Taart kopen"); await foto(page, "word-bewerken");
  await bewaar(page); const [na, num, kopregel] = await delen(page, "verslag.docx", "word/document.xml", "word/numbering.xml", "word/header1.xml");
  expect(kopregel).toContain("Vereniging De Proef");
  expect(na).toContain("Tot ziens"); expect(na).toContain("Nieuw &lt;punt&gt; &amp; meer"); expect(na).toContain("Taart kopen"); expect(num).toContain('w:val="bullet"');
  const alineas = (x: string) => x.replaceAll(' xml:space="preserve"', "").match(/<w:p[ >][\s\S]*?<\/w:p>/g)!, oud = alineas(voor!), nieuw = alineas(na!);
  expect(nieuw).toHaveLength(oud.length + 2); expect(nieuw.filter((p) => !oud.includes(p))).toHaveLength(4); // alleen wat je wijzigde is anders: Einde, Nieuw, 10050 en Taart
  expect(nieuw.find((p) => p.includes("10050"))).toBeTruthy(); expect(nieuw.find((p) => p.includes("Taart kopen"))).toContain("ListBullet"); expect(nieuw.find((p) => p.includes("Nieuw"))).toMatch(/<w:numPr>[\s\S]*<w:b\/>/);
  await bewaarVoorNakijken(page, "verslag.docx");
  // Opnieuw openen laat hetzelfde zien.
  await page.locator("#fileViewer [data-shut]").click(); await expect(page.locator("#fileViewer")).toBeHidden(); await rij(page, "verslag.docx").click(); await expect(vel.getByText("Nieuw <punt> & meer")).toBeVisible(); await expect(vel.locator("[data-lijst=punt]")).toHaveCount(4);
});

test("een alinea met een veld, een bladwijzer en een afbeelding wijzigen houdt die heel", async ({ page }) => {
  await zet(page, "verslag.docx", fs.readFileSync("test/fixtures/verslag.docx")); await rij(page, "verslag.docx").click(); await knop(page).click(); const vel = page.locator("#fileViewer .vel");
  await vel.getByText("van het verslag", { exact: false }).nth(0).click(); await page.keyboard.press("End"); await page.keyboard.type("!");
  await vel.getByText("eronder").click(); await page.keyboard.press("End"); await page.keyboard.type(" en meer");
  await vel.locator('[data-kop="1"]').click(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await page.keyboard.type("Gewone regel"); await expect(vel.locator("[data-kop]")).toHaveCount(1);
  await page.locator(".bewerk-balk select").selectOption("2"); await expect(vel.locator('[data-kop="2"]')).toHaveText("Gewone regel");
  await bewaar(page); const [na] = await delen(page, "verslag.docx", "word/document.xml");
  expect(na).toContain(" PAGE "); expect(na!.match(/<w:fldChar /g)).toHaveLength(3); expect(na).toContain('w:name="slot"'); expect(na).toContain("<w:bookmarkEnd"); expect(na!.match(/<w:drawing/g)).toHaveLength(1); expect(na).toMatch(/<w:pStyle w:val="Heading2"\/>[\s\S]{0,80}Gewone regel/);
  await bewaarVoorNakijken(page, "verslag.docx");
});

test("een Excel-bestand: waarde wijzigen rekent door, formules in het Nederlands, de rest blijft", async ({ page }) => {
  await zet(page, "begroting.xlsx", fs.readFileSync("test/fixtures/begroting.xlsx")); await rij(page, "begroting.xlsx").click(); const cel = (p: string) => page.locator(`.blad td[data-p="${p}"]`), inv = page.locator(".cel-in");
  await expect(cel("1:3")).toHaveText(/€\s*301,00/); await expect(cel("5:1")).toHaveText("24-12-2026"); await expect(cel("3:1")).toHaveText("21%"); await foto(page, "excel-lezen");
  await knop(page).click(); await cel("1:1").click(); await expect(inv).toHaveValue("2"); await inv.fill("4"); await inv.press("Enter");
  await expect(cel("1:3")).toHaveText(/€\s*602,00/); await expect(cel("4:3")).toHaveText(/€\s*743,55/); await cel("4:3").click(); await expect(inv).toHaveValue("=ALS(SOM(D2:D4)>0;AFRONDEN(SOM(D2:D4);2);0)");
  await cel("9:0").click(); await inv.fill("=GEMIDDELDE(B2:B3)*1,5"); await inv.press("Enter"); await expect(cel("9:0")).toHaveText("10,5");
  await inv.fill("1-2-2027"); await inv.press("Tab"); await expect(cel("10:0")).toHaveText("01-02-2027"); await inv.fill("0612345678"); await inv.press("Enter"); await expect(cel("10:1")).toHaveText("0612345678");
  await cel("11:0").click(); await inv.fill("=SOM("); await inv.press("Enter"); await foto(page, "excel-bewerken");
  await inv.fill("weg"); await inv.press("Enter"); await expect(cel("11:0")).toHaveText("weg"); await page.locator("[data-terug]").click(); await expect(cel("11:0")).toHaveText("");
  await page.getByRole("tab", { name: "Uitleg & meer" }).click(); await expect(cel("0:1")).toHaveText(/1487,1/);
  await bewaar(page); const [een, werk, ketting] = await delen(page, "begroting.xlsx", "xl/worksheets/sheet1.xml", "xl/workbook.xml", "xl/calcChain.xml");
  expect(een).toMatch(/<f[^>]*>AVERAGE\(B2:B3\)\*1.5<\/f><v>10.5<\/v>/); expect(een).toContain("0612345678"); expect(een).toContain("<drawing "); expect(een).toContain("A8:D8"); expect(werk).toContain('fullCalcOnLoad="1"'); expect(ketting).toBeNull();
  await bewaarVoorNakijken(page, "begroting.xlsx");
});

test("nieuw document, rekenblad en tekst; terug zonder opslaan vraagt eerst", async ({ page }) => {
  const maak = async (soort: string, naam: string) => { await page.locator("#filesNew").click(); await page.locator(".files-dlg").getByRole("button", { name: soort, exact: true }).click(); await page.locator(".files-dlg input").fill(naam); await foto(page, "nieuw"); await page.locator(".files-dlg button.primary").click(); await expect(page.locator("#fileViewer .files-name")).toContainText(naam); };
  const weg = async () => { await page.locator("#fileViewer [data-shut]").click(); await expect(page.locator("#fileViewer")).toBeHidden(); };
  await maak("Document", "Brief"); await expect(knop(page)).toHaveText("Opslaan"); await page.keyboard.type("Beste Anna,"); await page.keyboard.press("Enter"); await page.keyboard.type("Tot morgen."); await expect(knop(page)).toBeEnabled();
  await page.goBack(); await expect(page.locator(".bewerk-vraag")).toBeVisible(); await foto(page, "vraag"); await page.locator(".bewerk-vraag").getByText("Verder bewerken").click(); await expect(page.locator(".vel")).toContainText("Tot morgen.");
  await page.goBack(); await page.locator(".bewerk-vraag").getByRole("button", { name: "Opslaan", exact: true }).click(); await expect(page.locator("#fileViewer")).toBeHidden();
  expect((await delen(page, "Brief.docx", "word/document.xml"))[0]).toContain("Tot morgen."); await bewaarVoorNakijken(page, "Brief.docx");
  await maak("Rekenblad", "Kas"); await page.locator('.blad td[data-p="0:0"]').click(); await page.locator(".cel-in").fill("12,50"); await page.locator(".cel-in").press("Enter"); await page.locator(".cel-in").fill("=A1*2"); await page.locator(".cel-in").press("Enter"); await expect(page.locator('.blad td[data-p="1:0"]')).toHaveText("25"); await bewaar(page); await bewaarVoorNakijken(page, "Kas.xlsx"); await weg();
  await maak("Tekst", "Lijstje"); await page.locator(".bewerk textarea").fill("melk\nbrood"); await bewaar(page); await weg(); await rij(page, "Lijstje.txt").click(); await expect(page.locator("#fileViewer pre")).toHaveText("melk\nbrood");
  await knop(page).click(); await page.locator(".bewerk textarea").fill("weg ermee"); await page.locator("#fileViewer [data-shut]").click(); await page.locator(".bewerk-vraag").getByText("Niet opslaan").click(); await expect(page.locator("#fileViewer")).toBeHidden(); await rij(page, "Lijstje.txt").click(); await expect(page.locator("#fileViewer pre")).toHaveText("melk\nbrood");
});

test("intussen ergens anders gewijzigd: jouw versie wordt een kopie", async ({ page }) => {
  await zet(page, "lijst.txt", Buffer.from("een")); await rij(page, "lijst.txt").click(); await expect(page.locator("#fileViewer pre")).toHaveText("een"); await knop(page).click(); await page.locator(".bewerk textarea").fill("van mij");
  await page.evaluate(async () => { const { items: [f] } = await (await fetch("/api/bestanden?q=lijst")).json(), r = await fetch(`/api/bestanden/${f.id}/bewerken`), fd = new FormData(); await r.text(); fd.append("file", new Blob(["van een ander"]), "x"); const p = await fetch(`/api/bestanden/${f.id}/bewerken?basis=${r.headers.get("X-Versie")}`, { method: "POST", body: fd }); if (!p.ok) throw new Error(await p.text()); });
  await knop(page).click(); await page.locator(".bewerk-vraag").getByText("Bewaar als kopie").click(); await expect(page.locator("#fileViewer")).toBeHidden(); await expect(rij(page, "lijst (mijn versie).txt")).toBeVisible(); await rij(page, "lijst.txt").click(); await expect(page.locator("#fileViewer pre")).toHaveText("van een ander");
});

test("PowerPoint volgt de diavolgorde en bewaart de overige delen", async ({ page }) => {
  const bytes = await page.evaluate(async () => {
    const { Zip } = await import("/shared/zip.js" as string), zip = new Zip();
    await zip.zet("ppt/presentation.xml", '<p:presentation xmlns:p="urn:p" xmlns:r="urn:r"><p:sldIdLst><p:sldId id="7" r:id="b"/><p:sldId id="8" r:id="a"/></p:sldIdLst></p:presentation>');
    await zip.zet("ppt/_rels/presentation.xml.rels", '<Relationships><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="/ppt/slides/slide2.xml"/></Relationships>');
    for (const i of [1, 2]) await zip.zet(`ppt/slides/slide${i}.xml`, `<a:r xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:t>Tekst ${i}</a:t></a:r>`);
    await zip.zet("ppt/notesSlides/notesSlide1.xml", "<notes/>");
    return [...new Uint8Array(await zip.blob().arrayBuffer())];
  });
  await zet(page, "lezing.pptx", Buffer.from(bytes)); await rij(page, "lezing.pptx").click();
  const vak = page.locator(".dia-lezer textarea");
  await expect(vak).toHaveValue("Tekst 2"); await knop(page).click(); await vak.fill("A & B");
  await page.locator(".dia-lezer [data-volgende]").click(); await expect(vak).toHaveValue("Tekst 1");
  await bewaar(page);
  const [dia, notities] = await delen(page, "lezing.pptx", "ppt/slides/slide2.xml", "ppt/notesSlides/notesSlide1.xml");
  expect(dia).toContain("A &amp; B"); expect(notities).toEqual("<notes/>");
});

test("bij verbindingsverlies een concept op het toestel bewaren en later opslaan", async ({ page }) => {
  await zet(page, "concept.txt", Buffer.from("eerste versie")); await rij(page, "concept.txt").click();
  await knop(page).click(); await page.locator(".bewerk textarea").fill("tweede versie");
  await page.context().setOffline(true);
  try { await knop(page).click(); await page.locator(".bewerk-vraag").getByText("Concept bewaren").click({ timeout: 15000 }); await expect(page.locator("#fileViewer")).toBeHidden(); }
  finally { await page.context().setOffline(false); }
  await rij(page, "concept.txt").click(); await page.locator(".bewerk-vraag").getByRole("button", { name: "Concept openen", exact: true }).click();
  await expect(page.locator(".bewerk textarea")).toHaveValue("tweede versie"); await bewaar(page);
  await page.locator("#fileViewer [data-shut]").click(); await rij(page, "concept.txt").click();
  await expect(page.locator("#fileViewer pre")).toHaveText("tweede versie");
});
