import { test, expect } from "@playwright/test";
test.use({ serviceWorkers: "block" }); // anders gaan verzoeken buiten page.route om
test("op de achtergrond: zien wat er loopt, één taak een uur stilzetten, meteen laten doen en alles stil", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset"); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SCHERM}/achtergrond-${naam}.png` }); } };
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const root = page.locator('[data-blok="achtergrond"]'), dlg = page.locator("#achtergrondDlg"), rij = (id: string) => root.locator(`[data-taak=${id}]`);

  // Tegen de echte server: niets te doen, en stilzetten blijft bewaard.
  await page.goto("/#instellingen/onderhoud"); await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/loopt"]').click(); await root.locator("summary", { hasText: "Op de achtergrond" }).click();
  await expect(root).toContainText("Er loopt nu niets"); await root.locator("summary", { hasText: "Klaar" }).click(); await rij("inpakken").click();
  await dlg.getByRole("button", { name: "Een uur" }).click(); await expect(dlg).toBeHidden(); await expect(rij("inpakken")).toContainText("Stilgezet tot"); await page.goto("/#instellingen/achtergrond"); await page.reload(); await expect(rij("inpakken")).toContainText("Stilgezet tot");
  await rij("inpakken").click(); await dlg.getByRole("button", { name: "Verder laten gaan" }).click(); await expect(root).toContainText("Er loopt nu niets");
  await root.getByRole("button", { name: "Alles stilzetten" }).click(); await expect(dlg).toContainText("back-ups en updates gaan gewoon door"); await foto("alles"); await dlg.getByRole("button", { name: "Tot ik het aanzet" }).click();
  await expect(rij("import")).toContainText("tot je het weer aanzet"); await expect(root.getByRole("button", { name: "Alles stilzetten" })).toHaveCount(0);
  await root.getByRole("button", { name: "Alles verder laten gaan" }).click(); await expect(root).toContainText("Er loopt nu niets");

  // Een drukke cloud bootsen we na.
  const t = (id: string, stand: string, meer = {}) => ({ id, stand, over: null, sinds: null, tot: null, laatst: null, fout: null, afronden: false, magStil: id !== "backup", ...meer }), nu = Date.now();
  const d = { cluster: true, werk: { mail: 2, mailFout: 0, overstappen: 1, overstappenFout: 0, opdrachten: [{ type: "drill", status: "running", updated: nu }] }, taken: [
    t("gezichten", "straks", { over: 12874 }), t("import", "bezig", { over: 1, sinds: nu - 25 * 60_000 }), t("documenten", "nacht", { over: 830 }), t("gmail", "klaar", { fout: "Gmail weigert het wachtwoord." }),
    t("fototekst", "stil", { over: 41 }), t("scans", "beurt", { over: 2 }), t("inpakken", "klaar", { laatst: { tot: nu - 3600_000, duur: 61_000, fout: false } }), t("backup", "klaar")] };
  await page.route("**/api/achtergrond", (r) => r.fulfill({ json: d })); const gestuurd: any[] = [];
  await page.route("**/api/achtergrond/*", (r) => { gestuurd.push([r.request().url().split("/").pop(), r.request().postDataJSON()]); d.taken.find((x) => x.id === "documenten")!.stand = "bezig"; return r.fulfill({ json: d }); });
  await page.route("**/api/health/fix", (r) => { gestuurd.push(["fix", r.request().postDataJSON()]); return r.fulfill({ json: { ok: true } }); });
  await page.reload(); await expect(root.locator("[data-taak]").first()).toHaveAttribute("data-taak", "import"); await expect(rij("gezichten")).toContainText("Nog 12.874 te doen"); await foto("druk");
  await rij("gmail").click(); await expect(dlg).toContainText("Gmail weigert het wachtwoord."); await foto("taak"); await dlg.getByRole("button", { name: "Sluiten" }).click();
  await rij("documenten").click(); await dlg.getByRole("button", { name: "Nu doen" }).click(); await expect(rij("documenten")).toContainText("Bezig"); expect(gestuurd.pop()).toEqual(["documenten", { doe: "nu" }]);
  await root.locator("summary", { hasText: "Klaar" }).click(); await rij("backup").click(); await expect(dlg.getByText("Stilzetten")).toHaveCount(0);
  await dlg.getByRole("button", { name: "Nu doen" }).click(); await expect(dlg).toBeHidden(); expect(gestuurd.pop()).toEqual(["fix", { action: "snapshot:run" }]);
  if (process.env.SCHERM) { await page.setViewportSize({ width: 1200, height: 850 }); await foto("computer"); }
  expect(errors).toEqual([]);
});
