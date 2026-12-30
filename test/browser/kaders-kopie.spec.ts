import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { herhaling } from "../../scripts/telefoonkern.mjs";
import { vertaalBestand } from "../../src/taal/index.js";
import { meet, volgLaden } from "../helpers/kaders.js";
// De kopie op je telefoon openen zonder cloud (android/app/src/main/www/kopie.html), met een echte database erachter en een nagebootste app. Kijkt of alles
// te vinden is, ook met lange namen, en of het op een smalle telefoon binnen zijn kader blijft. Het ophalen zelf staat in test/telefoonkopie.test.ts.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });
const ORIGIN = "https://appassets.androidplatform.net", LANG = "Burgemeester van der Heijden-Oosterhuis en kinderen", ADRES = "penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test";
const NU = new Date().setHours(9, 0, 0, 0), DAG = 864e5, map = mkdtempSync(path.join(os.tmpdir(), "kaders-kopie-")), bundel = path.join(map, "herhaling.js");
let db: any;

test.beforeAll(async () => {
  process.env.DATA_DIR = path.join(map, "data"); await herhaling(bundel); ({ db } = await import("../../src/db.js"));
  const doe = (sql: string, ...w: unknown[]) => db.prepare(sql).run(...w).lastInsertRowid as number;
  for (let i = 1; i <= 45; i++) doe("INSERT INTO messages (id,folder,subject,from_name,from_addr,to_addrs,snippet,body_text,body_html,date,user_id) VALUES (?,'inbox',?,?,?,?,?,?,?,?,1)", i, i === 1 ? "Ideeën voor de ledenvergadering" : `Uitnodiging ${i} van ${LANG}`, LANG, ADRES, JSON.stringify([{ name: LANG, address: ADRES }]), `Beste ${LANG}`, "Hallo", i === 2 ? "" : `<p>Beste ${LANG}</p><script>parent.stuk = 1</script><img src="https://volg.test/x.gif">`, NU - i * 36e5);
  doe("INSERT INTO attachments (message_id,filename,mime,size,path) VALUES (1,?,'application/pdf',12000000,'mail/attachments/a')", `${LANG} - jaarrekening-en-begroting_2026.pdf`);
  const kal = (db.prepare("SELECT id FROM calendars WHERE user_id = 1 LIMIT 1").pluck().get() ?? doe("INSERT INTO calendars (name,user_id) VALUES (?,1)", LANG)) as number;
  doe("INSERT INTO events (uid,calendar_id,title,location,start,\"end\",rrule,tz,updated,user_id) VALUES ('w',?,?,?,?,?,'FREQ=DAILY','Europe/Amsterdam',?,1)", kal, `Overleg met ${LANG}`, ADRES, NU - 9 * DAG, NU - 9 * DAG + 36e5, NU);
  doe("INSERT INTO contacts (id,user_id,name,email,phone,vcard,revision,updated) VALUES ('c1',1,?,?,'0612345678',?,1,?)", LANG, ADRES, `BEGIN:VCARD\nFN:${LANG}\nTEL:0612345678\nEMAIL:${ADRES}\nORG:${LANG}\nEND:VCARD`, NU);
  doe("INSERT INTO tasks (user_id,title,note,due,tz,created,updated) VALUES (1,?,?,'2027-01-31','Europe/Amsterdam',?,?)", `Aangifte van ${LANG}`, ADRES, NU, NU);
  doe("INSERT INTO user_notes (id,user_id,title,body,created,updated) VALUES (1,1,?,?,?,?)", LANG, `${ADRES}\n${ADRES}`, NU, NU);
  doe("INSERT INTO files (id,user_id,parent_id,is_folder,name,created,updated) VALUES (1,1,NULL,1,?,?,?)", LANG, NU, NU);
  doe("INSERT INTO files (id,user_id,parent_id,is_folder,name,size,sha256,path,created,updated) VALUES (2,1,1,0,?,12000000,'x','files/x',?,?)", `${LANG}_Contract José.pdf`, NU, NU);
  for (let i = 0; i < 5; i++) doe("INSERT INTO photos (sha256,filename,mime,size,taken_at,path,thumb_path,added,user_id) VALUES (?,?,'image/jpeg',1,?,?,?,?,1)", `f${i}`, `IMG_${i}.jpg`, NU - i * DAG, `photos/originals/${i}`, `photos/thumbs/${i}`, NU);
});
test.afterAll(() => { db?.close(); rmSync(map, { recursive: true, force: true }); });

