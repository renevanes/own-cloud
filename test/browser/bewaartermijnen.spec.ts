/** Bewaartermijnen: een voorstel nemen, de lijst nakijken en goedkeuren, en een bestand vastzetten vanuit Bestanden (src/bewaartermijn). */
import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";
const DAG = 864e5, foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };
const upload = (page: Page, map: number, naam: string, dagen: number, inhoud = naam) => page.request.post(`/api/bestanden/upload?map=${map}`, { multipart: { lastModified: String(Date.now() - dagen * DAG), file: { name: naam, mimeType: "text/plain", buffer: Buffer.from(inhoud) } } });
const map = async (page: Page, naam: string, in_: number | null = null) => (await (await page.request.post("/api/bestanden/map", { data: { naam, map: in_ } })).json()).id as number;
test.beforeEach(async ({ request, page }) => {
  await request.post("/__test/reset");
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});

test("een voorstel nemen, houden wat moet blijven, en de rest pas na een ja naar de prullenbak", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 390, height: 780 });
  const soll = await map(page, "Sollicitaties"), jan = await map(page, "Jan Jansen", soll); await map(page, "Administratie");
  await upload(page, jan, "cv.txt", 60); await upload(page, jan, "brief.txt", 55); await upload(page, soll, "vacature.txt", 90); await upload(page, soll, "gesprek.txt", 2);
  await page.goto("/#instellingen/bewaartermijnen"); const root = page.locator('.settings-sec[data-sec="bewaartermijnen"]'), dlg = page.locator("#bewaarDlg"); await expect(root.getByText("Mag nu weg")).toBeVisible(); await foto(page, "telefoon");
  await root.locator("summary", { hasText: "Je termijnen" }).click(); await expect(root.locator("[data-neem]")).toHaveCount(2); await foto(page, "telefoon-voorstellen");
  await root.locator("li", { hasText: "Sollicitaties" }).locator("[data-neem]").click(); await expect(dlg).toContainText("vier weken na het einde"); await expect(dlg.locator("[name=termijn]")).toHaveValue("4w"); await foto(page, "telefoon-kiezen");
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(page.locator("#melding")).toContainText("3 bestanden"); await vensterDicht(page);
  await root.locator("summary", { hasText: "Mag nu weg" }).click(); await root.locator("[data-lijst]").click(); await expect(dlg.locator(".bt-lijst li")).toHaveCount(3); await expect(dlg).toContainText("Jan Jansen"); await foto(page, "telefoon-lijst");
  await dlg.getByRole("button", { name: "vacature.txt: houden" }).click(); await expect(dlg.locator(".bt-lijst li")).toHaveCount(2);
  await dlg.getByRole("button", { name: "Alle 2 naar de prullenbak" }).click(); await expect(page.locator("#melding")).toContainText("2 bestanden in de prullenbak"); await vensterDicht(page);
  expect((await (await page.request.get(`/api/bestanden?map=${soll}`)).json()).items.map((f: any) => f.naam)).toEqual(["gesprek.txt", "vacature.txt"]);
  await root.locator("summary", { hasText: "Wat er weg ging" }).click(); await expect(root.locator("details[open]", { hasText: "Wat er weg ging" })).toContainText("Sollicitaties"); await foto(page, "telefoon-weg");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); expect(errors).toEqual([]);
});

