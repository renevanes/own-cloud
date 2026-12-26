import { test, expect, type Page } from "@playwright/test";
import { buitenKader, langereTekst } from "../helpers/kaders.js";
// Niets valt buiten zijn kader: elk scherm op een smalle telefoon, met elk uitklapblok open, in beide talen en met langere teksten.
// De schermen komen uit de app zelf, dus een nieuw scherm of onderdeel doet vanzelf mee.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 } });
const LANG = "Burgemeester van der Heijden-Oosterhuis en kinderen", ADRES = "penningmeester.oudercommissie@basisscholengemeenschap.voorbeeld.test";
/** De tabbladen en onderliggende schermen waar het open scherm heen wijst. */
const wijstNaar = () => [...document.querySelectorAll<HTMLElement>('main:not([hidden]) :is(a[href^="#"], nav [data-deel])')].filter((e) => e.checkVisibility())
  .map((e) => (e.dataset.deel ? `${location.hash.slice(1).split("/")[0]}/${e.dataset.deel}` : e.getAttribute("href")!.slice(1)).replace(/\/$/, "")).filter((h) => /^(deel|werk|thuis|instellingen)\//.test(h));
/** Per scherm de knoppen die een venster openen. */
const VENSTERS: Record<string, string[]> = { mail: ["#composeFab"], agenda: ["#calList", "#newEvent"], taken: ["#taskListNew"], bestanden: ["#filesNew"], fotos: ["#facesButton"] };
const server = (id: string, o: object) => ({ id, status: "ready", kind: "data", provider: "scaleway", place: id, country: "NL", monthly_cost: 12.5, lastContact: Date.now(), size: "4 kernen, 8 GB", ipv4: "192.168.100.200", ...o });
const CLUSTER = { enabled: true, self: "UpCloud Frankfurt", leader: "UpCloud Frankfurt", lastSeq: 1357883, monthlyCost: 31.49, blobQueue: 12345, policy: { minDataNodes: 2, witnesses: 1, autoReplaceAfterMin: 30 }, jobs: [], events: [{ at: Date.now(), level: "warn", message: "Scaleway Amsterdam was even niet bereikbaar en haalt nu alle gemiste wijzigingen op" }], dns: [],
  stores: [{ name: "scaleway-nl-ams-onveranderbaar-tweede", country: "NL", purpose: "backup", uploadedSeq: 100 }],
  nodes: [server("Scaleway Amsterdam", { lag: 57883, lastContact: null, mailPortsClosed: true }), server("UpCloud Frankfurt", { country: "DE", isSelf: true, isLeader: true }), server("Hetzner Helsinki", { country: "FI", kind: "witness" })] };

async function vul(page: Page) {
  // Een goed gevulde cloud, met lange namen en adressen.
  await page.evaluate(async ({ LANG, ADRES }) => {
    const doe = async (method: string, url: string, body: object) => { const r = await fetch(url, { method, headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`); return r.json(); };
    await doe("PUT", "/api/gebruik", { soort: "bedrijf" });
    for (const o of (await (await fetch("/api/uitbreidingen")).json()).pakketten.flatMap((p: any) => p.delen)) if (!o.aan) await fetch(`/api/uitbreidingen/${o.id}`, { method: "PUT", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ aan: true }) });
    await doe("POST", "/api/contacts", { name: LANG, email: ADRES });
    const { user } = await doe("POST", "/api/users", { name: LANG, localpart: "penningmeester.oudercommissie", password: "lang-wachtwoord-1" });
    await doe("POST", "/api/groepen", { naam: LANG, soort: "gezin", leden: [{ id: 1, beheer: true }, { id: user.id }], delen: ["calendar"] });
  }, { LANG, ADRES });
}
/** Wacht tot er niets meer wordt opgehaald en het scherm even niet verandert. */
const volgLaden = () => {
  const w = window as any, echt = w.fetch; let bezig = 0, laatst = performance.now();
  w.fetch = async (...a: unknown[]) => { bezig++; try { return await echt(...a); } finally { bezig--; laatst = performance.now(); } };
  document.addEventListener("DOMContentLoaded", () => new MutationObserver(() => { laatst = performance.now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }));
  w.stil = async () => { const einde = performance.now() + 3000; while (performance.now() < einde && (bezig || performance.now() - laatst < 70)) await new Promise((r) => setTimeout(r, 20)); };
  // De app houdt één uitklapblok open. Voor deze proef staan ze na elkaar en daarna allemaal tegelijk open.
  let vast = false; document.addEventListener("toggle", (e) => { if (vast) e.stopImmediatePropagation(); }, true);
  w.allesOpen = async () => {
    const dicht = () => [...document.querySelectorAll("details:not([open])")].filter((d: any) => d.querySelector("summary")?.checkVisibility()) as HTMLDetailsElement[], gehad = new Set<Element>();
    for (let d; (d = dicht().find((x) => !gehad.has(x))); ) { gehad.add(d); d.open = true; await new Promise((r) => setTimeout(r, 10)); }
    await w.stil(); vast = true;
    for (let over = dicht(); over.length; over = dicht()) for (const d of over) d.open = true;
    await new Promise((r) => setTimeout(r, 30)); vast = false;
  };
};

for (const taal of ["nl", "en"]) test(`niets valt buiten zijn kader op een smalle telefoon (${taal})`, async ({ page, context, request }) => {
  test.setTimeout(120_000);
  await request.post("/__test/reset"); await request.post("/__test/mail", { data: { subject: `${LANG}: uitnodiging voor de algemene ledenvergadering` } });
  await page.route("**/api/cluster/status", (r) => r.fulfill({ json: CLUSTER }));
  await page.goto("/"); await page.locator("#password").fill("browser-test-password"); await page.locator("#loginForm button.primary").click(); await expect(page.locator("#app")).toBeVisible();
  await vul(page);
  if (taal !== "nl") { await page.goto("/#instellingen/weergave"); await page.locator("select[name=taal]").selectOption(taal); await expect(page.locator("html")).toHaveAttribute("lang", taal); }
  await page.goto("/#vandaag"); await page.reload(); await expect(page.locator("#app")).toBeVisible();
  const schermen: string[] = await page.evaluate(async () => [
    ...[...document.querySelectorAll('[id^="tab-"]')].map((t) => t.id.slice(4)).filter((t) => !["instellingen", "deel"].includes(t)),
    "instellingen/meer", ...[...document.querySelectorAll("#settingsNav [data-sec]")].map((s) => `instellingen/${(s as HTMLElement).dataset.sec}`),
    ...(await (await fetch("/api/uitbreidingen")).json()).pakketten.flatMap((p: any) => p.delen).filter((o: any) => o.scherm).map((o: any) => `deel/${o.id}`)]);
  expect(schermen.length).toBeGreaterThan(60); expect(schermen).toContain("nodes");
  const fout: string[] = [], rij = [...new Set(schermen)], gehad = new Set(rij);
  const meet = `(async () => { await window.stil(); await window.allesOpen(); const kijk = ${buitenKader}, terug = (${langereTekst}); const gewoon = kijk(), klaar = terug(), langer = kijk(); klaar(); return [...gewoon, ...langer.map((x) => "met langere tekst: " + x)]; })()`;
  // Een enkel onderdeel gaat naar de pagina van de Kluis; die heeft zijn eigen proeven. Met 204 blijft de browser waar hij is.
  await context.route(/\/kluis\//, (r) => r.fulfill({ status: 204 }));
  // Vier tabbladen naast elkaar.
  await Promise.all(Array.from({ length: 4 }, async () => {
    const p = await context.newPage(); await p.addInitScript(volgLaden); await p.route("**/api/cluster/status", (r) => r.fulfill({ json: CLUSTER }));
    await p.goto("/#vandaag"); await expect(p.locator("#app")).toBeVisible();
    for (let scherm; (scherm = rij.shift()); ) {
      await p.evaluate((h) => { location.hash = h; }, scherm);
      const [hier, verder] = await p.evaluate(`(async () => [await ${meet}, (${wijstNaar})()])()`) as string[][];
      for (const x of hier) fout.push(`#${scherm}: ${x}`);
      for (const h of verder) if (!gehad.has(h)) { gehad.add(h); rij.push(h); }
      // Vensters die je vanaf dit scherm opent.
      for (const knop of VENSTERS[scherm] ?? []) {
        await p.locator(knop).first().evaluate((e) => (e as HTMLElement).click(), null, { timeout: 3000 }); await expect(p.locator("dialog:modal"), `${scherm}: ${knop} opent een venster`).toBeVisible({ timeout: 3000 });
        for (const x of await p.evaluate(meet) as string[]) fout.push(`#${scherm}, venster ${knop}: ${x}`);
        await p.evaluate(() => { for (const d of document.querySelectorAll("dialog:modal")) (d as HTMLDialogElement).close(); }); await p.evaluate(() => (window as any).stil());
      }
    }
    await p.close();
  }));
  expect([...new Set(fout)].sort()).toEqual([]);
});
