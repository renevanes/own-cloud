import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
// Een nieuw toestel met alleen het herstelblad: een foto van het blad, en alles is terug. Daarna een nieuw blad in plaats van het oude. De echte beheerconsole,
// op de computer en zoals in de app (daar loopt alles over de brug en gaat de kluis open met een vingerafdruk).
const base = fs.mkdtempSync(path.join(os.tmpdir(), "blad-browser-")), KLUIS = path.join(kluisplek(), "kluis.json");
process.env.EIGEN_CONSOLE_LOCAL = "1";
const { buildConsole } = await import("../../src/console/server.js"), { cloudConfig } = await import("../../src/console/nieuwekluis.js");
const { bewaarKluis, bladCode } = await import("../../src/console/herstelsleutel.js"), { herstelblad } = await import("../../src/console/herstelblad.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

let adres = "", app: Awaited<ReturnType<typeof buildConsole>>;
test.beforeAll(async () => { app = await buildConsole(); adres = await app.listen({ port: 0, host: "127.0.0.1" }); });
test.afterAll(async () => { await app.close(); fs.rmSync(base, { recursive: true, force: true }); });
test.beforeEach(() => fs.rmSync(KLUIS, { force: true }));

/** Een cloud die er alleen nog is als kopie in de opslag, en een foto van het blad: scheef, een beetje onscherp en op een tafel. */
async function blad(page: Page, naam: string) {
  const c = cloudConfig({ domain: "blad.test", mailbox: "sanne", appPassword: "mijn-cloud-wachtwoord" });
  c.stores = [{ name: "opslag", type: "fs", purpose: "replica", dir: path.join(base, naam) }]; c.console.done = true; c.console.step = "klaar";
  // Op een echt blad staan twee opslagplaatsen met hun sleutels; zo is de code net zo vol.
  const vol = { ...c, stores: [...c.stores, { name: "ams", type: "s3" as const, purpose: "backup" as const, endpoint: "https://s3.nl-ams.scw.cloud", region: "nl-ams", bucket: "eigen-cloud-backup-a1b2c3", accessKey: "SCWVOORBEELD00000001", secretKey: "11111111-2222-3333-4444-555555555551" }] };
  expect(await bewaarKluis(c)).toBe(1); expect(bladCode(vol).length).toBeGreaterThan(200);
  await page.setViewportSize({ width: 900, height: 1200 }); await page.setContent(herstelblad(vol, false));
  await page.addStyleTag({ content: "html{background:#6b5a48}body{transform:perspective(1800px) rotateX(9deg) rotateY(-6deg) rotate(5deg);filter:blur(.5px) brightness(.86);padding:24px!important}" });
  const foto = await page.screenshot({ type: "jpeg", quality: 70, scale: "device" }); await page.setViewportSize({ width: 360, height: 780 });
  return { c, foto: { name: "foto.jpg", mimeType: "image/jpeg", buffer: foto } };
}
const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/blad-${waar}.png` }); expect(await page.evaluate(meet), waar).toEqual([]); };
const kluis = async (zin: string) => { const { Vault } = await import("../../src/console/vault.js"), v = new Vault(KLUIS); v.unlock(zin); return v.config!; };
async function nieuwBlad(page: Page, waar: string) {
  await page.goto(`${adres}/#nieuwblad`); await page.reload(); await past(page, `${waar}-nieuw`);
  await page.getByRole("button", { name: "Nieuw blad maken" }).click(); await expect(page.locator(".key > div")).toHaveCount(8); await past(page, `${waar}-bewaren`);
  const groepen = (await page.locator(".key > div").allInnerTexts()).map((t) => t.slice(0, 8));
  await page.getByRole("button", { name: "Ik heb het bewaard" }).click();
  const nr = Number(/groep (\d)/.exec(await page.locator("h1 + .lead").innerText())![1]); await past(page, `${waar}-controle`);
  await page.locator(".keyinput").fill("00000000"); await expect(page.locator("#kmsg")).toHaveText(new RegExp(`Dat is niet groep ${nr}`));
  await page.locator(".keyinput").fill(groepen[nr - 1]!); await expect(page.locator("h1")).toHaveText("Je nieuwe blad geldt"); await past(page, `${waar}-klaar`);
  return groepen.join("");
}

test("op een nieuwe computer: een foto van het blad, en alles is terug", async ({ page }) => {
  const { c, foto } = await blad(page, "computer"); await page.addInitScript(volgLaden);
  await page.goto(adres); await page.getByRole("button", { name: /Ik heb al een Eigen Cloud/ }).click();
  await expect(page.locator("h1")).toHaveText("Je cloud terughalen"); await expect(page.locator("#f")).toBeHidden(); await past(page, "begin");
  // Een foto zonder code: uitleg wat je anders doet.
  await page.locator("#foto").setInputFiles({ name: "leeg.png", mimeType: "image/png", buffer: await page.screenshot() });
  await expect(page.locator("#scan .msg")).toContainText("niet te lezen");
  await page.locator("#foto").setInputFiles(foto); await expect(page.locator("#gelezen")).toBeVisible(); await past(page, "gelezen");
  await page.locator("#scan [name=pass]").fill("vier losse woorden hier"); await page.getByRole("button", { name: "Terughalen", exact: true }).click();
  await expect(page.locator(".keyremind")).toContainText("Je hebt nog geen herstelblad"); await past(page, "overzicht");
  expect((await kluis("vier losse woorden hier")).console.herstel!.sleutel).toBe(c.console.herstel!.sleutel);
  const nieuw = await nieuwBlad(page, "computer"); expect(nieuw).not.toBe(c.console.herstel!.sleutel);
  expect((await kluis("vier losse woorden hier")).console.herstel!.sleutel).toBe(nieuw);
});

