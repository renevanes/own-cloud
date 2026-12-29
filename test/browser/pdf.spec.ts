import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const fouten: string[] = []; let kop: { authorization: string }, stukken: Buffer;
const lib = () => import(pathToFileURL(path.resolve("web/pdf/pdf-lib.min.mjs")).href);
async function proef(woorden: string[]) {
  const { PDFDocument, StandardFonts } = await lib(), doc = await PDFDocument.create(), letter = await doc.embedFont(StandardFonts.Helvetica);
  for (const w of woorden) doc.addPage([420, 595]).drawText(w, { x: 40, y: 500, size: 30, font: letter }); return Buffer.from(await doc.save());
}
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/pdf-${naam}.png` }); };
/** De tekst per bladzijde van een bestand in de cloud. */
async function lees(page: Page, id: number) {
  return page.evaluate(async (id) => {
    const lib = await import("/pdf/pdf.min.mjs" as any); lib.GlobalWorkerOptions.workerSrc = "/pdf/worker.js"; const bytes = await (await fetch(`/api/bestanden/${id}/bewerken`, { cache: "no-store" })).arrayBuffer();
    const doc = await lib.getDocument({ data: bytes, useWasm: false }).promise, uit: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) { const p = await doc.getPage(i); uit.push(`${p.rotate}:${(await p.getTextContent()).items.map((t: any) => t.str).join(" ").trim()}`); } return uit;
  }, id);
}
const items = async (page: Page) => (await (await page.request.get("/api/bestanden", { headers: kop })).json()).items as { id: number; naam: string }[];

test.beforeEach(async ({ page, request }) => {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message));
  kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; stukken = await proef(["EEN", "TWEE", "DRIE"]);
  expect((await request.put("/api/uitbreidingen/pdf", { headers: kop, data: { aan: true } })).ok()).toBeTruthy();
  await request.post("/api/bestanden/upload", { headers: kop, multipart: { file: { name: "Stukken.pdf", mimeType: "application/pdf", buffer: stukken } } });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => expect(fouten).toEqual([]));
const deel = (page: Page) => page.locator('.deel[data-deel="pdf"]'), blad = (page: Page, i: number) => deel(page).locator(`.pb-blad[data-i="${i}"]`), knop = (page: Page, naam: string) => deel(page).getByRole("button", { name: naam });

test("vanuit Bestanden: verplaatsen, draaien, weghalen, foto erbij en opslaan als nieuwe versie", async ({ page }) => {
  await page.goto("/#bestanden"); await page.locator("#fileList [data-more]").click(); await page.locator('.files-dlg [data-act="pdf"]').click();
  await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(3); await expect(page.locator("#schermTitel")).toHaveText("Stukken.pdf"); await expect(knop(page, "Opslaan")).toBeHidden(); await foto(page, "bladen");
  await blad(page, 2).click(); await knop(page, "Naar voren").click(); await knop(page, "Naar voren").click(); await expect(blad(page, 0)).toHaveAttribute("aria-pressed", "true"); await knop(page, "Draaien").click(); await foto(page, "gekozen"); await knop(page, "Klaar").click();
  await blad(page, 2).click(); await knop(page, "Weghalen").click(); await expect(deel(page).locator(".pb-blad")).toHaveCount(2); await knop(page, "Ongedaan maken").click(); await expect(deel(page).locator(".pb-blad")).toHaveCount(3);
  await blad(page, 2).click(); await knop(page, "Weghalen").click();
  const beeld = await page.screenshot({ type: "jpeg" }); await deel(page).locator(".pb-bestand").setInputFiles({ name: "bon.jpg", mimeType: "image/jpeg", buffer: beeld }); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(3);
  await knop(page, "Opslaan").click(); await foto(page, "opslaan"); await page.locator("dialog[open] [data-over]").click(); await expect(deel(page).locator(".pb-stand")).toHaveText("Opgeslagen.");
  const [f] = await items(page); expect(await items(page)).toHaveLength(1); expect(await lees(page, f.id)).toEqual(["90:DRIE", "0:EEN", "0:"]);
});

test("tekst, datum en handtekening op een bladzijde, en het blijft te zoeken", async ({ page }) => {
  const [f] = await items(page); await page.goto(`/#deel/pdf/${f.id}`); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(3);
  await blad(page, 1).click(); await knop(page, "Schrijven").click(); const dlg = page.locator("#pdfSchrijfDlg"); await expect(dlg.locator(".pb-vel canvas")).toBeVisible();
  await dlg.getByRole("button", { name: "Tekst" }).click(); await page.locator("dialog[open] textarea").fill("Akkoord"); await page.locator("dialog[open]:has(textarea) .primary").click();
  const ding = dlg.locator(".pb-ding").first(), was = (await ding.boundingBox())!; await page.mouse.move(was.x + 10, was.y + 5); await page.mouse.down(); await page.mouse.move(was.x + 10, was.y + 65, { steps: 4 }); await page.mouse.up(); expect((await ding.boundingBox())!.y - was.y).toBeCloseTo(60, -1);
  await dlg.locator(".pb-maat select").selectOption("24"); expect((await ding.boundingBox())!.height).toBeGreaterThan(was.height * 1.7);
  await dlg.getByRole("button", { name: "Datum" }).click(); await dlg.getByRole("button", { name: "Handtekening" }).click();
  const c = (await page.locator(".pb-teken canvas").boundingBox())!; await page.mouse.move(c.x + 40, c.y + 120); await page.mouse.down(); for (let i = 1; i < 12; i++) await page.mouse.move(c.x + 40 + i * 18, c.y + 100 + (i % 2) * 50, { steps: 3 }); await page.mouse.up(); await foto(page, "handtekening"); await page.locator(".pb-teken .primary").click();
  await expect(dlg.locator(".pb-ding")).toHaveCount(3); await expect(dlg.locator(".pb-ding img")).toBeVisible(); await foto(page, "schrijven");
  await dlg.getByRole("button", { name: "Klaar" }).click(); await expect(dlg).toBeHidden(); await expect(blad(page, 1).locator("svg")).toBeVisible();
  await knop(page, "Opslaan").click(); await page.locator("dialog[open] [data-over]").click(); await expect(deel(page).locator(".pb-stand")).toHaveText("Opgeslagen.");
  const r = await lees(page, f.id); expect(r[0]).toBe("0:EEN"); expect(r[1]).toMatch(/TWEE.*Akkoord.*20\d\d/);
  await blad(page, 1).click(); await knop(page, "Schrijven").click(); await expect(dlg.locator(".pb-vel canvas")).toBeVisible(); await foto(page, "resultaat"); await page.goBack(); await expect(dlg).toBeHidden(); await expect(deel(page)).toBeVisible();
});

