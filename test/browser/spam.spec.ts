import { test, expect, type Page } from "@playwright/test";
import { vensterDicht } from "../helpers/vensterdicht.js";

async function begin(page: Page, width: number) {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/__test/reset"); await page.setViewportSize({ width, height: 780 }); await page.goto("/");
  await page.evaluate(() => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "browser-test-password" }) }).then((r) => r.text()));
  return errors;
}

for (const width of [390, 1280]) test(`een verdachte link staat uit, en nepmail melden is terug te draaien (${width})`, async ({ page, context }) => {
  const errors = await begin(page, width); await context.route(/https:\/\/(kwaad|bank-nl)\.test\//, (r) => r.fulfill({ body: "ergens" }));
  await page.request.post("/__test/nepmail", { data: { spam: false } }); await page.goto("/#mail"); await page.reload();
  const mail = page.locator("#messages li", { hasText: "Je pas verloopt" }), regel = page.locator("#spamRegel"), tekst = page.frameLocator("#reader iframe");
  await mail.click(); await expect(regel).toContainText("Er staat www.ing.nl, maar de link gaat naar kwaad.test. De link staat daarom uit.");
  await expect(tekst.getByText("www.ing.nl")).not.toHaveAttribute("href"); await expect(tekst.getByText("Over ons")).toHaveAttribute("href", "https://bank-nl.test/over");
  await page.screenshot({ path: `/tmp/schermen/nep-${width}.png` });
  await regel.getByRole("button", { name: "Links aanzetten" }).click(); await expect(regel.getByRole("button", { name: "Links aanzetten" })).toHaveCount(0);
  const [site] = await Promise.all([page.waitForEvent("popup"), tekst.getByText("www.ing.nl").click()]); expect(site.url()).toBe("https://kwaad.test/pas"); await site.close();
  await regel.getByRole("button", { name: "Nepmail melden" }).click(); await expect(page.locator("#melding")).toContainText("Gemeld. De mail staat in Spam"); await expect(mail).toHaveCount(0);
  await page.locator("#melding button").click(); await expect(mail).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});

test("in Spam staat waarom, met alle links uit, en Geen spam zet hem terug", async ({ page }) => {
  const errors = await begin(page, 390); await page.request.post("/__test/nepmail", { data: { spam: true } }); await page.goto("/#mail"); await page.reload();
  await expect(page.locator("#messages li", { hasText: "Header safety" })).toHaveCount(1); await expect(page.locator("#messages li", { hasText: "Laatste waarschuwing" })).toHaveCount(0);
  await page.getByRole("button", { name: "Mappen", exact: true }).click(); await page.locator("#folders").getByRole("button", { name: /Spam/ }).click();
  await page.locator("#messages li", { hasText: "Laatste waarschuwing" }).click(); await expect(page.locator("#spamRegel")).toContainText("dit is de proefmail waarmee je een spamfilter test");
  await expect(page.frameLocator("#reader iframe").getByText("Over ons")).not.toHaveAttribute("href"); await page.screenshot({ path: "/tmp/schermen/spam-390.png" });
  await page.getByRole("button", { name: "Geen spam" }).click(); await expect(page.locator("#messages li", { hasText: "Laatste waarschuwing" })).toHaveCount(0);
  await page.goto("/#mail"); expect(errors).toEqual([]);
});

test("het scherm Spam en nepmail: instellen, zien wat gemeld is en opnieuw beginnen", async ({ page }) => {
  const errors = await begin(page, 390); await page.request.post("/__test/nepmail", { data: { spam: false } });
  const id = await page.evaluate(async () => { const l = await (await fetch("/api/mail/messages?folder=inbox")).json(), m = (Array.isArray(l) ? l : l.items ?? l.messages).find((x: { subject: string }) => x.subject === "Je pas verloopt"); await fetch(`/api/mail/messages/${m.id}/nepmail`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); return m.id; }); expect(id).toBeTruthy();
  await page.goto("/#instellingen/spam"); await page.reload(); const scherm = page.locator('.settings-sec[data-sec="spam"]');
  await expect(scherm).toContainText("Het filter leert nog."); await page.screenshot({ path: "/tmp/schermen/instellen-390.png" });
  await scherm.getByText("Instellen", { exact: true }).click(); await scherm.getByLabel("Hoe streng").selectOption("streng"); await expect(scherm).toContainText("Opgeslagen."); await page.screenshot({ path: "/tmp/schermen/instellen2-390.png" });
  await scherm.locator("[name=aan]").selectOption("nee"); await expect(scherm).toContainText("Het filter staat uit."); await scherm.locator("[name=aan]").selectOption("ja");
  await page.reload(); await scherm.getByText("Instellen", { exact: true }).click(); await expect(scherm.getByLabel("Hoe streng")).toHaveValue("streng");
  await scherm.getByText("Gemelde nepmail", { exact: true }).click(); await expect(scherm).toContainText("info@bank-nl.test"); await expect(scherm).toContainText("Links naar kwaad.test"); await page.screenshot({ path: "/tmp/schermen/gemeld-390.png" });
  await scherm.getByRole("button", { name: "Toch geen nepmail: Je pas verloopt" }).click(); await expect(scherm).toContainText("Er is nog niets gemeld.");
  page.once("dialog", (d) => d.accept()); await scherm.getByText("Zo werkt het", { exact: true }).click(); await scherm.getByRole("button", { name: "Opnieuw beginnen met leren" }).click(); await expect(scherm).toContainText("Het filter begint opnieuw.");
  await vensterDicht(page); expect(errors).toEqual([]);
});
