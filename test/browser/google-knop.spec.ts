import { test, expect } from "@playwright/test";
import { meet, volgLaden } from "../helpers/kaders.js";
import { vensterDicht } from "../helpers/vensterdicht.js";

test.use({ serviceWorkers: "block" });
test.beforeEach(({ page }) => page.addInitScript(volgLaden));

test("agenda's, contacten en taken van Google: alleen inloggen, met de knop van je aanbieder", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); page.on("dialog", (d) => void d.accept());
  await request.post("/__test/reset"); await request.post("/__test/drive"); await request.post("/__test/google-account"); const { dienst } = await (await request.post("/__test/google-knop")).json(); await page.setViewportSize({ width: 360, height: 740 });
  const buiten = () => page.evaluate(`(async () => await ${meet})()`), foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.KIJK}/knop-${n}.png` }); } };
  await page.goto("/#instellingen/bijhouden"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('.settings-sec[data-sec="bijhouden"]'), kop = page.locator("#koppelDlg"), knop = kop.locator("a.google-knop");
  await scherm.locator("[data-koppel]").click(); await expect(page.locator("#bijhoudenDlg [data-dienst=google-agenda]")).toContainText("Inloggen bij Google"); await page.locator("#bijhoudenDlg [data-dienst=google-agenda]").click();
  await expect(knop).toContainText("Doorgaan met Google"); await expect(kop.locator("[name=id]")).toHaveCount(0); await expect(kop.locator('a[href="https://aanbieder.test/privacy"]')).toBeVisible(); await foto("licht");
  await kop.locator("summary").click(); await expect(kop.locator("details li")).toHaveCount(4); await expect(kop.locator("details li").first()).toBeVisible(); await foto("rechten"); expect(await buiten()).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" }); await kop.locator("summary").click(); await foto("donker"); await page.emulateMedia({ colorScheme: "light" });

  // Bij Waar kom je vandaan? staat het er nu ook bij.
  const los = await page.context().newPage(); await los.setViewportSize({ width: 360, height: 740 }); await los.goto("/#instellingen/vandaan"); await los.locator("[data-van=google]").click(); await expect(los.locator("#vandaanDlg [data-wat]")).toHaveCount(6); await expect(los.locator("#vandaanDlg")).toContainText("Je logt alleen in bij Google.");

  // Bij Google toestemming geven, en langs de pagina van de aanbieder terug naar deze cloud.
  const { url } = await (await request.post("/__test/drive-ja", { data: { adres: await knop.getAttribute("href") } })).json(); await los.goto(dienst + url); await expect(los.locator(".cloud")).toHaveText(/^cloud\.klant\d+\.test$/);
  if (process.env.KIJK) await los.screenshot({ path: `${process.env.KIJK}/knop-dienst.png` });
  const naar = new URL((await los.locator("a.knop").getAttribute("href"))!); await los.goto(naar.pathname + naar.search); const code = await los.locator("h2").innerText(); if (process.env.KIJK) await los.screenshot({ path: `${process.env.KIJK}/knop-code.png` }); await los.close();
  await kop.locator("[name=code]").fill(code); await kop.locator("button.primary").click(); await expect(kop).toBeHidden(); await expect(scherm).toContainText("Gevonden: 2 agenda's, 1 adresboek, 2 takenlijsten.");

  // Drive hoort er niet bij: daarvoor blijft de gedeelde map, of een eigen project.
  await vensterDicht(page); await page.goto("/#instellingen/koppelingen"); const lijst = page.locator('.settings-sec[data-sec="koppelingen"]'); await lijst.locator("[data-open]").click(); await expect(kop.locator("[name=_terug]")).toHaveCount(0); await foto("gekoppeld"); expect(await buiten()).toEqual([]);
  await kop.locator('[data-act="weg"]').click(); await expect(lijst).toContainText("Verwijderd."); await expect(lijst).toContainText("Je hebt nog niets gekoppeld."); await expect(lijst).not.toContainText("Google reageerde niet");

  // De eigenaar kan ook een eigen project gebruiken; de poging met de knop blijft dan niet half staan.
  await page.goto("/#instellingen/bijhouden"); await scherm.locator("[data-koppel]").click(); await page.locator("#bijhoudenDlg [data-dienst=google-agenda]").click(); await kop.locator('[data-act="gegevens"]').click(); await expect(kop.locator("[name=id]")).toBeVisible(); await foto("eigen");
  await kop.locator('[data-act="sluit"]').click(); await page.goto("/#instellingen/koppelingen"); await expect(lijst).toContainText("Je hebt nog niets gekoppeld."); expect(fouten).toEqual([]);
});

test("de aanbieder stelt de knop in bij Aanbod, en ziet wat hij bij Google moet opgeven", async ({ page }) => {
  const { proefDienst } = await import("../helpers/dienst.js"), d = await proefDienst({ BROKER_PRIVACY_URL: "https://aanbieder.test/privacy" });
  try {
    const eva = d.medewerker("eigenaar", "Eva").auth; await page.addInitScript((t) => sessionStorage.setItem("eigen-dienst-staff", t), eva.replace("Staff ", "")); await page.setViewportSize({ width: 360, height: 740 }); page.setDefaultTimeout(8000);
    await page.goto(`${d.url}/beheer/#/aanbod`); const vak = page.locator("#googleKnop"); await expect(vak.locator("[data-terug]")).toHaveValue(`${d.url}/google/terug`); await page.locator("summary", { hasText: "Inloggen bij Google" }).click(); await expect(vak.locator("[name=stand]")).toBeVisible(); await expect(vak.locator("[data-proef]")).toBeHidden();
    await expect(vak).toContainText("calendar.events.readonly"); await expect(vak).not.toContainText("drive");
    await vak.locator("[name=stand]").selectOption("proef"); await vak.locator("[name=proef]").fill("bakkerij.test"); await vak.locator("[name=id]").fill("client-1"); await vak.locator("[name=geheim]").fill("geheim-van-google");
    if (process.env.KIJK) await vak.screenshot({ path: `${process.env.KIJK}/knop-aanbod.png` });
    await vak.locator("button.primary").click(); await expect(vak.locator("[name=geheim]")).toHaveAttribute("placeholder", "Ongewijzigd"); await expect(vak.locator("[name=geheim]")).toHaveValue("");
    await page.reload(); await expect(vak.locator("[name=stand]")).toHaveValue("proef"); await expect(vak.locator("[name=proef]")).toHaveValue("bakkerij.test"); expect(await page.content()).not.toContain("geheim-van-google");
  } finally { await d.stop(); }
});
