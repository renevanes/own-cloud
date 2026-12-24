import { test, expect } from "@playwright/test";
import { PROFIELEN, TREDEN, kenmerk, weeg, type Kandidaat, type Staat } from "../../src/cluster/afweging.js";
import { gevolgen, inHetKort } from "../../src/cluster/gevolgen.js";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", deviceScaleFactor: process.env.SCHERM ? 2 : 1 });

const plek = (provider: string, naam: string, stad: string, country: string, d: number, g: number, oordeel: string): Kandidaat[] => (["data", "witness"] as const).map((kind) => ({ kind, provider, naam, region: stad, stad, country, size: "s", bedrag: kind === "data" ? d : g, oordeel, cpus: 2, ram: 2, schijf: 25 }));
const aanbod = [...plek("scaleway", "Scaleway", "Amsterdam", "NL", 11.62, 11.62, "europees"), ...plek("scaleway", "Scaleway", "Parijs", "FR", 11.62, 11.62, "europees"), ...plek("scaleway", "Scaleway", "Warschau", "PL", 11.62, 11.62, "europees"), ...["Amsterdam", "Parijs"].flatMap((stad) => [{ cpus: 4, ram: 8, schijf: 25, bedrag: 38 }, { cpus: 2, ram: 4, schijf: 160, bedrag: 27 }].map((m): Kandidaat => ({ kind: "data", provider: "scaleway", naam: "Scaleway", region: stad, stad, country: "NL", size: "g", oordeel: "europees", ...m }))), ...plek("hetzner", "Hetzner Cloud", "Neurenberg", "DE", 6.4, 6.4, "kanttekening")];
const staat: Staat[] = [{ ...aanbod[0], nodeId: "n1", vast: false }];

test("profiel op de telefoon: kiezen na een voorbeeld, bijstellen en doorvoeren", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await request.post("/__test/reset");
  let v: any = null, werk: any = null; const gestuurd: any[] = [];
  const reken = (k: any) => { const x = weeg(k, aanbod, staat, 1.2); return x && { ...x, wat: kenmerk(x) }; };
  const regels = { snapshotEveryHours: 24, drillEveryDays: 7, retentionDays: 30, opslag: 0, kopieen: ["Scaleway", "UpCloud"] };
  const wat = (k: any) => gevolgen(k, reken(k)!.servers, { ...regels, opslag: k.opslag }, { servers: staat as never, regels });
  await page.route(/\/api\/cluster\/profiel(\/\w+)?$/, (r) => {
    const url = r.request().url(), body = r.request().method() === "GET" ? null : r.request().postDataJSON();
    if (url.endsWith("voorbeeld")) return r.fulfill({ json: { plan: reken(body), gevolgen: wat(body) } });
    if (url.endsWith("doen")) { gestuurd.push(body); werk = { fase: "bij", sinds: 1, begonnen: 1, vanzelf: false, fout: null, wacht: null }; return r.fulfill({ json: { ok: true } }); }
    if (body) { if (body.zelf && body.max === null) return r.fulfill({ status: 400, json: { error: "Vul eerst in wat je cloud hooguit mag kosten." } }); v = body; return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { enabled: true, voorkeur: v, treden: TREDEN, max: v?.max ?? null, plan: v && reken(v), gevolgen: v && wat(v), vooraf: null, werk, terug: false,
      verdeling: { at: 1, server: { bytes: 4.2e9, aantal: 312 }, opslag: [{ naam: "Scaleway Amsterdam", doel: "replica", bytes: { gewoon: 2.1e9, zuinig: 9.4e9, archief: 0 }, kosten: 0.1, zonder: 0.18 }, { naam: "Scaleway Parijs", doel: "backup", bytes: { gewoon: 1e9, zuinig: 0, archief: 10.5e9 }, kosten: 0.04, zonder: 0.18 }] }, adresVanzelf: false, sleutels: 2,
      profielen: PROFIELEN.map((p) => { const x = reken({ profiel: p.id, ...p.v, max: v?.max ?? null, zelf: false }); return { ...p, aanrader: !!p.aanrader, bedrag: x?.bedrag ?? null, gehaald: !!x?.gehaald, kort: x && inHetKort(x.servers) }; }) } });
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await page.goto("/#instellingen/profiel");
  const root = page.locator('.settings-sec[data-sec="profiel"]'), dlg = page.locator("dialog[open]");
  const shot = async (naam: string) => { if (process.env.SCHERM) await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); };
  const hoog = () => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight);
  await expect(root.locator("[data-profiel]")).toHaveCount(8); await expect(root).toContainText("Aanrader");
  expect(await hoog()).toBeLessThan(1.2); await shot("kiezen");

  await root.locator('[data-profiel="gewoon"]').click();
  await expect(dlg).toContainText("Hetzner Cloud, Neurenberg"); await expect(dlg).toContainText("Blijft"); await expect(dlg).toContainText("2 met al je gegevens"); await expect(dlg).toContainText("Nu: 1 server"); await expect(dlg).toContainText("Na drie maanden goedkoper bewaren"); await shot("voorbeeld");
  expect(v).toBeNull(); await dlg.locator("[data-kies]").click(); await expect(dlg).toHaveCount(0);
  expect(v.uitval).toBe(2); expect(v.opslag).toBe(2); expect(gestuurd).toEqual([]);
  await expect(root.locator("[data-doen]")).toBeVisible(); expect(await hoog()).toBeLessThan(1.3); await shot("advies");

  await root.locator("summary", { hasText: "Oude bestanden" }).click(); await expect(root).toContainText("312 grote bestanden"); await expect(root).toContainText("€ 0,22"); await expect(root.locator("[data-doen]")).toBeHidden(); await expect.poll(hoog).toBeLessThan(1.3); await shot("oude-bestanden");
  await root.locator("summary", { hasText: "Vanzelf doorvoeren" }).click();
  await root.locator("input[name=zelf]").check(); await root.locator("#profielZelf button").click(); await expect(root.locator("#profielZelf .error")).toContainText("hooguit"); await shot("vanzelf");
  await root.locator("input[name=max]").fill("45,50"); await root.locator("input[name=zelf]").uncheck(); await root.locator("#profielZelf button").click();
  await expect.poll(() => v.max).toBe(45.5);
  await root.locator("summary", { hasText: "Zelf bijstellen" }).click(); await shot("bijstellen");
  await root.locator("select[name=rust]").selectOption("2"); await root.locator("#profielTreden button").click();
  await expect(root).toContainText("door jou bijgesteld"); expect([v.rust, v.max]).toEqual([2, 45.5]);

  await root.locator("[data-doen]").click(); await expect(dlg).toContainText("betaal je even voor allebei"); await shot("doorvoeren");
  await dlg.locator("[data-ja]").click(); await expect(root).toContainText("De nieuwe servers worden gemaakt."); expect(gestuurd).toHaveLength(1); expect(gestuurd[0].wat).toContain("+data/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SCHERM) { werk = null; await page.setViewportSize({ width: 1100, height: 1100 }); await page.reload(); await expect(root.locator("[data-doen]")).toBeVisible(); await shot("computer"); }
  expect(errors).toEqual([]);
});
