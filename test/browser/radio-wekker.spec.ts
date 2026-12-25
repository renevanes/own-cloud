import { test, expect } from "@playwright/test";
test("radiowekker: zetten, uitzetten, proberen en weghalen; in een browser staat erbij dat het in de app kan", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.post("/__test/luisteren"); await request.put("/api/uitbreidingen/radio", { headers, data: { aan: true } });
  for (const naam of ["Radio Noord", "Klassiek 24"]) await request.post("/api/radio", { headers, data: { naam, url: `https://stroom.test/${naam[0]}`, favoriet: true } });
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message)); const foto = (n: string) => (process.env.FOTO ? page.screenshot({ path: `${process.env.FOTO}/${n}.png` }) : null);
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => { location.hash = "deel/radio/wekker"; }); await expect(page.getByText("De radiowekker zet je in de app op je telefoon.")).toBeVisible();
  // In de app: het scherm praat met RadioWekker.java.
  await page.addInitScript(() => {
    const st: any = { lijst: JSON.parse(sessionStorage.getItem("w") ?? "[]"), volgende: null, meldingen: true, precies: true, gaat: false };
    (window as any).EigenPhone = { info: () => "null", wekkers: (doe: string) => {
      if (doe === "stop") st.gaat = false; else if (doe.startsWith("proef:")) st.gaat = true; else if (doe) st.lijst = JSON.parse(doe).lijst;
      st.volgende = st.lijst.some((w: any) => w.aan) ? Date.now() + 125 * 60_000 : null; return JSON.stringify(st);
    } };
  });
  const lijst = () => page.evaluate(() => JSON.parse((window as any).EigenPhone.wekkers("")).lijst);
  await page.reload(); await page.getByRole("button", { name: "Wekker zetten" }).click(); await page.locator("[name=tijd]").fill("06:45"); await page.getByRole("button", { name: "vrijdag" }).click(); await expect(page.locator("[data-uitleg]")).toHaveText("maandag, dinsdag, woensdag, donderdag"); await page.locator("[name=zender]").selectOption({ label: "Klassiek 24" }); await foto("wekker1");
  await page.getByRole("button", { name: "Opslaan" }).click(); await expect(page.locator(".wekker-tijd")).toHaveText("06:45"); await expect(page.getByText("Gaat over 2 uur en 5 min.").first()).toBeVisible();
  expect(await lijst()).toMatchObject([{ aan: true, uur: 6, minuut: 45, dagen: 15, zender: { naam: "Klassiek 24", url: "https://stroom.test/K" } }]);
  await page.getByRole("switch").click(); await expect(page.getByRole("switch")).toHaveText("Uit"); await expect(page.getByText("Er staat geen wekker aan")).toBeVisible(); await page.getByRole("switch").click(); await foto("wekker2");
  await page.locator('[data-wekker="open"]').click(); await expect(page.locator("[name=zender] option:checked")).toHaveText("Klassiek 24"); await page.getByRole("button", { name: "Nu proberen" }).click(); await page.getByRole("button", { name: "Wekker stoppen" }).click(); await expect(page.getByRole("button", { name: "Wekker stoppen" })).toHaveCount(0);
  await page.locator('[data-wekker="open"]').click(); await page.getByRole("button", { name: "Weghalen" }).click(); await expect(page.locator(".wekker-tijd")).toHaveCount(0); expect(await lijst()).toEqual([]); expect(fouten).toEqual([]);
});
