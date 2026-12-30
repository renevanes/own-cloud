/** Ineens veel veranderd (web/features/ineens.js): een computer maakt bestanden onleesbaar, je zet alles in één keer terug; en veel weggooien dat gewoon klopte. */
import crypto from "node:crypto";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { volgLaden } from "../helpers/kaders.js";
import { naarRust, openOp, past } from "./toestel.js";
test.use({ serviceWorkers: "block" });
const beeld = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex"), datum = "1700000000000";
const begin = async (request: APIRequestContext) => { const { token } = await (await request.post("/__test/reset")).json(); return { authorization: `Bearer ${token}` }; };
/** Een gekoppelde computer, met dezelfde vragen als het echte programma. */
async function koppel(request: APIRequestContext, headers: Record<string, string>, naam: string) {
  const geheim = crypto.randomBytes(32).toString("base64url"), uitdaging = crypto.createHash("sha256").update(geheim).digest("base64url");
  const r = await (await request.post("/api/security/computers", { headers, data: { naam, systeem: "windows", poort: 21747, uitdaging, staat: "s".repeat(20), password: "browser-test-password" } })).json();
  const { sleutel } = await (await request.post("/dav/computer/koppel", { data: { code: new URL(r.url).searchParams.get("code"), geheim } })).json(); expect(sleutel, JSON.stringify(r)).toBeTruthy();
  return (pad: string, vraag: Record<string, string>, data: Buffer) => request.put(`/dav/computer/${pad}?${new URLSearchParams({ ...vraag, sha: sha(data), datum })}`, { headers: { authorization: `Bearer ${sleutel}`, "content-type": "application/octet-stream" }, data });
}
const vak = (page: Page) => page.locator('[data-blok="ineens"]');

test("een computer maakt je bestanden onleesbaar: je ziet welke, en zet alles terug", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); const h = await begin(request), pc = await koppel(request, h, "Laptop met een behoorlijk lange naam van de zaak");
  const er: { id: number; sha: string }[] = []; for (let i = 0; i < 21; i++) { const b = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(2000)]); er.push({ id: (await (await pc("nieuw", { map: "0", naam: `${i}.jpg` }, b)).json()).rij[0], sha: sha(b) }); }
  await page.setViewportSize({ width: 360, height: 740 }); await page.addInitScript(volgLaden); await openOp(page, "#instellingen/ineens"); await expect(vak(page)).toContainText("in één keer terug"); await expect(vak(page).locator("summary, h3").first()).toContainText("Niets"); await beeld(page, "ineens-niets"); await past(page, "Niets aan de hand");
  for (const f of er.slice(0, 20)) expect((await pc(`inhoud/${f.id}`, { was: f.sha }, crypto.randomBytes(2000))).ok()).toBe(true);
  await expect.poll(async () => (await pc(`inhoud/${er[20].id}`, { was: er[20].sha }, crypto.randomBytes(2000))).status()).toBe(423);
  await naarRust(page, "#vandaag"); await naarRust(page, "#instellingen/ineens"); const kaart = vak(page).getByRole("alert").filter({ hasText: "onleesbaar" });
  await expect(kaart).toContainText("Laptop met een behoorlijk lange naam van de zaak"); await expect(kaart).toContainText(/2[01] niet meer te lezen/); await expect(kaart).toContainText("van het internet"); await beeld(page, "ineens-rem"); await past(page, "Onleesbaar");
  await kaart.getByRole("button", { name: "Alles terugzetten" }).click(); await expect(kaart).toHaveCount(0); await vak(page).getByText("Eerder").click(); await expect(vak(page)).toContainText(/2[01] dingen teruggezet/); await beeld(page, "ineens-terug");
  const nu = await (await request.get("/api/bestanden", { headers: h })).json(); expect(JSON.stringify(nu)).toContain("20.jpg"); expect((await pc("nieuw", { map: "0", naam: "x.txt" }, Buffer.from("x"))).status(), "de computer moet opnieuw gekoppeld worden").toBe(401);
  expect(errors).toEqual([]);
});

test("veel weggegooid en dat klopte: één tik en het is stil", async ({ page, request }) => {
  const h = await begin(request); await request.put("/api/beleid", { headers: h, data: { id: "ineens-veel", stand: "voor", waarde: 100 } });
  const ids: number[] = []; for (let i = 0; i < 100; i++) ids.push((await (await request.post("/__test/mail", { data: { subject: `Bericht ${i}` } })).json()).id);
  await request.post("/api/mail/bulk", { headers: h, data: { ids, folder: "trash" } });
  await page.addInitScript(volgLaden); await openOp(page, "#instellingen/ineens"); const kaart = vak(page).getByRole("alert").filter({ hasText: "Er is ineens veel weg" }); await expect(async () => { await naarRust(page, "#vandaag"); await naarRust(page, "#instellingen/ineens"); await expect(kaart).toContainText("100 weggegooid", { timeout: 1000 }); }).toPass();
  await beeld(page, "ineens-weg"); await expect(kaart).not.toContainText("houdt nu tegen"); await kaart.getByRole("button", { name: "Dit klopt" }).click(); await expect(kaart).toHaveCount(0); await vak(page).getByText("Eerder").click(); await expect(vak(page)).toContainText("Dit klopte");
  await vak(page).getByRole("link", { name: "Kiezen vanaf hoeveel" }).click(); await expect(page.getByText("Waarschuwen als er ineens veel weg is of verandert", { exact: true })).toBeVisible();
});
