import { expect, test } from "@playwright/test";
import { kluisMaken, nepApp } from "../helpers/kluisscherm.js";
import { aanvraag } from "../helpers/formulierpdf.js";

test("een ander veld aantikken terwijl de bladzijde nog getekend wordt: wat je typt komt in dat veld", async ({ page, request, context }) => {
  const auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await request.put("/api/gebruik", { headers: auth, data: { soort: "gezin" } }); await nepApp(context, auth); await page.setViewportSize({ width: 390, height: 780 }); await kluisMaken(page, auth);
  await page.evaluate(() => { location.hash = "formulieren"; }); const w = page.waitForEvent("filechooser"); await page.locator("#ander").click(); await (await w).setFiles({ name: "Vergunning.pdf", mimeType: "application/pdf", buffer: await aanvraag() });
  await expect(page.locator("#telling")).toContainText("12 velden");
  // Meteen bij het verschijnen van de vakjes tikken, dus voordat het tekenen klaar is.
  await page.evaluate(() => { new MutationObserver((_, o) => { const b = document.querySelector<HTMLElement>('.vakje[aria-label="Kenteken"]'); if (b) { o.disconnect(); b.click(); } }).observe(document.body, { childList: true, subtree: true }); });
  await page.getByRole("button", { name: "Zelf invullen" }).click(); await expect(page.locator("#opschrift")).toHaveText("Kenteken"); await page.waitForTimeout(500); await expect(page.locator("#opschrift")).toHaveText("Kenteken");
});
