import { test, expect } from "@playwright/test";
import { ADRES } from "./adres.js";

// De volledige Chromium: de uitgeklede versie waar de andere tests in draaien, kan geen meldingen tonen (altijd "geen toestemming").
test.use({ viewport: { width: 390, height: 780 }, channel: "chromium" });

test("een seintje aan de computer toont wat er te melden is, en ruimt op wat je al zag", async ({ page, request, context }) => {
  const auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#tab-vandaag")).toBeVisible();
  await context.grantPermissions(["notifications"], { origin: ADRES });
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready, kanaal = new MessageChannel();
    await new Promise((klaar) => { kanaal.port1.onmessage = klaar; reg.active!.postMessage({ type: "push-aan", push: { id: "test", na: 0 } }, [kanaal.port2]); });
  });
  const cdp = await context.newCDPSession(page); let registrationId = "";
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => { registrationId ||= e.registrations[0]?.registrationId ?? ""; });
  await cdp.send("ServiceWorker.enable"); await expect.poll(() => registrationId).not.toBe("");
  const seintje = () => cdp.send("ServiceWorker.deliverPushMessage", { origin: ADRES, registrationId, data: "" });
  const getoond = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ titel: n.title, tekst: n.body, stil: n.silent, blijft: n.requireInteraction, link: n.data.link.split("/")[0] })));
  expect(await (await request.post("/__test/melding", { data: { soort: "delen.uitnodiging", titel: "Anna deelt een map met je", tekst: "Vakantie", link: "instellingen/delen" } })).json()).toEqual({ ok: true });
  await seintje();
  await expect(page.locator("#belKnop .bel-aantal")).toHaveText("1");
  await expect.poll(getoond).toEqual([{ titel: "Anna deelt een map met je", tekst: "Vakantie", stil: false, blijft: false, link: "meldingen" }]);
  await request.post("/api/meldingen/gelezen", { headers: auth, data: {} });
  await seintje(); await expect.poll(getoond).toEqual([]);
});
