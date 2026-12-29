import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { ADRES } from "./adres.js";
import { uitloggen } from "./toestel.js";

const URL = ADRES, PASSWORD = "browser-test-password";
/** De app: de sleutel zit hier in de test; de pagina krijgt dezelfde gebeurtenis als van het echte toestel. */
const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const spki = publicKey.export({ type: "spki", format: "der" }), sleutel = crypto.createHash("sha256").update(spki).digest("hex").slice(0, 32);
const teken = (tekst: string) => crypto.sign("sha256", Buffer.from(tekst), privateKey).toString("base64url");

test("telefoon instellen in de app, en daarna op de computer inloggen met een getal in plaats van een wachtwoord", async ({ browser, request }) => {
  const { token } = await (await request.post(`${URL}/__test/reset`)).json();
  const fouten: string[] = [];
  const app = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await app.addCookies([{ name: "session", value: token, url: URL }]);
  await app.exposeFunction("tekenKoppeling", (vraag: string) => ({ type: "koppelen", publicKey: spki.toString("base64url"), handtekening: teken(`eigen-cloud-koppelen\n${vraag}`), label: "Google Pixel 9" }));
  await app.addInitScript((id) => {
    let gekoppeld: string | null = null;
    (window as any).EigenPhone = { info: () => JSON.stringify({ version: "1.0", goedkeuren: { kan: true, sleutel: gekoppeld } }),
      telefoonKoppelen: async (vraag: string) => { const detail = await (window as any).tekenKoppeling(vraag); gekoppeld = id; window.dispatchEvent(new CustomEvent("eigenphone", { detail })); } };
  }, sleutel);
  const telefoon = await app.newPage(); telefoon.on("pageerror", (e) => fouten.push(e.message));
  await telefoon.goto(`${URL}/#instellingen/beveiliging`);
  const deel = telefoon.locator("#telefoonDeel");
  await telefoon.locator("summary", { hasText: "Inloggen met je telefoon" }).click();
  await deel.locator("[name=password]").fill("fout-wachtwoord"); await deel.locator("form button").click();
  await expect(deel.locator("[role=alert]")).toContainText("Controleer je wachtwoord");
  await deel.locator("[name=password]").fill(PASSWORD);
  if (process.env.BEELD) await telefoon.screenshot({ path: `${process.env.BEELD}/instellen.png` });
  await deel.locator("form button").click();
  await expect(deel.locator("li")).toContainText("Google Pixel 9 (deze telefoon)"); await expect(deel.locator("form")).toHaveCount(0);

  const computer = await browser.newContext(), pc = await computer.newPage(); pc.on("pageerror", (e) => fouten.push(e.message));
  const antwoord = async (getal: string) => {
    const kop = { authorization: `Bearer ${token}` };
    const { vragen } = await (await request.get(`${URL}/api/security/telefoon/vragen`, { headers: kop })).json();
    return request.post(`${URL}/api/security/telefoon/vragen/${vragen[0].id}/goed`, { headers: kop, data: { sleutel, getal, handtekening: teken(`eigen-cloud-inloggen\n${vragen[0].id}\n${getal}`) } });
  };
  await pc.goto(URL); await pc.locator("#telefoonLogin").click();
  const getal = pc.locator(".telefoon-getal"); await expect(getal).toHaveText(/^\d\d$/);
  if (process.env.BEELD) await pc.screenshot({ path: `${process.env.BEELD}/computer.png` });
  // Annuleren haalt de vraag ook van de telefoon.
  await pc.locator("#telefoonVraag button").click(); await expect(pc.locator("#telefoonVraag")).toBeHidden();
  await expect.poll(async () => (await (await request.get(`${URL}/api/security/telefoon/vragen`, { headers: { authorization: `Bearer ${token}` } })).json()).vragen.length).toBe(0);
  // Een verkeerd getal logt niet in, en dat staat er ook.
  await expect(pc.locator("#telefoonLogin")).toBeEnabled(); await pc.locator("#telefoonLogin").click(); await expect(getal).toHaveText(/^\d\d$/);
  await antwoord((await getal.textContent()) === "42" ? "43" : "42");
  await expect(pc.locator("#loginError")).toContainText("een ander getal"); await expect(pc.locator("#login")).toBeVisible();
  await pc.locator("#telefoonLogin").click(); await expect(getal).toHaveText(/^\d\d$/);
  expect((await antwoord((await getal.textContent())!)).ok()).toBeTruthy();
  await expect(pc.locator("#app")).toBeVisible();
  await pc.reload(); await expect(pc.locator("#app")).toBeVisible();

  // Uitloggen in de app haalt deze telefoon uit de lijst; op de computer is de knop dan weg.
  await telefoon.evaluate(() => (document.querySelector("#logout") as any).click()); await expect(telefoon.locator("#login")).toBeVisible();
  await expect(telefoon.locator("#telefoonLogin")).toBeHidden();
  await uitloggen(pc); await expect(pc.locator("#login")).toBeVisible(); await expect(pc.locator("#telefoonLogin")).toBeHidden();
  expect(fouten).toEqual([]);
  await app.close(); await computer.close();
});