test("zwart maken haalt de tekst echt weg en laat het origineel staan", async ({ page }) => {
  const [f] = await items(page); await page.goto(`/#deel/pdf/${f.id}`); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(3);
  await blad(page, 1).click(); await knop(page, "Schrijven").click(); const dlg = page.locator("#pdfSchrijfDlg"); await expect(dlg.locator(".pb-vel canvas")).toBeVisible();
  await dlg.getByRole("button", { name: "Zwart maken" }).click(); const v = (await dlg.locator(".pb-vel").boundingBox())!;
  await page.mouse.move(v.x + v.width * .05, v.y + v.height * .08); await page.mouse.down(); await page.mouse.move(v.x + v.width * .5, v.y + v.height * .2, { steps: 5 }); await page.mouse.up(); await expect(dlg.locator(".pb-ding.zwart")).toBeVisible(); await foto(page, "zwart");
  await dlg.getByRole("button", { name: "Klaar" }).click(); await knop(page, "Opslaan").click(); await expect(page.locator("dialog[open]")).toContainText("echt weg"); await page.locator("dialog[open] .primary").click();
  await expect(page.locator("#schermTitel")).toHaveText("Stukken (zwart gemaakt).pdf"); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(3);
  const lijst = await items(page), nieuw = lijst.find((x) => x.naam.includes("zwart"))!; expect(lijst).toHaveLength(2);
  expect(await lees(page, nieuw.id)).toEqual(["0:EEN", "0:", "0:DRIE"]); expect(await lees(page, f.id)).toEqual(["0:EEN", "0:TWEE", "0:DRIE"]);
});

