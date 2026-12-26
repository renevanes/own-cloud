import { test, expect as standaard, type Page } from "@playwright/test";
// Een foto rechtzetten is veel rekenwerk; met drie browsers naast elkaar op GitHub duurt dat soms langer dan de gewone 5 seconden.
const expect = standaard.configure({ timeout: 15_000 });

const errors: string[] = [];
let brief: Buffer;
/** Een foto van een brief: scheef op een houten tafel, met een schaduw erover. */
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
  await page.setContent(`<body style="margin:0;height:1600px;overflow:hidden;background:repeating-linear-gradient(8deg,#6b4a2f 0 38px,#5e4029 38px 80px);perspective:2200px">
    <div style="position:absolute;left:190px;top:170px;width:800px;height:1131px;background:#f4f1e8;transform:rotateX(16deg) rotateZ(-5deg);font:25px/1.6 Georgia,serif;box-sizing:border-box;padding:80px;color:#222;box-shadow:0 8px 30px #0008">
    <h1 style="font-size:46px;color:#1b4d8c">Gemeente Utrecht</h1><p>Betreft: aanslag afvalstoffenheffing</p>${"<p>Geachte heer of mevrouw, hierbij ontvangt u de aanslag over dit jaar. Wilt u het bedrag voor 31 januari overmaken naar onze rekening.</p>".repeat(4)}</div>
    <div style="position:absolute;inset:0;background:linear-gradient(115deg,#0000 35%,#0007)"></div></body>`);
  brief = await page.screenshot({ type: "jpeg", quality: 90 }); await page.close();
});
test.beforeEach(async ({ request, page }) => {
  errors.length = 0; page.on("pageerror", (e) => errors.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.locator('[data-tab="bestanden"]').click(); await expect(page.locator("#fileList")).toContainText("Nog geen bestanden");
});
test.afterEach(() => expect(errors).toEqual([]));
const dlg = (page: Page) => page.locator("#scanDlg");
const foto = async (page: Page, knop: string, buffer = brief) => {
  const kiezer = page.waitForEvent("filechooser"); await dlg(page).getByRole("button", { name: knop }).click();
  const k = await kiezer; await k.setFiles({ name: "foto.jpg", mimeType: "image/jpeg", buffer }); return k;
};
const past = (page: Page) => page.evaluate(() => { const d = document.querySelector("#scanDlg")!; return d.scrollHeight <= innerHeight && d.scrollWidth <= innerWidth && [...d.querySelectorAll(".scan-onder button")].every((b) => { const r = b.getBoundingClientRect(); return r.right <= innerWidth && r.bottom <= innerHeight; }); });

test("een brief scannen: het papier wordt gevonden en rechtgezet, en de pdf staat in de map", async ({ page }) => {
  await page.locator("#filesNew").click(); await page.locator(".files-dlg input").fill("Post"); await page.locator(".files-dlg button.primary").click();
  await page.locator("#fileList .file-row", { hasText: "Post" }).click(); await expect(page.locator("#filesTitle")).toHaveText("Post");
  await page.screenshot({ path: "test-results/scan-kop.png" }); await page.locator("#filesScan").click(); expect(await past(page)).toBe(true);
  const kiezer = await foto(page, "Foto maken"); expect(await kiezer.element().getAttribute("capture")).toBe("environment");

  await expect(dlg(page)).toContainText("Sleep de hoeken als ze niet kloppen"); expect(await past(page)).toBe(true);
  await page.screenshot({ path: "test-results/scan-hoeken.png" });
  // Een hoek verslepen, en met de pijltjes weer een stukje terug.
  const hoek = dlg(page).locator('[data-hoek="0"]'), plek = async () => (await hoek.boundingBox())!, was = await plek();
  await page.mouse.move(was.x + 24, was.y + 24); await page.mouse.down(); await page.mouse.move(was.x + 34, was.y + 30); await expect(dlg(page).locator(".scan-loep")).toBeVisible(); await page.mouse.up();
  await expect(dlg(page).locator(".scan-loep")).toBeHidden(); expect((await plek()).x - was.x).toBeCloseTo(10, 0);
  await hoek.press("Shift+ArrowLeft"); expect((await plek()).x - was.x).toBeLessThan(2);

  await dlg(page).getByRole("button", { name: "Verder" }).click();
  const blad = dlg(page).locator(".scan-bladen img"); await expect(blad).toHaveCount(1); expect(await past(page)).toBe(true);
  await page.screenshot({ path: "test-results/scan-blad.png" });
  const m = await blad.evaluate(async (i: HTMLImageElement) => {
    await i.decode(); const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext("2d")!; g.drawImage(i, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let wit = 0; for (let k = 0; k < d.length; k += 4) if (d[k] > 235 && d[k + 2] > 225) wit++;
    return { vorm: c.height / c.width, wit: wit / (d.length / 4) };
  });
  expect(m.vorm).toBeCloseTo(Math.SQRT2, 2); expect(m.wit).toBeGreaterThan(0.8);

  // Een tweede bladzijde in zwart-wit, die eerst op zijn kant staat.
  await foto(page, "Nog een"); await dlg(page).getByLabel("Een kwartslag draaien").click(); await dlg(page).locator("select").selectOption("grijs"); await dlg(page).getByRole("button", { name: "Verder" }).click();
  await expect(dlg(page).locator(".scan-bladen img")).toHaveCount(2);
  expect(await dlg(page).locator(".scan-bladen img").nth(1).evaluate((i: HTMLImageElement) => i.naturalWidth > i.naturalHeight)).toBe(true);
  // Aanpassen begint bij wat je eerder koos.
  await dlg(page).getByLabel("Bladzijde 2 aanpassen").click(); await expect(dlg(page).locator("select")).toHaveValue("grijs"); await dlg(page).getByRole("button", { name: "Klaar" }).click();
  await dlg(page).getByLabel("Naam").fill("Afvalstoffenheffing"); await dlg(page).getByRole("button", { name: "Bewaren" }).click();
  await expect(dlg(page)).toBeHidden(); await expect(page.locator("#filesBusy")).toContainText("Afvalstoffenheffing.pdf staat in je cloud");
  await expect(page.locator("#filesTitle")).toHaveText("Post"); await expect(page.locator("#fileList .file-row")).toHaveCount(1);
  const pdf = await page.evaluate(async () => { const map = location.hash.split("/")[1], f = (await (await fetch(`/api/bestanden?map=${map}`)).json()).items[0]; return (await (await fetch(`/api/bestanden/${f.id}/inhoud/x.pdf`)).text()).match(/\/Type \/Page /g)!.length; });
  expect(pdf).toBe(2);
});

test("terug gooit gemaakte bladzijden niet zomaar weg, en zonder verbinding blijven ze staan", async ({ page, context }) => {
  await page.locator("#filesScan").click(); await page.goBack(); await expect(dlg(page)).toBeHidden(); await expect(page.locator("#tab-bestanden")).toBeVisible();
  await page.locator("#filesScan").click(); await foto(page, "Foto maken"); await dlg(page).getByRole("button", { name: "Verder" }).click(); await expect(dlg(page).locator(".scan-bladen img")).toHaveCount(1);
  page.once("dialog", (d) => d.dismiss()); await page.goBack(); await expect(dlg(page).locator(".scan-bladen img")).toHaveCount(1);
  await context.setOffline(true); await dlg(page).getByRole("button", { name: "Bewaren" }).click(); await expect(dlg(page).getByRole("alert")).not.toBeEmpty(); await context.setOffline(false);
  await dlg(page).getByRole("button", { name: "Bewaren" }).click(); await expect(dlg(page)).toBeHidden(); await expect(page.locator("#fileList .file-row")).toContainText(/Scan \d{4}-\d\d-\d\d\.pdf/);
});

test("op de computer: meerdere foto's tegelijk, en een kapotte foto geeft uitleg", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 }); await page.locator("#filesScan").click();
  await page.screenshot({ path: "test-results/scan-pc.png" });
  await foto(page, "Foto's kiezen", Buffer.from("geen foto")); await expect(dlg(page).getByRole("alert")).toContainText("kan hier niet worden gelezen");
  const kiezer = page.waitForEvent("filechooser"); await dlg(page).getByRole("button", { name: "Foto's kiezen" }).click();
  await (await kiezer).setFiles([1, 2].map((n) => ({ name: `${n}.jpg`, mimeType: "image/jpeg", buffer: brief })));
  for (const n of [1, 2]) { await expect(dlg(page)).toContainText(`Bladzijde ${n}`); await dlg(page).getByRole("button", { name: "Verder" }).click(); }
  await expect(dlg(page).locator(".scan-bladen img")).toHaveCount(2, { timeout: 15_000 }); // de browser rekent aan elke foto; op een drukke machine duurt dat langer
  await dlg(page).getByLabel("Bladzijde 1 weghalen").click(); await expect(dlg(page).locator(".scan-bladen img")).toHaveCount(1);
});
