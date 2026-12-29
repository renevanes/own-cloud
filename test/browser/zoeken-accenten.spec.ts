/** In elk zoekveld vindt "ideeen" ook "Ideeën", ook in lijsten die de telefoon zelf doorzoekt en zonder verbinding. De cloud zelf: test/zoeken-accenten.test.ts. */
import { test, expect } from "@playwright/test";
import { LIJST, lijst } from "./onderdelenstand.js";

test("zoeken let nergens op accenten: notities, contacten, klanten, recepten, bestanden en groepen", async ({ page, context, request }) => {
  const auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }, fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const post = async (url: string, data: object) => { const r = await request.post(url, { headers: auth, data }); expect(r.ok(), url).toBeTruthy(); return r.json(); };
  await request.put("/api/gebruik", { headers: auth, data: { soort: "bedrijf" } }); await request.post("/__test/gezin"); await request.put("/api/gebruik", { headers: auth, data: { onderdelen: { thuis: true } } });
  for (const naam of ["Cadeau-ideeën", "Iets anders"]) {
    await post("/api/notities", { titel: naam, tekst: "" }); await post("/api/klanten", { naam }); await post("/api/gezin/recepten", { naam }); await post("/api/contacts", { name: naam, email: naam === "Iets anders" ? "" : "winkel@x.test", details: { groepen: [`Groep ${naam}`] } });
    expect((await request.post("/api/bestanden/upload", { headers: auth, multipart: { file: { name: `${naam}.txt`, mimeType: "text/plain", buffer: Buffer.from("tekst") } } })).ok()).toBeTruthy();
  }
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#loginUser").fill("owner"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  const zoek = async (hash: string, veld: string, rij: string) => {
    await page.evaluate((h) => { location.hash = h; }, hash); await expect(page.locator(rij, { hasText: "Iets anders" }), hash).toBeVisible();
    for (const q of ["IDEEEN", "ideeën"]) { await page.locator(veld).fill(q); await expect(page.locator(rij), `${hash}: ${q}`).toHaveCount(1); await expect(page.locator(rij)).toContainText("Cadeau-ideeën"); }
    await page.locator(veld).fill("");
  };
  await zoek("notities", "#noteSearch", "#noteList [data-id]");
  await zoek("contacten", ".contact-bar input", "#contactList [data-edit]");
  // Bij Rechten staat het zoekveld er vanaf negen mensen.
  await post("/api/users/veel", { mensen: ["Cadeau-ideeën", "Iets anders", ..."123456".split("").map((n) => `Iemand ${n}`)].map((name, i) => ({ name, localpart: `accent${i}` })) });
  await page.evaluate(() => { location.hash = "instellingen/rechten"; }); await expect(page.locator("[data-zoek]")).toBeVisible();
  for (const q of ["IDEEEN", "ideeën"]) { await page.locator("[data-zoek]").fill(q); await expect(page.locator("[data-mensen] [data-wie]"), q).toHaveCount(1); await expect(page.locator("[data-mensen] [data-wie]")).toContainText("Cadeau-ideeën"); }
  await zoek("werk/klanten", "#werkZoek", "#klantLijst [data-klant]");
  await zoek("thuis/recepten", "#receptZoek", '[data-ga^="recepten/"]');
  await zoek("bestanden", "#filesSearch", "#fileList .file-row");
  // Alle onderdelen: de naam van een server kies je zelf.
  await context.route("**/api/cluster/onderdelen", (r) => r.fulfill({ json: lijst({ lijst: ["Cadeau-ideeën", "Iets anders"].map((naam, i) => ({ ...LIJST[i], naam, anders: 0 })), laatst: [] }) }));
  await zoek("instellingen/onderdelen", '[data-ond="zoek"]', "[data-lijst] .ond-rij");
  // De apps bij Meer: ook in wat je ermee kunt ("Eén tik als je geparkeerd hebt").
  await page.evaluate(() => { location.hash = "meer/winkel"; }); await expect(page.locator("#meerList .winkel li").first()).toBeVisible();
  for (const q of ["EEN TIK GEPARKEERD", "één tik geparkeerd"]) { await page.locator("#meerZoek").fill(q); await expect(page.locator("#meerList .winkel li"), q).toHaveCount(1); await expect(page.locator("#meerList .winkel li")).toContainText("Mijn auto"); }
  // Een groep als ontvanger van een mail.
  await page.evaluate(() => { location.hash = "mail"; }); await page.locator("#composeFab").click(); await page.locator("#composeForm [name=to]").pressSequentially("groep cadeau-ideeen"); await expect(page.locator(".aanvullen li").first()).toContainText("Groep Cadeau-ideeën");
  await page.keyboard.press("Escape"); await page.evaluate(() => { document.querySelector<HTMLDialogElement>("#composeDlg")!.close(); location.hash = "bestanden"; });
  // Zonder verbinding: de bestanden die je op dit toestel bewaarde.
  for (const naam of ["Cadeau-ideeën.txt", "Iets anders.txt"]) { await page.getByLabel(`Meer voor ${naam}`).click(); await page.locator(".files-dlg").getByText("Offline bewaren", { exact: true }).click(); await expect(page.locator("#fileList .file-row", { hasText: naam })).toContainText("offline bewaard"); }
  await context.setOffline(true); await page.reload(); await expect(page.locator("#filesTitle")).toHaveText("Offline bewaard"); await zoek("bestanden", "#filesSearch", "#fileList .file-row");
  expect(fouten).toEqual([]);
});
