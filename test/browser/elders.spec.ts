import { test, expect } from "@playwright/test";
import { meet, meetVenster, volgLaden } from "../helpers/kaders.js";
import { schermen } from "../helpers/hoogte.js";

test("Bestanden bij Google Drive laten staan en hier openen, zoeken en kopiëren", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  await request.post("/__test/reset"); await request.post("/__test/drive"); await page.setViewportSize({ width: 390, height: 780 });
  const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/el-${n}.png` }); } };
  const past = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/#instellingen/googledrive"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const scherm = page.locator('[data-blok="googledrive"]'), dlg = page.locator("#gdriveDlg"), lijst = page.locator("#fileList"), kijker = page.locator("#fileViewer"), menu = page.locator(".files-dlg"), rij = (naam: string) => lijst.locator("li", { hasText: naam });
  await request.post("/__test/drive-deel", { data: { id: "huis" } }); await request.post("/__test/drive-deel", { data: { id: "form" } }); const { sleutel } = await (await request.post("/__test/drive-deel", { data: { id: "brief" } })).json();
  await scherm.locator("[data-koppel]").click(); await dlg.locator("[name=wie]").fill("ik@voorbeeld.test"); await dlg.locator("[name=bestand]").setInputFiles({ name: "sleutel.json", mimeType: "application/json", buffer: Buffer.from(sleutel) }); await dlg.locator("button.primary").click();
  await expect(dlg).toContainText("lezer@proef"); await dlg.locator('[data-act="sluit"]').click(); await expect(scherm).toContainText("Er komen 3 bestanden mee", { timeout: 15_000 }); await foto("begin");

  // Kiezen: daar laten staan.
  await scherm.locator("[data-wijze]").click(); await foto("kiezen"); await dlg.locator('[value="laten"]').check(); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden();
  await expect(scherm).toContainText("Te zien in Bestanden: 3 bestanden"); await expect(scherm.locator("[data-aan]")).toHaveCount(0); await foto("laten"); await past();

  // Bladeren: hier is niets te uploaden of weg te gooien.
  await scherm.getByRole("link", { name: "Openen in Bestanden" }).click(); await expect(page.locator("#filesTitle")).toHaveText("Google Drive"); await expect(page.locator("#filesNote")).toContainText("Dit staat bij Google Drive"); await expect(page.locator("#filesUpload")).toBeHidden(); await expect(page.locator("#filesNew")).toBeHidden(); await expect(page.locator("#filesTrash")).toBeHidden(); await foto("bron"); await past();
  await rij("Huis").locator("[data-open]").click(); await expect(page).toHaveURL(/#bestanden\/elders\/[^/]+\/huis$/); await expect(page.locator("#filesTitle")).toHaveText("Huis"); await rij("Tuin").locator("[data-open]").click(); await expect(rij("Planten.txt")).toBeVisible(); await expect(page.locator("#filesPath")).toContainText("Google Drive"); await foto("map");
  await page.locator("#filesUp").click(); await expect(rij("Hypotheek.txt")).toBeVisible();
  // Openen, en vanuit het bestand een kopie in een eigen map.
  await rij("Hypotheek.txt").locator("[data-open]").click(); await expect(kijker.locator("pre")).toHaveText("rente"); await foto("open"); await kijker.locator("[data-more]").click(); await expect(menu.getByRole("link", { name: "Openen bij Google Drive" })).toHaveAttribute("href", /^https:\/\/drive\.google\.com\//); await foto("menu");
  await menu.getByText("Kopie in je cloud zetten").click(); await foto("kopie"); await page.locator("#bijlageDlg").getByRole("button", { name: "Hierheen" }).click(); await expect(page.locator("#melding")).toHaveText("Er staat nu een kopie in Bestanden."); await expect(page.locator("#bijlageDlg")).toBeHidden(); await page.goBack(); await expect(kijker).toBeHidden(); await expect(page.locator("#filesTitle")).toHaveText("Huis");
  // Downloaden komt pas als het bestand er is.
  await rij("Hypotheek.txt").locator("[data-more]").click(); const [bestand] = await Promise.all([page.waitForEvent("download"), menu.getByText("Downloaden").click()]); expect(bestand.suggestedFilename()).toBe("Hypotheek.txt"); await expect(menu).toBeHidden();
  // Lukt het daar niet, dan staat er gewoon waarom.
  await page.context().route(/\/klaar\?/, (r) => r.fulfill({ status: 424, json: { error: "Google is nu niet bereikbaar. Probeer het straks opnieuw." } })); await rij("Hypotheek.txt").locator("[data-open]").click(); await expect(kijker).toContainText("Google is nu niet bereikbaar"); await foto("storing"); await page.goBack(); await expect(kijker).toBeHidden(); await page.context().unroute(/\/klaar\?/);
  // Een formulier bestaat alleen bij Google.
  await page.locator("#filesUp").click(); await rij("Vragen").locator("[data-open]").click(); await expect(menu).toContainText("Dit kun je alleen bij Google Drive zelf openen."); await expect(menu.getByText("Downloaden")).toHaveCount(0); await menu.locator("[data-close]").first().click(); await expect(kijker).toBeHidden();

  // Bovenin Bestanden een regel per bron, naast de eigen kopie. Zoeken zegt waar elders iets staat.
  await page.locator("#filesUp").click(); await expect(page.locator("#filesTitle")).toHaveText("Bestanden"); await expect(rij("Hypotheek.txt")).toBeVisible(); await expect(rij("Google Drive")).toContainText("Blijft daar staan · ik@voorbeeld.test"); await foto("boven"); await past();
  await page.locator("#filesSearch").fill("planten"); await expect(rij("Google Drive")).toContainText("1 gevonden"); await expect(lijst).not.toContainText("Niets gevonden"); await foto("zoeken"); await rij("Google Drive").locator("button").click(); await expect(page.locator("#filesSearch")).toHaveValue("planten"); await expect(rij("Planten.txt")).toContainText("in Google Drive / Huis / Tuin");
  // En in de zoekbalk voor alles.
  await page.goto("/#zoeken"); await page.locator("#zoekQ").fill("planten"); await page.locator('[data-soort="elders"]', { hasText: "Planten.txt" }).click(); await expect(kijker.locator("pre")).toHaveText("roos"); await page.goBack(); await expect(kijker).toBeHidden(); await expect(page.locator("#filesTitle")).toHaveText("Tuin");

  // Toch hierheen halen: dan is de regel weg.
  await page.goto("/#instellingen/googledrive"); await scherm.locator("[data-wijze]").click(); await dlg.locator('[value="halen"]').check(); await dlg.locator("button.primary").click(); await expect(scherm.locator("[data-aan]")).toHaveText("Beginnen"); await page.waitForFunction(() => !history.state?.venster); await page.goto("/#bestanden"); await expect(rij("Hypotheek.txt")).toBeVisible(); await expect(rij("Google Drive")).toHaveCount(0);
  expect(fouten).toEqual([]);
});

test("bestanden elders: kort en binnen de kaders op een smalle telefoon, ook in het Engels", async ({ browser, request }) => {
  const auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, LANG = "Burgemeester van der Heijden-Oosterhuis en kinderen, jaarrekening en polis.txt"; await request.post("/__test/drive");
  for (const o of [{ id: "lang", name: LANG, data: "x" }, { id: "lang-form", name: LANG, data: "", mimeType: "application/vnd.google-apps.form" }, ...Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, name: `Nota ${i}.txt`, data: "x" }))]) await request.post("/__test/drive-zet", { data: o });
  let sleutel = ""; for (const id of ["huis", "lang", "lang-form", ...Array.from({ length: 30 }, (_, i) => `n${i}`)]) ({ sleutel } = await (await request.post("/__test/drive-deel", { data: { id } })).json());
  const doe = async (method: "POST" | "PUT", pad: string, data: object) => { const r = await request.fetch(pad, { method, headers: auth, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  const { id } = await doe("POST", "/api/koppelingen", { dienst: "google-drive-gedeeld", velden: { wie: "ik@voorbeeld.test", sleutel: JSON.stringify(JSON.parse(sleutel)) } }); await doe("PUT", `/api/gdrive/${id}`, { wijze: "laten" });
  const kijk = async () => (await (await request.get(`/api/elders/${id}`, { headers: auth })).json()) as { totaal: number; items: { ding: string }[] }; await expect.poll(async () => (await kijk()).totaal, { timeout: 15_000 }).toBe(33);
  const plek = (await kijk()).items.findIndex((x) => x.ding === "lang"); expect(plek).toBe(1);
  for (const locale of ["nl-NL", "en-GB"]) {
    const c = await browser.newContext({ locale, viewport: { width: 360, height: 780 }, serviceWorkers: "block", extraHTTPHeaders: auth }), page = await c.newPage(), fout: string[] = []; await page.addInitScript(volgLaden); await page.goto("/"); await expect(page.locator("#app")).toBeVisible();
    for (const [scherm, vensters] of [["bestanden", []], ["bestanden/elders", []], [`bestanden/elders/${id}`, ["[data-more='0']", "[data-more='1']", "[data-more='2']", "[data-more='1'] >> dialog:modal [data-act=kopie]", "[data-open='1']"]], ["instellingen/googledrive", ["[data-wijze]", "[data-letop]"]]] as [string, string[]][]) {
      await page.evaluate((h) => { location.hash = h; }, scherm); await page.evaluate("window.stil()");
      // Eerst de lengte zoals je het scherm ziet: een blok in een lijst staat open en de rest dicht. `meet` zet daarna alles open.
      if (scherm.startsWith("instellingen/")) await expect(page.locator("details.fold[open]:visible")).toHaveCount(1);
      const hoog = await schermen(page); if (hoog > 1.3) fout.push(`#${scherm} is ${hoog} schermen lang`);
      for (const x of await page.evaluate(meet) as string[]) fout.push(`#${scherm}: ${x}`);
      if (scherm.startsWith("bestanden/")) await expect(page.locator("#filesTitle")).toHaveText(scherm.endsWith(id) ? "Google Drive" : locale === "nl-NL" ? "Bestanden elders" : "Files elsewhere");
      if (process.env.KIJK) await page.screenshot({ path: `${process.env.KIJK}/kader-${locale}-${scherm.split("/").slice(0, 2).join("-")}-${scherm.split("/").length}.png` });
      for (const v of vensters) for (const x of await meetVenster(page, v)) fout.push(`#${scherm}, ${x}`);
    }
    expect(fout, locale).toEqual([]); await c.close();
  }
});
