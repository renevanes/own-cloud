import { test, expect } from "@playwright/test";
test.use({ serviceWorkers: "block" }); // anders gaan verzoeken buiten page.route om
test("onderhoud: een vraag beantwoorden, strenger zetten zonder en losser zetten met wachtwoord", async ({ page, request }) => {
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  // Zonder cluster in de proefserver bootsen we alleen de antwoorden na; de regels zelf staan in test/onderhoud.test.ts.
  const d = { cluster: true, stand: "regel", acties: [{ id: "bijwerken", wijze: "stil", na: 0 }, { id: "herstarten", wijze: "stil", na: 0 }, { id: "vervangen", wijze: "bericht", na: 0 }],
    vragen: [{ id: "herstarten:x", titel: "UpCloud Frankfurt opnieuw starten?", tekst: "Hij geeft al langer dan tien minuten geen antwoord. Er wordt niets gewist.", sinds: Date.now() }], github: { repo: "iemand/cloud", laatst: null } };
  const gestuurd: any[] = [];
  await page.route("**/api/onderhoud", async (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: d });
    const b = r.request().postDataJSON(); gestuurd.push(b);
    if (b.stand === "regel" && b.password !== "goed") return r.fulfill({ status: 403, json: { error: b.password ? "Controleer je wachtwoord en tweede inlogcode" : "Vul je wachtwoord in." } });
    if (b.stand) d.stand = b.stand; if (b.actie) Object.assign(d.acties.find((a) => a.id === b.actie)!, { wijze: b.wijze, na: b.na ?? 0 });
    return r.fulfill({ json: d });
  });
  await page.route("**/api/onderhoud/antwoord", (r) => { gestuurd.push(r.request().postDataJSON()); d.vragen = []; return r.fulfill({ json: d }); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/vanzelf"); const root = page.locator('.settings-sec[data-sec="vanzelf"]');
  await expect(root).toContainText("Frankfurt opnieuw starten?");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/onderhoud.png` });
  await root.getByRole("button", { name: "Ja" }).click(); await expect(root).not.toContainText("Frankfurt"); expect(gestuurd.pop()).toEqual({ id: "herstarten:x", ja: true });
  await root.getByLabel(/Vraag alles/).check(); await expect.poll(() => d.stand).toBe("alles"); await expect(page.locator("#vanzelfDlg")).toBeHidden();
  const dlg = page.locator("#vanzelfDlg");
  await root.getByLabel(/Regel het voor mij/).click(); await expect(dlg).toBeVisible(); await dlg.getByRole("button", { name: "Annuleren" }).click();
  await expect(root.getByLabel(/Vraag alles/)).toBeChecked();
  await root.getByLabel(/Regel het voor mij/).click(); await dlg.locator("[name=password]").fill("fout"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg.locator(".error")).toContainText("Controleer");
  await dlg.locator("[name=password]").fill("goed"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); await expect(root.getByLabel(/Regel het voor mij/)).toBeChecked();
  await root.locator("summary", { hasText: "Zelf kiezen" }).click();
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/onderhoud-per.png` });
  await root.locator("[data-actie=vervangen]").click(); await expect(dlg.locator("[name=na]")).toBeHidden(); await dlg.locator("[name=wijze]").selectOption("vraag"); await dlg.locator("[name=na]").selectOption("24");
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/onderhoud-kies.png` });
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(dlg).toBeHidden(); expect(gestuurd.at(-1)).toEqual({ actie: "vervangen", wijze: "vraag", na: 24 });
});