test("op een nieuwe telefoon: de foto is genoeg, en met een nieuw blad gaat ook de vingerafdruk mee", async ({ page }) => {
  const { c, foto } = await blad(page, "telefoon"); await page.addInitScript(volgLaden);
  await page.addInitScript(() => {
    const w = window as any, vinger = () => sessionStorage.getItem("vinger") === "ja"; w.EigenNative = new Proxy({
      call: async (id: number, method: string, pad: string, body: string) => {
        if (pad === "/api/biometric/enroll") { sessionStorage.setItem("vinger", "ja"); sessionStorage.setItem("keren", String(Number(sessionStorage.getItem("keren") ?? 0) + 1)); return w.__eigenReply(id, 200, "{}"); }
        const r = await fetch(pad, { method, headers: body ? { "content-type": "application/json" } : {}, body: body || undefined }), t = await r.text();
        w.__eigenReply(id, r.status, pad === "/api/state" ? JSON.stringify({ ...JSON.parse(t), phone: true, biometric: { available: true, enrolled: vinger(), auto: false } }) : t);
      } }, { get: (o: any, k) => o[k] ?? (() => "") });
  });
  await page.goto(`${adres}/#herstellen`); await expect(page.getByRole("button", { name: "Maak een foto van de code" })).toBeVisible(); await past(page, "telefoon-begin");
  await page.getByRole("button", { name: "Liever overtypen" }).click(); await expect(page.locator("#f")).toBeVisible(); await past(page, "telefoon-typen");
  await page.locator("#foto").setInputFiles(foto); await expect(page.locator(".keyremind")).toBeVisible(); await past(page, "telefoon-overzicht");
  expect((await kluis(c.console.herstel!.sleutel)).domain).toBe("blad.test");
  const nieuw = await nieuwBlad(page, "telefoon");
  expect((await kluis(nieuw)).masterKey).toBe(c.masterKey); await expect(kluis(c.console.herstel!.sleutel)).rejects.toThrow(/niet je herstelsleutel/);
  expect(await page.evaluate(() => sessionStorage.getItem("keren"))).toBe("2");
});

test("klopt het blad: met een foto nakijken, en daarna terug naar je cloud", async ({ page }) => {
  const { c, foto } = await blad(page, "proef"); await page.addInitScript(volgLaden);
  await page.addInitScript(() => { const w = window as any; w.gesloten = 0; w.EigenNative = new Proxy({
    call: async (id: number, method: string, pad: string, body: string) => {
      if (pad === "/api/biometric/enroll") { sessionStorage.setItem("vinger", "ja"); return w.__eigenReply(id, 200, "{}"); }
      const r = await fetch(pad, { method, headers: body ? { "content-type": "application/json" } : {}, body: body || undefined }), t = await r.text();
      w.__eigenReply(id, r.status, pad === "/api/state" ? JSON.stringify({ ...JSON.parse(t), phone: true, biometric: { available: true, enrolled: sessionStorage.getItem("vinger") === "ja", auto: false } }) : t); },
    sluit: () => { w.gesloten++; } }, { get: (o: any, k) => o[k] ?? (() => "") }); });
  await page.goto(`${adres}/#herstellen`); await page.locator("#foto").setInputFiles(foto); await expect(page.locator(".keyremind")).toBeVisible();
  await page.goto(`${adres}/#bladproef`); await expect(page.locator("h1")).toHaveText("Klopt je herstelblad?"); await past(page, "proef-begin");
  await page.getByRole("button", { name: "Liever overtypen" }).click(); await page.locator("[name=key]").fill("c".repeat(64)); await past(page, "proef-typen");
  await page.getByRole("button", { name: "Controleren" }).click(); await expect(page.locator("h1")).toHaveText("Dit is een ander blad"); await past(page, "proef-ander");
  await page.getByRole("button", { name: "Nog een keer" }).click(); await page.locator("#foto").setInputFiles(foto);
  // Op het blad staan twee opslagplaatsen, en één daarvan is er niet meer: dat zegt de proef erbij.
  await expect(page.locator("h1")).toHaveText("Je blad werkt, maar niet overal"); await past(page, "proef-deels");
  await page.getByRole("button", { name: "Nog een keer" }).click(); await page.getByRole("button", { name: "Liever overtypen" }).click();
  await page.locator("[name=key]").fill(c.console.herstel!.sleutel.match(/.{8}/g)!.join(" ")); await page.getByRole("button", { name: "Controleren" }).click();
  await expect(page.locator("h1")).toHaveText("Je blad klopt"); await past(page, "proef-goed");
  await page.getByRole("button", { name: "Terug naar je cloud" }).click(); expect(await page.evaluate(() => (window as any).gesloten)).toBe(1);
});
