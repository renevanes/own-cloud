/** De Wachtwoordkluis en de Authenticator (web/kluis/wachtwoord): binnenhalen, bewaren, wijzigen en terugzetten, en codes. */
import fs from "node:fs";
import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { kluisMaken, nepApp } from "../helpers/kluisscherm.js";
let auth: Record<string, string>;
test.beforeEach(async ({ request }) => {
  auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` }; await request.put("/api/gebruik", { headers: auth, data: { soort: "alleen" } });
});
const SLEUTEL = "JBSW Y3DP EHPK 3PXP", knop = (page: Page, name: string) => page.getByRole("button", { name, exact: true }), kop = (page: Page) => page.locator("main h1"), klembord = (page: Page) => page.evaluate(() => (window as any).__klembord);
const past = async (page: Page, wat: string) => expect(await page.evaluate(() => [document.documentElement.scrollHeight / innerHeight, document.documentElement.scrollWidth / innerWidth].map((x) => Math.round(x * 100) / 100)), wat).toEqual([1, 1]);
const kies = async (page: Page, naam: string, f: Parameters<Awaited<ReturnType<Page["waitForEvent"]>>["setFiles"]>[0]) => { const w = page.waitForEvent("filechooser"); await knop(page, naam).click(); await (await w).setFiles(f); };
const erbij = async (page: Page, naam: string, wachtwoord: string, site = "") => { await page.evaluate(() => { location.hash = "wachtwoorden/nieuw"; }); await page.locator("[name=naam]").fill(naam); await page.locator("[name=gebruiker]").fill("sanne"); await page.locator("[name=wachtwoord]").fill(wachtwoord); if (site) await page.locator("[name=sites]").fill(site); await knop(page, "Opslaan").click(); await expect(kop(page)).toHaveText(naam); };
/** Een QR-code als plaatje, zoals een website hem laat zien. */
const qr = (page: Page, tekst: string) => page.evaluate(async (t) => {
  const { create } = await import("/kluis/hulp/qrtekenaar.mjs" as string), { size, data } = create(t, { errorCorrectionLevel: "M" }).modules, c = document.createElement("canvas"), x = c.getContext("2d")!, s = 6; c.width = c.height = (size + 8) * s + 200; x.fillStyle = "#e8e8f4"; x.fillRect(0, 0, c.width, c.height); x.fillStyle = "#fff"; x.fillRect(100, 100, (size + 8) * s, (size + 8) * s); x.fillStyle = "#123";
  for (let i = 0; i < data.length; i++) if (data[i]) x.fillRect(100 + (i % size + 4) * s, 100 + (Math.floor(i / size) + 4) * s, s, s); return c.toDataURL("image/png").split(",")[1]!;
}, tekst).then((b) => ({ name: "qr.png", mimeType: "image/png", buffer: Buffer.from(b, "base64") }));

test("uit de back-up van René Tools die al in je cloud staat: alleen het wachtwoord is nodig, en nog een keer geeft niets dubbel", async ({ page, context, request }) => {
  await nepApp(context, auth); await page.setViewportSize({ width: 390, height: 780 });
  const data = fs.readFileSync("test/helpers/wachtwoorden/tools.rtb"), id = crypto.randomUUID(); await request.put(`/api/appbackups/items/${id}`, { headers: auth, data: { pad: "Telefoon/Versleuteld/backup-2026-12-20_0330.rtb", grootte: data.length, gewijzigd: Date.UTC(2026, 11, 20) } });
  expect((await request.put(`/api/appbackups/items/${id}/delen/0`, { headers: { ...auth, "content-type": "application/octet-stream", "x-sha256": crypto.createHash("sha256").update(data).digest("hex") }, data })).ok()).toBe(true);
  await kluisMaken(page, auth, "#wachtwoorden"); await expect(page.locator(".leeg")).toContainText("René Tools"); await past(page, "leeg"); await knop(page, "Binnenhalen").click(); await expect(page.locator("#tools")).toContainText("20 dec 2026"); await past(page, "binnenhalen"); await page.locator("#tools").click();
  await page.locator("[name=w]").fill("mis"); await knop(page, "Bekijken").click(); await expect(page.locator(".fout")).toContainText("past niet"); await page.locator("[name=w]").fill("geheime zin met é"); await knop(page, "Bekijken").click();
  await expect(kop(page)).toHaveText("Dit zit erin"); await expect(page.locator(".telling")).toContainText("Nieuw"); await past(page, "vooraf"); await page.locator("#ga").click(); await expect(kop(page)).toHaveText("Alles is binnen"); await knop(page, "Naar je logins").click();
  await expect(page.locator(".lijst li")).toHaveCount(2); await past(page, "lijst"); await page.getByRole("button", { name: "Voorbeeldwinkel" }).first().click(); await expect(page.locator(".feiten")).toContainText("winkel.test"); await expect(page.locator(".ww-code b")).toHaveText(/^\d{3} \d{3}$/); await past(page, "login");
  await page.getByRole("tab", { name: /Eerder/ }).click(); await expect(page.locator(".feiten")).toContainText("René Tools"); await past(page, "over");
  await page.evaluate(() => { location.hash = "wachtwoorden/binnenhalen"; }); await kies(page, "Bestand kiezen", "test/helpers/wachtwoorden/tools.rtb"); await page.locator("[name=w]").fill("geheime zin met é"); await knop(page, "Bekijken").click(); await expect(page.locator("#ga")).toHaveText("Alles staat er al");
  // De server ziet er niets van.
  const rauw = await (await request.get("/api/kluis/items", { headers: auth })).text(); expect(rauw).toContain('"kop"'); for (const w of ["Voorbeeldwinkel", "winkel.test", "otpauth", "login"]) expect(rauw).not.toContain(w);
});

test("een login maken, met een gemaakt wachtwoord; wijzigen, terugzetten en weggooien", async ({ page, context }) => {
  await nepApp(context, auth); await page.setViewportSize({ width: 390, height: 780 }); await kluisMaken(page, auth, "#wachtwoorden"); await knop(page, "Zelf toevoegen").click(); await past(page, "nieuw");
  await page.locator("[name=naam]").fill("Bibliotheek"); await page.locator("[name=gebruiker]").fill("sanne@voorbeeld.test"); await page.locator("[name=sites]").fill("bibliotheek.test"); await knop(page, "Wachtwoord maken").click(); await expect(page.locator("#w")).toHaveText(/^\S{20}$/); await past(page, "maker");
  await page.locator("[name=lengte]").fill("28"); await page.locator("[name=tekens]").selectOption("geen"); await expect(page.locator("#w")).toHaveText(/^[A-Za-z0-9]{28}$/); const eerste = (await page.locator("#w").textContent())!; await knop(page, "Gebruiken").click(); await expect(page.locator("#sterk")).toContainText("Heel sterk");
  for (const t of ["Notitie en map", "Codes"]) { await page.getByRole("tab", { name: t }).click(); await past(page, t); } await page.locator("[name=codes]").fill("aaa-111\nbbb-222"); await page.locator("[name=totp]").fill("dit is geen sleutel!"); await knop(page, "Opslaan").click(); await expect(page.locator("main form .fout")).toContainText("klopt niet"); await page.locator("[name=totp]").fill(SLEUTEL); await knop(page, "Opslaan").click();
  await expect(kop(page)).toHaveText("Bibliotheek"); await page.locator("[data-feit=wachtwoord]").click(); expect(await klembord(page)).toEqual([eerste, 45]); await page.locator("[data-site]").click(); expect(await page.evaluate(() => (window as any).__site)).toBe("https://bibliotheek.test/");
  await expect(page.locator("#ww")).not.toContainText(eerste); await knop(page, "Wachtwoord laten zien").click(); await expect(page.locator("#ww")).toHaveText(eerste);
  await page.getByRole("tab", { name: "Herstelcodes 2" }).click(); await knop(page, "Gebruikt").first().click(); await expect(page.getByRole("tab", { name: "Herstelcodes 1" })).toBeVisible();
  // Weg zonder opslaan: eerst vragen. Daarna echt wijzigen, en terug naar hoe het was.
  await knop(page, "Bewerken").click(); await page.locator("[name=wachtwoord]").fill("welkom01"); await expect(page.locator("#sterk")).toContainText("Heel zwak"); await knop(page, "Terug").click(); await expect(page.locator("dialog[open]")).toContainText("Nog niet opgeslagen"); await knop(page, "Verder gaan").click(); await knop(page, "Opslaan").click();
  await expect(page.locator(".ww-zwak")).toHaveText("Heel zwak"); await page.getByRole("tab", { name: /^Eerder/ }).click(); await page.locator("[data-versie]").first().click(); await past(page, "versie"); await knop(page, "Terugzetten").click(); await page.locator("[data-feit=wachtwoord]").click(); expect((await klembord(page))[0]).toBe(eerste);
  await knop(page, "Meer").click(); await page.locator("[data-doe=weg]").click(); await expect(page.locator(".leeg")).toBeVisible(); await page.evaluate(() => { location.hash = "prullenbak"; }); await expect(page.locator(".lijst")).toContainText("Bibliotheek");
});

test("gaat de kluis op slot terwijl je een wachtwoord wijzigt, dan is het nieuwe niet weg", async ({ page, context }) => {
  await nepApp(context, auth); await kluisMaken(page, auth, "#wachtwoorden"); await erbij(page, "Sportclub", "oud-Wachtwoord-1");
  await knop(page, "Bewerken").click(); await page.locator("[name=wachtwoord]").fill("nieuw-Wachtwoord-2"); const klaar = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/api/kluis/items/"));
  await page.evaluate(() => { const nu = Date.now(); Date.now = () => nu + 6 * 60_000; }); await expect(page.locator("main h1")).toHaveText("Je kluis is op slot", { timeout: 15_000 }); expect(await page.content()).not.toContain("nieuw-Wachtwoord-2"); await klaar;
  await page.locator("[name=w]").fill("paarse-olifant-fietst-42"); await knop(page, "Openen").click(); await expect(kop(page)).toHaveText("Sportclub"); await page.locator("[data-feit=wachtwoord]").click(); expect((await klembord(page))[0]).toBe("nieuw-Wachtwoord-2"); await expect(page.getByRole("tab", { name: "Eerder 1" })).toBeVisible();
});

test("zoeken, mappen, meer tegelijk en nakijken; en het blijft kort met lange namen", async ({ page, context }) => {
  await nepApp(context, auth); await page.setViewportSize({ width: 360, height: 740 }); await kluisMaken(page, auth, "#wachtwoorden/binnenhalen");
  const csv = ["name,url,username,password,folder", ...Array.from({ length: 30 }, (_, n) => `${n ? `Site met een heel erg lange naam die nergens op past ${n}` : "Café De Boogerd"},https://site${n}.test,een.heel.lang.mailadres.${n}@voorbeeld.test,${n < 2 ? "welkom01" : `Sterk-${n}-qXv9!kLmzP`},${n % 2 ? "Werk/Een map met een lange naam" : "Thuis"}`)].join("\n");
  await kies(page, "Bestand kiezen", { name: "wachtwoorden.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }); await page.locator("#ga").click(); await knop(page, "Naar je logins").click(); await expect(page.locator(".bladen")).toBeVisible(); await past(page, "volle lijst");
  await page.locator("#wzoek").fill("cafe boogerd"); await expect(page.locator(".lijst li")).toHaveCount(1); await page.locator("#wzoek").fill("");
  await page.locator("#map").click(); await page.locator('[data-m="Werk"]').click(); await expect(page.locator("#map")).toHaveAttribute("aria-pressed", "true"); await past(page, "in een map");
  await knop(page, "Meer").click(); await page.locator("[data-doe=kiezen]").click(); await past(page, "kiezen"); await page.locator("#alle").click(); await expect(page.locator("#hoeveel")).toHaveText("15 gekozen"); await page.locator("#kmap").click(); await page.locator("dialog [name=m]").fill("Privé"); await knop(page, "Verplaatsen").click(); await expect(page.locator(".ww-zeg")).toHaveText("15 logins verplaatst");
  await page.locator("#map").click(); await expect(page.locator("dialog[open]")).toContainText("Privé"); await expect(page.locator('[data-m="Werk"]')).toHaveCount(0); await page.locator('[data-m="Privé"]').click(); await expect(page.locator("#map")).toContainText("Privé");
  await knop(page, "Meer").click(); await page.locator("[data-doe=kiezen]").click(); await page.locator("#alle").click(); await page.locator("#kweg").click(); await page.locator("#ja").click(); await expect(page.locator(".ww-zeg")).toHaveText("15 logins weggegooid");
  await page.locator("#nakijken").click(); await expect(kop(page)).toHaveText("Nakijken"); await expect(page.locator(".lijst")).toContainText("Café De Boogerd"); await past(page, "nakijken");
  for (const t of ["Veilig", "Codes", "Lijst"]) { await page.evaluate(() => { location.hash = "wachtwoorden/keuzes"; }); await page.getByRole("tab", { name: t }).click(); await past(page, t); }
  await page.locator("[data-keus=knop]").selectOption("gebruiker"); await expect(page.locator(".ww-zeg")).toHaveText("Opgeslagen"); await knop(page, "Terug").click(); await page.locator("[data-snel]").first().click(); expect((await klembord(page))[0]).toContain("@voorbeeld.test");
  await page.evaluate(() => { location.hash = "wachtwoorden/bewaren"; }); await past(page, "bewaren"); await page.locator("#csv").click(); await expect(page.locator(".ww-zeg")).toContainText("niet versleuteld"); expect(await page.evaluate(() => Object.keys((window as any).__bewaard)[0])).toMatch(/^wachtwoorden-.*\.csv$/);
});

test("kent je cloud veel tegelijk nog niet, of is er geen verbinding, dan komt alles er toch in", async ({ page, context }) => {
  await context.route("**/api/kluis/items", (r) => (r.request().method() === "PUT" ? r.fulfill({ status: 404, json: { error: "Niet gevonden" } }) : r.fallback())); await nepApp(context, auth); await kluisMaken(page, auth, "#wachtwoorden/binnenhalen");
  const csv = (van: string) => Buffer.from(["name,username,password", ...Array.from({ length: 5 }, (_, n) => `${van} ${n},sanne,Sterk-${van}-${n}-qXv9`)].join("\n"));
  await kies(page, "Bestand kiezen", { name: "a.csv", mimeType: "text/csv", buffer: csv("Een") }); await page.locator("#ga").click(); await expect(kop(page)).toHaveText("Alles is binnen"); await context.unroute("**/api/kluis/items"); await knop(page, "Naar je logins").click();
  await page.evaluate(() => { localStorage.setItem("test-geen-net", "1"); location.hash = "wachtwoorden/binnenhalen"; }); await kies(page, "Bestand kiezen", { name: "b.csv", mimeType: "text/csv", buffer: csv("Twee") }); await page.locator("#ga").click(); await expect(kop(page)).toHaveText("Alles is binnen", { timeout: 40_000 });
  await page.evaluate(() => { localStorage.removeItem("test-geen-net"); dispatchEvent(new Event("online")); }); await expect.poll(async () => (await (await page.request.get("/api/kluis/items", { headers: auth })).json()).items.length, { timeout: 30_000 }).toBe(10);
});

test("Authenticator: een code uit een foto komt bij de goede login, en gaat weer door naar een ander toestel", async ({ page, context }) => {
  await nepApp(context, auth); await page.setViewportSize({ width: 390, height: 780 }); await kluisMaken(page, auth, "#wachtwoorden"); await erbij(page, "Winkel", "Sterk-qXv9!kLmzP", "winkel.test"); await page.evaluate(() => { location.hash = "authenticator"; });
  await expect(page.locator(".leeg")).toContainText("codes"); await past(page, "leeg"); await knop(page, "Toevoegen").click(); await past(page, "toevoegen"); await kies(page, "Foto kiezen", await qr(page, "https://winkel.test")); await expect(page.locator(".fout")).toContainText("geen QR-code voor inlogcodes");
  await kies(page, "Foto kiezen", await qr(page, `otpauth://totp/Winkel:sanne?secret=${SLEUTEL.replaceAll(" ", "")}&issuer=Winkel`)); await expect(kop(page)).toHaveText("Waar hoort deze code bij?"); await expect(page.locator("[data-plan] option:checked")).toHaveText("Bij Winkel, sanne"); await past(page, "waarbij"); await knop(page, "Opslaan").click();
  await expect(page.locator(".ww-coderij")).toHaveCount(1); await expect(page.locator(".ww-code b")).toHaveText(/^\d{3} \d{3}$/); await past(page, "codes"); const code = (await page.locator(".ww-code b").textContent())!.replace(" ", ""); await page.locator(".ww-coderij").click(); expect((await klembord(page))[0]).toMatch(/^\d{6}$/); expect(code).toMatch(/^\d{6}$/);
  // Dezelfde code nog eens: die staat er al. En met de hand een tweede.
  await knop(page, "Toevoegen").click(); await kies(page, "Foto kiezen", await qr(page, `otpauth://totp/Winkel:sanne?secret=${SLEUTEL.replaceAll(" ", "")}&issuer=Winkel`)); await expect(kop(page)).toHaveText("Deze code heb je al"); await page.evaluate(() => { location.hash = "authenticator"; });
  await knop(page, "Toevoegen").click(); await page.locator("[name=totp]").fill("GEZDGNBVGY3TQOJQ"); await page.locator("[name=naam]").fill("Gemeente"); await knop(page, "Verder").click(); await expect(page.locator("[data-plan]")).toHaveValue("nieuw"); await knop(page, "Opslaan").click(); await expect(page.locator(".ww-coderij")).toHaveCount(2);
  // De QR-code die we tonen leest weer als dezelfde sleutel.
  await page.evaluate(() => { location.hash = "wachtwoorden"; }); await page.locator("[data-login]", { hasText: "Winkel" }).click(); await knop(page, "Meer").click(); await page.locator("[data-doe=qr]").click(); await expect(page.locator(".ww-qr")).toBeVisible(); await past(page, "qr");
  const gelezen = await page.evaluate(async () => { const svg = document.querySelector(".ww-qr")!.outerHTML.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"'), i = new Image(); i.src = `data:image/svg+xml,${encodeURIComponent(svg)}`; await i.decode(); const c = document.createElement("canvas"); c.width = c.height = 400; const x = c.getContext("2d")!; x.drawImage(i, 0, 0); const { default: lees } = await import("/kluis/hulp/qrlezer.mjs" as string); return lees(x.getImageData(0, 0, 400, 400).data, 400, 400).data as string; });
  expect(gelezen).toContain("otpauth://totp/Winkel:sanne?secret=JBSWY3DPEHPK3PXP");
});

test("in een gewone browser: openen via Meer, plakken, kopiëren en een versleuteld KeePass-bestand", async ({ page, context }) => {
  await context.setExtraHTTPHeaders(auth); await context.grantPermissions(["clipboard-read", "clipboard-write"]); await kluisMaken(page, auth, "#wachtwoorden/binnenhalen"); await kies(page, "Bestand kiezen", "test/helpers/wachtwoorden/keepass4.kdbx"); await page.locator("[name=w]").fill("proef één");
  await kies(page, "Sleutelbestand erbij, als je dat gebruikt", "test/helpers/wachtwoorden/keepass.key"); await expect(page.locator("#sleutel")).toContainText("keepass.key"); await knop(page, "Bekijken").click(); await expect(kop(page)).toHaveText("Dit zit erin", { timeout: 30_000 }); await page.locator("#ga").click(); await expect(kop(page)).toHaveText("Alles is binnen"); await knop(page, "Naar je logins").click();
  await page.locator('[data-snel="wachtwoord"]').first().click(); await expect(page.locator(".ww-zeg")).toContainText("Na 45 seconden"); expect((await page.evaluate(() => navigator.clipboard.readText())).length).toBeGreaterThan(0);
  // Een schermafbeelding plakken
  const { buffer } = await qr(page, "otpauth://totp/Sportclub:sanne?secret=GEZDGNBVGY3TQOJQ&issuer=Sportclub"); await page.evaluate(() => { location.hash = "authenticator/nieuw"; }); await page.locator("[name=totp]").waitFor();
  await page.evaluate((b) => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], "x.png", { type: "image/png" })); document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, buffer.toString("base64"));
  await expect(kop(page)).toHaveText("Waar hoort deze code bij?"); await knop(page, "Opslaan").click(); await expect(page.locator(".lijst")).toContainText("Sportclub");
  // Als app bij Meer; op slot staat er niets meer in beeld
  await page.goto("/#meer/authenticator"); await expect(page.getByText("Leest de QR-code van een website")).toBeVisible(); await page.goto("/kluis/#authenticator"); await expect(page.locator("[name=w]")).toBeVisible(); await page.locator("[name=w]").fill("paarse-olifant-fietst-42"); await knop(page, "Openen").click(); await expect(kop(page)).toHaveText("Authenticator"); await expect(page.locator(".ww-code b").first()).toHaveText(/^\d{3,4} \d{3,4}$/);
});
