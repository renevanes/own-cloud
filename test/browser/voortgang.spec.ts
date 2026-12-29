import { test, expect, type Page } from "@playwright/test";
import { ververs } from "./toestel.js";

/** Verversen staat in het menu achter de naam van het scherm, alleen als hier iets te verversen is. */
const kan = async (page: Page, wel: boolean) => { await page.locator("#appMenuKnop").click(); await expect(page.locator("#appMenu [data-ververs]")).toBeVisible({ visible: wel }); await page.keyboard.press("Escape"); await expect(page.locator("#appMenu")).toBeHidden(); }, snel = { timeout: 8_000 };
const foto = async (page: Page, naam: string) => { if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}/${naam}.png` }); };
test.use({ serviceWorkers: "block" }); // anders gaan verzoeken buiten page.route om
let fouten: string[] = [];
test.beforeEach(async ({ page, request }) => {
  await request.post("/__test/reset"); fouten = []; page.on("pageerror", (e) => fouten.push(e.message));
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
});
test.afterEach(() => { expect(fouten).toEqual([]); });

test("Gmail ophalen: het getal loopt vanzelf op, en wat je intypt blijft staan", async ({ page }) => {
  let n = 100, keer = 0;
  await page.route("**/api/gmail", async (route) => {
    keer++;
    const echt = await (await route.fetch()).json();
    await route.fulfill({ json: { ...echt, mode: "naast", address: "rene@gmail.com", hasPassword: true, status: { ...echt.status, running: false, lastRun: 1, lastOk: 1, error: null, counts: { imported: n, failed: 0, copied: 0, calendars: 0, events: 0 }, initialSync: { done: n, total: 1000 } } } });
  });
  await page.goto("/#instellingen/gmail"); const stand = page.locator("#gmailStatus");
  await expect(stand).toContainText("100 van 1.000"); await expect(stand).toContainText("Bezig…"); await foto(page, "gmail");
  await page.locator("#gmailForm [name=address]").evaluate((el: HTMLInputElement) => { el.value = "half-ingetypt"; });
  n = 300; await expect(stand).toContainText("300 van 1.000", snel);
  n = 500; await expect(stand).toContainText("500 van 1.000", snel);
  await expect(page.locator("#gmailForm [name=address]")).toHaveValue("half-ingetypt");
  // De knop staat erbij en werkt meteen; op een ander scherm stopt het vragen.
  n = 700; await ververs(page); await expect(stand).toContainText("700 van 1.000", { timeout: 1500 }); await expect(page.locator("#melding")).toContainText("bijgewerkt");
  await page.goto("/#instellingen/weergave"); await kan(page, false); await page.waitForTimeout(300);
  const was = keer; await page.waitForTimeout(6500); expect(keer).toBe(was);
});

test("importeren uit een bestand: loopt mee, en stopt als het klaar is", async ({ page }) => {
  let mails = 10, running = true;
  await page.route("**/api/import/status", (route) => route.fulfill({ json: { id: "x", status: running ? "running" : "done", running, error: null, progress: { phase: "mail", file: "post.mbox", mail: { added: mails, skipped: 0 }, calendar: { added: 0, updated: 0, calendars: 0 }, photos: { added: 0, duplicates: 0 }, log: [] } } }));
  await page.goto("/#instellingen/importeren"); const stand = page.locator("#importProgress");
  await expect(stand).toContainText("10mails"); mails = 25; await expect(stand).toContainText("25mails", snel);
  mails = 40; running = false; await expect(stand).toContainText("Klaar met importeren", snel); await expect(stand).toContainText("40mails"); await kan(page, true);
});

test("mail starten en de lege inbox: de stand per postvak loopt mee", async ({ page, request }) => {
  await request.post("/__test/leeg"); let n = 5;
  await page.route("**/api/mail-start", async (route) => {
    const echt = await (await route.fetch()).json();
    await route.fulfill({ json: { ...echt, empty: true, sources: [{ id: "abc", provider: "kpn", address: "rene@kpnmail.nl", on: true, once: false, finished: null, days: 30, running: true, imported: n, failed: 0, progress: { done: 0, total: 3 }, error: null, complete: false, plan: null }] } });
  });
  await page.goto("/#mail"); const lijst = page.locator("#messages .mailstart");
  await expect(lijst).toContainText("5 mails opgehaald"); n = 60; await expect(lijst).toContainText("60 mails opgehaald", snel);
  await page.goto("/#instellingen/mailstart"); const sec = page.locator('[data-blok="mailstart"]');
  await expect(sec).toContainText("60 mails opgehaald"); n = 90; await expect(sec).toContainText("90 mails opgehaald", snel); await foto(page, "mailstart");
});

test("bewaking: een back-up die loopt, ziet zelf dat hij klaar is", async ({ page }) => {
  let bezig = true;
  await page.route("**/api/bewaking", async (route) => {
    const echt = await (await route.fetch()).json();
    await route.fulfill({ json: { ...echt, cluster: true, werk: { ...echt.werk, opdrachten: bezig ? [{ type: "snapshot", status: "running", updated: 1 }] : [] } } });
  });
  await page.goto("/#instellingen/bewaking"); const blok = page.locator('[data-blok="bewaking"]'); await blok.locator("summary", { hasText: "Nu laten doen" }).click();
  await expect(blok.getByRole("button", { name: "Bezig" })).toBeDisabled(); bezig = false; await expect(blok.getByRole("button", { name: "Nu maken" })).toBeEnabled(snel);
});
