/** Wat de assistent klaarzet: het ochtendoverzicht op Vandaag, mail die op je antwoord wacht en een voorstel voor een antwoord. */
import { test, expect, type Page } from "@playwright/test";

let hoofd: Record<string, string>;
const DAG = 864e5;
test.beforeEach(async ({ request, page }) => {
  hoofd = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.setViewportSize({ width: 360, height: 740 }); await request.post("/__test/leeg");
});
async function open(page: Page, hash = "vandaag") {
  await page.goto(`/#${hash}`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
}
/** Het toestel denkt dat het zo laat is; de cloud weet de echte tijd. */
const klok = (page: Page, uur: number) => page.clock.setFixedTime(new Date(new Date().setHours(uur, 0, 0, 0)));
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png`, animations: "disabled" }); };
const taak = (page: Page, titel: string) => page.request.post("/api/taken", { headers: hoofd, data: { titel, datum: "2026-01-02" } });
const mail = async (page: Page, van: string, subject: string, tekst: string, uren = 5) => (await (await page.request.post("/__test/mail", { data: { van, subject, tekst, op: Date.now() - uren * 36e5 } })).json()).id as number;
const past = (page: Page) => page.locator("#tab-vandaag").evaluate((el) => el.scrollHeight - el.clientHeight);

test("zonder model: de feiten van vandaag, wie er wacht, en weg tot morgen", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await taak(page, "Belasting <b>nakijken</b>"); await mail(page, "Anna", "Etentje", "Kun je dinsdag komen eten?"); await mail(page, "Bram", "Fiets", "Kan ik je fiets lenen?", 9); await klok(page, 8); await open(page);
  const blok = page.locator('[data-blok="ochtend"]'); await expect(blok.locator(".ochtend-tekst")).toHaveText("Eén taak is te laat: Belasting <b>nakijken</b>. Anna en Bram wachten op je antwoord.");
  await expect(blok).not.toContainText("Geschreven om"); await foto(page, "ochtend-feiten"); expect(await past(page)).toBeLessThanOrEqual(0);
  // Wie wacht er? Hoeft niet, toch wel, en openen.
  await blok.getByRole("button", { name: "2 wachten op antwoord" }).click(); const venster = page.locator("#wachtDlg"); await expect(venster.locator("li")).toHaveCount(2); await expect(venster.locator("li").first()).toContainText("Kun je dinsdag komen eten?"); await foto(page, "ochtend-wacht");
  await venster.locator("li").nth(1).getByRole("button", { name: "Hoeft niet" }).click(); await expect(blok.locator("[data-wacht]")).toHaveText("1 wacht op antwoord"); await venster.getByRole("button", { name: "Toch laten staan" }).click(); await expect(blok.locator("[data-wacht]")).toHaveText("2 wachten op antwoord");
  await venster.locator("li").first().locator("[data-open]").click(); await expect(page.locator("#reader h2")).toHaveText("Etentje"); await page.goBack(); await expect(blok).toBeVisible();
  // Weg voor vandaag: alleen wie er wacht blijft staan, ook na opnieuw openen.
  await blok.getByRole("button", { name: "Vandaag niet meer tonen" }).click(); await expect(blok.locator(".ochtend-tekst")).toHaveCount(0); await expect(blok.locator("[data-wacht]")).toBeVisible(); await foto(page, "ochtend-weg");
  await page.reload(); await expect(blok.locator("[data-wacht]")).toBeVisible(); await expect(blok.locator(".ochtend-tekst")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("na twaalf uur staat het overzicht er niet meer, tenzij je dat zo kiest; en het kan helemaal uit", async ({ page }) => {
  await taak(page, "Vuilnis buiten"); await klok(page, 14); await open(page); const blok = page.locator('[data-blok="ochtend"]');
  await expect(page.locator("#dagTaken")).toContainText("Vuilnis buiten"); await expect(blok).toBeHidden();
  await page.goto("/#instellingen/assistent"); await page.locator("details.fold > summary", { hasText: "Wat hij klaarzet" }).click(); await foto(page, "ochtend-instellingen");
  const kies = async (naam: string, w: string) => { const klaar = page.waitForResponse((r) => r.url().endsWith("/api/settings/assistentgedrag")); await page.locator(`.settings-sec [name=${naam}]`).selectOption(w); expect((await klaar).ok()).toBe(true); };
  await kies("tot", "18"); await page.goto("/#vandaag"); await expect(blok.locator(".ochtend-tekst")).toContainText("Eén taak is te laat");
  await page.goto("/#instellingen/assistent"); await kies("ochtend", "uit"); await page.goto("/#vandaag"); await expect(blok).toBeHidden();
  await page.goto("/#instellingen/assistent"); await page.locator("#aiStijl textarea").fill("Kort en vrolijk"); await page.locator("#aiStijl button").click(); await expect(page.locator("#melding")).toContainText("Opgeslagen");
  expect((await page.evaluate(() => fetch("/api/assistent").then((r) => r.json()))).mijn.stijl).toBe("Kort en vrolijk");
});

test("met een model schrijft hij het één keer, en iets wat niet klopt zie je nooit", async ({ page, request }) => {
  await request.post("/__test/assistent"); await taak(page, "Vuilnis buiten"); await klok(page, 8); let keer = 0; page.on("request", (r) => { if (r.url().endsWith("/api/assistent/antwoord")) keer++; });
  await open(page); const tekst = page.locator(".ochtend-tekst"); await expect(tekst).toHaveText("Rustig dagje. Eén taak is te laat: Vuilnis buiten."); await expect(page.locator(".ochtend-onder small")).toHaveText("Geschreven om 08:00"); await foto(page, "ochtend-geschreven");
  await page.reload(); await expect(tekst).toHaveText(/^Rustig dagje/); expect(keer).toBe(1);
  // De dag verandert: meteen de feiten, niet het oude verhaal. Zelf laten schrijven kan altijd; verzint hij een tijd, dan blijven de feiten staan.
  await taak(page, "Niet verzinnen"); await page.reload(); await expect(tekst).toHaveText("Er zijn 2 taken te laat."); expect(keer).toBe(1);
  await page.request.post("/api/events", { headers: hoofd, data: { title: "verzin iets", start: new Date().setHours(0, 0, 0, 0), end: new Date().setHours(23, 59, 0, 0) } }); await page.reload(); await expect(tekst).toContainText("verzin iets");
  await page.getByRole("button", { name: "Opnieuw schrijven" }).click(); await expect.poll(() => keer).toBe(2); await expect(page.locator(".ochtend-onder small")).toHaveText(""); await expect(tekst).not.toContainText("koning");
});

test("een voorstel voor een antwoord: kiezen, nakijken, en in je eigen opstelvenster zonder dat er iets weggaat", async ({ page, request }) => {
  await request.post("/__test/assistent"); const over = new Date(Date.now() + 3 * DAG), dag = `${over.getDate()} ${over.toLocaleDateString("nl-NL", { month: "long" })}`; over.setHours(19, 0, 0, 0);
  await page.request.post("/api/events", { headers: hoofd, data: { title: "Zwemles", start: over.getTime(), end: over.getTime() + 36e5 } });
  const id = await mail(page, "Anna", "Etentje", `Hoi,\r\n\r\nKun je ${dag} om 19 uur komen eten?\r\n\r\nGroetjes,\r\nAnna`); const weg: string[] = []; page.on("request", (r) => { if (/\/api\/mail\/(send|later)/.test(r.url())) weg.push(r.url()); });
  await open(page, "mail"); await page.locator(`#messages li[data-id="${id}"]`).click(); await expect(page.locator("#reader h2")).toHaveText("Etentje"); await foto(page, "voorstel-mail");
  await page.locator(".lees-rij [data-voorstel]").click(); const venster = page.locator("#voorstelDlg"); await expect(venster.locator(".voorstel-vraag")).toContainText("komen eten?"); await expect(venster.locator(".voorstel-vrij")).toContainText("Je hebt dan al: Zwemles, 19:00 tot 20:00"); await foto(page, "voorstel-kiezen");
  await expect(venster.getByRole("button", { name: "Zet in mijn antwoord" })).toBeHidden();
  await venster.getByRole("button", { name: "Ja, dat is goed" }).click(); const uit = venster.locator(".voorstel-uit"); await expect(uit).toHaveText(/^Hoi Anna,\s+Ja, dat is goed\.\s+Groet,/); await expect(uit).not.toContainText("Het model"); await expect(venster.locator(".voorstel-let")).toBeHidden();
  // Zelf iets erbij zeggen; een tijd die hij bedacht valt op.
  await venster.locator("[name=eigen]").fill("Ik breng taart mee"); await page.keyboard.press("Enter"); await expect(venster.locator(".voorstel-let")).toContainText("Kijk dit na, het staat niet in de mail: 14:15."); await foto(page, "voorstel-klaar");
  expect(await venster.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  const concept = page.waitForResponse((r) => r.url().includes("/api/mail/drafts/") && r.request().method() === "PUT");
  await venster.getByRole("button", { name: "Zet in mijn antwoord" }).click(); await expect(venster).toBeHidden(); const form = page.locator("#composeForm"); await expect(form.locator("[name=to]")).toHaveValue(/anna@outside\.test/); await expect(form.locator("[name=subject]")).toHaveValue("Re: Etentje");
  await expect(form.locator("[name=text]")).toHaveValue(/^Hoi Anna,\n\n[^]*taart[^]*\n\nGroet,\n[^]*schreef Anna:\n> Hoi/); expect((await concept).ok()).toBe(true); await foto(page, "voorstel-opstellen"); expect(weg).toEqual([]);
  await page.goBack(); await expect(page.locator("#composeDlg")).toBeHidden(); await expect(page.locator("#reader h2")).toBeVisible();
});

