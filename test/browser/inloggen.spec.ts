import { test, expect, type Page } from "@playwright/test";
import { ADRES } from "./adres.js";

const errors: string[] = [];
const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));
async function eigenaar(page: Page) {
  page.on("pageerror", (e) => errors.push(e.message)); await page.goto("/");
  await page.evaluate(async () => { const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }); if (!r.ok) throw new Error(await r.text()); });
}

test("een lijst mensen erbij, een bedrijfsaccount instellen, en ermee inloggen", async ({ page, browser, request }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); const { url } = await (await request.post("/__test/bedrijf", { data: { sub: "s1", email: "sanne@bedrijf.test", email_verified: true } })).json();
  await page.setViewportSize({ width: 390, height: 780 }); await eigenaar(page); await page.goto("/#instellingen/gebruikers"); await page.reload();
  await page.locator("#userVeel").click(); await page.locator("#veelDlg textarea").fill("Naam;Mailadres;Bedrijfsaccount\nSanne <b>de</b> Boer;sanne;sanne@bedrijf.test\nJosé Núñez\nDubbel;sanne"); await page.locator("#veelDlg button.primary").click();
  await expect(page.locator("#veelDlg")).toContainText("1 regel klopt nog niet"); await expect(page.locator("#veelDlg li").first()).toContainText("Dubbel"); await expect(page.locator("#veelDlg")).toContainText("jose.nunez"); expect(await past(page)).toBe(true);
  await page.locator("#veelDlg [data-terug]").click(); await page.locator("#veelDlg textarea").fill("Sanne <b>de</b> Boer;sanne;sanne@bedrijf.test\nJosé Núñez"); await page.locator("#veelDlg button.primary").click(); await page.locator("#veelDlg [data-doe]").click();
  await expect(page.locator("#veelDlg")).toContainText("2 mensen zijn toegevoegd"); await page.locator("#veelDlg .primary").click(); await expect(page.locator("#userList")).toContainText("Sanne <b>de</b> Boer");

  await page.goto("/#instellingen/inloggen"); const sec = page.locator('.settings-sec[data-sec="inloggen"]'); await sec.locator('[data-nieuw="aanbieder"]').click();
  const f = page.locator("#inlogDlg"); await f.locator("[name=soort]").selectOption("ander"); await expect(f.locator("[data-uitleg]")).toContainText("Keycloak"); await f.locator("[name=waar]").fill(url); await f.locator("[name=client_id]").fill("app-1"); await f.locator("[name=geheim]").fill("geheim-1"); expect(await past(page)).toBe(true);
  await f.locator("button.primary").click(); await expect(sec).toContainText("0 mensen gekoppeld");

  // Sanne heeft nog geen wachtwoord en komt zo toch binnen; van een andere site terug, dus zonder oude sessie.
  const ctx = await browser.newContext({ locale: "nl-NL", baseURL: ADRES }), s = await ctx.newPage(); s.on("pageerror", (e) => errors.push(e.message));
  await s.goto("/"); await expect(s.locator("#bedrijfLogin button")).toBeVisible(); await s.locator("#bedrijfLogin button").click(); await expect(s.locator("#app")).toBeVisible(); await expect(s).not.toHaveURL(/code=/);
  expect(await s.evaluate(async () => (await (await fetch("/api/me")).json()).user.address)).toBe("sanne@browser.test");
  await s.goto("/#instellingen/beveiliging"); await expect(s.locator("#bedrijfLijst")).toContainText("sanne@bedrijf.test");

  // De eigenaar koppelt zelf, met wachtwoord.
  await request.post("/__test/bedrijf", { data: { sub: "baas", email: "baas@bedrijf.test", email_verified: true } });
  await page.goto("/#instellingen/beveiliging"); await page.locator("summary:visible", { hasText: "Bedrijfsaccount" }).first().click(); await page.locator("[data-bedrijf]").click(); await f.locator("[name=password]").fill("browser-test-password"); await f.locator("button.primary").click();
  await expect(page.locator("body")).toContainText("Je bedrijfsaccount is gekoppeld"); await expect(page.locator("#bedrijfLijst")).toBeVisible(); await expect(page.locator("#bedrijfLijst")).toContainText("baas@bedrijf.test"); // dat blok staat dan open
  await ctx.close(); expect(errors).toEqual([]);
});

test("een ander programma vraagt wie je bent: eerst inloggen, dan één keer akkoord", async ({ page, request, browser }) => {
  errors.length = 0; expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await eigenaar(page); await page.goto("/#instellingen/inloggen"); await page.reload();
  await page.route("https://wiki.test/**", (r) => r.fulfill({ contentType: "text/html", body: "Wiki" }));
  await page.locator('[data-nieuw="programma"]').last().click(); const f = page.locator("#inlogDlg"); await f.locator("[name=naam]").fill("Wiki"); await f.locator("[name=terug]").fill("https://wiki.test/terug"); await f.locator("button.primary").click();
  await expect(f).toContainText("Het geheim zie je alleen nu"); const id = await f.locator(".copyline input").nth(1).inputValue(); expect(await f.locator(".copyline input").nth(2).inputValue()).toHaveLength(43); await f.locator(".primary").click(); await expect(page.locator('.settings-sec[data-sec="inloggen"]')).toContainText("voor iedereen");

  const vraag = `/api/login/oidc/start?${new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: "https://wiki.test/terug", scope: "openid email", state: "s" })}`;
  const vers = await (await browser.newContext({ locale: "nl-NL", viewport: { width: 390, height: 780 }, baseURL: ADRES })).newPage(); await vers.route("https://wiki.test/**", (r) => r.fulfill({ contentType: "text/html", body: "Wiki" }));
  await vers.goto(vraag); await expect(vers.locator("#loginError")).toContainText("verder te gaan"); await vers.locator("#password").fill("browser-test-password"); await vers.locator("#loginForm button.primary").click();
  await expect(vers.locator("#inlogDlg")).toContainText("Inloggen bij Wiki"); expect(await past(vers)).toBe(true); await vers.locator("#inlogDlg [data-ja]").click(); await expect(vers).toHaveURL(/^https:\/\/wiki\.test\/terug\?code=[\w-]{43}&state=s$/); await vers.context().close();
  await page.goto(vraag); await expect(page).toHaveURL(/wiki\.test\/terug\?code=/); // al akkoord: meteen door
  await page.goto(vraag.replace("wiki.test", "kwaad.test")); await expect(page.locator("body")).toContainText("het adres klopt niet"); expect(errors).toEqual([]);
});

test("ga je vlak na het inloggen meteen ergens heen, dan opent dat scherm één keer en blijft staan wat je typt", async ({ page, request }) => {
  await request.post("/__test/reset"); let keren = 0, los = () => {}; const wacht = new Promise<void>((r) => { los = r; });
  page.on("request", (r) => { if (new URL(r.url()).pathname === "/api/mail-kopie") keren++; });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password");
  await page.context().route("**/api/omgevingen", async (r) => { await wacht; await r.continue(); }); // de app is al te zien, maar nog niet klaar met openen
  await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/mailkopie"); await page.waitForTimeout(500); los();
  const adres = page.locator("#kopieAdd [name=address]"); await adres.fill("rene@outlook.com"); await adres.blur(); await page.waitForTimeout(500);
  await expect(adres).toHaveValue("rene@outlook.com"); await expect(page.locator("#kopieAdd [name=appId]")).toBeVisible(); expect(keren).toBe(1);
});
