/** De robot die facturen ophaalt (android/app/src/main/assets/facturen-robot.js) tegen een nagebootste leverancier. In de app roept FactuurRun.java hem aan. */
import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { lijst, MENU, VINKJE } from "../helpers/nep-leverancier.js";

const ROBOT = fs.readFileSync("android/app/src/main/assets/facturen-robot.js", "utf8"), PATROON = "download|\\bpdf\\b|\\.pdf", MEER = "toon meer|meer tonen", PDF = "%PDF-1.4\n% factuur\n";
const MAG = JSON.stringify({ domeinen: ["leverancier.test"] });
const robot = (page: Page) => {
  const js = (wat: string) => page.evaluate(`${ROBOT}\n;${wat}`) as Promise<string>, q = JSON.stringify;
  return { js, stand: async () => JSON.parse(await js(`__fr.stand(${MAG})`)), vul: (soort: string, w: string) => js(`__fr.vul(${q(soort)}, ${q(w)}, ${MAG})`), stuur: (soort: string) => js(`__fr.verstuur(${q(soort)}, ${MAG})`),
    lijst: async () => JSON.parse(await js(`__fr.lijst(${q(PATROON)}, ${q(MEER)})`)), verder: (s: { kenmerk: string }, soort: string) => js(`__fr.verderLijst(${q(PATROON)}, ${q(MEER)}, ${q(s.kenmerk)}, ${q(soort)})`) };
};
const zet = async (page: Page, html: string) => { await page.route("https://*.leverancier.test/**", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8"><body>${html}</body>` })); await page.goto("https://mijn.leverancier.test/"); };

test("inloggen in drie stappen: gebruikersnaam, wachtwoord en een code in losse vakjes", async ({ page }) => {
  await zet(page, `<a href="#" onclick="stap('mail')">Inloggen</a><div id="a"></div><script>
    // Zoals React: een waarde telt pas na een input-event.
    window.stap = (s) => { const a = document.getElementById('a'); a.innerHTML = s === 'mail' ? '<label>E-mail <input name=username></label><button type=button>Volgende</button>' : s === 'pw' ? '<input type=password><div role=alert></div><button type=button>Inloggen</button>'
      : s === 'code' ? '<p>Vul de code in</p>' + '<input maxlength=1 inputmode=numeric class=d>'.repeat(6) + '<button type=button>Bevestigen</button>' : '<a href="#">Uitloggen</a>';
      if (s !== 'mail') document.querySelector('body > a')?.remove();
      a.querySelectorAll('input').forEach((i) => i.addEventListener('input', () => { i.dataset.v = i.value; }));
      const k = a.querySelector('button'); if (k) k.onclick = () => { const v = [...a.querySelectorAll('input')].map((i) => i.dataset.v || '').join('');
        if (s === 'mail' && v === 'ik@bedrijf.test') stap('pw'); else if (s === 'pw') { if (v === 'geheim') stap('code'); else a.querySelector('[role=alert]').textContent = 'Onjuist wachtwoord'; } else if (s === 'code' && v === '482913') stap('klaar'); }; };</script>`);
  const r = robot(page); let st = await r.stand(); expect([st.pw, st.user, st.code, st.knop, st.uit]).toEqual([false, false, false, true, false]);
  await r.js("__fr.inlogKnop()"); st = await r.stand(); expect([st.user, st.userLeeg, st.pw, st.code]).toEqual([true, true, false, false]);
  await r.vul("gebruiker", "ik@bedrijf.test"); await r.stuur("gebruiker"); st = await r.stand(); expect([st.pw, st.code]).toEqual([true, false]);
  await r.vul("wachtwoord", "fout"); await r.stuur("wachtwoord"); st = await r.stand(); expect([st.pw, st.fout]).toEqual([true, "Onjuist wachtwoord"]);
  await r.vul("wachtwoord", "geheim"); await r.stuur("wachtwoord"); st = await r.stand(); expect([st.code, st.pw]).toEqual([true, false]);
  expect(await r.vul("code", "482913")).toBe("vakjes 6"); await r.stuur("code"); st = await r.stand(); expect([st.uit, st.code, st.pw, st.user]).toEqual([true, false, false, false]);
});

test("nooit invullen op een andere website, en geen knoppen die niet bedoeld zijn", async ({ page }) => {
  await zet(page, `<form><input type=password id=p><a href="#" onclick="window.k='uit'">Log uit en log opnieuw in</a><button type=button onclick="window.k='digid'">Login met DigiD</button><button type=button onclick="window.k='goed'">Inloggen</button></form>`);
  const r = robot(page); expect(await r.js(`__fr.vul("wachtwoord", "geheim", { domeinen: ["kpn.com"] })`)).toBe("andere website"); await expect(page.locator("#p")).toHaveValue("");
  await r.stuur("wachtwoord"); expect(await page.evaluate("window.k")).toBe("goed");
  await page.setContent('<main><button onclick="window.ak=1">Akkoord</button></main><footer><a href="#">Cookiebeleid</a></footer><input type=password>'); await r.stand(); expect(await page.evaluate("window.ak")).toBeUndefined();
  await page.setContent(`<div style="position:fixed;inset:0" id=c><h2>Cookies</h2><button onclick="document.getElementById('c').remove()">Alles weigeren</button><button onclick="window.ja=1">Accepteren</button></div><input type=password>`);
  await r.stand(); await expect(page.locator("#c")).toHaveCount(0); expect(await page.evaluate("window.ja")).toBeUndefined();
  for (const html of ["<input name=username><input name=postcode><input type=password>", "<input name=klantnummer inputmode=numeric><input type=password>"]) { await page.setContent(`<form>${html}</form>`); const st = await r.stand(); expect([st.pw, st.code]).toEqual([true, false]); }
});

const regels = (van: number, tot: number) => Array.from({ length: tot - van + 1 }, (_, n) => `<tr><td>Factuur 2026-${van + n}</td><td><button onclick="(window.d??=[]).push(${van + n})">Download PDF</button></td></tr>`).join("");
test("een lijst die traag uitklapt en een lijst met pagina's: elke factuur één keer", async ({ page }) => {
  await zet(page, ""); const r = robot(page), klik = async (s: { knoppen: { i: number; sleutel: string }[] }, van = 0) => { for (const k of s.knoppen.slice(van)) expect(await r.js(`__fr.klik(${k.i}, ${JSON.stringify(k.sleutel)})`)).toBe("ok"); };
  await page.setContent(`<table><tbody>${regels(1, 5)}</tbody></table><button id=meer>Toon meer</button>`);
  await page.evaluate((extra) => { const m = document.getElementById("meer")!, t = document.querySelector("table")!; m.onclick = () => { t.setAttribute("aria-busy", "true"); setTimeout(() => { t.tBodies[0].insertAdjacentHTML("beforeend", extra); t.removeAttribute("aria-busy"); m.remove(); }, 300); }; }, regels(6, 8));
  let s = await r.lijst(); expect([s.knoppen.length, s.meer]).toEqual([5, true]); await klik(s); expect(await r.verder(s, "meer")).toBe("ok"); expect((await r.lijst()).bezig).toBe(true);
  await expect.poll(async () => (await r.lijst()).knoppen.length).toBe(8); s = await r.lijst(); await klik(s, 5); expect([s.meer, s.volgende]).toEqual([false, false]); expect(await page.evaluate("window.d")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  await page.setContent(`<table><tbody>${regels(11, 13)}</tbody></table><nav class=pagination><a aria-label="Volgende" style="display:block;width:30px;height:30px">›</a></nav>`);
  await page.evaluate((extra) => { const a = document.querySelector("a")!; a.onclick = () => { document.querySelector("tbody")!.innerHTML = extra; a.parentElement!.setAttribute("aria-disabled", "true"); }; }, regels(14, 16));
  s = await r.lijst(); expect(s.volgende).toBe(true); expect(await r.verder(s, "volgende")).toBe("ok"); const n = await r.lijst(); expect(n.knoppen.length).toBe(3); expect(n.kenmerk).not.toBe(s.kenmerk); expect(n.volgende).toBe(false); expect(await r.verder(s, "volgende")).toBe("gewijzigd");
  await page.setContent('<form><button>Volgende</button></form><nav class=pagination><a aria-label="Volgende" href="https://ander.test/">›</a></nav>'); expect((await r.lijst()).volgende).toBe(false);
});

test("een pdf die de pagina zelf maakt komt met naam en nummer bij de app", async ({ page }) => {
  await zet(page, `<table><tr><td>Oktober</td><td><button aria-label="Factuur oktober downloaden" id=b>⬇</button></td></tr><tr><td>September</td><td><a href="/f/sep.pdf">Download PDF</a></td></tr><tr><td><a href="/details">Bekijk details</a></td></tr></table>`);
  await page.evaluate((pdf) => { const w = window as unknown as Record<string, unknown>; w.uit = []; w.FrBrug = { blob: (...a: unknown[]) => (w.uit as unknown[]).push(a) };
    document.getElementById("b")!.onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" })); a.download = "Factuur 2026-10.pdf"; document.body.append(a); a.click(); a.remove(); }; }, PDF);
  const r = robot(page), s = await r.lijst(); expect(s.knoppen.map((k: { href: string }) => k.href)).toEqual(["", "https://mijn.leverancier.test/f/sep.pdf"]);
  await r.js(`__fr.klik(0, ${JSON.stringify(s.knoppen[0].sleutel)}, 7)`); await expect.poll(() => page.evaluate("window.uit.length")).toBe(1);
  const [sleutel, data, naam, nummer] = (await page.evaluate("window.uit[0]")) as [string, string, string, number]; expect([sleutel, naam, nummer]).toEqual(["__SLEUTEL__", "Factuur 2026-10.pdf", 7]); expect(Buffer.from(data.split(",")[1], "base64").toString()).toBe(PDF);
  expect(await r.js("__fr.klik(99)")).toBe("weg");
});

test("zelf inloggen: het vinkje in een webcomponent gaat aan, en andere vinkjes niet", async ({ page }) => {
  await zet(page, `${VINKJE}<input name=code inputmode=numeric><mijn-vinkje id=a>Onthoud dit apparaat</mijn-vinkje><mijn-vinkje id=b>Stuur me reclame</mijn-vinkje><label><input type=checkbox id=c> Blijf ingelogd</label><div role=checkbox aria-checked=false id=d onclick="this.setAttribute('aria-checked','true')">Vertrouw deze browser</div>`);
  const r = robot(page); expect(await r.js(`__fr.onthoud(${MAG})`)).toBe("3"); expect(await r.js(`__fr.onthoud(${MAG})`)).toBe("0");
  expect(await page.evaluate("[a.checked, b.checked, c.checked, d.getAttribute('aria-checked')]")).toEqual([true, false, true, "true"]);
  expect(await r.js('__fr.onthoud({ domeinen: ["kpn.com"] })')).toBe("andere website");
});

test("facturen achter een plaatje of op een eigen pagina, en nooit de app van de leverancier", async ({ page }) => {
  await zet(page, VINKJE + MENU + lijst(3)); const r = robot(page), s = await r.lijst();
  expect(s.knoppen.map((k: { href: string; tekst: string }) => k.href || k.tekst)).toEqual(["https://mijn.leverancier.test/pdf/3.pdf", "Pdf bekijken", "Download"]);
  await page.evaluate((m) => { document.body.innerHTML = `${m}<main><h1>Factuur van € 42,35</h1><button onclick="window.pdf = 1">Download pdf</button><button onclick="window.pdf = 2">Betalen</button></main>`; }, MENU);
  expect(await r.js(`__fr.eerste(${JSON.stringify(PATROON)}, 4)`)).toBe("ok"); expect(await page.evaluate("window.pdf")).toBe(1);
  await page.setContent(`${MENU}<main>Geen facturen</main>`); expect(await r.js(`__fr.eerste(${JSON.stringify(PATROON)}, 5)`)).toBe("geen");
});

test("Cursor: facturen die bij Stripe staan, of achter het tabblad Invoices", async ({ page }) => {
  const { VOORBEELDEN } = await import("../../src/inkoop/websiteVoorbeelden.js"), v = VOORBEELDEN.find((x) => x.naam === "Cursor")!, js = JSON.stringify;
  const stripe = (n: number) => `https://invoice.stripe.com/i/acct_1Ab/live_${n}?s=ap`, balk = `<header><a href="/download">Download</a></header><nav><a href="#">Usage</a><a href="#">Billing &amp; Invoices</a></nav>`;
  await zet(page, `${balk}<main><h2>Invoices</h2><table>${[3, 2, 1].map((n) => `<tr><td>${n} dec 2026</td><td>$20.00</td><td><a target=_blank href="${stripe(n)}">View</a></td></tr>`).join("")}</table><a href="#">Manage in Stripe</a></main>`);
  const r = robot(page), knoppen = async () => JSON.parse(await r.js(`__fr.knoppen(${js(v.knoppen)}, 50)`)) as { href: string; tekst: string }[];
  expect((await knoppen()).map((k) => k.href)).toEqual([3, 2, 1].map(stripe));
  await page.setContent(`${balk}<main><button role=tab>Plan</button><button role=tab onclick="document.getElementById('v').innerHTML = '<button>Download</button><button>Download</button>'">Invoices</button><div id=v></div></main>`);
  expect(await r.js(`__fr.tel(${js(v.knoppen)})`)).toBe("0"); expect(await r.js(`__fr.menu(${js(v.menu)})`)).toBe("Invoices"); expect(await r.js(`__fr.tel(${js(v.knoppen)})`)).toBe("2");
});

test("het verslag noemt hoe de knoppen heten, en niets van wat er verder staat", async ({ page }) => {
  await zet(page, `${VINKJE}<main><p>Jansen, € 42,35</p><a href="/x">Factuur 2026-12 van jan@huis.test</a><a href="/y"><mijn-plaatje name="ui:file-pdf"></mijn-plaatje></a><button>Betalen</button></main>`);
  expect(await robot(page).js("__fr.wat()")).toBe("link: Factuur ####-## van (mailadres)\nlink: plaatje ui:file-pdf\nknop: Betalen");
});
