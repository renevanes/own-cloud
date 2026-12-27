import { test, expect } from "@playwright/test";
import { UITGESLOTEN } from "../../src/cluster/aanbiederkeuze.js";
import { PROFIELEN, TREDEN, kenmerk, weeg, type Kandidaat, type Staat } from "../../src/cluster/afweging.js";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

const A = [["scaleway", "Scaleway", true, true, true, 1, 2], ["upcloud", "UpCloud", true, true, true, 1, 1], ["hetzner", "Hetzner Cloud", true, true, true, 1, 0], ["exoscale", "Exoscale", true, true, false, 0, 0], ["ovh", "OVHcloud", true, true, false, 0, 0], ["aws", "Amazon Web Services", true, true, false, 0, 0], ["azure", "Microsoft Azure", true, false, false, 0, 0], ["google", "Google Cloud", true, true, false, 0, 0]] as const;

test("aanbieders kiezen op de telefoon: eerst zien wat het betekent, dan pas bewaren", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  let keuze: Record<string, string> = {}, v: any = null; const gewoon = PROFIELEN.find((p) => p.id === "gewoon")!;
  const plan = (k: Record<string, string>) => {
    const mag = (id: string) => (["niet", "opslag"].includes(k[id]) ? UITGESLOTEN : "europees"), plek = (kind: "data" | "witness", provider: string, naam: string, stad: string, bedrag: number): Kandidaat => ({ kind, provider, naam, region: stad, stad, country: "NL", size: "s", bedrag, oordeel: mag(provider), cpus: 2, ram: 2, schijf: 25 });
    const nu: Staat[] = [["n1", plek("data", "scaleway", "Scaleway", "Amsterdam", 11)], ["n2", plek("data", "upcloud", "UpCloud", "Frankfurt", 12)], ["n3", plek("witness", "hetzner", "Hetzner Cloud", "Helsinki", 5)]].map(([nodeId, p]: any) => ({ ...p, nodeId, vast: false }));
    const p = weeg({ profiel: "gewoon", ...gewoon.v, max: null, zelf: false }, ["Amsterdam", "Parijs", "Warschau"].flatMap((s) => [plek("data", "scaleway", "Scaleway", s, 11), plek("witness", "scaleway", "Scaleway", s, 11)]), nu, 3); return p && { ...p, wat: kenmerk(p) };
  };
  await page.route(/\/api\/cluster\/profiel(\/\w+)?$/, (r) => {
    const url = r.request().url(), body = r.request().method() === "GET" ? null : r.request().postDataJSON();
    if (url.endsWith("voorbeeld")) return r.fulfill({ json: { plan: plan(body.aanbieders ?? keuze), kort: [], gevolgen: null } });
    if (url.endsWith("aanbieders")) { keuze = body.aanbieders; return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { enabled: true, voorkeur: v, treden: TREDEN, max: null, plan: v && plan(keuze), gevolgen: null, vooraf: null, werk: null, terug: false, losgekoppeld: [], verdeling: null, adresVanzelf: true, sleutels: 3,
      aanbieders: A.map(([id, naam, kanServers, kanOpslag, sleutel, servers, opslag]) => ({ id, naam, keuze: keuze[id] ?? "alles", kanServers, kanOpslag, sleutel, servers, opslag })), profielen: PROFIELEN.map((p) => ({ ...p, aanrader: !!p.aanrader, bedrag: 20, gehaald: true, kort: null })) } });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/profiel");
  const root = page.locator('.settings-sec[data-sec="profiel"]'), dlg = page.locator("dialog[open]"), kop = root.locator("summary", { hasText: "Aanbieders" });
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SCHERM}/pa-${naam}.png` }); };
  const breed = () => dlg.evaluate((d) => d.scrollWidth - d.clientWidth);

  // Ook zonder profiel te kiezen; dan is er nog geen advies.
  await kop.click(); await expect(kop).toContainText("Alles mag"); await expect(root).toContainText("1 server, 2 opslagplekken"); await expect(root.locator("[data-aanbieders]")).toBeVisible();
  await root.locator("[data-aanbieders]").click(); await expect(dlg.locator("select")).toHaveCount(8); await expect(dlg.locator("select[name=azure] option")).toHaveCount(2); await dlg.locator("select[name=upcloud]").selectOption("niet");
  await expect(dlg).toContainText("Bij UpCloud staat nog iets"); await expect(dlg).not.toContainText("Advies:"); await dlg.locator("[data-dicht]").click(); await expect(dlg).toHaveCount(0); expect(keuze).toEqual({});

  v = { profiel: "gewoon", ...gewoon.v, max: null, zelf: false }; await page.reload(); await expect(root.locator("[data-bijstellen]")).toBeVisible(); await kop.click(); await shot("scherm");
  await root.locator("[data-aanbieders]").click(); await expect(dlg).toContainText("Advies: ongeveer € 31,00 per maand"); await expect(dlg).not.toContainText("staat nog iets"); await shot("venster"); expect(await breed()).toBeLessThan(2);
  await dlg.locator("select[name=upcloud]").selectOption("niet"); await dlg.locator("select[name=aws]").selectOption("niet"); await dlg.locator("select[name=exoscale]").selectOption("opslag");
  await expect(dlg).toContainText("Bij UpCloud staat nog iets"); await dlg.locator("summary").click(); await expect(dlg.locator("details")).toContainText("niet bij je keuze past"); await expect(dlg.locator("details")).toContainText("minder verspreid"); await expect(dlg.locator("details .slecht")).toHaveCount(1); await dlg.locator("details").scrollIntoViewIfNeeded(); await shot("uitgesloten"); expect(await breed()).toBeLessThan(2); expect(keuze).toEqual({});
  await dlg.locator("select[name=scaleway]").selectOption("opslag"); await expect(dlg).toContainText("past er geen enkele server"); await dlg.locator("select[name=scaleway]").selectOption("alles"); await expect(dlg).toContainText("Advies:");
  await dlg.locator(".primary").click(); await expect(dlg).toHaveCount(0); expect([keuze.upcloud, keuze.aws, keuze.exoscale, keuze.scaleway]).toEqual(["niet", "niet", "opslag", "alles"]);
  await expect(root.locator("[data-doen]")).toBeVisible(); await kop.click(); await expect(kop).toContainText("Door jou gekozen"); await expect(root).toContainText("Niet gebruiken"); await expect(root).toContainText("Alleen voor opslag"); await shot("gekozen");
  await root.locator("[data-aanbieders]").click(); await dlg.locator("a[href]").click(); await expect(dlg).toHaveCount(0); await expect(page).toHaveURL(/#instellingen\/clouds$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); expect(errors).toEqual([]);
});