for (const [taal, locale] of [["nl", "nl-NL"], ["en", "en-GB"]]) test(`de kopie openen zonder cloud, en alles erin vinden (${taal})`, async ({ browser }) => {
  const context = await browser.newContext({ locale, viewport: { width: 360, height: 780 }, serviceWorkers: "block", deviceScaleFactor: process.env.BEELD ? 2 : 1 }), page = await context.newPage(), fout: string[] = [], buiten: string[] = [], geopend: any[] = [];
  page.on("pageerror", (e) => fout.push(e.message));
  // Wat echt naar buiten gaat. Niet page.on("request"): de browser op GitHub meldt daar ook wat de pagina zelf al tegenhield.
  await context.route((u) => /^https?:$/.test(u.protocol) && u.origin !== ORIGIN, (r) => { buiten.push(r.request().url()); return r.abort(); });
  await page.route(`${ORIGIN}/**`, (route) => {
    const pad = new URL(route.request().url()).pathname, file = pad === "/herhaling.js" ? bundel : [`android/app/src/main/www${pad}`, `web-console${pad}`, `web${pad}`].find((f) => existsSync(f));
    if (!file) return route.fulfill({ status: 404 });
    return /\.(js|html)$/.test(file) && file !== bundel ? route.fulfill({ contentType: file.endsWith("html") ? "text/html" : "text/javascript", body: vertaalBestand(taal, file, readFileSync(file, "utf8")) }) : route.fulfill({ path: file });
  });
  let dicht = true, apart = true;
  const info = { heel: NU, bestanden: 1204, totaal: 5600, rest: 12 }, antwoord = (wat: string, m: any): unknown => {
    if (wat === "stand") return { kopieen: [{ nr: 1, naam: `cloud.${ADRES.split("@")[1]}`, tijden: [NU, NU - 7 * DAG], sleutel: true, info }, { nr: 2, naam: LANG, tijden: [NU], sleutel: false, info: { ...info, heel: 0 } }, ...(apart ? [{ bewaard: "kopie-bewaard-1798000000000-0", naam: LANG, tijden: [NU - 3 * DAG], sleutel: false, tot: NU + 27 * DAG, bytes: 9.8e9 }] : [])] };
    if (wat === "weg") { expect(m).toEqual({ bewaard: "kopie-bewaard-1798000000000-0" }); apart = false; return true; }
    if (wat === "open") { if (m.sleutel) throw new Error("Deze herstelsleutel hoort niet bij deze kopie"); dicht = false; return { naam: LANG, tijd: m.tijd }; }
    if (dicht) throw new Error("De kopie is dicht");
    if (wat === "vraag") return db.prepare(m.sql).all(...m.waarden).slice(0, m.max);
    if (wat === "bestand") { geopend.push(m); throw new Error("Dit bestand staat niet in je kopie"); }
    dicht = true; return true;
  };
  await page.exposeFunction("__app", (nr: number, wat: string, json: string) => { try { return { nr, antwoord: antwoord(wat, JSON.parse(json)), fout: null }; } catch (e) { return { nr, antwoord: null, fout: (e as Error).message }; } });
  await page.addInitScript(volgLaden);
  await page.addInitScript(() => { const w = window as any; w.EigenKopie = { stuur: (nr: number, wat: string, json: string) => void w.__app(nr, wat, json).then((d: unknown) => window.dispatchEvent(new CustomEvent("eigenkopie", { detail: d }))) }; });
  const box = page.locator("#inhoud"), kijk = async (waar: string) => { await page.evaluate("window.stil()"); for (const x of await page.evaluate(meet) as string[]) fout.push(`${waar}: ${x}`); if (process.env.BEELD) await page.screenshot({ path: `${process.env.BEELD}/zonder-${taal}-${waar}.png` }); };
  const naar = async (hash: string, tekst: string | RegExp) => { await page.evaluate((h) => { location.hash = h; }, hash); await expect(box).toContainText(tekst); await kijk(hash.replace(/\W/g, "-")); };

  // Op slot: een kopie per cloud. Zonder sleutel op de telefoon vraagt hij de herstelsleutel.
  await page.goto(`${ORIGIN}/kopie.html#mail`); await expect(box.locator("form")).toHaveCount(3); await kijk("slot");
  // Een kopie die nog apart staat is te openen met je herstelsleutel, en weg na twee keer tikken.
  const derde = box.locator("form").nth(2); await expect(derde.locator(".state")).toContainText("9"); await expect(derde.locator("[name=met]")).toBeVisible(); await derde.locator("[name=weg]").click(); await kijk("weghalen"); expect(apart).toBe(true);
  await derde.locator("[name=weg]").click(); await expect(box.locator("form")).toHaveCount(2);
  const tweede = box.locator("form").nth(1); await tweede.locator("[name=sleutel]").fill("fout"); await tweede.locator("[name=met]").click(); await expect(tweede.locator(".msg")).toHaveText("Deze herstelsleutel hoort niet bij deze kopie");
  await box.locator("form").first().locator("[name=slot]").click(); await expect(box.locator("a.choice")).toHaveCount(7); await kijk("thuis");

  await naar("mail", "Uitnodiging 2 van"); await expect(box.locator("a.kp-rij")).toHaveCount(40); await box.locator("[data-blad='1']").click(); await expect(box.locator("a.kp-rij")).toHaveCount(5);
  await box.locator("#mzoek").fill("ideeen"); await expect(box.locator("a.kp-rij")).toHaveCount(1); await expect(box.locator("a.kp-rij")).toContainText("Ideeën");
  // Meteen typen, en doortypen terwijl de lijst nog wordt opgehaald: er raakt geen letter kwijt en je blijft in het veld.
  await page.evaluate(() => { const typ = (t: string) => { const el = document.querySelector<HTMLInputElement>("#mzoek")!; el.focus(); el.value = t; el.dispatchEvent(new Event("input", { bubbles: true })); };
    typ(""); return new Promise<void>((klaar) => { new MutationObserver((_, o) => { o.disconnect(); typ("ide"); setTimeout(() => typ("ideeen v"), 351); klaar(); }).observe(document.querySelector("#inhoud")!, { childList: true }); }); });
  await expect(box.locator("a.kp-rij")).toHaveCount(1); await page.waitForTimeout(800); await expect(box.locator("#mzoek")).toHaveValue("ideeen v"); await expect(box.locator("#mzoek")).toBeFocused();
  await naar("mail/1", "jaarrekening"); await expect(page.frameLocator("iframe").locator("p")).toContainText("Beste"); expect(await page.evaluate("window.stuk")).toBeUndefined();
  await box.locator("[data-bestand]").click(); await expect(box.locator(".msg")).toHaveText("Dit bestand staat niet in je kopie"); expect(geopend.at(-1)).toMatchObject({ pad: "mail/attachments/a", mime: "application/pdf" }); await kijk("bijlage");
  await naar("mail/2", "Hallo");
  await naar("agenda", "Overleg met"); expect(await box.locator("details.kp-rij").count()).toBeGreaterThan(0); await box.locator("[data-blad='1']").click(); await expect.poll(() => box.locator("details.kp-rij").count()).toBeGreaterThanOrEqual(28); await box.locator("details.kp-rij").first().click(); await kijk("afspraak");
  await naar("contacten", LANG); await naar("contacten/c1", ADRES); await naar("taken", "Aangifte"); await naar("notities", LANG); await naar("notities/1", ADRES);
  await naar("bestanden", LANG); await naar("bestanden/1", "Contract José"); await box.locator("#bzoek").fill("jose"); await expect(box.locator("[data-bestand]")).toHaveCount(1);
  await page.evaluate(() => { location.hash = "fotos"; }); await expect(box.locator(".grid button")).toHaveCount(5); await kijk("fotos");
  await page.evaluate(() => { location.hash = ""; }); await box.locator("#dicht").click(); await expect(box.locator("form")).toHaveCount(2);
  expect([...new Set(fout)].sort()).toEqual([]); expect(buiten).toEqual([]); await context.close();
});
