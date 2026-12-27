import { test, expect } from "@playwright/test";

test("mijn week: uren per dag, lege dagen en wat er aankomt, op één telefoonscherm", async ({ page, request }) => {
  const fouten: string[] = []; page.on("pageerror", (e) => fouten.push(e.message));
  const headers = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const doe = async (method: "put" | "post", url: string, data: unknown) => { const r = await request[method](url, { headers, data }); expect(r.ok(), await r.text()).toBe(true); return r.json(); };
  await doe("put", "/api/gebruik", { soort: "zelfstandige" }); const klant = (await doe("post", "/api/klanten", { naam: "Bakkerij Jansen" })).id;
  const nu = new Date(), dag = (n: number) => new Date(nu.getTime() + n * 864e5).toLocaleDateString("sv-SE"), ma = -((nu.getDay() + 6) % 7) - 7; // de vorige week, dan is elke dag voorbij
  await doe("post", `/api/klanten/${klant}/projecten`, { naam: "Nieuwe website", budget: 1200 }); const project = (await (await request.get("/api/klanten", { headers })).json()).projecten[0].id;
  for (const w of [-14, -7]) for (const d of [0, 1, 2, 3]) await doe("post", "/api/uren", { dag: dag(ma + w + d), minuten: 120 });
  for (const [d, m] of [[0, 480], [1, 450], [3, 210]]) await doe("post", "/api/uren", { dag: dag(ma + d), minuten: m, klant, project });
  await page.setViewportSize({ width: 390, height: 780 }); const foto = async (n: string) => { if (process.env.KIJK) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.KIJK}/m-${n}.png` }); } };
  await page.goto("/#werk/week"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
  const d = page.locator("#werkDlg"); await expect(d).toContainText("Deze week"); await foto("deze"); await d.locator("[data-w='-7']").click();
  await expect(d).toContainText("19:00 uur, waarvan 19:00 voor klanten"); await expect(d).toContainText("Eén dag zonder uren"); await expect(d).toContainText("Nieuwe website"); await expect(d).toContainText("11:00 uur meer dan de week ervoor"); await expect(d.locator("#weekStaven li")).toHaveCount(5); await foto("vorige");
  expect(await d.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth)).toBe(true);
  await d.locator('#weekLijst [data-naar^="klant/"]').click(); await expect(page.locator("#werkTitel")).toHaveText("Bakkerij Jansen"); expect(fouten).toEqual([]);
});
