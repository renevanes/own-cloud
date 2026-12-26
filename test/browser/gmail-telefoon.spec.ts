import { existsSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/** Het Gmail-scherm van de Android-app: handtekening, mailregels en afwezigheidsbericht, met een nagebootste brug naar de Java-kern. */
const ORIGIN = "https://appassets.androidplatform.net";
const DAY = 864e5;

async function open(page: Page, hash: string) {
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = [`android/app/src/main/www${path}`, `web-console${path}`, `web${path}`].find((f) => existsSync(f));
    return file ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  await page.addInitScript(() => {
    const w = window as any, calls: any[] = (w.calls = []);
    const state: any = { configured: true, address: "jij@gmail.com", status: {}, settings: { months: 12, notify: true }, outbox: [], signature: "", away: { on: false, active: false } };
    let rules: any[] = [];
    w.gmailState = state;
    w.EigenGmail = {
      call(id: number, method: string, path: string, body: string) {
        const b = body ? JSON.parse(body) : null, route = path.split("?")[0];
        if (method !== "GET") calls.push([method, route, b]);
        let r: any = { ok: true }, status = 200;
        if (route === "/api/state") r = state;
        if (route === "/api/mailboxes") r = [{ view: "inbox", name: "Inbox", system: true }, { view: "label:Werk", name: "Werk", system: false }];
        if (route === "/api/messages") r = { messages: [{ id: "1", fromName: "Anna", subject: "Hoi", seen: true, labels: [] }], more: false };
        if (route === "/api/compose") r = { to: "anna@example.org", subject: "Re: Hoi", text: "\n\nOp 1 jan schreef Anna:\n> Hoi", mode: "reply" };
        if (route === "/api/message") r = { id: "1", box: "all", labels: ["\\Inbox"], subject: "Hoi", fromName: "Anna", contentUrl: "about:blank" };
        if (route === "/api/signature") { state.signature = b.signature; r = state; }
        if (route === "/api/away") {
          if (b.on && !b.text.trim()) { status = 400; r = { error: "Schrijf eerst je afwezigheidsbericht" }; }
          else { state.away = { ...state.away, ...b, active: b.on }; r = state; }
        }
        if (route === "/api/rules" && method === "GET") r = rules;
        if (route === "/api/rules" && method === "POST") { rules = [...rules.filter((x) => x.id !== b.id), { ...b, id: b.id || "r1" }]; r = { ok: true, id: "r1", changed: 3 }; }
        if (route === "/api/rules/delete") rules = rules.filter((x) => x.id !== b.id);
        setTimeout(() => w.__gmailReply(id, status, JSON.stringify(r)));
      },
      notificationsAllowed: () => true,
    };
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`${ORIGIN}/gmail.html${hash}`);
}
const calls = (page: Page) => page.evaluate(() => (window as any).calls);
const fold = (page: Page, name: string) => page.locator("#settings summary", { hasText: name }).click();

test("handtekening staat onder een nieuw bericht en boven wat je beantwoordt", async ({ page }) => {
  await open(page, "#settings");
  await fold(page, "Handtekening");
  const area = page.locator("#signatureForm textarea");
  await area.fill("Groeten,\nRene");
  // nieuwe mail intussen: wat je typte blijft staan
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("gmail", { detail: { type: "sync" } })));
  await page.waitForTimeout(400);
  await expect(area).toHaveValue("Groeten,\nRene");
  await page.locator("#signatureForm button").click();
  await expect(page.locator("#toast")).toHaveText("Handtekening opgeslagen");
  await page.evaluate(() => { location.hash = "#box/inbox"; });
  await page.locator("#composeBtn").click();
  await expect(page.locator("#composeForm textarea")).toHaveValue("\n\n-- \nGroeten,\nRene");
  await page.locator("#cancelCompose").click(); // niets getypt, dus geen vraag
  await page.locator("[data-id='1']").click();
  await page.locator("[data-act=reply]").click();
  await expect(page.locator("#composeForm textarea")).toHaveValue("\n\n-- \nGroeten,\nRene\n\nOp 1 jan schreef Anna:\n> Hoi");
});

test("mailregel maken, wijzigen en verwijderen; terugvegen gaat eerst naar de lijst", async ({ page }) => {
  await open(page, "#settings");
  await fold(page, "Mailregels");
  await expect(page.locator("#rules")).toContainText("Je hebt nog geen regels.");
  await page.locator("[data-nieuw]").click();
  expect(await page.evaluate(() => (window as any).__eigenBack())).toBe(true);
  await page.locator("[data-nieuw]").click();
  await page.locator("#rules [name=from]").fill("winkel.nl");
  await page.locator("#rules [name=label]").fill("Reclame");
  await page.locator("#rules [name=read]").check();
  await page.locator("#rules [name=existing]").check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Regel opslaan" }).click();
  await expect(page.locator("#rules [role=status]")).toHaveText("Regel opgeslagen. 3 berichten uit je inbox aangepast.");
  await expect(page.locator("[data-edit]")).toContainText("Van bevat “winkel.nl”");
  await expect(page.locator("[data-edit] small")).toHaveText("naar Archief, label Reclame, gelezen");
  expect((await calls(page))[0]).toEqual(["POST", "/api/rules", { conditions: [{ field: "from", pattern: "winkel.nl" }], folder: "archive", label: "Reclame", read: true, star: false, existing: true }]);
  await page.locator("[data-edit]").click();
  await expect(page.locator("#rules [name=from]")).toHaveValue("winkel.nl");
  await page.locator("#rules [name=folder]").selectOption("trash");
  await page.getByRole("button", { name: "Regel opslaan" }).click();
  await expect(page.locator("[data-edit] small")).toContainText("naar de prullenbak");
  await page.locator("[data-weg]").click();
  await expect(page.locator("#rules")).toContainText("Je hebt nog geen regels.");
});

test("afwezigheidsbericht: datum loopt mee in de tekst, balk boven de inbox, en weer uit", async ({ page }) => {
  await open(page, "#settings");
  await fold(page, "Afwezigheidsbericht");
  const form = page.locator("#awayForm"), text = form.locator("textarea");
  const until = new Date(Date.now() + 10 * DAY), iso = `${until.getFullYear()}-${String(until.getMonth() + 1).padStart(2, "0")}-${String(until.getDate()).padStart(2, "0")}`;
  const dag = until.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
  await form.locator("[name=until]").fill(iso);
  await expect(text).toHaveValue(new RegExp(`tot en met ${dag} niet`));
  await page.locator("#awaySave").click();
  await expect(page.locator("#awayState")).toHaveText(`Staat aan tot en met ${dag}.`);
  const sent = (await calls(page))[0][2];
  expect(new Date(sent.until).getHours()).toBe(0);
  expect(new Date(sent.until - 1).getDate()).toBe(until.getDate());
  await page.evaluate(() => { location.hash = "#box/inbox"; });
  await expect(page.locator("#awayBanner")).toContainText(`tot en met ${dag}`);
  await page.locator("#awayEdit").click();
  await page.locator("#awayOff").click();
  await expect(page.locator("#awaySave")).toHaveText("Aanzetten");
  await page.evaluate(() => { location.hash = "#box/inbox"; });
  await expect(page.locator("#awayBanner")).toBeHidden();
});
