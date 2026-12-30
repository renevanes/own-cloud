import { test, expect, type Page } from "@playwright/test";
import { UpCloudOpslag } from "../../src/cluster/adapters/upcloud-opslag.js";
import { fakeS3 } from "../helpers/fake-s3.js";
import { fakeServers } from "../helpers/fake-servers.js";
import { meet, volgLaden } from "../helpers/kaders.js";
import { kluisplek } from "../helpers/kluisplek.js";
// Een back-up die er al staat op slot zetten in Beheer, op telefoonformaat, bij een nagebootste aanbieder: eerst gaat het mis en verandert er niets, daarna staat hij op slot.
process.env.EIGEN_CONSOLE_LOCAL = "1"; kluisplek(); process.env.EIGEN_TEST_WACHT = "50";
const { buildConsole } = await import("../../src/console/server.js"), { Vault } = await import("../../src/console/vault.js");
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });

const s3 = fakeS3(), ZIN = "vier losse woorden hier", NAAM = "upcloud-europe-2-backup", extra = { adres: "127.0.0.1", ruim: true, bucket: (b: string) => { s3.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }); } }, upc = fakeServers("up-tok", extra);
let beheer = "", app: Awaited<ReturnType<typeof buildConsole>>; const was = process.env.EIGEN_UPCLOUD_API;
test.beforeAll(async () => { process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`; s3.st.mag = upc.mag; app = await buildConsole(); beheer = await app.listen({ port: 0, host: "127.0.0.1" }); });
test.afterAll(async () => { if (was === undefined) delete process.env.EIGEN_UPCLOUD_API; else process.env.EIGEN_UPCLOUD_API = was; await app.close(); await s3.close(); await upc.close(); });
const past = async (page: Page, waar: string) => { if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/opslot-${waar}.png` }); expect(await page.evaluate(meet), waar).toEqual([]); };

test("een back-up op slot zetten: gaat het mis, dan verandert er niets", async ({ page }) => {
  const o = new UpCloudOpslag({ token: "up-tok" }, 5), p = await o.zorgVoor("oud"); await o.zorgVoorBucket(p.uuid, "oud"); const sleutel = await o.nieuweSleutel(p.uuid, "eigen-cloud");
  await page.addInitScript(volgLaden); await page.goto(beheer);
  const post = (pad: string, body: object) => page.evaluate(([w, b]) => fetch(w as string, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.text()), [pad, body] as const);
  await post("/api/setup/create", { domain: "slot.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: ZIN }); await post("/api/lock", {});
  const v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); v.config!.providers.upcloud = { token: "up-tok" };
  v.config!.stores = [{ name: NAAM, type: "s3", purpose: "backup", country: "DE", endpoint: `http://127.0.0.1:${await s3.listening}`, region: p.regio, bucket: "oud", ...sleutel }]; v.save(); await post("/api/unlock", { passphrase: ZIN });

  await page.goto(`${beheer}/#opslag`); await page.reload(); await page.getByRole("link", { name: "Back-up op slot zetten" }).click();
  await expect(page.locator("h1")).toHaveText("Back-up op slot zetten"); await expect(page.locator("ul.guide li")).toHaveCount(2); await expect(page.locator("#f")).toContainText("De sleutel voor je servers kan dit ook."); await past(page, "begin");
  await page.getByRole("button", { name: "Op slot zetten" }).click(); await expect(page.locator("h1")).toHaveText("Op slot zetten lukte niet"); await expect(page.locator("[role=alert]")).toContainText("Er is niets veranderd"); await past(page, "fout");
  extra.ruim = false; await page.getByRole("button", { name: "Opnieuw proberen" }).click(); await page.getByRole("button", { name: "Op slot zetten" }).click();
  await expect(page.locator("h1")).toHaveText("Je back-up staat op slot"); await expect(page.locator("section.center")).toContainText("trek het oude in"); await past(page, "klaar");
  await page.locator("#back").click(); await expect(page.locator(".items")).toContainText(NAAM); await expect(page.getByRole("link", { name: "Back-up op slot zetten" })).toHaveCount(0); await expect(page.getByRole("link", { name: "Back-ups opruimen" })).toBeVisible(); await past(page, "lijst");
});