test("vanaf Vandaag meteen een voorstel; stoppen kan, en zonder model lees je hoe je hem aanzet", async ({ page, request }) => {
  await mail(page, "Anna", "Etentje", "Kun je dinsdag komen eten?"); await klok(page, 8); await open(page); await page.locator("[data-wacht]").click(); await page.locator("#wachtDlg [data-voorstel]").click();
  await expect(page.locator("#reader h2")).toHaveText("Etentje"); await expect(page.locator("#aiPaneel")).toContainText("Je eigen assistent"); await page.goBack(); await expect(page.locator("#aiPaneel")).toBeHidden();
  await request.post("/__test/assistent"); await page.goto("/#vandaag"); await page.reload(); await page.locator("[data-wacht]").click(); await page.locator("#wachtDlg [data-voorstel]").click(); const venster = page.locator("#voorstelDlg"); await expect(venster).toBeVisible();
  await venster.locator("[name=eigen]").fill("traag"); await page.keyboard.press("Enter"); await expect(venster.locator(".voorstel-uit")).toContainText("woord woord"); await venster.getByRole("button", { name: "Stoppen" }).click(); await expect(venster.getByRole("button", { name: "Zet in mijn antwoord" })).toBeVisible();
  await venster.locator("[name=eigen]").fill(""); await venster.getByRole("button", { name: "Bedankt" }).click(); await expect(venster.locator(".voorstel-uit")).toContainText("Bedankt."); await venster.getByRole("button", { name: "Sluiten" }).click(); await expect(venster).toBeHidden(); await expect(page.locator("#reader h2")).toHaveText("Etentje");
  // Uitgezet: dan staat de knop er niet.
  await page.request.put("/api/settings/assistentgedrag", { headers: hoofd, data: { antwoord: "nee" } }); await page.reload(); await page.goto("/#mail"); await page.locator("#messages li").first().click(); await expect(page.locator("#reader h2")).toBeVisible(); await expect(page.locator("#reader [data-voorstel]")).toHaveCount(0);
});

