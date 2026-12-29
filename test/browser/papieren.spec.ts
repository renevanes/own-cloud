import { test, expect, type Page } from "@playwright/test";
import { appInstellingen } from "./toestel.js";

// Met een service worker ervoor ziet page.route de vragen van de pagina niet, en die komt er pas na een paar tellen: dan ging het soms mis.
test.use({ serviceWorkers: "block" });
const fouten: string[] = [], DAG = 864e5;
const dag = (n: number) => new Date(Date.now() + n * DAG).toISOString().slice(0, 10), nl = (d: string) => d.split("-").reverse().join("-");
const polis = (nr: string, eind: string, datum = dag(-20)) => `Zonneveld Verzekeringen N.V.\nKvK 12345678\nDatum: ${nl(datum)}\nPolisblad woonverzekering\nPolisnummer: ${nr}\nIngangsdatum: ${nl(dag(-320))}\nEinddatum: ${nl(eind)}\nDe verzekering wordt daarna stilzwijgend verlengd met 12 maanden. Opzeggen kan met een opzegtermijn van één maand.\nPremie: € 18,45 per maand\n`;
const garantie = `Fietsenmaker Vos B.V.\nGarantiebewijs\nDatum: ${nl(dag(-100))}\nSerienummer: 883-AB\nU heeft 2 jaar garantie vanaf de aankoopdatum.\n`;
async function begin(page: Page) {
  fouten.length = 0; page.on("pageerror", (e) => fouten.push(e.message)); expect((await page.request.post("/__test/reset")).ok()).toBeTruthy(); await page.goto("/");
  await stuur(page, "POST", "/api/login", { password: "browser-test-password" }); await stuur(page, "PUT", "/api/uitbreidingen/papieren", { aan: true });
}
const stuur = (page: Page, method: string, url: string, body: object) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, [method, url, body] as const);
/** Een bestand in je cloud zetten; geeft het nummer terug. */
const bestand = (page: Page, naam: string, tekst: string) => page.evaluate(async ([n, t]) => { const fd = new FormData(); fd.append("file", new File([t], n, { type: "text/plain" })); return (await (await fetch("/api/bestanden/upload", { method: "POST", body: fd })).json())[0].id as number; }, [naam, tekst] as const);
const beeld = async (page: Page, naam: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth + 1)), `${naam} past in de breedte`).toBe(true);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/papieren-${naam}.png`, animations: "disabled" });
};

test("een papier toevoegen, het voorstel verbeteren, en het op tijd terugzien op Vandaag", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await begin(page); await page.goto("/#deel/papieren"); await page.reload();
  const vak = page.locator("[data-deel=papieren]"), dlg = page.locator("#papierenDlg"); await expect(vak).toContainText("Scan een contract, polis of garantiebewijs"); await beeld(page, "leeg");
  await vak.getByRole("button", { name: "Hoe werkt dit?" }).click(); await expect(dlg).toContainText("Er kijkt geen dienst van buiten mee"); await beeld(page, "uitleg"); await page.keyboard.press("Escape");

  await vak.locator("[data-doe=erbij]").click(); await beeld(page, "toevoegen"); const kiezen = page.waitForEvent("filechooser"); await dlg.locator("[data-bij=toestel]").click();
  await (await kiezen).setFiles({ name: "scan 12.txt", mimeType: "text/plain", buffer: Buffer.from(polis("WP-1", dag(45))) });
  const form = vak.locator("#papierForm"); await expect(form.locator("[name=afzender]")).toHaveValue("Zonneveld Verzekeringen"); await expect(form.locator("[name=soort]")).toHaveValue("verzekering");
  await expect(form.locator("[name=eind]")).toHaveValue(dag(45)); await expect(form.locator("[name=opzeg]")).toHaveValue("1m"); await expect(form.locator("[name=verlengt]")).toHaveValue("12m");
  await expect(form.locator(".pa-plan")).toContainText("Komt in Papieren / Verzekeringen / Zonneveld Verzekeringen."); await expect(form.locator(".pa-plan")).toContainText("Opzeggen kan tot en met"); await expect(form.locator(".pa-plan")).toContainText("Hij staat meteen op Vandaag."); await beeld(page, "nakijken");
  await form.locator("summary", { hasText: "Waar we dit lazen" }).click(); await expect(form.locator(".pa-waar")).toContainText("opzegtermijn van één maand"); await beeld(page, "waar"); await form.locator("summary", { hasText: "Waar we dit lazen" }).click();

  // Verbeteren: de regel eronder gaat meteen mee.
  await form.locator("[name=afzender]").fill("Zonneveld <b>Polissen</b>"); await form.locator("[name=titel]").fill("Woonpolis"); await expect(form.locator(".pa-plan")).toContainText("Zonneveld");
  await form.locator("[name=eind]").fill(""); await expect(form.locator("[name=opzeg]")).toBeHidden(); await expect(form.locator(".pa-plan")).not.toContainText("Opzeggen kan"); await form.locator("[name=eind]").fill(dag(45)); await expect(form.locator("[name=opzeg]")).toBeVisible();
  await expect(form.locator(".pa-plan")).toContainText("Opzeggen kan tot en met"); await form.getByRole("button", { name: "Klopt" }).click();
  await expect(vak.locator(".file-list a")).toContainText("Zonneveld <b>Polissen</b>"); await expect(vak.locator(".pa-nu")).toContainText("Opzeggen kan tot en met"); await beeld(page, "lijst");

  await page.goto("/#vandaag"); const blok = page.locator('[data-blok="papieren"]'); await expect(blok.locator("a.file-row")).toContainText("Opzeggen kan tot en met"); await beeld(page, "vandaag"); await blok.locator("a.file-row").click();
  await expect(vak.locator(".pa-stand")).toContainText("Anders loopt het na"); await beeld(page, "papier"); await vak.locator("[data-doe=opgezegd]").click(); await expect(vak.locator(".pa-stand")).toContainText("Opgezegd, stopt na");
  await page.locator("#melding button").click(); await expect(vak.locator("[data-doe=opgezegd]")).toBeVisible();
  await vak.locator("[data-doe=wijzig]").click(); await beeld(page, "wijzigen"); await dlg.locator("summary").click(); await dlg.locator("[name=bedrag]").fill("1.250,5"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await expect(vak.locator(".pa-feiten")).toContainText("1.250,50");
  await vak.locator("[data-doe=gehad]").click(); await expect(vak.locator("[data-doe=gehad]")).toHaveCount(0); await page.goto("/#vandaag"); await expect(page.locator("#tab-vandaag")).toBeVisible(); await expect(blok).toBeHidden();
  expect(fouten).toEqual([]);
});

test("meer papieren na elkaar nakijken, vanuit Bestanden en Mail, met een nieuwer papier en weer eruit halen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await begin(page); const ids = [await bestand(page, "polis oud.txt", polis("WP-1", dag(45))), await bestand(page, "fiets.txt", garantie), await bestand(page, "polis nieuw.txt", polis("WP-1", dag(410), dag(-2)))];
  const vak = page.locator("[data-deel=papieren]"), form = vak.locator("#papierForm");
  await stuur(page, "POST", "/api/papieren", { bestand: ids[0] }); await stuur(page, "POST", "/api/papieren", { bestand: ids[1] }); await page.goto("/#deel/papieren"); await page.reload(); await expect(vak.locator("[data-doe=nakijken]")).toContainText("2 papieren nakijken"); await beeld(page, "twee");
  await vak.locator("[data-doe=nakijken]").click(); const eerste = await form.locator("[name=titel]").inputValue(); await form.locator("[data-doe=later]").click(); await expect(form.locator("[name=titel]")).not.toHaveValue(eerste);
  await form.getByRole("button", { name: "Klopt" }).click(); await expect(form.locator("[name=titel]")).toHaveValue(eerste); await form.getByRole("button", { name: "Klopt" }).click(); await expect(form).toHaveCount(0); await expect(vak.locator(".pa-kop")).toHaveCount(2);

  await page.goto("/#bestanden"); await page.locator("#fileList [data-more]").last().click(); await page.locator("[data-act=papier]").click(); await expect(form.locator("[name=vervangt]")).toBeChecked(); await beeld(page, "vervangt"); await form.getByRole("button", { name: "Klopt" }).click();
  await expect(vak.locator(".file-list").last()).toContainText("Vervangen door een nieuwer papier"); await vak.locator(".pa-weergave").click(); await page.locator("#papierWeergaveDlg [data-weergave=afzender]").click(); await expect(vak.locator(".pa-kop").first()).toContainText("Fietsenmaker Vos"); await beeld(page, "afzender");
  await vak.locator("[name=q]").fill("wp-1"); await expect(vak.locator(".file-list a")).toHaveCount(2); await expect(vak.locator("[name=q]")).toBeFocused(); await vak.locator("[name=q]").fill("");
  await vak.locator("a", { hasText: "Garantie" }).first().click(); await vak.locator("[data-doe=weg]").click(); await expect(vak.locator("a", { hasText: "Garantie" })).toHaveCount(0); await page.locator("#melding button").click(); await expect(form.locator("[name=afzender]")).toHaveValue(/Fietsenmaker Vos/);

  await page.request.post("/__test/bijlagen"); await page.goto("/#mail"); await page.locator("#messages li", { hasText: "Stukken" }).click(); await page.locator("#reader").getByLabel("Meer voor lijstje.txt").click(); await page.locator("[data-naar=papieren]").click();
  await expect(form).toContainText("We konden er weinig in lezen."); await form.locator("[data-doe=hoortniet]").click(); await expect(page.locator("#melding")).toContainText("Het bestand blijft waar het is"); expect(fouten).toEqual([]);
});

test("instellingen, en breed op de computer in het Engels", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "taal", value: "en", url: baseURL! }]);
  await begin(page); await stuur(page, "POST", "/api/papieren", { bestand: await bestand(page, "policy.txt", "Harbour Insurance Ltd\nDate: 1 March 2026\nHome insurance policy\nPolicy number: HI-22\n") }); await page.goto("/#deel/papieren"); await page.reload();
  const vak = page.locator("[data-deel=papieren]"), dlg = page.locator("#papierenDlg"); await expect(vak.locator("[data-doe=nakijken]")).toContainText("Check one paper"); await beeld(page, "computer");
  // Ben je al ergens anders als het antwoord komt, dan word je niet teruggehaald.
  let los = () => {}; const wacht = new Promise<void>((r) => { los = r; }); await page.route("**/api/papieren/nakijken", async (r) => { await wacht; await r.continue(); });
  await vak.locator("[data-doe=nakijken]").click(); await page.goto("/#vandaag"); await expect(page.locator("#tab-vandaag")).toBeVisible(); const klaar = page.waitForResponse("**/api/papieren/nakijken"); los(); await (await klaar).finished(); await page.unroute("**/api/papieren/nakijken");
  await page.waitForTimeout(300); expect(new URL(page.url()).hash).toBe("#vandaag");
  await page.goto("/#deel/papieren"); await vak.locator("[data-doe=nakijken]").click(); await expect(vak.locator("#papierForm")).toBeVisible(); await beeld(page, "computer-nakijken"); await page.goto("/#deel/papieren"); await expect(vak.locator("#papierForm")).toHaveCount(0); await appInstellingen(page); await dlg.locator("[name=waar]").selectOption("taken"); await dlg.locator("[name=opbergen]").uncheck(); await expect(dlg.locator("[name=indeling]")).toBeHidden();
  await dlg.locator("[name=vooraf]").fill("60"); await beeld(page, "instellingen"); await dlg.locator("button.primary").click(); await expect(dlg).toBeHidden(); await appInstellingen(page); await expect(dlg.locator("[name=vooraf]")).toHaveValue("60"); await expect(dlg.locator("[name=opbergen]")).not.toBeChecked();
  await dlg.locator("[data-over]").click(); await expect(vak.locator("[data-doe=nakijken]")).toHaveCount(0); expect(fouten).toEqual([]);
});
