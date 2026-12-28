/** Een computer koppelen: het programma stuurt je naar je cloud, jij geeft akkoord, en de cloud stuurt je terug (web/features/computer.js). */
import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

test("koppelen, zien hoe het gaat en loskoppelen", async ({ page, request }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  expect((await request.post("/__test/reset")).ok()).toBeTruthy(); await page.setViewportSize({ width: 1200, height: 800 });
  // Het programma op deze computer, nagedaan: het wacht op de code.
  let terug = ""; const programma = http.createServer((req, res) => { if (req.url!.startsWith("/klaar")) terug = req.url!; res.setHeader("content-type", "text/html"); res.end("<h1>Terug in het programma</h1>"); });
  await new Promise<void>((r) => programma.listen(0, "127.0.0.1", r));
  try {
    const geheim = "g".repeat(43), staat = "s".repeat(43), q = new URLSearchParams({ poort: String((programma.address() as AddressInfo).port), uitdaging: crypto.createHash("sha256").update(geheim).digest("base64url"), naam: "Laptop <b>boven</b>", systeem: "windows", staat });
    await page.goto(`/#computer?${q}`); await expect(page.locator("#loginError")).toHaveText("Log in om je computer te koppelen.");
    await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click();
    const vraag = page.locator("#computerKoppel"); await expect(vraag).toContainText("Laptop <b>boven</b> (Windows)"); expect(page.url()).not.toContain("uitdaging");
    await vraag.locator("[name=password]").fill("fout"); await vraag.getByRole("button", { name: "Koppelen" }).click(); await expect(vraag.locator(".error")).toContainText("Controleer je wachtwoord");
    await vraag.locator("[name=password]").fill("browser-test-password"); await vraag.getByRole("button", { name: "Koppelen" }).click();
    await expect(page.getByText("Terug in het programma")).toBeVisible(); const u = new URL(terug, "http://x"); expect(u.searchParams.get("staat")).toBe(staat);
    const r = await request.post("/dav/computer/koppel", { data: { code: u.searchParams.get("code"), geheim } }); expect(r.ok()).toBeTruthy(); const { sleutel } = await r.json();

    await page.goto("/#bestanden"); await page.locator("#filesComputer").click(); const dlg = page.locator(".files-dlg"), rij = dlg.locator("#computerLijst li");
    await expect(rij).toContainText("Er zijn nog geen mappen gekozen");
    expect((await request.post("/dav/computer/stand", { headers: { authorization: `Bearer ${sleutel}` }, data: { fase: "gelijk", bestanden: 12, bezig: 0, mislukt: 0, mappen: ["Eigen Cloud"], versie: "1.1" } })).ok()).toBeTruthy();
    await expect(rij).toContainText("Alles is gelijk", { timeout: 15_000 }); // loopt vanzelf mee
    for (const [soort, wat] of [["Windows", "windows"], ["Mac", "mac"], ["Linux", "linux-deb"]]) { await dlg.getByRole("button", { name: soort, exact: true }).click(); await expect(dlg.locator("a.btn").first()).toHaveAttribute("href", `/api/security/computers/programma?soort=${wat}`); }
    await expect(dlg.getByText("Deze computer koppelen")).toHaveAttribute("href", /^http:\/\/127\.0\.0\.1:21747\/koppel\?cloud=http/);
    await dlg.getByText("Zo werkt het").click(); await expect(dlg).toContainText("Dan blijven beide versies staan");
    await rij.getByRole("button", { name: /loskoppelen/ }).click(); await dlg.getByRole("button", { name: "Loskoppelen", exact: true }).click();
    await expect(dlg.locator("#computerLijst")).toHaveCount(1); await expect(rij).toHaveCount(0); // de lijst komt pas terug als het loskoppelen klaar is
    expect((await request.get("/dav/computer/mappen", { headers: { authorization: `Bearer ${sleutel}` } })).status()).toBe(401);
  } finally { programma.close(); }
  expect(errors).toEqual([]);
});