test("een map vastzetten vanuit Bestanden: weggooien lukt niet meer, en in Bewaartermijnen haal je het slot eraf", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 1100, height: 860 });
  const adm = await map(page, "Administratie"); await upload(page, adm, "factuur.txt", 10); await page.goto("/#bestanden"); const rij = page.locator("#fileList li", { hasText: "Administratie" }), dlg = page.locator("#bewaarDlg");
  await rij.locator("[data-more]").click(); await page.getByRole("button", { name: "Vastzetten tot een datum" }).click(); await expect(dlg).toBeVisible(); await foto(page, "computer-vastzetten");
  await dlg.locator("[name=reden]").fill("Belastingdienst"); await dlg.getByRole("button", { name: "Tien jaar" }).click(); await expect(dlg.locator("[name=tot]")).toHaveValue(`${new Date().getFullYear() + 10}-12-31`);
  await dlg.getByRole("button", { name: "Vastzetten", exact: true }).click(); await expect(page.locator("#melding")).toContainText("Ligt vast tot en met"); await vensterDicht(page);
  await rij.locator("[data-more]").click(); await page.getByRole("button", { name: "Naar de prullenbak" }).click(); await expect(page.locator("dialog[open] .error")).toContainText("In deze map ligt iets vast"); await page.locator("dialog[open] [data-close]").first().click(); await vensterDicht(page);
  await page.goto("/#instellingen/bewaartermijnen"); const root = page.locator('.settings-sec[data-sec="bewaartermijnen"]'); await expect(root.locator("[data-los]")).toContainText("Belastingdienst"); await foto(page, "computer");
  await root.locator("[data-los]").click(); page.once("dialog", (d) => void d.accept()); await dlg.getByRole("button", { name: "Slot eraf" }).click(); await expect(root.locator("[data-los]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("een termijn op een label: het bericht dat eroverheen is komt op de lijst", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await page.request.post("/api/mail/labels", { data: { name: "Aanvragen" } });
  await page.goto("/#instellingen/bewaartermijnen"); const root = page.locator('.settings-sec[data-sec="bewaartermijnen"]'), dlg = page.locator("#bewaarDlg");
  await root.locator("summary", { hasText: "Je termijnen" }).click(); await root.getByRole("button", { name: "Voor mail" }).click(); await dlg.locator("[name=ding]").selectOption({ label: "Aanvragen" }); await foto(page, "telefoon-mail"); await dlg.getByRole("button", { name: "Verder" }).click();
  await expect(dlg.locator("[name=vanaf] option")).toHaveCount(2); await dlg.locator("[name=vast]").selectOption("1"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await vensterDicht(page);
  await expect(root.locator("[data-regel]")).toContainText("Label in je mail"); await expect(root.locator("[data-regel]")).toContainText("Ligt vast");
});

test("wat anderen bij je invullen: je ziet wanneer het weggaat, ook bij de vragenlijst zelf", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); const put = (url: string, data: object) => page.request.put(url, { data }), post = (url: string, data: object) => page.request.post(url, { data });
  expect((await put("/api/uitbreidingen/vragenlijsten", { aan: true, anderen: true })).ok()).toBe(true);
  const l = await (await post("/api/vragenlijsten", { titel: "Enquête", vragen: [{ soort: "keuze", tekst: "Kom je?", verplicht: true, opties: ["Ja", "Nee"] }] })).json(), ik = (await (await page.request.get("/api/me")).json()).id ?? 1;
  await put(`/api/vragenlijsten/${l.id}/delen`, { wie: [ik], dagen: null }); const { versie } = await (await page.request.get(`/api/vragenlijsten/${l.id}/invullen`)).json();
  expect((await post(`/api/vragenlijsten/${l.id}/antwoord`, { antwoorden: [0], versie })).ok()).toBe(true); await post(`/api/vragenlijsten/${l.id}/status`, { open: false });
  await page.goto("/#instellingen/bewaartermijnen"); const root = page.locator('.settings-sec[data-sec="bewaartermijnen"]'), rij = root.locator("[data-buiten]");
  await root.locator("summary", { hasText: "Je termijnen" }).click(); await expect(rij).toContainText("Blijft altijd"); await rij.click(); await expect(page).toHaveURL(/#instellingen\/afspraken/);
  expect((await put("/api/beleid/mij", { id: "buiten-bewaren", waarde: 30 })).ok()).toBe(true);
  await page.goto("/#instellingen/bewaartermijnen"); await page.reload(); await root.locator("summary", { hasText: "Je termijnen" }).click(); await expect(rij).toContainText("30 dagen na afloop"); await foto(page, "telefoon-buiten");
  await page.goto(`/#deel/vragenlijsten/${l.id}`); await expect(page.getByText("De antwoorden gaan op")).toBeVisible(); await foto(page, "telefoon-vragenlijst");
});
