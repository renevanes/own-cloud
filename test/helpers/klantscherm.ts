/** De weg van een klant op het scherm, voor de browserproeven: van het eerste scherm in de app tot en met bestellen. */
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { resetAanbiedersCache } from "../../src/console/extras.js";
import { type Wereld, ZIN } from "./klantreis.js";

/** De openbare lijst met alleen deze Dienst erin, en verder nooit naar buiten: elke andere dienst staat op een poort waar niets luistert. */
export async function alleenDeze(d: Wereld["A"]) {
  const lijst = http.createServer((_q, r) => r.end(JSON.stringify([{ naam: "Aanbieder A", url: d.PUBLIC, land: "NL", standaard: true, sleutel: d.cfg.providerPublicKey }])));
  await new Promise<void>((klaar) => lijst.listen(0, "127.0.0.1", klaar));
  Object.assign(process.env, Object.fromEntries(["EIGEN_DESEC_URL", "EIGEN_GITHUB_API", "EIGEN_DOH_URLS"].map((k) => [k, "http://127.0.0.1:9"])), { EIGEN_AANBIEDERS_URL: `http://127.0.0.1:${(lijst.address() as AddressInfo).port}/` });
  delete process.env.EIGEN_DIENST_URL;
  resetAanbiedersCache();
  return () => lijst.close();
}

export function klantscherm(page: Page, url: string, w: Wereld, d: Wereld["A"] = w.A) {
  const verder = () => page.locator(".next button.primary").click();
  return {
    /** Het eerste scherm, en de kluis met een wachtwoordzin: een browser heeft geen vingerafdruk. `kijk` ziet elk scherm onderweg. */
    async begin(kijk: (naam: string) => Promise<void> = async () => {}) {
      await page.goto(url); await page.locator("#klant").waitFor(); await kijk("begin"); await page.locator("#klant").click();
      await page.locator("#f [name=pass]").waitFor(); await kijk("welkom");
      await page.locator("#f [name=pass]").fill(ZIN); await page.locator("#f [name=pass2]").fill(ZIN); await page.locator("#f button.primary").click();
      await page.locator("[data-inlog=adres]").waitFor();
    },
    async inloggen(email: string) {
      await page.locator("[data-inlog=adres] [name=email]").fill(email); await page.locator("[data-inlog=adres] button").click();
      await page.locator("[name=code]").fill(await w.code(d, email)); await page.locator("[data-inlog=code] button.primary").click();
    },
    /** Een domeinnaam die de klant al heeft, en zelf instelt. */
    async eigenDomein(naam: string) {
      await page.locator("[name=soort][value=own]").check(); await page.locator("[name=domein]").fill(naam); await page.locator("[name=verhuis]").uncheck(); await verder();
      await page.locator("[name=terms]").waitFor();
    },
    /** Akkoord en betalen; geeft het nummer van de bestelling. */
    async bestel() {
      await page.locator("[name=terms]").check(); await verder(); await page.locator("#betaal").waitFor();
      return (await (await page.request.get(`${url}/api/config`)).json()).dienst.orderId as string;
    },
  };
}
