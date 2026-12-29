/** Geheim versturen: een tekst of bestand met een link die vanzelf ophoudt. De cloud kan de inhoud nooit lezen, en telt pas als iemand het echt opent. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "geheimlink-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { mijnDeellinks } = await import("../src/deellinks.js");
const { overzicht } = await import("../src/rollen/toegang.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { geheimRonde, haal, MAX_GEHEIMEN } = await import("../src/geheimlink/opslag.js");
const { resetRateLimitsForTests } = await import("../src/security/rateLimit.js");
const { FEATURES } = await import("../src/cluster/updates.js");
const { purgeKluis } = await import("../src/kluis/routes.js");
// @ts-expect-error gewone browsercode zonder typen
const { DEEL, maakGeheim, openDeel, openKop, sleutels, uitLink, vanBestand } = await import("../web/shared/geheimlink.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", lidId = 0;
const UUR = 3600_000, PAD = "/api/kluis/geheimlinks", GEHEIM = "Wachtwoord: Zomer-in-Zeeland-42 ✓";
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(payload instanceof Uint8Array ? { "content-type": "application/octet-stream" } : {}) } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
/** Wat het toestel van de afzender doet, tegen deze server. */
const stuurAls = (token: string) => async (method: string, url: string, body?: unknown) => { const r = await call(method, url, body instanceof Uint8Array ? Buffer.from(body) : body, token); if (r.statusCode !== 200) throw Object.assign(new Error(r.json().error), { status: r.statusCode }); return r.json(); };
interface Opties { tekst?: string; bestand?: unknown; wachtwoord?: string; uren?: number; keer?: number | null; toon?: boolean; verberg?: boolean; label?: string; token?: string }
const maak = ({ token = eigenaar, ...o }: Opties = {}): Promise<{ id: string; link: string; tot: number }> => maakGeheim({ ...(o.bestand ? {} : { tekst: GEHEIM }), label: "Tekst", uren: 24, keer: 1, toon: true, ...o }, { stuur: stuurAls(token) });
/** Wat de browser van de ander doet, zonder account. */
const delenVan = (link: string) => { const u = new URL(link); return { pad: u.pathname, sleutel: uitLink(u.hash) as Uint8Array }; };
const kaart = () => crypto.randomBytes(32).toString("base64url");
const vraag = async (link: string, k: string, wachtwoord = "", kop: Record<string, string> = {}) => { const { pad, sleutel } = delenVan(link); return app.inject({ method: "POST", url: `${pad}/open`, payload: { bewijs: (await sleutels(sleutel, wachtwoord)).bewijs, kaart: k }, headers: kop }); };
const lees = async (link: string, k = kaart(), wachtwoord = "") => { const r = await vraag(link, k, wachtwoord); assert.equal(r.statusCode, 200, r.body); return openKop((await sleutels(delenVan(link).sleutel, wachtwoord)).kop, r.json().kop); };
const pagina = (link: string, kop: Record<string, string> = {}) => app.inject({ method: "GET", url: delenVan(link).pad, headers: kop });
const mijn = async (id: string, token = eigenaar) => (await doe("GET", PAD, undefined, token)).items.find((g: { id: string }) => g.id === id);

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); eigenaar = createToken(); await doe("PUT", "/api/uitbreidingen/geheimlink", { aan: true, anderen: true });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token; lidId = db.prepare("SELECT id FROM users WHERE name = 'Lid'").pluck().get() as number;
  await doe("PUT", "/api/uitbreidingen/geheimlink", { aan: true }, lid);
});
beforeEach(() => { for (const t of ["geheimlinks", "geheimlink_keren", "kluis_delen", "meldingen"]) db.prepare(`DELETE FROM ${t}`).run(); db.prepare("DELETE FROM settings WHERE key LIKE 'geheimlink:%'").run(); setSetting("file_links", "on"); resetRateLimitsForTests(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("één keer te openen: kijken telt niet, openen wel, en daarna is het weg", async () => {
  assert.ok(FEATURES.includes("geheimlink-v1")); const g = await maak(), { pad } = delenVan(g.link);
  assert.match(g.link, /\/d\/geheim\/[\w-]{22}#[\w-]{43}$/);
  for (let i = 0; i < 3; i++) { const p = await pagina(g.link); assert.equal(p.statusCode, 200); assert.match(p.body, /Je kunt het één keer openen/); assert.match(p.body, /stuurt je iets dat alleen voor jou bedoeld is/); assert.equal(p.headers["cache-control"], "private, no-store"); assert.equal(p.headers["referrer-policy"], "no-referrer"); assert.match(String(p.headers["content-security-policy"]), /script-src 'self'; connect-src 'self'/); }
  assert.equal((await mijn(g.id)).geopend, 0, "een chatprogramma dat de link bekijkt, maakt hem niet op");
  // Wie alleen het stuk voor het hekje heeft, krijgt niets en maakt ook niets op.
  assert.equal((await app.inject({ method: "POST", url: `${pad}/open`, payload: { bewijs: kaart(), kaart: kaart() } })).statusCode, 403); assert.equal((await app.inject({ method: "POST", url: `${pad}/open`, payload: {} })).statusCode, 400); assert.equal((await mijn(g.id)).geopend, 0);
  const k = kaart(); assert.deepEqual(await lees(g.link, k), { tekst: GEHEIM, verberg: false }); assert.deepEqual(await lees(g.link, k), { tekst: GEHEIM, verberg: false }, "viel het antwoord weg, dan mag dezelfde pagina het nog eens vragen");
  let nu = await mijn(g.id); assert.equal(nu.geopend, 1); assert.equal(nu.op, true);
  assert.equal((await vraag(g.link, kaart())).statusCode, 410); const op = await pagina(g.link); assert.equal(op.statusCode, 410); assert.match(op.body, /Was jij dat niet\?/);
  geheimRonde(); assert.ok(haal(g.id)!.kop, "zolang de pagina open mag staan blijft het er"); geheimRonde(Date.now() + 11 * 60_000); assert.equal(haal(g.id)!.kop, null, "daarna is de inhoud gewist"); assert.equal((await vraag(g.link, k)).statusCode, 410);
  nu = await mijn(g.id); assert.equal(nu.geopend, 1); geheimRonde(Date.now() + 25 * UUR); assert.equal(haal(g.id), undefined);
  // De melding staat in de lijst, en gaat niet naar de telefoon of de computer.
  const m = db.prepare("SELECT titel, tekst, lijst, telefoon, computer, link FROM meldingen").all() as Record<string, unknown>[]; assert.equal(m.length, 1); assert.equal(m[0]!.titel, "Je geheim is geopend"); assert.equal(m[0]!.telefoon, 0); assert.equal(m[0]!.computer, 0); assert.equal(m[0]!.lijst, 1);
});

test("de cloud krijgt de inhoud, de sleutel en het wachtwoord nergens te zien", async () => {
  const g = await maak({ wachtwoord: "vlinder-tas-98", verberg: true }), hekje = new URL(g.link).hash.slice(1), nummer = delenVan(g.link).pad.split("/").at(-1)!;
  await lees(g.link, kaart(), "vlinder-tas-98"); db.pragma("wal_checkpoint(TRUNCATE)");
  const alles: string[] = []; const loop = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) loop(p); else alles.push(p); } }; loop(tmp);
  for (const f of alles) { const b = fs.readFileSync(f); for (const w of ["Zomer-in-Zeeland", hekje, nummer, "vlinder-tas"]) assert.ok(!b.includes(w), `${w} staat in ${path.relative(tmp, f)}`); }
});

test("met een wachtwoord: zonder of met een fout wachtwoord gaat er niets open, en raden stopt", async () => {
  const g = await maak({ wachtwoord: " Vlinder tas ", keer: 3 }); assert.match((await pagina(g.link)).body, /type="password"/);
  assert.match((await vraag(g.link, kaart())).json().error, /wachtwoord klopt niet/); assert.equal((await vraag(g.link, kaart(), "vlinder tas")).statusCode, 403); assert.equal((await mijn(g.id)).geopend, 0);
  assert.equal((await lees(g.link, kaart(), "Vlinder tas")).tekst, GEHEIM, "spaties eromheen maken niet uit"); assert.match((await pagina(g.link)).body, /nog 2 keer openen/);
  let code = 0; for (let i = 0; i < 12 && code !== 429; i++) code = (await vraag(g.link, kaart(), `gok ${i}`)).statusCode; assert.equal(code, 429);
});

test("een bestand gaat in delen, komt heel aan en verdwijnt van de schijf", async () => {
  const data = crypto.randomBytes(DEEL + 5), g = await maak({ bestand: vanBestand(new Blob([data]), "Loonstrook mei.pdf"), label: "Bestand", keer: 2 }), { pad, sleutel } = delenVan(g.link), k = kaart();
  const rijen = db.prepare("SELECT n, path, size FROM kluis_delen WHERE item_id = ? ORDER BY n").all(g.id) as { n: number; path: string; size: number }[]; assert.deepEqual(rijen.map((r) => r.size), [DEEL + 16, 21]);
  assert.equal((await app.inject({ url: `${pad}/deel/0`, headers: { "x-kaart": k } })).statusCode, 410, "eerst openen");
  const r = (await vraag(g.link, k)).json(), key = await sleutels(sleutel); assert.equal(r.delen, 2); assert.deepEqual(await openKop(key.kop, r.kop), { naam: "Loonstrook mei.pdf", grootte: DEEL + 5 });
  const delen = await Promise.all([0, 1].map(async (n) => (await app.inject({ url: `${pad}/deel/${n}`, headers: { "x-kaart": k } })).rawPayload)); assert.equal((await app.inject({ url: `${pad}/deel/0` })).statusCode, 410);
  assert.ok(Buffer.concat(await Promise.all(delen.map((d, n) => openDeel(key.inhoud, n, 2, d)))).equals(data)); await assert.rejects(openDeel(key.inhoud, 1, 2, delen[0]), "verwisselen valt op"); await assert.rejects(openDeel(key.inhoud, 0, 1, delen[0]), "afkappen valt op");
  // Een lege kluis of het opruimen van de kluis raakt een verstuurd bestand niet.
  purgeKluis(Date.now() + 40 * 24 * UUR); assert.equal(db.prepare("SELECT COUNT(*) FROM kluis_delen").pluck().get(), 2);
  const opSchijf = () => rijen.filter((x) => fs.existsSync(path.join(tmp, x.path))).length; assert.equal(opSchijf(), 2); await doe("DELETE", `${PAD}/${g.id}`); assert.equal(opSchijf(), 0); assert.equal((await pagina(g.link)).statusCode, 404); assert.equal(db.prepare("SELECT COUNT(*) FROM geheimlink_keren").pluck().get(), 0);
});

test("een bestand dat half bleef steken werkt niet, en gaat na een dag weg", async () => {
  let n = 0; const id: string[] = []; const stuur = stuurAls(eigenaar);
  await assert.rejects(maakGeheim({ bestand: vanBestand(new Blob([crypto.randomBytes(DEEL * 2)]), "x"), label: "Bestand", uren: 24, keer: 1, toon: true }, { stuur: (m: string, u: string, b: unknown) => { if (m === "POST") id.push((b as { id: string }).id); if (m === "PUT" && n++) throw new Error("weg"); if (m === "DELETE") return Promise.reject(new Error("ook weg")); return stuur(m, u, b); } }), /weg/);
  assert.equal(haal(id[0]!)!.klaar, 0); assert.equal((await doe("GET", PAD)).items.length, 0); geheimRonde(Date.now() + 23 * UUR); assert.ok(haal(id[0]!)); db.prepare("UPDATE geheimlinks SET expires = expires + ?").run(90 * 24 * UUR);
  geheimRonde(Date.now() + 25 * UUR); assert.equal(haal(id[0]!), undefined); assert.equal(db.prepare("SELECT COUNT(*) FROM kluis_delen").pluck().get(), 0);
  // Stoppen halverwege haalt het meteen weg.
  await assert.rejects(maakGeheim({ bestand: vanBestand(new Blob(["abc"]), "x"), label: "Bestand", uren: 24, keer: 1, toon: true }, { stuur, gestopt: () => true }), /Gestopt/); await new Promise((r) => setTimeout(r, 50)); assert.equal(db.prepare("SELECT COUNT(*) FROM geheimlinks").pluck().get(), 0);
});

test("de afzender kan zijn eigen link bekijken zonder dat het telt, en zijn naam weglaten", async () => {
  const g = await maak({ toon: false }), ik = { cookie: `session=${eigenaar}`, authorization: `Bearer ${eigenaar}` }; const p = await pagina(g.link, ik); assert.match(p.body, /Kijken telt voor jou niet mee/);
  const naam = db.prepare("SELECT name FROM users WHERE id = 1").pluck().get() as string; assert.ok(!(await pagina(g.link)).body.includes(`<b>${naam}</b>`)); assert.match((await pagina(g.link)).body, /Iemand stuurt je iets/);
  assert.equal((await vraag(g.link, kaart(), "", ik)).statusCode, 200); assert.equal((await mijn(g.id)).geopend, 0); assert.equal((await lees(g.link)).tekst, GEHEIM);
});

test("zo vaak als nodig, en verlopen is verlopen", async () => {
  const g = await maak({ keer: null, uren: 1 }); for (let i = 0; i < 5; i++) await lees(g.link); const nu = await mijn(g.id); assert.equal(nu.geopend, 5); assert.equal(nu.op, false); geheimRonde(Date.now() + 30 * 60_000); assert.ok(haal(g.id)!.kop); assert.equal(db.prepare("SELECT COUNT(*) FROM geheimlink_keren").pluck().get(), 0, "oude pagina's worden vergeten");
  db.prepare("UPDATE geheimlinks SET expires = ?").run(Date.now() - 1); assert.equal((await pagina(g.link)).statusCode, 404); assert.equal((await vraag(g.link, kaart())).statusCode, 404); assert.equal(await mijn(g.id), undefined); geheimRonde(); assert.equal(haal(g.id), undefined);
});

test("links uit, het onderdeel uit, of een regel: dan werkt er niets", async () => {
  const g = await maak({ keer: null }); setSetting("file_links", "off"); assert.equal((await pagina(g.link)).statusCode, 404); await assert.rejects(maak(), /staat uit/); assert.equal((await doe("GET", PAD)).linksAan, false); setSetting("file_links", "on"); assert.equal((await pagina(g.link)).statusCode, 200);
  await doe("PUT", "/api/uitbreidingen/geheimlink", { aan: false }); assert.equal((await pagina(g.link)).statusCode, 404); assert.ok((await call("GET", PAD)).statusCode >= 400); await doe("PUT", "/api/uitbreidingen/geheimlink", { aan: true });
  await doe("PUT", "/api/beleid", { id: "link-einddatum", stand: "verplicht", waarde: 1 }); await assert.rejects(maak({ uren: 48 }), /hooguit 1 dag werken/); assert.equal((await doe("GET", PAD)).hooguit, 1); await maak({ uren: 24 }); await doe("PUT", "/api/beleid", { id: "link-einddatum", stand: "vrij" });
});

test("iedereen ziet en stopt alleen zijn eigen geheimen; de eigenaar kan een link van een ander intrekken", async () => {
  const g = await maak({ token: lid, label: "Van Lid" }); assert.equal(await mijn(g.id), undefined); assert.equal((await mijn(g.id, lid)).naam, "Van Lid"); await fout(404, "DELETE", `${PAD}/${g.id}`); await fout(404, "PUT", `${PAD}/${g.id}/delen/0`, Buffer.alloc(20));
  assert.ok(overzicht().links.some((l) => l.soort === "geheim" && l.id === g.id)); assert.deepEqual(mijnDeellinks(lidId).map((l) => [l.soort, l.naam, l.weg]), [["geheim", "Van Lid", `${PAD}/${g.id}`]]);
  await doe("DELETE", `/api/toegang/geheim/${g.id}`); assert.equal((await pagina(g.link)).statusCode, 404); await fout(404, "DELETE", `/api/toegang/geheim/${g.id}`);
  const log = db.prepare("SELECT soort, detail FROM cloud_log WHERE detail = 'geheim' ORDER BY id").all() as { soort: string }[]; assert.ok(log.some((r) => r.soort === "link-bij"));
});

test("hetzelfde verzoek twee keer maakt één geheim, en er is een grens", async () => {
  const b = { id: crypto.randomUUID(), token: crypto.randomBytes(16).toString("base64url"), soort: "tekst", naam: " Wifi \n buren ", kop: "A".repeat(100), bewijs: kaart(), slot: false, toon: true, delen: 0, uren: 24, keer: 1 };
  const een = await doe("POST", PAD, b), twee = await doe("POST", PAD, b); assert.deepEqual(een, twee); assert.equal((await doe("GET", PAD)).items.length, 1); assert.equal((await mijn(b.id)).naam, "Wifi buren"); assert.ok(!JSON.stringify(een).includes(b.token));
  await fout(409, "POST", PAD, { ...b, token: crypto.randomBytes(16).toString("base64url") }); await fout(409, "POST", PAD, b, lid); await fout(400, "POST", PAD, { ...b, id: crypto.randomUUID(), soort: "bestand" }); await fout(400, "POST", PAD, { ...b, id: crypto.randomUUID(), keer: 0 });
  const zet = db.prepare("INSERT INTO geheimlinks (id,user_id,token_hash,soort,naam,bewijs,created,expires) VALUES (?,1,?,'tekst','x','x',0,?)"); for (let i = 1; i < MAX_GEHEIMEN; i++) zet.run(`vol-${i}`, `vol-${i}`, Date.now() + UUR); await assert.rejects(maak(), /100 geheimen/);
});

test("je eigen standaardkeuzes, de export, en alles weg met het account", async () => {
  const k = { uren: 24, keer: 3, verberg: true, toon: false }; assert.deepEqual((await doe("GET", PAD, undefined, lid)).keuzes, { uren: null, keer: 1, verberg: false, toon: true }); await doe("PUT", `${PAD}/keuzes`, k, lid); assert.deepEqual((await doe("GET", PAD, undefined, lid)).keuzes, k); await fout(400, "PUT", `${PAD}/keuzes`, { ...k, uren: 0 }, lid);
  const g = await maak({ token: lid, bestand: vanBestand(new Blob(["hallo"]), "a.txt") }); await lees(g.link); await doe("DELETE", `/api/users/${lidId}`, { confirm: "lid" }); for (const t of ["geheimlinks", "geheimlink_keren", "kluis_delen"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t} WHERE user_id = ?`).pluck().get(lidId), 0, t);
  assert.equal(db.prepare("SELECT COUNT(*) FROM settings WHERE key = ?").pluck().get(`geheimlink:${lidId}`), 0); assert.equal((await pagina(g.link)).statusCode, 404);
});

test("het scherm hoort wat er mag met een vertrouwelijk bestand", async () => {
  const regel = async () => (await doe("GET", PAD)).vertrouwelijk, zet = (id: string, waarde: string | number | null) => zetBeleid("cloud", { [id]: waarde === null ? null : { stand: "verplicht", waarde } });
  assert.deepEqual(await regel(), { mag: true, dagen: 7 }); zet("label-dagen", 3); zet("label-link", "niet"); assert.deepEqual(await regel(), { mag: false, dagen: 3 });
  zet("label-dagen", null); zet("label-link", null); assert.deepEqual(await regel(), { mag: true, dagen: 7 });
});
