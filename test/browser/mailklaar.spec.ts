/** Klaar voor mail naar buiten (web/features/mailklaar.js): nakijken, op proef zetten en de regels om over te nemen. Mail blijft de hele tijd dicht. */
import { test, expect, type Page } from "@playwright/test";
import { openOp } from "./toestel.js";
import { vensterDicht } from "../helpers/vensterdicht.js";
const foto = async (page: Page, naam: string) => { if (process.env.SCHERM) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SCHERM}/${naam}.png` }); } };

test("de eigenaar kijkt na of mail goed aankomt, en er gaat niets naar buiten", async ({ page, request }) => {
  const { token } = await (await request.post("/__test/reset")).json(), headers = { authorization: `Bearer ${token}` };
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); await page.setViewportSize({ width: 390, height: 780 });
  await openOp(page, "#instellingen/maildomein");
  await page.locator('.settings-sec:not([hidden]) a[href="#instellingen/mailklaar"]').click();
  const root = page.locator('.settings-sec[data-sec="mailklaar"]'), dlg = page.locator("dialog[open]"), stand = root.locator(".mk-kort");
  await expect(stand).toContainText("Mail naar buiten is dicht. Er is nog niet gekeken"); await foto(page, "mailklaar-begin");
  await root.locator('[data-doe="klaarzetten"]').click();
  await expect(root.locator('[data-doe="nakijken"]')).toBeEnabled({ timeout: 50_000 }); await expect(stand).toContainText("Mail naar buiten is dicht.");
  // De sleutel is gemaakt en het beleid staat op proef; streng mag nog niet, want er is hier geen certificaat.
  await root.getByText("Wat er is nagekeken").click(); await expect(root.locator('[data-punt="sleutel"]')).toContainText("Goed"); await expect(root.locator('[data-punt="slot"]')).toContainText("Goed"); await foto(page, "mailklaar-punten");
  await root.locator('[data-punt="dns"]').click(); await dlg.locator("summary").filter({ hasText: "Mail alleen over een veilige verbinding" }).click(); await expect(dlg.locator('input[value^="v=STSv1; id="]')).toBeVisible(); await foto(page, "mailklaar-dns");
  await dlg.locator("[data-dicht]").click(); await vensterDicht(page);
  await root.locator("summary").filter({ hasText: "Veilige verbinding eisen" }).click(); await expect(root.locator('[value="proef"]')).toBeChecked(); await foto(page, "mailklaar-beleid");
  await root.locator('[value="streng"]').click(); await expect(root.locator(".error")).toContainText("Streng kan nog niet.", { timeout: 50_000 }); await expect(root.locator('[value="proef"]')).toBeChecked();
  const nu = await (await request.get("/api/mailklaar", { headers })).json(); expect(nu.open).toBe(false); expect(nu.beleid.kies).toBe("proef");
  expect(errors).toEqual([]);
});
