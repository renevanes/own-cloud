import path from "node:path";
import { test, expect, type Page } from "@playwright/test";

// De microfoon van de browser speelt één keer een opname af, en is daarna stil: "Wat is de code van de wifi in het vakantiehuis?"
test.use({ permissions: ["microphone"], launchOptions: async ({ launchOptions }, use) => use({ ...launchOptions, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.resolve("test/fixtures/vraag.wav")}%noloop`] }) });
let hoofd: Record<string, string>; const VRAAG = "Wat is de code van de wifi in het vakantiehuis?";
test.beforeEach(async ({ request, page }) => {
  hoofd = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  await page.setViewportSize({ width: 390, height: 780 });
});
async function open(page: Page, hash = "assistent") {
  await page.goto(`/#${hash}`); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
}
const foto = async (page: Page, naam: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${naam}.png` }); };
/** Een stem die alles meteen uitgesproken heeft; de proefbrowser heeft er zelf geen. */
const stem = (page: Page) => page.addInitScript(() => {
  const w = window as any; w.gezegd = []; w.SpeechSynthesisUtterance = class { constructor(public text: string) {} };
  Object.defineProperty(window, "speechSynthesis", { value: { getVoices: () => [{ lang: "nl-NL", localService: true, name: "hier" }], addEventListener() {}, cancel() {}, speak(u: any) { w.gezegd.push(u.text); setTimeout(() => u.onend?.(), 300); } } });
});

test("je vraag inspreken: hij luistert, verstaat en geeft antwoord, dat hij ook kan voorlezen, kopiëren en bewaren", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/assistent"); await request.post("/__test/spraak");
  await request.post("/api/notities", { headers: hoofd, data: { titel: "Vakantiehuis", tekst: "De code van de wifi is zeester42." } });
  await stem(page); await open(page);
  const mic = page.locator("#aiMic"), gesprek = page.locator("#aiGesprek");
  // Eerst annuleren: er wordt niets gevraagd.
  await mic.click(); await expect(page.locator("#aiLuister time")).toHaveText("0:01"); await foto(page, "praten-luistert"); await mic.click();
  await expect(page.locator("#aiForm textarea")).toBeVisible(); await expect(gesprek.locator(".ai-ik")).toHaveCount(0);
  // Zelf zeggen dat je klaar bent.
  await mic.click(); await expect(page.locator("#aiLuister time")).toHaveText("0:04"); await page.getByRole("button", { name: "Klaar met praten" }).click();
  await expect(gesprek.locator(".ai-ik")).toHaveText(VRAAG); const hij = gesprek.locator(".ai-hij").last();
  await expect(hij.locator(".ai-acties")).toBeVisible(); await foto(page, "praten-antwoord");
  await hij.getByRole("button", { name: "Voorlezen" }).click(); await expect(hij.getByRole("button", { name: "Stoppen met voorlezen" })).toBeVisible();
  await expect(hij.getByRole("button", { name: "Voorlezen", exact: true })).toBeVisible(); expect(await page.evaluate(() => (window as any).gezegd.length)).toBeGreaterThan(0);
  await hij.getByRole("button", { name: "Bewaren als notitie" }).click();
  await expect.poll(async () => JSON.stringify(await (await request.get("/api/notities", { headers: hoofd })).json())).toContain(VRAAG);
  expect(errors).toEqual([]);
});

test("eerst nalezen in plaats van meteen versturen, en vanzelf voorlezen", async ({ page, request }) => {
  await request.post("/__test/assistent"); await request.post("/__test/spraak"); await stem(page);
  await open(page, "instellingen/assistent");
  const kop = page.locator("details.fold[data-fold=Praten]"); await kop.locator("summary").click(); await expect(kop.getByText("Verstaan in je cloud")).toBeVisible(); await foto(page, "praten-instellingen");
  await page.locator("#aiTerug").check(); await page.locator("#aiDirect").uncheck();
  await page.evaluate(() => { location.hash = "#assistent"; });
  await page.locator("#aiMic").click(); await expect(page.locator("#aiLuister time")).toHaveText("0:03"); await page.getByRole("button", { name: "Klaar met praten" }).click();
  await expect(page.locator("#aiForm textarea")).toHaveValue(VRAAG); await expect(page.locator("#aiGesprek .ai-ik")).toHaveCount(0);
  await page.locator("#aiForm textarea").fill(""); await page.evaluate(() => localStorage.removeItem("assistentSprekenDirect"));
  await page.locator("#aiMic").click(); await expect(page.locator("#aiLuister time")).toHaveText("0:03"); await page.getByRole("button", { name: "Klaar met praten" }).click();
  await expect(page.locator("#aiGesprek .ai-ik")).toHaveText(VRAAG); await expect.poll(() => page.evaluate(() => (window as any).gezegd.length)).toBeGreaterThan(0);
});

test("zonder spraakmodel legt de microfoon uit wat er nodig is, en kan de eigenaar het meteen aanzetten", async ({ page, request }) => {
  await request.post("/__test/assistent");
  await page.context().route("**/api/assistent/spraakmodel", (r) => r.fulfill({ json: { spraak: {} } }));
  await open(page); await page.locator("#aiMic").click();
  const kaart = page.locator("#aiPraatkaart"); await expect(kaart).toContainText("blijft op je telefoon of je eigen server"); await foto(page, "praten-uitleg");
  const vraag = page.waitForRequest("**/api/assistent/spraakmodel"); await kaart.getByRole("button", { name: /In je cloud zetten/ }).click();
  expect((await vraag).postDataJSON().model).toMatch(/klein|midden/);
  await kaart.getByRole("button", { name: "Sluiten" }).click(); await expect(kaart).toBeHidden();
});

test("de telefoon verstaat je zelf als daar een spraakmodel staat; er gaat dan geen geluid naar de server", async ({ page, request }) => {
  await request.post("/__test/assistent"); await request.post("/__test/spraak"); let server = 0; page.on("request", (r) => { if (r.url().endsWith("/api/assistent/spraak")) server++; });
  await page.addInitScript(() => {
    const model = (id: string, stand: string) => ({ id, stand, deel: 0, grootte: 57e6, past: true, versie: "Whisper" });
    (window as any).EigenPhone = { info: () => "null", set() {}, remindersChanged() {},
      aiInfo: () => JSON.stringify({ kan: true, gekozen: null, aanrader: null, modellen: [], spraak: { gekozen: "spraak-klein", aanrader: "spraak-klein", modellen: [model("spraak-klein", "klaar")] } }),
      aiVersta: (nr: number, geluid: string, taal: string) => { (window as any).verstaan = { bytes: atob(geluid).length, taal }; setTimeout(() => dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "spraak", nr, tekst: "Hoe laat is het?" } })), 50); },
    };
  });
  await open(page); await page.locator("#aiMic").click(); // en verder niets: hij hoort zelf dat je uitgesproken bent
  await expect(page.locator("#aiGesprek .ai-ik")).toHaveText("Hoe laat is het?", { timeout: 12_000 }); expect(server).toBe(0);
  const v = await page.evaluate(() => (window as any).verstaan); expect(v.taal).toBe("nl"); expect(v.bytes).toBeGreaterThan(50_000);
});

test("doorpraten: na het voorlezen luistert hij weer, en zeg je stop dan is het gesprek klaar", async ({ page, request }) => {
  await request.post("/__test/assistent"); await stem(page);
  await page.addInitScript(() => {
    const w = window as any; w.beurten = 0; const model = { id: "spraak-klein", stand: "klaar", deel: 0, grootte: 57e6, past: true, versie: "Whisper" };
    w.EigenPhone = { info: () => "null", set() {}, remindersChanged() {}, aiInfo: () => JSON.stringify({ kan: true, gekozen: null, aanrader: null, modellen: [], spraak: { gekozen: "spraak-klein", aanrader: "spraak-klein", modellen: [model] } }),
      aiVersta: (nr: number) => { const tekst = ["Hoe laat is het?", "En morgen?", "Stop."][w.beurten++]; setTimeout(() => dispatchEvent(new CustomEvent("eigenphone", { detail: { type: "spraak", nr, tekst } })), 50); } };
  });
  await open(page); await page.locator("#aiMic").click(); const door = page.locator("#aiLuister [data-door]"); await expect(door).toHaveAttribute("aria-pressed", "false"); await door.click(); await expect(door).toHaveAttribute("aria-pressed", "true"); await foto(page, "praten-door");
  const klaar = page.getByRole("button", { name: "Klaar met praten" }), vragen = page.locator("#aiGesprek .ai-ik");
  await klaar.click(); await expect(vragen).toHaveText(["Hoe laat is het?"]);
  await expect(page.locator("#aiLuister time")).toHaveText("0:01", { timeout: 10_000 }); await klaar.click(); await expect(vragen).toHaveText(["Hoe laat is het?", "En morgen?"]); // vanzelf weer aan het luisteren
  await expect(page.locator("#aiLuister time")).toHaveText("0:01", { timeout: 10_000 }); await klaar.click(); await expect(page.locator("#aiForm textarea")).toBeVisible();
  await page.waitForTimeout(800); await expect(page.locator("#aiLuister")).toBeHidden(); await expect(vragen).toHaveCount(2); expect(await page.evaluate(() => (window as any).gezegd.length)).toBeGreaterThan(1);
});