test("op de telefoon schrijft het model van de app, en je eigen vraag gaat voor", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any, zeg = (detail: unknown) => dispatchEvent(new CustomEvent("eigenphone", { detail })); w.vragen = []; w.gestopt = 0; let nu = 0;
    const model = { id: "midden", naam: "Gewoon", versie: "Proef 2B", uitleg: "", grootte: 14e8, past: true, stand: "klaar", deel: 1 };
    w.EigenPhone = { info: () => "null", set() {}, remindersChanged() {}, aiInfo: () => JSON.stringify({ kan: true, gekozen: "midden", aanrader: "midden", wifi: true, modellen: [model] }), aiOphalen() {}, aiWeg() {}, aiWifi() {}, aiStop: () => { w.gestopt++; zeg({ type: "ai", nr: nu, klaar: true }); },
      // Eén ding tegelijk, net als de app: een nieuwe vraag stopt de vorige. Het overzicht is hier nooit klaar.
      aiVraag: (nr: number, json: string) => { if (nu) zeg({ type: "ai", nr: nu, klaar: true }); nu = nr; const v = JSON.parse(json); w.vragen.push(v); const o = v.messages[1].content.includes("Schrijf het overzicht"); setTimeout(() => { zeg({ type: "ai", nr, t: o ? "Een halve zin" : "Hallo van je telefoon" }); if (!o) { nu = 0; zeg({ type: "ai", nr, klaar: true }); } }, 20); } };
  });
  await taak(page, "Vuilnis buiten"); await klok(page, 8); await open(page); await expect(page.locator(".ochtend-onder small")).toHaveText("De assistent schrijft…"); await expect.poll(() => page.evaluate(() => (window as any).vragen.length)).toBe(1);
  await page.evaluate(() => { location.hash = "#assistent"; }); await page.locator("#aiForm textarea").fill("Wie ben je?"); await page.keyboard.press("Enter"); await expect(page.locator("#aiGesprek .ai-hij .tekst")).toHaveText("Hallo van je telefoon");
  expect(await page.evaluate(() => (window as any).gestopt)).toBe(1); await page.evaluate(() => { location.hash = "#vandaag"; }); await expect(page.locator(".ochtend-tekst")).toHaveText("Eén taak is te laat: Vuilnis buiten.");
});
