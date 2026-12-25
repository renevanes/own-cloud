import { test, expect } from "@playwright/test";
import fs from "node:fs";
import zlib from "node:zlib";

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
