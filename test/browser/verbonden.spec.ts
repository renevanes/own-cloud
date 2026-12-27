import { test, expect, type Page } from "@playwright/test";
import { tweedeCloud, type Cloud } from "../helpers/tweede-cloud.js";
import { ADRES } from "./adres.js";

const past = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1));
const doe = (page: Page, method: string, pad: string, body?: unknown) => page.evaluate(async ([m, p, b]) => { const r = await fetch(p as string, { method: m as string, headers: b ? { "content-type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined }); if (!r.ok) throw new Error(`${p}: ${await r.text()}`); return r.json(); }, [method, pad, body] as const);
const foto = (page: Page, naam: string) => (process.env.FOTO_MAP ? page.screenshot({ path: `${process.env.FOTO_MAP}/${naam}.png` }) : null);
let anna: Cloud;
test.beforeAll(async () => { anna = await tweedeCloud("Anna"); }); test.afterAll(async () => { await anna?.stop(); });
test.afterEach(async ({ request }) => { await request.post("/__test/lokaal", { data: { aan: false } }); });

test("kennismaken met iemand in een andere cloud, over en weer delen en weer stoppen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await request.post("/__test/lokaal", { data: { aan: true } }); await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await doe(page, "POST", "/api/login", { password: "browser-test-password" }); const middag = new Date().setHours(12, 0, 0, 0), agenda = (await doe(page, "POST", "/api/calendars", { name: "Voetbal <b>E3</b>", color: "#a73528" })).id; await doe(page, "POST", "/api/events", { calendar_id: agenda, title: "Training", start: middag, end: middag + 36e5 });
  await page.goto("/#instellingen/verbonden"); await page.reload(); const s = page.locator('.settings-sec[data-sec="verbonden"]'), dlg = page.locator("#verbondenDlg");
  await expect(s).toContainText("Je kent nog niemand"); await foto(page, "leeg"); expect(await past(page)).toBe(true);

  // Een link van een ander: eerst zien van wie hij is.
  const { url } = await anna.doe("POST", "/api/verbonden/link"); await s.locator("[data-heb]").click(); await dlg.locator("input").fill("https://ergens.test/x"); await dlg.locator("button.primary").click(); await expect(dlg.locator(".error")).toContainText("Dit is geen link om kennis te maken"); await foto(page, "link");
  await dlg.locator("input").fill(`  ${url} `); await dlg.locator("button.primary").click(); await expect(dlg).toContainText("Je maakt kennis met Anna (anna@anna.test)"); await foto(page, "klopt"); expect(await past(page)).toBe(true); await dlg.locator("[data-goed]").click(); await expect(s).toContainText("Jullie delen nog niets");

  // Iets delen vanaf deze persoon; de ander neemt het aan.
  await s.locator("[data-mens]").click(); await foto(page, "persoon-leeg"); await dlg.locator("[data-deel]").click(); await dlg.locator("[name=wat]").selectOption(`calendar:${agenda}`); await foto(page, "delen"); expect(await past(page)).toBe(true); await dlg.locator("button.primary").click(); await expect(dlg).toContainText("nog niet aangenomen");
  await expect.poll(async () => { await anna.bij(); return (await anna.doe("GET", "/api/sharing")).length; }).toBe(1); await anna.doe("POST", `/api/sharing/${(await anna.doe("GET", "/api/sharing"))[0].id}/respond`, { accept: true });
  await expect.poll(async () => { await anna.bij(); return (await anna.doe("GET", `/api/events?from=${middag - 864e5}&to=${middag + 864e5}`)).map((e: { title: string }) => e.title); }).toEqual(["Training"]);
  // En andersom: Anna deelt een takenlijst.
  const lijst = (await anna.doe("POST", "/api/taken/lijsten", { naam: "Verhuizen" })).id, ik = (await anna.doe("GET", "/api/sharing/people"))[0].address; await anna.doe("POST", "/api/taken", { titel: "Dozen halen", lijst }); await anna.doe("POST", "/api/sharing", { kind: "tasklist", resourceId: lijst, member: ik, role: "write" }); await anna.bij();
  await dlg.locator("[data-nu]").click(); await expect(dlg).toContainText("Verhuizen"); await expect(dlg).not.toContainText("Voetbal <b>E3</b>Agenda · alleen bekijken · nog niet aangenomen"); await foto(page, "persoon"); expect(await past(page)).toBe(true); await dlg.locator("[data-dicht]").click();
  await expect(s.locator("[data-nieuw]")).toContainText("Anna wil dit met je delen"); await foto(page, "scherm"); expect(await past(page)).toBe(true); await s.locator("[data-ja]").click(); await expect(s).toContainText("Jullie delen 2 dingen");
  await page.goto("/#taken"); await expect(async () => { await page.reload(); await expect(page.locator("#tab-taken")).toContainText("Verhuizen", { timeout: 1500 }); }).toPass(); await foto(page, "taken");

  // In het gewone deelvenster van een agenda staat Anna er ook bij.
  await page.goto("/#agenda"); await page.locator("#dayList [data-agendas]").click(); const g = page.locator("#gezinDlg"); await g.locator("[data-meer]").first().click(); await g.locator("[data-act=share]").click(); await expect(g).toContainText("Iemand met een andere cloud"); await foto(page, "agenda-delen"); expect(await past(page)).toBe(true);
  await page.goto("/#instellingen/toegang"); await page.reload(); await page.getByText("Mensen in andere clouds").click(); await foto(page, "toegang"); await expect(page.locator('.settings-sec[data-sec="toegang"]')).toContainText(`Anna (${anna.host})`);

  // Een eigen link maken; de bladzijde die de ander opent zegt wat hij moet doen.
  await page.goto("/#instellingen/verbonden"); await s.locator("[data-link]").click(); await expect(dlg).toContainText("De link is klaar"); const mijn = await dlg.locator("input").inputValue(); expect(mijn).toMatch(/\/d\/samen\/[\w-]{43}$/); await foto(page, "klaar"); expect(await past(page)).toBe(true); await dlg.locator(".row button.primary").click();
  const b = await page.context().newPage(); await b.setViewportSize({ width: 390, height: 780 }); await b.goto(mijn.replace(/^https?:\/\/[^/]+/, ADRES)); await expect(b.locator("body")).toContainText("met je delen"); await foto(b, "bladzijde"); expect(await past(b)).toBe(true); await b.close();
  await s.getByText("Links die nog niet gebruikt zijn").click(); await s.locator("[data-weg]").click(); await expect(s).not.toContainText("Links die nog niet gebruikt zijn");

  // Verbreken: alles weg, ook bij Anna.
  await s.locator("[data-mens]").click(); await dlg.locator("[data-verbreek]").click(); await expect(s).toContainText("Je kent nog niemand"); await anna.bij(); expect((await anna.doe("GET", "/api/verbonden")).mensen[0].gestopt).toBe(true);
  expect(await doe(page, "GET", "/api/sharing")).toEqual([]); expect(errors).toEqual([]);
});
