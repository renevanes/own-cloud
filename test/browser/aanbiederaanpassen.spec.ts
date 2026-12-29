import { test, expect } from "@playwright/test";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

/** De server rekent mee in test/aanbiedereigen.test.ts; hier gaat het om de vensters op de telefoon. */
test("aanbieder aanpassen, zelf toevoegen en opslag koppelen op de telefoon", async ({ page, request }) => {
  const errors: string[] = [], gestuurd: [string, string, any][] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  let nieuw = false, eigenPrijs: number | null = null, parijs = true, maken: Record<string, unknown> | null = null;
  const ZELF = { id: "zelf-mijnwolk", naam: "Mijn Wolk", url: "", servers: [], kanServers: true, zelf: { id: "zelf-mijnwolk", naam: "Mijn Wolk", land: "BE", url: "", inloggen: "wachtwoord", opslag: true }, aangepast: false, opslagPlekken: [], opslagHulp: "", opslagPrijs: null, opslagen: [], opslag: true, adres: false, rollen: [], sleutel: false, beheerd: false, keuze: "alles",
    velden: [{ key: "authUrl", label: "Adres om in te loggen", geheim: false, optioneel: false, voorbeeld: "https://identity.aanbieder.eu/v3" }, { key: "password", label: "Wachtwoord van die gebruiker", geheim: true, optioneel: false }] };
  await page.route(/\/api\/(cluster|security)\/clouds/, async (r) => {
    const u = new URL(r.request().url()), m = r.request().method(), rest = u.pathname.replace(/^.*\/clouds\/?/, ""), body = r.request().postDataJSON();
    if (m !== "GET" && !rest.endsWith("controle")) gestuurd.push([m, `${rest}${u.search}`, body]);
    if (!rest && m === "GET") {
      const j = await (await r.fetch()).json(), c = j.clouds.find((x: { id: string }) => x.id === "scaleway");
      Object.assign(c, { sleutel: true, rollen: [{ soort: "hoofd", plek: "Amsterdam" }], opslagPrijs: 0.016, opslagPlekken: [...c.opslagPlekken, { id: "zonder", naam: "Zonder goedkope soort", land: "PL", adres: "https://s3.zonder.test", zuinig: false }], opslagen: [{ naam: "scaleway-fr-par-backup", plek: "Parijs", uitApp: true, bij: true }, { naam: "kopie", plek: "Milaan", bij: true }] });
      c.opslagMaken = { velden: [{ key: "accessKey", label: "Toegangssleutel", help: "Bij Scaleway heet dit Access key.", geheim: false }, { key: "secretKey", label: "Geheime sleutel", help: "Bij Scaleway heet dit Secret key.", geheim: true }], zonder: false, traag: false, plekken: c.opslagPlekken };
      Object.assign(j.clouds.find((x: { id: string }) => x.id === "infomaniak"), { sleutel: true, opslagVanzelf: true });
      if (nieuw) j.clouds.push(ZELF);
      return r.fulfill({ json: { ...j, enabled: true, wijzigen: true, gb: 12, maken, eigen: nieuw ? [{ id: ZELF.id, naam: ZELF.naam, land: "BE" }] : [] } });
    }
    if (!rest) { nieuw = true; return r.fulfill({ json: { id: ZELF.id } }); }
    if (rest.endsWith("/controle")) return r.fulfill({ json: { at: 1, controles: [] } });
    if (rest.endsWith("/vind")) return r.fulfill({ json: { plekken: ["pl-waw-4"] } });
    if (rest.endsWith("/types")) return r.fulfill({ json: { types: Array.from({ length: 9 }, (_, i) => ({ size: `DEV1-${i}`, label: `${i + 1} vCPU, ${2 * i + 2} GB`, prijs: 10 + i, eigenPrijs: i ? null : eigenPrijs, aan: i !== 2, eigen: false })) } });
    if (rest.endsWith("/aanpassen")) return r.fulfill({ json: { gewijzigd: !parijs || eigenPrijs !== null, servers: { vind: true, plekken: [{ id: "nl-ams-1", naam: "Amsterdam 1", stad: "Amsterdam", land: "NL", aan: true, eigen: false, gebruikt: true }, { id: "fr-par-1", naam: "Parijs 1", stad: "Parijs", land: "FR", aan: parijs, eigen: false, gebruikt: false }] },
      opslag: { prijs: 0.016, stap: null, eigenPrijs: null, plekken: [{ id: "nl-ams", naam: "Amsterdam", land: "NL", adres: "https://s3.nl-ams.scw.cloud", aan: true, eigen: false, vast: true, gebruikt: true }] } } });
    if (rest.endsWith("/plek") && body?.id === "fr-par-1") parijs = body.aan;
    if (rest.endsWith("/type") && body?.size === "DEV1-0") eigenPrijs = body.prijs;
    return r.fulfill({ json: { ok: true, beschermd: true } });
  });
  await page.route("**/api/security/opslag-maken", (r) => { gestuurd.push([r.request().method(), "opslag-maken", null]); maken = null; return r.fulfill({ json: { ok: true } }); });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/clouds");
  const root = page.locator('.settings-sec[data-sec="clouds"]'), dlg = page.locator("dialog[open]").last(), err = dlg.locator(".error");
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  const past = async () => expect(await page.evaluate(() => { const d = [...document.querySelectorAll("dialog[open]")].at(-1)!; return d.scrollWidth - d.clientWidth; })).toBeLessThanOrEqual(0);
  await expect(root.locator("[data-toevoegen]")).toBeVisible(); await shot("aanbieders");

  // Aanpassen: een locatie uit, en een eigen prijs voor een type.
  await root.locator('[data-cloud="scaleway"]').click(); await expect(dlg).toContainText("Back-up in Parijs"); await expect(dlg).toContainText("Buiten de app gekoppeld"); await expect(dlg.locator("[data-los]")).toHaveCount(2); await shot("scaleway");
  await dlg.locator("[data-aanpassen]").click(); await expect(dlg.locator("summary")).toHaveCount(3); await expect(dlg.locator("[data-standaard]")).toBeHidden(); await shot("aanpassen");
  await dlg.locator("summary", { hasText: "Locaties" }).click(); await expect(dlg).toContainText("Je cloud gebruikt dit"); await past(); await shot("locaties");
  await dlg.locator('input[data-plek="fr-par-1"]').click(); await expect(dlg.locator("summary", { hasText: "Locaties" })).toContainText("1 van 2");
  expect(gestuurd.at(-1)).toEqual(["PUT", "scaleway/plek", { soort: "servers", id: "fr-par-1", aan: false }]); await expect(dlg.locator("[data-standaard]")).toBeVisible();
  await dlg.locator("summary", { hasText: "Servertypes" }).click(); await expect(dlg.locator("[data-type]")).toHaveCount(6); await expect(dlg).toContainText("1 van 2"); await past(); await shot("types");
  await dlg.locator('[data-type="DEV1-0"]').click(); await dlg.locator("[name=prijs]").fill("veel"); await dlg.locator("button.primary").click(); await expect(err).toContainText("12,50");
  await dlg.locator("[name=prijs]").fill("7,25"); await shot("type"); await dlg.locator("button.primary").click();
  await expect(dlg.locator('[data-type="DEV1-0"]')).toContainText("7,25"); expect(gestuurd.at(-1)).toEqual(["PUT", "scaleway/type", { size: "DEV1-0", aan: true, prijs: 7.25 }]);
  await dlg.locator("summary", { hasText: "Locaties" }).click(); await dlg.locator('[data-bij="servers"]').click(); await dlg.locator("[data-neem]").click();
  await expect(dlg.locator("[name=id]")).toHaveValue("pl-waw-4"); await dlg.locator("[name=stad]").fill("Warschau"); await dlg.locator("[name=land]").selectOption("PL"); await past(); await shot("locatie"); await dlg.locator("button.primary").click();
  await expect(page.locator("dialog[open]")).toHaveCount(1); expect(gestuurd.at(-1)).toEqual(["PUT", "scaleway/plek", { soort: "servers", id: "pl-waw-4", stad: "Warschau", land: "PL" }]);
  await dlg.locator("summary", { hasText: "Opslag" }).click(); await past(); await shot("opslag"); await dlg.locator("[data-dicht]").click();

  // Je cloud maakt de opslag zelf: eerst wat het kost, dan één keer een sterke sleutel. Hoe het loopt staat bovenaan het scherm.
  const SLEUTEL = { accessKey: "SCWSTERK", secretKey: "sterk-geheim" }, vul = async () => { for (const [k, v] of Object.entries(SLEUTEL)) await dlg.locator(`[name="v-${k}"]`).fill(v); await dlg.locator("[name=wachtwoord]").fill("browser-test-password"); await dlg.locator("button.primary").click(); };
  await root.locator('[data-cloud="scaleway"]').click(); await dlg.locator("[data-opslag]").click();
  await expect(dlg.locator("h3")).toHaveText("Opslag maken bij Scaleway"); await expect(dlg).toContainText("ongeveer € 0,19 per maand"); await expect(dlg).toContainText("Haal de sterke bij Scaleway weg"); await expect(dlg.locator("[name=toegang]")).toHaveCount(0); await past(); await shot("maken");
  await dlg.locator("summary", { hasText: "Zo maak je de sterke sleutel" }).click(); await expect(dlg).toContainText("1 hour"); await past(); await shot("maken-sleutel");
  await dlg.getByText("Werkopslag voor je archief").click(); await dlg.locator("[name=plek]").selectOption("nl-ams"); maken = { aanbieder: "scaleway", plek: "nl-ams", doel: "werk", sinds: 1 }; await vul();
  await expect(page.locator("dialog[open]")).toHaveCount(0); expect(gestuurd.at(-1)).toEqual(["POST", "scaleway/opslag/maken", { plek: "nl-ams", doel: "werk", velden: SLEUTEL, password: "browser-test-password", code: "" }]);
  await expect(root.locator(".note[role=status]")).toContainText("Je cloud maakt opslag bij Scaleway in Amsterdam"); await shot("bezig");
  maken = { ...maken, fout: "Deze sleutel mag bij Scaleway geen project maken." }; await page.reload(); await expect(root.locator("[role=alert]")).toContainText("mag bij Scaleway geen project maken"); await shot("mislukt"); expect(await root.locator("[data-vergeet]").evaluate((b) => b.getBoundingClientRect().right <= innerWidth), "Verbergen staat in beeld").toBe(true);
  await root.locator("[data-nogeens]").click(); await expect(dlg.locator("[name=doel][value=werk]")).toBeChecked(); await dlg.locator("[data-dicht]").click();
  await root.locator("[data-vergeet]").click(); await expect(root.locator("[data-vergeet]")).toHaveCount(0); expect(gestuurd.at(-1)).toEqual(["DELETE", "opslag-maken", null]);

  // Of een bucket koppelen die je zelf al hebt.
  await root.locator('[data-cloud="scaleway"]').click(); await dlg.locator("[data-opslag]").click(); await dlg.locator("[data-anders]").click(); await expect(dlg.locator("h3")).toHaveText("Opslag koppelen bij Scaleway");
  await expect(dlg).toContainText("ongeveer € 0,19 per maand"); await expect(dlg.locator("[data-adres]")).toBeHidden(); await past(); await shot("koppelen");
  await dlg.locator("[name=plek]").selectOption("pl-waw"); await dlg.locator("[name=toegang]").fill("SCW1"); await dlg.locator("[name=geheim]").fill("geheim"); await dlg.locator("[name=wachtwoord]").fill("browser-test-password"); await dlg.locator("button.primary").click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  expect(gestuurd.at(-1)).toEqual(["PUT", "scaleway/opslag", { plek: "pl-waw", adres: "https://s3.pl-waw.scw.cloud", toegang: "SCW1", geheim: "geheim", bucket: "", password: "browser-test-password", code: "" }]);

  // Als werkopslag voor het archief: alleen locaties met een goedkopere soort.
  await root.locator('[data-cloud="scaleway"]').click(); await dlg.locator("[data-opslag]").click(); await dlg.locator("[data-anders]").click(); await expect(dlg.locator("[name=plek] option[value=zonder]")).toHaveCount(1);
  await dlg.getByText("Werkopslag voor je archief").click(); await expect(dlg.locator("[name=plek] option[value=zonder]")).toHaveCount(0); await dlg.locator("[name=plek]").selectOption("nl-ams"); await past(); await shot("werkopslag");
  await dlg.locator("[name=toegang]").fill("SCW1"); await dlg.locator("[name=geheim]").fill("geheim"); await dlg.locator("[name=wachtwoord]").fill("browser-test-password"); await dlg.locator("button.primary").click();
  await expect(page.locator("dialog[open]")).toHaveCount(0); expect(gestuurd.at(-1)![2]).toMatchObject({ plek: "nl-ams", doel: "werk" }); await expect(page.locator("#melding")).toContainText("vanzelf goedkoper");

  // Een aanbieder waar je cloud de sleutels zelf maakt: alleen je wachtwoord.
  await root.locator("summary", { hasText: "Klaar om te gebruiken" }).click(); await root.locator('[data-cloud="infomaniak"]').click(); await dlg.locator("[data-opslag]").click();
  await expect(dlg).toContainText("maakt je cloud zelf"); await expect(dlg.locator("[name=toegang]")).toHaveCount(0); await past(); await shot("vanzelf");
  await dlg.locator("[name=wachtwoord]").fill("browser-test-password"); await dlg.locator("button.primary").click(); await expect(page.locator("dialog[open]")).toHaveCount(0);
  expect(gestuurd.at(-1)![2]).toEqual({ plek: "dc3-a", adres: "https://s3.pub1.infomaniak.cloud", bucket: "", password: "browser-test-password", code: "" });

  // Zelf toevoegen: daarna staat het venster met de volgende stap open.
  await root.locator("[data-toevoegen]").click(); await dlg.locator("[name=naam]").fill("Mijn Wolk"); await dlg.locator("[name=land]").selectOption("BE"); await past(); await shot("toevoegen"); await dlg.locator("button.primary").click();
  await expect.poll(() => gestuurd.at(-1)).toEqual(["POST", "", { naam: "Mijn Wolk", land: "BE", url: "", inloggen: "wachtwoord", opslag: true }]);
  await expect(dlg).toContainText("OS_AUTH_URL"); await expect(dlg.locator("[data-soev]")).toContainText("let op"); await shot("eigen");
  await dlg.locator("[data-soev]").click(); await expect(dlg).toContainText("Je voegde deze aanbieder zelf toe"); await dlg.locator("[data-dicht]").click();
  expect(errors).toEqual([]);
});
