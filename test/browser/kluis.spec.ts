import { expect, test, type Page } from "@playwright/test";
import { pdf } from "../helpers/pdf.js";
const WW = "browser-test-password", KLUIS = "paarse-olifant-fietst-42";
let auth: Record<string, string>;
test.beforeEach(async ({ page, request }) => {
  const { token } = await (await request.post("/__test/reset")).json(); auth = { authorization: `Bearer ${token}` };
  await page.goto("/"); await page.locator("#password").fill(WW); await page.locator("#loginForm button.primary").click(); await page.locator("#app").waitFor();
});
/** Opzetten zoals een mens: wachtwoord kiezen, herstelcode bewaren, laatste vier tekens overtypen. */
async function opzetten(page: Page) {
  await page.goto("/kluis/"); await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Verder" }).click();
  const code = (await page.locator("#code").textContent())!;
  await page.locator("[name=c]").fill("XXXX"); await page.getByRole("button", { name: "Ik heb het bewaard" }).click(); await expect(page.locator(".fout")).toContainText("niet de laatste 4");
  await page.locator("[name=c]").fill(code.slice(-4).toLowerCase()); await page.getByRole("button", { name: "Ik heb het bewaard" }).click();
  await expect(page.locator(".leeg")).toContainText("nog leeg"); return code;
}
const openen = async (page: Page, w = KLUIS) => { await page.locator("[name=w]").fill(w); await page.getByRole("button", { name: "Openen", exact: true }).click(); };

test("opzetten, notitie, op slot en weer open; de server krijgt niets leesbaars", async ({ page }) => {
  const gestuurd: string[] = []; page.on("request", (r) => { if (r.url().includes("/api/kluis")) gestuurd.push(r.postDataBuffer()?.toString("latin1") ?? ""); });
  await page.locator('[data-tab="meer"]').click(); await page.locator('#meerList .menu-apps a[href="/kluis/"]').click(); await expect(page).toHaveURL(/\/kluis\/$/);
  await expect(page.locator("[name=w]")).toHaveValue(/^\w{5}(-\w{5}){3}$/); // al ingevuld
  await page.locator("[name=w]").fill("te kort"); await page.getByRole("button", { name: "Verder" }).click(); await expect(page.locator(".fout")).toContainText("minstens 14");
  await opzetten(page);
  await page.locator("#nieuw").click(); await page.locator("#n").fill("Kluiscode thuis"); await page.locator("#t").fill("links 3, rechts 7"); await expect(page.locator("#stand")).toHaveText("Opgeslagen en versleuteld");
  await page.locator("#terug").click(); await expect(page.locator(".regel b")).toHaveText("Kluiscode thuis");
  await page.locator("#zoek").fill("rechts 7"); await expect(page.locator(".regel")).toHaveCount(1); await page.locator("#zoek").fill("onzin"); await expect(page.locator(".leeg")).toContainText("Niets gevonden");
  await page.locator("#slot").click(); await expect(page.locator("h1")).toHaveText("Je kluis is op slot"); expect(await page.content()).not.toContain("Kluiscode");
  await openen(page, "helemaal-verkeerd-1"); await expect(page.locator(".fout")).toHaveText("Dit wachtwoord klopt niet");
  await openen(page); await page.locator(".regel").click(); await expect(page.locator("#t")).toHaveValue("links 3, rechts 7");
  await page.reload(); await expect(page.locator("h1")).toHaveText("Je kluis is op slot"); // opnieuw laden = op slot
  // Terug is waar je vandaan kwam: Meer, of Bestanden.
  for (const [adres, terug] of [["/kluis/", "meer"], ["/kluis/?van=bestanden", "bestanden"]]) { await page.goto(adres); await page.getByRole("button", { name: "Terug naar je cloud" }).click(); await expect(page).toHaveURL(new RegExp(`/#${terug}$`)); await expect(page.locator(`#tab-${terug}`)).toBeVisible(); }
  expect(gestuurd.length).toBeGreaterThan(3); for (const g of gestuurd) for (const w of ["Kluiscode", "links 3", KLUIS]) expect(g).not.toContain(w);
});

