import { test, expect } from "@playwright/test";
import fs from "node:fs";
import zlib from "node:zlib";
import sharp from "sharp";
import { eml, zip } from "../helpers/leesmail.js";

const bestand = (naam: string) => zlib.gunzipSync(fs.readFileSync(new URL(`../fixtures/leesdoc/${naam}.gz`, import.meta.url)));

test("oude en open documenten openen in Bestanden, en wat erin staat blijft tekst", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => { fouten.push(d.message()); void d.dismiss(); });
  const kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const zet = async (naam: string, buffer: Buffer) => expect((await request.post("/api/bestanden/upload", { headers: kop, multipart: { file: { name: naam, mimeType: "application/octet-stream", buffer } } })).ok()).toBeTruthy();
  for (const naam of ["bron.doc", "bron.odt", "blad.xls", "pres.ppt"]) await zet(naam, bestand(naam)); await zet("kapot.doc", Buffer.from("geen document"));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#bestanden"); const vel = page.locator(".leesdoc");
  const open = async (naam: string) => { await page.locator("#fileList").getByText(naam, { exact: true }).click(); }, terug = async () => { await page.goBack(); await expect(vel).toBeHidden(); };
  await open("bron.odt"); await expect(vel.locator("h2")).toHaveText("Jaarverslag"); await expect(vel.locator("b", { hasText: "vet" })).toBeVisible(); await expect(vel).toContainText("<img src=x onerror=alert(1)>"); await expect(vel.locator("img")).toHaveCount(0); await expect(vel.locator("a")).toHaveAttribute("rel", /noopener/);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/leesdoc.png` }); await terug();
  await open("bron.doc"); await expect(vel.locator("td").last()).toHaveText("12"); await terug();
  await open("blad.xls"); await expect(vel.locator("tr")).toHaveCount(3); await terug();
  await open("pres.ppt"); await expect(vel.locator(".ld-sectie")).toHaveText(["Dia 1", "Dia 2"]); if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/leesdoc-ppt.png` }); await terug();
  await open("kapot.doc"); await expect(page.locator("dialog[open]").getByText("Dit bestand is beschadigd of kan hier niet worden gelezen.")).toBeVisible();
  expect(fouten).toEqual([]);
});

test("e-mail en zip: bijlagen erin openen en bewaren, zoeken, grotere letters, en een document dat de telefoon aanbiedt", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); const foto = async (naam: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  const kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, items = async () => (await (await request.get("/api/bestanden", { headers: kop })).json()).items.map((x: any) => x.naam);
  const zet = async (naam: string, buffer: Buffer) => expect((await request.post("/api/bestanden/upload", { headers: kop, multipart: { file: { name: naam, mimeType: "application/octet-stream", buffer } } })).ok()).toBeTruthy();
  const plaatje = await sharp({ create: { width: 120, height: 60, channels: 3, background: "#c33" } }).png().toBuffer();
  await zet("Offerte.eml", eml(plaatje)); await zet("Stukken.zip", await zip({ "mail/Offerte.eml": eml(plaatje), "logo.png": plaatje }));
  // Zoals de app een bestand aanbiedt (OpenActivity.java).
  await page.addInitScript((b64) => { let klaar = !location.search.includes("open"); const data = atob(b64); (window as any).EigenPhone = { info: () => "null", geopend: () => (klaar ? "" : JSON.stringify({ naam: "Van buiten.eml", grootte: data.length })), geopendStuk: (van: number) => btoa(data.slice(van, van + 300)), geopendKlaar: () => { klaar = true; } }; }, eml(plaatje).toString("base64"));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#bestanden"); const vel = page.locator(".leesdoc"), viewer = page.locator("#fileViewer"), balk = page.locator(".lees-balk"), terug = () => page.goBack();
  await page.locator("#fileList").getByText("Offerte.eml", { exact: true }).click(); await expect(vel.locator("h2").first()).toContainText("café Łódź"); await expect(vel.locator("img")).toHaveCount(1); await foto("leesmail");
  await vel.locator(".ld-bestand", { hasText: "Prijs" }).click(); await expect(viewer.locator("pre")).toContainText("Prijs: 12"); await expect(viewer.locator(".files-name")).toHaveText("Prijs €.txt");
  await viewer.locator("[data-more]").click(); await page.getByText("Bewaren in Bestanden").click(); await expect(page.getByText("Staat in Bestanden")).toBeVisible(); await page.locator(".files-dlg [data-close]").click(); expect(await items()).toContain("Prijs €.txt");
  await terug(); await expect(vel).toContainText("Beste René"); await balk.getByRole("button", { name: "Zoeken" }).click(); await balk.locator("input").fill("een"); await expect(balk.locator("[role=status]")).toHaveText(/^1 van \d+$/); await balk.locator("input").press("Enter"); await expect(balk.locator("[role=status]")).toHaveText(/^2 van/); await foto("leeszoek"); await balk.locator("input").fill("zzz"); await expect(balk.locator("[role=status]")).toHaveText("Niet gevonden");
  const groot = async () => (await vel.locator("h2").first().boundingBox())!.height, was = await groot(); await balk.getByRole("button", { name: "Letters groter" }).click(); expect(await groot()).toBeGreaterThan(was); await balk.getByRole("button", { name: "Letters kleiner" }).click();
  await terug(); await expect(viewer).toBeHidden(); await expect(balk).toHaveCount(0);
  // Een e-mail in een zip, en dan weer stap voor stap terug.
  await page.locator("#fileList").getByText("Stukken.zip", { exact: true }).click(); await expect(vel.locator(".ld-bestand")).toHaveCount(2); await vel.getByText("logo.png").click(); await expect(viewer.locator(".viewer-media > img")).toBeVisible(); await terug();
  await vel.getByText("mail/Offerte.eml").click(); await vel.getByText("bericht.eml").click(); await expect(vel).toContainText("Tot morgen"); await terug(); await expect(vel).toContainText("Beste René"); await terug(); await expect(vel.locator(".ld-bestand")).toHaveCount(2); await terug(); await expect(viewer).toBeHidden();
  await page.goto("/?open#vandaag"); await expect(vel).toContainText("Beste René"); await expect(viewer.locator(".files-name")).toHaveText("Van buiten.eml"); await viewer.locator("[data-shut]").click(); await expect(viewer).toBeHidden(); expect(fouten).toEqual([]);
});
