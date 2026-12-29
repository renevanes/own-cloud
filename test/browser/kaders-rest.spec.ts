import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { meet, meetVenster, volgLaden } from "../helpers/kaders.js";
import { kluisMaken } from "../helpers/kluisscherm.js";
import { kluisplek } from "../helpers/kluisplek.js";
// Dezelfde meting als kaders.spec.ts, voor wat buiten de webapp zelf staat: de Kluis, Beheer en Mijn dienst.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });
const LANG = "Burgemeester van der Heijden-Oosterhuis en kinderen", TALEN = [["nl", "nl-NL"], ["en", "en-GB"]] as const;

/** Meet elk adres uit `rij`, alles waar die schermen naar verwijzen, en per scherm de vensters achter de knoppen uit `vensters`. */
async function loop(page: Page, rij: string[], { voor = "", sla = /^$/, vensters = {} as Record<string, string[]> } = {}) {
  const fout: string[] = [], gehad = new Set(rij);
  for (let h; (h = rij.shift()) !== undefined; ) {
    await page.evaluate((x) => { location.hash = x; }, voor + h);
    for (const x of await page.evaluate(meet) as string[]) fout.push(`#${voor}${h}: ${x}`);
    for (const knop of vensters[h] ?? []) for (const x of await meetVenster(page, knop)) fout.push(`#${voor}${h}, ${x}`);
    const verder = await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')].filter((e) => e.checkVisibility()).map((e) => e.getAttribute("href")!.slice(1)));
    for (const v of verder) { const n = v.slice(voor.length); if (v.startsWith(voor) && !v.includes("?") && !sla.test(n) && !gehad.has(n)) { gehad.add(n); rij.push(n); } }
  }
  return { fout: [...new Set(fout)].sort(), schermen: gehad.size };
}