test("bestanden: erin zetten, bekijken, bewaren, naam wijzigen, prullenbak", async ({ page }) => {
  await opzetten(page);
  const groot = Buffer.alloc(5_000_000, 7), sharp = (await import("sharp")).default, foto = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#c33" } }).png().toBuffer();
  await page.locator("#files").setInputFiles([{ name: "Paspoort.pdf", mimeType: "application/pdf", buffer: pdf() }, { name: "foto.png", mimeType: "image/png", buffer: foto }, { name: "groot.bin", mimeType: "application/octet-stream", buffer: groot }, { name: "leeg.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) }, { name: "pagina.html", mimeType: "text/html", buffer: Buffer.from("<script>window.xss=1</script>") }]);
  await expect(page.locator("#bezig")).toContainText("5 bestanden staan in je kluis"); await expect(page.locator(".regel")).toHaveCount(5);
  await page.locator(".regel", { hasText: "foto.png" }).click(); await expect.poll(() => page.locator(".kijker img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(60);
  const breed = async () => (await page.locator(".kijker img").boundingBox())!.width; expect(await breed()).toBe(60); await page.locator(".kijker").getByRole("button", { name: "Groter" }).click(); expect(await breed()).toBe(90); await page.locator("#ks").click();
  await page.locator(".regel", { hasText: "Paspoort.pdf" }).click(); await expect(page.locator(".kijker canvas")).toBeVisible(); await expect(page.locator(".kijker")).toContainText("1 van 2"); await page.getByRole("button", { name: "Volgende" }).last().click(); await expect(page.locator(".kijker")).toContainText("2 van 2"); await page.locator("#ks").click();
  await page.locator(".regel", { hasText: "pagina.html" }).click(); await expect(page.locator(".kijker")).toContainText("kun je hier niet bekijken"); await page.locator("#ks").click(); expect(await page.evaluate(() => (window as any).xss)).toBeUndefined();
  await page.getByLabel("Meer voor groot.bin").click(); const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("[data-doe=bewaar]").click()]);
  expect(dl.suggestedFilename()).toBe("groot.bin"); expect((await import("node:fs")).readFileSync((await dl.path())!).equals(groot)).toBeTruthy(); await page.locator("dialog [data-dicht]").click();
  await page.getByLabel("Meer voor leeg.txt").click(); await page.locator("[data-doe=naam]").click(); await page.locator("dialog [name=n]").fill("notulen.txt"); await page.getByRole("button", { name: "Opslaan" }).click(); await expect(page.locator(".regel", { hasText: "notulen.txt" })).toBeVisible();
  await page.getByLabel("Meer voor notulen.txt").click(); await page.locator("[data-doe=weg]").click(); await expect(page.locator(".regel")).toHaveCount(4);
  await page.locator("#bak").click(); await expect(page.locator("h1")).toHaveText("Prullenbak"); await page.locator(".regel").click(); await page.locator("[data-doe=terug]").click(); await page.locator("#terug").click(); await expect(page.locator(".regel")).toHaveCount(5);
});

test("wachtwoord vergeten: met de herstelcode een nieuw wachtwoord; alles kwijt: opnieuw beginnen", async ({ page }) => {
  const code = await opzetten(page);
  await page.locator("#nieuw").click(); await page.locator("#t").fill("blijft bestaan"); await expect(page.locator("#stand")).toHaveText("Opgeslagen en versleuteld");
  await page.goto("/kluis/"); await page.locator("#kwijt").click(); await page.locator("[name=c]").fill(code); await page.locator("[name=w]").fill("nieuw-wachtwoord-voor-kluis"); await page.getByRole("button", { name: "Openen", exact: true }).click();
  await expect(page.locator(".regel b")).toHaveText("blijft bestaan");
  await page.locator("#inst").click(); await page.locator("[name=w]").fill("nieuw-wachtwoord-voor-kluis"); await page.getByRole("button", { name: "Nieuwe herstelcode" }).click();
  const code2 = (await page.locator("#code").textContent())!; expect(code2).not.toBe(code); await page.locator("[name=c]").fill(code2.slice(-4)); await page.getByRole("button", { name: "Ik heb het bewaard" }).click(); await expect(page.locator(".regel")).toHaveCount(1);
  await page.locator("#slot").click(); await openen(page); await expect(page.locator(".fout")).toHaveText("Dit wachtwoord klopt niet");
  await page.locator("#kwijt").click(); await page.locator("#weg").click(); await page.locator("[name=w]").fill(WW); await page.getByRole("button", { name: "Alles verwijderen" }).click(); await expect(page.locator("h1")).toHaveText("Kluis voor gevoelige dingen");
});

test("elders gewijzigd en geen verbinding: tekst gaat nooit verloren; na vijf minuten op slot", async ({ page, context }) => {
  await page.clock.install(); await opzetten(page);
  await page.locator("#nieuw").click(); await page.locator("#n").fill("Lijst"); await page.locator("#t").fill("een"); await page.clock.runFor(1500); await expect(page.locator("#stand")).toHaveText("Opgeslagen en versleuteld");
  const twee = await context.newPage(); await twee.goto("/kluis/"); await openen(twee); await twee.locator(".regel").click(); await twee.locator("#t").fill("van de telefoon"); await expect(twee.locator("#stand")).toHaveText("Opgeslagen en versleuteld");
  await page.locator("#t").fill("van de computer"); await page.clock.runFor(1500); await expect(page.locator("#stand")).toContainText("als kopie bewaard"); await expect(page.locator("#n")).toHaveValue("Lijst (kopie)");
  await context.setOffline(true); await page.locator("#t").fill("zonder verbinding");
  // De klok gaat vooruit terwijl de pagina echt op antwoord wacht: steeds een stukje, tot het zover is.
  const totdat = (lees: () => Promise<unknown>, ms = 2000) => expect.poll(async () => { await page.clock.runFor(ms); return lees(); }, { timeout: 15_000, intervals: [50] });
  await totdat(() => page.locator("#stand").textContent()).toContain("Nog niet opgeslagen");
  await page.locator("#terug").click(); await totdat(() => page.evaluate(() => location.hash.length)).toBeGreaterThan(30); await expect(page.locator("#t")).toHaveValue("zonder verbinding");
  await totdat(() => page.locator("#kwijt").count(), 10_000).toBe(1);
  await expect(page.locator("h1")).toHaveText("Je kluis is op slot"); await context.setOffline(false);
  await page.clock.runFor(6000); // een poging van vóór het slot komt er nu niet alsnog door: dan stond de tekst er twee keer
  await openen(page); await expect(page.locator("#bezig")).toContainText("aparte notitie"); await expect(page.locator(".regel")).toHaveCount(3); await page.locator("#zoek").fill("zonder verbinding"); await expect(page.locator(".regel")).toHaveCount(1);
});

test("korte schermen op de telefoon, en een oude app moet eerst bijwerken", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const past = async (wat: string) => expect(await page.evaluate(() => document.documentElement.scrollHeight / innerHeight), wat).toBeLessThan(1.05);
  await page.goto("/kluis/"); await page.locator("[name=w]").waitFor(); await past("welkom"); await page.locator("[name=w]").fill(KLUIS); await page.getByRole("button", { name: "Verder" }).click();
  const code = (await page.locator("#code").textContent())!; await past("herstelcode"); await page.locator("[name=c]").fill(code.slice(-4)); await page.getByRole("button", { name: "Ik heb het bewaard" }).click();
  await page.locator("#files").setInputFiles(Array.from({ length: 14 }, (_, i) => ({ name: `Bestand ${i}.txt`, mimeType: "text/plain", buffer: Buffer.from("x") })));
  await expect(page.locator("#bezig")).toContainText("14 bestanden"); await past("lijst"); await expect(page.locator(".bladen span")).toContainText("1 van"); await page.locator('[data-blad="1"]').click(); await expect(page.locator(".bladen span")).toContainText("2 van");
  if (process.env.KLUIS_FOTO) await page.screenshot({ path: `${process.env.KLUIS_FOTO}/lijst.png` });
  await page.locator("#inst").click(); await past("instellingen");
  await page.addInitScript(() => { (window as any).EigenPhone = { info: () => "null" }; }); await page.goto("/kluis/"); await expect(page.locator("h1")).toHaveText("Werk eerst de app bij"); await expect(page.locator("input")).toHaveCount(0);
});