test("zoeken en zwart maken: eerst de lijst, dan de vlakken, en in het nieuwe bestand is het nergens meer te vinden", async ({ page, request }) => {
  const { PDFDocument, StandardFonts } = await lib(), doc = await PDFDocument.create(), letter = await doc.embedFont(StandardFonts.Helvetica), zet = (regels: string[]) => { const p = doc.addPage([420, 595]); regels.forEach((r, i) => p.drawText(r, { x: 30, y: 540 - i * 24, size: 13, font: letter })); return p; };
  doc.setTitle("Contract Willemijn Iljitsj"); zet(["Geachte mevrouw Willemijn Iljitsj,", "Uw nummer is 111222333 en u woont op", "Dorpsstraat 12, 1234 AB Utrecht."]); zet(["Alleen algemene voorwaarden."]); const p = zet(["Willemijn Iljitsj betaalt op NL91 ABNA 0417 1643 00.", "Project Zilvermeeuw begint in mei."]);
  const veld = doc.getForm().createTextField("mail"); veld.setText("willemijn@voorbeeld.nl"); veld.addToPage(p, { x: 30, y: 300, width: 200, height: 20 }); zet([]);
  await request.post("/api/bestanden/upload", { headers: kop, multipart: { file: { name: "Contract Willemijn Iljitsj.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) } } });
  const f = (await items(page)).find((x) => x.naam.startsWith("Contract"))!; await page.goto(`/#deel/pdf/${f.id}`); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(4);
  await knop(page, "Zwart maken").click(); const venster = page.locator("#pdfZwartDlg"); await venster.locator("textarea").fill("zilvermeeuw"); await foto(page, "zoekzwart"); await venster.getByRole("button", { name: "Zoeken" }).click();
  await expect(venster.locator(".pb-gevonden label")).toHaveCount(6); await expect(venster).toContainText("2 keer, op bladzijden 1, 3"); await expect(venster).toContainText("Op bladzijde 4 staat geen tekst"); await expect(venster).toContainText("willemijn@voorbeeld.nl"); await foto(page, "gevonden");
  await venster.getByRole("button", { name: "Maak 7 plekken zwart" }).click(); const dlg = page.locator("#pdfSchrijfDlg"); await expect(dlg.locator(".pb-ding.zwart")).toHaveCount(3); await foto(page, "gevonden-zwart");
  await dlg.getByRole("button", { name: "Annuleren" }).click(); await expect(dlg).toBeHidden(); await expect(deel(page).locator(".pb-stand")).toContainText("7 plekken zijn zwart");
  // Nog eens zoeken vindt niets meer: wat al zwart is telt niet mee.
  await knop(page, "Zwart maken").click(); await venster.getByRole("button", { name: "Zoeken" }).click(); await expect(venster).toContainText("Er is niets gevonden"); await venster.getByRole("button", { name: "Sluiten" }).last().click();
  await knop(page, "Opslaan").click(); await expect(page.locator("dialog[open] [name=v]")).toHaveValue("Contract (zwart gemaakt).pdf"); await page.locator("dialog[open] .primary").click(); await expect(page.locator("#schermTitel")).toHaveText("Contract (zwart gemaakt).pdf");
  const nieuw = (await items(page)).find((x) => x.naam.includes("zwart"))!; expect(await lees(page, nieuw.id)).toEqual(["0:", "0:Alleen algemene voorwaarden.", "0:", "0:"]);
  const bytes = Buffer.from(await (await request.get(`/api/bestanden/${nieuw.id}/bewerken`, { headers: kop })).body()), na = await PDFDocument.load(bytes); expect(na.getTitle() ?? "").toBe(""); expect(na.getForm().getFields()).toHaveLength(0);
});

test("zelf beginnen met bestanden van dit toestel, een reeks kiezen en apart opslaan", async ({ page }) => {
  await page.goto("/#deel/pdf"); await expect(deel(page).locator(".file-row")).toContainText("Stukken.pdf"); await foto(page, "begin");
  await deel(page).locator(".pb-bestand").setInputFiles([{ name: "A.pdf", mimeType: "application/pdf", buffer: stukken }, { name: "kapot.pdf", mimeType: "application/pdf", buffer: Buffer.from("niets") }]);
  await expect(deel(page).locator(".pb-blad")).toHaveCount(3); await expect(deel(page).locator(".pb-stand")).toContainText("kapot.pdf");
  await knop(page, "Bladzijden kiezen").click(); await page.locator("dialog[open] input").fill("2-"); await page.locator("dialog[open] .primary").click(); await expect(deel(page).locator('[aria-pressed="true"]')).toHaveCount(2);
  await knop(page, "Apart opslaan").click(); await page.locator("dialog[open] .primary").click(); await expect(deel(page).locator(".pb-stand")).toContainText("staat bij Bestanden");
  const nieuw = (await items(page)).find((x) => x.naam === "A (deel).pdf")!; expect(await lees(page, nieuw.id)).toEqual(["0:TWEE", "0:DRIE"]);
});

test("van een document een pdf maken, vergelijken en foto's eruit halen", async ({ page, request }) => {
  const { PDFDocument, StandardFonts } = await lib(), zet = async (naam: string, buffer: Buffer) => { await request.post("/api/bestanden/upload", { headers: kop, multipart: { file: { name: naam, mimeType: "application/octet-stream", buffer } } }); return (await items(page)).find((x) => x.naam === naam)!.id; };
  const brief = await zet("Brief.txt", Buffer.from("Beste Łucja,\nTot morgen."));
  await page.goto("/#bestanden"); await page.locator("#fileList li", { hasText: "Brief.txt" }).locator("[data-more]").click(); await page.locator(".files-dlg").getByText("Pdf van maken").click(); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(1); expect(page.url()).toContain(`pdf/${brief}`);
  await knop(page, "Opslaan").click(); await page.locator("dialog[open] .primary").click(); await expect(deel(page).locator(".pb-stand")).toContainText("staat bij Bestanden");
  expect(await lees(page, (await items(page)).find((x) => x.naam === "Brief.pdf")!.id)).toEqual([expect.stringMatching(/^0:Beste.*Tot morgen\.$/s)]);
  // Een nieuwe versie met een ander bedrag, en op de tweede bladzijde alleen een plaatje erbij.
  const maakPdf = async (bedrag: string, plaatje?: Buffer) => { const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica); doc.addPage([420, 595]).drawText(`De huur is ${bedrag} euro per maand`, { x: 40, y: 500, size: 14, font }); const p = doc.addPage([420, 595]); p.drawText("Getekend", { x: 40, y: 500, size: 14, font }); if (plaatje) p.drawImage(await doc.embedJpg(plaatje), { x: 60, y: 200, width: 200, height: 120 }); return Buffer.from(await doc.save()); };
  await zet("Oud.pdf", await maakPdf("900")); const nieuw = await zet("Nieuw.pdf", await maakPdf("950", await page.screenshot({ type: "jpeg" }))); await page.goto(`/#deel/pdf/${nieuw}`); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(2);
  const dlg = page.locator("#pdfMeerDlg"); await knop(page, "Meer").click(); await dlg.getByText("Vergelijken met een andere pdf").click(); await dlg.getByText("Oud.pdf").click();
  await expect(dlg.locator(".pb-uitleg")).toContainText("Er zijn 2 verschillen"); await expect(dlg.locator("del")).toHaveText("900"); await expect(dlg.locator("ins")).toHaveText("950"); await expect(dlg.locator("canvas")).toHaveCount(1); await foto(page, "vergelijken"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await knop(page, "Meer").click(); await dlg.getByText("Foto's eruit halen").click(); await expect(dlg.locator(".pb-foto img")).toHaveCount(2); await expect(dlg.locator(".pb-foto :checked")).toHaveCount(1); await expect(dlg.locator("[data-naar=fotos]")).toBeVisible(); await foto(page, "fotos"); await dlg.locator("[data-naar=bestanden]").click(); await expect(dlg.locator(".pb-uitleg")).toContainText("Bewaard"); expect((await items(page)).map((x) => x.naam)).toContain("Nieuw (foto 1).jpg");
  await dlg.getByRole("button", { name: "Sluiten" }).click(); await knop(page, "Meer").click(); await dlg.getByText("Foto's eruit halen").click(); await dlg.locator("[data-naar=fotos]").click(); await expect(dlg.locator(".pb-uitleg")).toContainText("bij Foto's"); expect(await (await page.request.get("/api/photos", { headers: kop })).json()).toHaveLength(1);
});

test("splitsen in losse bestanden, geplakte tekst, een foto zonder rand en tekst in kleur", async ({ page }) => {
  const [f] = await items(page), dlg = page.locator("#pdfMeerDlg"); await page.goto(`/#deel/pdf/${f.id}`); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(3);
  await knop(page, "Meer").click(); await foto(page, "meer"); await dlg.getByText("Splitsen in losse bestanden").click(); await dlg.locator("input").fill("1-9"); await dlg.locator(".primary").click(); await expect(dlg.locator(".error")).toContainText("1-3, 4-6");
  await dlg.locator("input").fill("1, 2-3"); await foto(page, "splitsen"); await dlg.locator(".primary").click(); await expect(dlg).toContainText("Er staan 2 nieuwe bestanden"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  const van = async (naam: string) => lees(page, (await items(page)).find((x) => x.naam === naam)!.id); expect(await van("Stukken (1).pdf")).toEqual(["0:EEN"]); expect(await van("Stukken (2-3).pdf")).toEqual(["0:TWEE", "0:DRIE"]);
  await knop(page, "Sluiten").click(); await knop(page, "Tekst plakken").click(); await page.locator("dialog[open] [name=titel]").fill("Bericht"); await page.locator("dialog[open] textarea").fill("Hallo daar"); await page.locator("dialog[open] .primary").click(); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(1);
  await deel(page).locator(".pb-bestand").setInputFiles({ name: "bon.jpg", mimeType: "image/jpeg", buffer: await page.screenshot({ type: "jpeg" }) }); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(2);
  await blad(page, 1).click(); await foto(page, "rand"); await knop(page, "Zonder rand").click(); await expect(knop(page, "Met rand")).toBeVisible(); await knop(page, "Klaar").click(); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(2);
  await blad(page, 0).click(); await knop(page, "Schrijven").click(); const s = page.locator("#pdfSchrijfDlg"); await expect(s.locator(".pb-vel canvas")).toBeVisible(); await s.getByRole("button", { name: "Datum" }).click(); await s.locator(".pb-kleur select").selectOption({ label: "Rood" }); await expect(s.locator(".pb-ding span")).toHaveCSS("color", "rgb(192, 32, 42)"); await foto(page, "kleur"); await s.getByRole("button", { name: "Klaar" }).click(); await expect(s).toBeHidden();
  await knop(page, "Opslaan").click(); await page.locator("dialog[open] .primary").click(); await expect(deel(page).locator(".pb-stand")).toContainText("staat bij Bestanden"); const id = (await items(page)).find((x) => x.naam === "Bericht.pdf")!.id; expect((await lees(page, id))[0]).toMatch(/Bericht.*Hallo daar/);
  const doc = await (await lib()).PDFDocument.load(await (await page.request.get(`/api/bestanden/${id}/bewerken`, { headers: kop })).body()), { width, height } = doc.getPage(1).getSize(); expect(height).toBeCloseTo(841.89, 0); expect(width / height).toBeCloseTo(390 / 780, 1);
});

test("ondertekenen: bladeren, inzoomen, stap terug, en een handtekening van een foto die je op dit toestel bewaart", async ({ page }) => {
  const [f] = await items(page), dlg = page.locator("#pdfSchrijfDlg"), begin = async () => { await page.goto(`/#deel/pdf/${f.id}`); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(3); await blad(page, 0).click(); await knop(page, "Schrijven").click(); await expect(dlg.locator(".pb-vel canvas")).toBeVisible(); };
  await begin(); await dlg.getByRole("button", { name: "Kruisje" }).click(); await dlg.getByRole("button", { name: "Datum" }).click(); await expect(dlg.locator(".pb-ding")).toHaveCount(2); await dlg.getByRole("button", { name: "Stap terug" }).click(); await expect(dlg.locator(".pb-ding")).toHaveCount(1);
  await dlg.getByRole("button", { name: "Volgende bladzijde" }).click(); await expect(dlg.locator(".pb-blader span")).toHaveText("2 van 3"); await expect(dlg.locator(".pb-ding")).toHaveCount(0); await expect(dlg.locator(".pb-vel canvas")).toBeVisible();
  const breed = async () => (await dlg.locator(".pb-vel").boundingBox())!.width, was = await breed(); await dlg.getByRole("button", { name: "Groter" }).click(); expect(await breed()).toBeCloseTo(was * 1.5, -1);
  // Een foto van papier met een schaduw; er mag alleen inkt van overblijven.
  const papier = Buffer.from((await page.evaluate(() => { const c = document.createElement("canvas"), g = c.getContext("2d")!; c.width = 900; c.height = 600; const v = g.createLinearGradient(0, 0, 900, 0); v.addColorStop(0, "#f4f1e8"); v.addColorStop(1, "#8f8c84"); g.fillStyle = v; g.fillRect(0, 0, 900, 600); g.strokeStyle = "#1b2a7a"; g.lineWidth = 7; g.beginPath(); g.moveTo(200, 330); g.bezierCurveTo(300, 120, 360, 480, 450, 280); g.bezierCurveTo(520, 160, 560, 420, 700, 300); g.stroke(); return c.toDataURL("image/jpeg", .9); })).split(",")[1], "base64");
  await dlg.getByRole("button", { name: "Handtekening" }).click(); const t = page.locator(".pb-teken"); await t.locator("input[type=file]").setInputFiles({ name: "leeg.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") }); await expect(t.locator("[role=status]")).toContainText("geen handtekening");
  await t.locator("input[type=file]").setInputFiles({ name: "hand.jpg", mimeType: "image/jpeg", buffer: papier }); await expect(t.locator("[role=status]")).toContainText("Gevonden"); await t.getByLabel("Bewaren op dit apparaat").check(); await foto(page, "hand-foto"); await t.locator(".primary").click(); await expect(dlg.locator(".pb-ding img")).toBeVisible(); await foto(page, "hand-op");
  const doorzichtig = await dlg.locator(".pb-ding img").evaluate((i: HTMLImageElement) => { const c = document.createElement("canvas"), g = c.getContext("2d")!; c.width = i.naturalWidth; c.height = i.naturalHeight; g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let k = 3; k < d.length; k += 4) if (d[k] < 20) n++; return n / (c.width * c.height); }); expect(doorzichtig).toBeGreaterThan(.7);
  await dlg.getByRole("button", { name: "Klaar" }).click(); await expect(dlg).toBeHidden(); await expect(deel(page).locator(".pb-nr svg")).toHaveCount(2); await knop(page, "Opslaan").click(); await page.locator("dialog[open] [data-over]").click(); await expect(deel(page).locator(".pb-stand")).toHaveText("Opgeslagen."); expect((await lees(page, f.id))[0]).toMatch(/EEN +X/);
  // Na opnieuw openen van de app staat hij klaar; weghalen kan ook, en uitloggen wist hem.
  await page.reload(); await begin(); await dlg.getByRole("button", { name: "Handtekening" }).click(); await expect(dlg.locator(".pb-ding img")).toBeVisible(); await dlg.getByRole("button", { name: "Andere" }).click(); await expect(t.getByLabel("Bewaren op dit apparaat")).toBeChecked(); await t.getByRole("button", { name: "Annuleren" }).click();
  expect(await page.evaluate(() => caches.has("eigen-private-handtekening"))).toBe(true); page.once("dialog", (d) => d.accept()); await dlg.getByRole("button", { name: "Annuleren" }).click(); await expect(dlg).toBeHidden();
  await page.evaluate(() => fetch("/api/logout", { method: "POST" })); await expect.poll(() => page.evaluate(() => caches.has("eigen-private-handtekening"))).toBe(false);
});

test("een pdf met een wachtwoord bewerken wordt een nieuwe pdf, en een scan krijgt doorzoekbare tekst", async ({ page, request }) => {
  await request.post("/api/bestanden/upload", { headers: kop, multipart: { file: { name: "Slot.pdf", mimeType: "application/pdf", buffer: readFileSync("test/fixtures/wachtwoord.pdf") } } }); const id = (await items(page)).find((x) => x.naam === "Slot.pdf")!.id;
  await page.goto(`/#deel/pdf/${id}`); const vraag = page.locator("dialog[open]"); await vraag.locator("input").fill("fout"); await vraag.locator(".primary").click(); await expect(vraag.locator(".error")).toHaveText("Dit wachtwoord klopt niet."); await vraag.locator("input").fill("geheim"); await vraag.locator(".primary").click();
  await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(2); await expect(deel(page).locator(".pb-stand")).toContainText("zonder wachtwoord"); await blad(page, 0).click(); await knop(page, "Draaien").click(); await knop(page, "Klaar").click(); await knop(page, "Opslaan").click(); await expect(vraag).toContainText("Het origineel blijft"); await vraag.locator(".primary").click(); await expect(deel(page).locator(".pb-stand")).toContainText("staat bij Bestanden");
  const nieuw = (await items(page)).find((x) => x.naam === "Slot (bewerkt).pdf")!; expect(await lees(page, nieuw.id)).toEqual(["90:", "0:"]);
  const dlg = page.locator("#pdfMeerDlg"); await knop(page, "Meer").click(); await dlg.getByText("Tekst in een scan herkennen").click(); await foto(page, "herkennen"); await dlg.locator(".primary").click(); await expect(dlg.locator(".pb-uitleg")).toContainText("Slot (bewerkt) (met tekst).pdf staat bij Bestanden"); expect((await items(page)).map((x) => x.naam)).toContain("Slot (bewerkt) (met tekst).pdf");
  const [f] = (await items(page)).filter((x) => x.naam === "Stukken.pdf"); await page.goto(`/#deel/pdf/${f.id}`); await expect(deel(page).locator(".pb-blad canvas")).toHaveCount(3); await knop(page, "Meer").click(); await dlg.getByText("Tekst in een scan herkennen").click(); await expect(dlg.locator(".pb-uitleg")).toContainText("zit al tekst");
});
