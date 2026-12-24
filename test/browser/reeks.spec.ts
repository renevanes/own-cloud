import { test, expect } from "@playwright/test";

for (const width of [390, 1280]) test(`reeks wijzigen en verwijderen, mail filteren en afdrukken (${width})`, async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => { errors.push(d.message()); void d.accept(); });
  await request.post("/__test/reset"); await page.setViewportSize({ width, height: 780 }); await page.goto("/");
  const id = await page.evaluate(async () => {
    const post = (u: string, b: object) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
    await post("/api/login", { password: "browser-test-password" }); const d = new Date(); d.setHours(10, 0, 0, 0);
    return (await post("/api/events", { title: "Zwemles", start: d.getTime(), end: d.getTime() + 36e5, rrule: "FREQ=DAILY;COUNT=5", tz: "Europe/Amsterdam", reminder_min: 45 })).id as number;
  });
  const keren = () => page.evaluate(async () => (await (await fetch(`/api/events?from=${Date.now() - 864e5}&to=${Date.now() + 10 * 864e5}`)).json()).map((e: any) => e.title).join(","));
  await page.goto("/#agenda"); await page.reload(); const dlg = page.locator("#eventDlg"), vraag = page.locator("#reeksDlg"), item = (t: string) => page.locator("#dayList .item", { hasText: t });
  await item("Zwemles").click(); await expect(dlg.locator("[name=reminder_min]")).toHaveValue("45"); await expect(dlg.locator("[name=rrule]")).toHaveValue("FREQ=DAILY;COUNT=5");
  await dlg.locator("[name=title]").fill("Zwemles in Oost"); await dlg.getByRole("button", { name: "Opslaan" }).click(); await vraag.getByRole("button", { name: "Annuleren" }).click(); await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Opslaan" }).click(); await vraag.getByRole("button", { name: "Alleen deze keer" }).click(); await expect(dlg).toBeHidden(); await expect(item("Zwemles in Oost")).toBeVisible();
  expect(await keren()).toBe("Zwemles in Oost,Zwemles,Zwemles,Zwemles,Zwemles");
  await item("Zwemles in Oost").click(); await expect(dlg.locator("[name=rrule]")).toBeDisabled(); await dlg.locator("#deleteEvent").click(); await expect(item("Zwemles in Oost")).toHaveCount(0);
  await page.locator("#melding button").click(); await expect(item("Zwemles in Oost")).toBeVisible();
  // Een einddag geldt niet voor één keer; de hele reeks krijgt hem wel.
  await page.locator("#newEvent").click(); await dlg.locator("[name=title]").fill("Lopen"); await expect(dlg.locator("[name=tot]")).toBeHidden(); await dlg.locator("[name=rrule]").selectOption("FREQ=DAILY");
  const dag = (n: number) => page.evaluate((n) => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }, n);
  await dlg.locator("[name=start]").fill(`${await dag(0)}T12:00`); await dlg.locator("[name=end]").fill(`${await dag(0)}T13:00`); await dlg.locator("[name=tot]").fill(await dag(2)); await dlg.getByRole("button", { name: "Opslaan" }).click(); await expect(item("Lopen")).toBeVisible();
  expect((await keren()).match(/Lopen/g)).toHaveLength(3);
  await item("Lopen").click(); await expect(dlg.locator("[name=tot]")).toHaveValue(await dag(2)); await dlg.locator("[name=tot]").fill(await dag(1)); await dlg.getByRole("button", { name: "Opslaan" }).click();
  await expect(vraag.getByRole("button", { name: "Alleen deze keer" })).toHaveCount(0); await vraag.getByRole("button", { name: "De hele reeks" }).click(); await expect(dlg).toBeHidden(); expect((await keren()).match(/Lopen/g)).toHaveLength(2);
  await item("Lopen").click(); await dlg.locator("#deleteEvent").click(); await vraag.getByRole("button", { name: "Deze en alle volgende" }).click(); await expect(item("Lopen")).toHaveCount(0); expect(id).toBeGreaterThan(0);

  await request.post("/__test/mail", { data: { subject: "Offerte dak" } }); await request.post("/__test/mail", { data: { subject: "Offerte tuin" } });
  await page.goto("/#mail"); await page.reload(); const lijst = page.locator("#messages li", { hasText: "Offerte" }); await expect(lijst).toHaveCount(2); await lijst.first().click();
  await page.evaluate(() => { (window as any).gedrukt = []; new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n: any) => { if (n.id === "afdrukvel") (window as any).gedrukt.push(n.srcdoc); }))).observe(document.body, { childList: true }); });
  if (width < 700) await page.locator("#reader .lees-kort").click(); await page.locator("#reader [data-afdrukken]").click();
  const vel = await page.evaluate(() => (window as any).gedrukt[0] as string); expect(vel).toContain("<h1>Offerte"); expect(vel).toContain("default-src 'none'");
  if (width < 700) await page.locator('#reader [data-act="back"]').click();
  await page.locator("#mailFilter").click(); const filter = page.locator("#filterDlg"); await filter.locator("[name=woorden]").fill("offerte"); await filter.getByRole("button", { name: "Laatste week" }).click(); await filter.locator("[name=ongelezen]").check(); await filter.getByRole("button", { name: "Zoeken", exact: true }).click();
  await expect(page.locator("#messages li")).toHaveCount(1); await expect(page.locator("#mailQ")).toHaveValue(/^offerte na:\d{4}-\d\d-\d\d is:ongelezen$/);
  await page.locator("#mailFilter").click(); await expect(filter.locator("[name=ongelezen]")).toBeChecked(); await expect(filter.locator("[name=woorden]")).toHaveValue("offerte"); await filter.getByRole("button", { name: "Wissen" }).click(); await expect(lijst).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