for (const [taal, locale] of TALEN) test.describe(taal, () => {
  test.use({ locale });

  test(`de Kluis valt niet buiten zijn kader (${taal})`, async ({ page, context, request }) => {
    test.setTimeout(90_000);
    const auth = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
    const { pakketten } = await (await request.get("/api/uitbreidingen", { headers: auth })).json();
    for (const o of pakketten.flatMap((p: any) => p.delen)) await request.put(`/api/uitbreidingen/${o.id}`, { headers: auth, data: { aan: true } });
    await context.setExtraHTTPHeaders(auth); await page.addInitScript(volgLaden);
    if (taal === "nl") await kluisMaken(page, auth);
    else { // zelfde stappen, zonder op Nederlandse knoppen te zoeken
      await page.goto("/kluis/"); await page.locator("[name=w]").fill("paarse-olifant-fietst-42"); await page.locator("form button.primary").click();
      const code = (await page.locator("#code").textContent())!; await page.locator("[name=c]").fill(code.slice(-4)); await page.locator("form button.primary").click(); await expect(page.locator("#code")).toHaveCount(0);
    }
    await page.locator("#files").setInputFiles({ name: `${LANG} - jaarrekening en polis.txt`, mimeType: "text/plain", buffer: Buffer.from("proef") });
    await expect(page.locator("main")).toContainText("jaarrekening");
    // Bestanden, vanuit de Kluis: een Kluismap, en iets dat volgens je keuzes op slot hoort.
    const zet = async (pad: string, data: object) => (await (await request.post(pad, { headers: auth, data })).json()).id as number, stuur = async (naam: string) => (await (await request.post("/api/bestanden/upload", { headers: auth, multipart: { file: { name: naam, mimeType: "text/plain", buffer: Buffer.alloc(2_400_000, "x") } } })).json())[0].id as number;
    const map = await zet("/api/bestanden/map", { naam: LANG }), slotmap = await zet("/api/bestanden/map", { naam: `${LANG} medisch` }), een = await stuur(`${LANG} - paspoort.txt`), twee = await stuur(`${LANG} - vakantie.txt`);
    expect((await request.put(`/api/kluis/plek/map/${slotmap}`, { headers: auth, data: { kluis: true } })).ok()).toBe(true); await page.goto("about:blank"); await page.goto("/kluis/"); await page.locator("[name=w]").fill("paarse-olifant-fietst-42"); await page.locator("form button.primary").click(); await expect(page.locator(".let-op")).toBeVisible();
    const { fout, schermen } = await loop(page, ["", "wacht", "bestanden", `bestand/${een}`, `bestand/${een}-${twee}`, `opslot/${map}`, `map-uit/${slotmap}`], { vensters: { "": ["[data-meer]", "[data-meer] >> dialog:modal [data-doe=naam]", "[data-open]"] } });
    expect(schermen).toBeGreaterThan(5); expect(fout).toEqual([]);
  });

  test(`Beheer valt niet buiten zijn kader (${taal})`, async ({ page }) => {
    test.setTimeout(90_000);
    const map = kluisplek();
    // Nooit naar buiten: elke dienst die Beheer kent staat hier op een poort waar niets luistert.
    Object.assign(process.env, { EIGEN_CONSOLE_LOCAL: "1", ...Object.fromEntries(["EIGEN_DESEC_URL", "EIGEN_DIENST_URL", "EIGEN_AANBIEDERS_URL", "EIGEN_GITHUB_API", "EIGEN_DOH_URLS"].map((k) => [k, "http://127.0.0.1:1"])) });
    const { buildConsole } = await import("../../src/console/server.js"), app = await buildConsole();
    try {
      await app.listen({ port: 0, host: "127.0.0.1" });
      const url = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`, fout: string[] = [];
      const doe = (method: string, pad: string, data: object) => page.evaluate(async ([method, pad, data]) => { const r = await fetch(pad as string, { method: method as string, headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); if (!r.ok) throw new Error(`${pad}: ${await r.text()}`); }, [method, pad, data] as const);
      const kijk = async (rij: string[], vensters = {}) => { await page.goto("about:blank"); await page.goto(`${url}/`); fout.push(...(await loop(page, rij, { vensters })).fout); };
      await page.addInitScript(volgLaden);
      await kijk(["", "jij", "aanbieder", "herstellen", "herstellen-dienst"]);
      await doe("POST", "/api/setup/create", { domain: "van-der-heijden-oosterhuis-administratiekantoor.test", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: "penningmeester.oudercommissie@elders.example", passphrase: "vier losse woorden hier" });
      await kijk(["sleutel", "regelen", "opslag", "servers", "domein", "mail", "starten", "wachtwoorden", "herstelsleutel", "sleutelcontrole", "bladproef", "aanbieder"], { sleutel: ["#viewBtn", "[data-wiz=reset]"], domein: ["[data-soev]"], wachtwoorden: ["#pwNew"] });
      for (const purpose of ["replica", "backup"]) await doe("POST", "/api/stores", { offer: "localfs", region: "nl", purpose });
      await doe("POST", "/api/providers", { id: "local", fields: {} });
      await kijk(["opslag", "servers", "starten"]);
      // Het overzicht van een cloud die draait, slaapt of niet antwoordt.
      await page.route("**/api/state", async (r) => r.fulfill({ json: { ...await (await r.fetch()).json(), done: true, step: "klaar" } }));
      const server = (place: string, o: object) => ({ id: place, place, status: "ready", kind: "data", provider: "scaleway", country: "NL", monthly_cost: 12.5, lastContact: Date.now(), ...o });
      const nodes = [server("Scaleway Amsterdam", { lag: 57883 }), server("UpCloud Frankfurt", { isLeader: true, country: "DE" }), server("Hetzner Helsinki", { kind: "witness", country: "FI" })];
      for (const state of ["awake", "asleep", "unreachable"]) { await page.unroute("**/api/status"); await page.route("**/api/status", (r) => r.fulfill({ json: { state, live: { nodes, health: { a: "fail", b: "warn" }, version: "1.100" } } })); await kijk([""]); }
      expect([...new Set(fout)].sort()).toEqual([]);
    } finally { await app.close(); fs.rmSync(map, { recursive: true, force: true }); }
  });

  test(`Mijn dienst valt niet buiten zijn kader (${taal})`, async ({ page }) => {
    test.setTimeout(90_000);
    const { proefDienst } = await import("../helpers/dienst.js"), d = await proefDienst();
    try {
      const wie = d.medewerker("eigenaar", LANG.split(" ")[0]); d.klant("bakkerij-van-der-heijden-oosterhuis"); d.klant("jan", { status: "payment_problem" });
      await page.addInitScript(volgLaden); await page.addInitScript((t) => sessionStorage.setItem("eigen-dienst-staff", t), wie.auth.replace("Staff ", ""));
      await page.goto(`${d.url}/beheer/`); await expect(page.locator("#nav")).toBeVisible();
      const { fout, schermen } = await loop(page, ["overzicht"], { voor: "/", vensters: { collectief: ["#jaar"], medewerkers: ["[data-remove]"], aanbod: ["[data-del]"] } });
      expect(schermen).toBeGreaterThan(20); expect(fout).toEqual([]);
    } finally { await d.stop(); }
  });
});
