import { test, expect } from "@playwright/test";
import { PROFIELEN, TREDEN } from "../../src/cluster/afweging.js";
// De nagebootste stand van het cluster komt via page.route; een service worker zou die overslaan.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 780 } });

test("terugdraaien bij Profiel: past het niet meer, dan staat er waarom en welke maat wel past, en is er geen knop", async ({ page, request }) => {
  await request.post("/__test/reset");
  const NIET = "Terugdraaien kan nu niet, want alles past niet meer op de oude maat. De oude maat heeft een schijf van 80 GB. Je cloud heeft nu ongeveer 95 GB nodig, met 20% vrij. De kleinste maat die wel past bij Scaleway in Amsterdam is DEV1-L, met een schijf van 100 GB, voor ongeveer € 34,20 per maand. Je hele cloud kost daarna ongeveer € 41,00 per maand. Dat is meer dan je grens van € 40,00. Er verandert niets aan je cloud.";
  let niet: string | null = NIET, over: string | null = null, weigert = false; const gestuurd: string[] = [], vragen: string[] = [];
  await page.route(/\/api\/cluster\/profiel(\/\w+)?$/, (r) => {
    if (r.request().method() === "POST") { gestuurd.push(new URL(r.request().url()).pathname); return weigert ? r.fulfill({ status: 409, json: { error: NIET } }) : r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { enabled: true, voorkeur: null, treden: TREDEN, max: 40, grens: { bedrag: 40, bevestigd: true, botst: null }, plan: null, gevolgen: null, vooraf: null, werk: { fase: "klaar", sinds: Date.now(), begonnen: 1, vanzelf: false, fout: null, wacht: null }, terug: true, terugNiet: niet, terugOver: over, losgekoppeld: [], verdeling: null, adresVanzelf: true, adres: null, sleutels: 1,
      profielen: PROFIELEN.map((p) => ({ ...p, aanrader: !!p.aanrader, bedrag: 12, gehaald: true, kort: null })) } });
  });
  page.on("dialog", (d) => { vragen.push(d.message()); void d.accept(); });
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#tab-vandaag")).toBeVisible(); await page.goto("/#instellingen/profiel");
  const root = page.locator('.settings-sec[data-sec="profiel"]'), open = () => root.locator("summary", { hasText: "Laatste aanpassing" }).click(), knop = root.locator("[data-terug]");
  await open(); await expect(root.locator("[data-terugniet]")).toContainText("DEV1-L, met een schijf van 100 GB, voor ongeveer € 34,20 per maand."); await expect(knop).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.querySelector("#tab-instellingen")!.scrollHeight / innerHeight)).toBeLessThan(1.3); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SCHERM) await page.screenshot({ path: `${process.env.SCHERM}/terug-past-niet.png` });

  // Het past wel, maar het gaat over de grens: dat hoort hij vooraf, en het mag.
  niet = null; over = "Je hele cloud kost daarna ongeveer € 41,00 per maand. Dat is meer dan je grens van € 40,00."; await page.reload(); await open(); await expect(root.locator("[data-terugniet]")).toHaveCount(0);
  await knop.click(); await expect(page.locator("body")).toContainText("Je cloud gaat terug naar hoe het was."); expect(vragen[0]).toContain("meer dan je grens van € 40,00"); expect(gestuurd).toEqual(["/api/cluster/profiel/terug"]);

  // Sinds het scherm openging kwam er te veel bij: de cloud weigert, en zegt hetzelfde.
  over = null; weigert = true; await page.reload(); await open(); await knop.click(); await expect(page.locator("body")).toContainText("De kleinste maat die wel past"); expect(vragen[1]).not.toContain("grens");
});
