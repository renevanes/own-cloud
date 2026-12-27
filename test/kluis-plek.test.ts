/** Bestanden en Kluis naast elkaar: Kluismappen, soorten documenten en wat er op slot moet (src/kluis/plek.ts, web/kluis/plek.js). */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kluisplek-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { SOORTEN, eigenWoorden, soortZoeker } = await import("../src/kluis/soorten.js");
const { kluisgedrag } = await import("../src/kluis/gedrag.js");
const laad = (naam: string): Promise<any> => import(new URL(`../web/${naam}.js`, import.meta.url).href);
const G = await laad("kluis/geheim"), P = await laad("kluis/plek"), T = await laad("kluis/terug"), S = await laad("shared/kluissoorten");

let app: Awaited<ReturnType<typeof buildApp>>, token = "", ander = "", open: any;
const roep = (method: string, url: string, body?: unknown, wie = token) => app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${wie}`, ...(Buffer.isBuffer(body) ? { "content-type": "application/octet-stream" } : {}) } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r; };
const json = async (method: string, url: string, body?: unknown, wie = token) => ok(await roep(method, url, body, wie)).json();
const map = async (naam: string, ouder?: number) => (await json("POST", "/api/bestanden/map", { naam, ...(ouder ? { map: ouder } : {}) })).id as number;
async function bestand(naam: string, inhoud: string | Buffer, inMap?: number): Promise<number> {
  const grens = "----test", kop = `--${grens}\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
  const r = ok(await app.inject({ method: "POST", url: `/api/bestanden/upload${inMap ? `?map=${inMap}` : ""}`, payload: Buffer.concat([Buffer.from(kop), Buffer.from(inhoud), Buffer.from(`\r\n--${grens}--\r\n`)]), headers: { authorization: `Bearer ${token}`, "content-type": `multipart/form-data; boundary=${grens}` } })).json();
  assert.ok(r[0].id, JSON.stringify(r)); return r[0].id;
}
const wacht = () => json("GET", "/api/kluis/wacht"), namen = (l: any[]) => l.map((f) => f.naam).sort(), kluismap = (id: number, kluis = true) => json("PUT", `/api/kluis/plek/map/${id}`, { kluis });
const inBestanden = (id: number) => db.prepare("SELECT 1 FROM files WHERE id = ? AND deleted_at IS NULL").get(id) !== undefined;

/** Wat de kluispagina doet, zonder scherm. */
const items = new Map<string, any>(); let stopNa = Infinity, gelezen = 0;
const api = async (method: string, url: string, body?: unknown) => {
  const r = await roep(method, url, body instanceof Uint8Array ? Buffer.from(body) : body); if (r.statusCode >= 300) throw Object.assign(new Error(r.json().error), { status: r.statusCode });
  if (url.startsWith("/api/kluis/bron/deel/")) gelezen++;
  return /json/.test(String(r.headers["content-type"])) ? r.json() : new Uint8Array(r.rawPayload);
};
const kop = async (id: string, versie: number, delen: number, inhoud: any) => { await api("PUT", `/api/kluis/items/${id}`, { kop: await open.kop(id, versie, inhoud), versie, delen }); const i = { ...inhoud, id, versie, delen, weg: null }; items.set(id, i); return i; };
const k = {
  items: () => items, api, titel: (i: any) => i.naam, mapnaam: (s: string) => S.KLUISSOORTEN[s].map, stop: () => gelezen >= stopNa, haal: (p: string) => api("GET", p),
  schrijf: (a: any, erbij?: any) => { if (!erbij) return kop(crypto.randomUUID(), 1, 0, a); const { id, versie, delen, weg: _, ...inhoud } = a; return kop(id, versie + 1, delen, { ...inhoud, ...erbij }); },
  async zet(blob: Blob, naam: string, extra: object) {
    const sleutel = G.bestandSleutel(), id = crypto.randomUUID(), delen = G.aantalDelen(blob.size), doos = await G.inhoud(sleutel, id, delen), i = await kop(id, 1, delen, { soort: "bestand", naam, grootte: blob.size, sleutel, ...extra });
    for (let n = 0; n < delen; n++) await api("PUT", `/api/kluis/items/${id}/delen/${n}`, await doos.dicht(n, new Uint8Array(await blob.slice(n * G.DEEL, (n + 1) * G.DEEL).arrayBuffer())));
    return i;
  },
  wis: async (i: any) => { await api("DELETE", `/api/kluis/items/${i.id}`); items.set(i.id, { ...i, weg: Date.now() }); },
};
/** Waar alles in de Kluis staat: "Medisch/uitslag.pdf". */
const inKluis = () => { const pad = (i: any): string => (i.in ? `${pad(items.get(i.in))}/` : "") + i.naam; return [...items.values()].filter((i) => !i.weg && i.soort === "bestand").map(pad).sort(); };
const leeg = async () => { for (const i of items.values()) if (!i.weg) await k.wis(i); items.clear(); gelezen = 0; stopNa = Infinity; for (const f of db.prepare("SELECT id FROM files WHERE parent_id IS NULL AND deleted_at IS NULL").pluck().all() as number[]) await roep("DELETE", `/api/bestanden/${f}`); };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  await json("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false });
  ander = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: "lid", password: "lid-wachtwoord-1" } })).json().token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een soort herken je aan woorden in de naam, met of zonder accenten en streepjes", () => {
  const zoek = soortZoeker(eigenWoorden("Tante Truus, dagboek;\n café ,, "));
  for (const [naam, soort] of [["Paspoort Rene.pdf", "identiteit"], ["kopie_ID-kaart_2025.jpg", "identiteit"], ["BSN.txt", "identiteit"], ["Pincode2.txt", "codes"], ["2025medisch dossier.pdf", "medisch"], ["patiëntenbrief.pdf", "medisch"], ["Loonstrook jan.pdf", "geld"], ["Koopakte.pdf", "wonen"], ["Akte.pdf", "akten"],
    ["brief van tante truus.docx", "eigen"], ["Dagboek paspoort.md", "eigen"], ["CAFE.pdf", "eigen"], ["aktetas.jpg", null], ["video.mp4", null], ["politie.pdf", null], ["vakantie.jpg", null], ["", null]] as const) assert.equal(zoek(naam), soort, naam);
  assert.deepEqual(eigenWoorden("a, a ,;\n---, b"), ["a", "b"]);
  // Zonder eigen woorden past er ook niets vanzelf bij.
  assert.equal(soortZoeker([])("dagboek.md"), null);
});
test("de keuzes en soorten zijn op de server en op het scherm dezelfde", () => {
  assert.deepEqual(Object.keys(S.KLUISSOORTEN).sort(), [...Object.keys(SOORTEN), "eigen"].sort());
  assert.deepEqual(S.KLUISSTANDAARD, kluisgedrag.STANDAARD);
});

test("zonder Kluis verandert er niets aan Bestanden", async () => {
  const m = await map("Medisch"); await bestand("paspoort.pdf", "p");
  assert.match(ok(await roep("PUT", `/api/kluis/plek/map/${m}`, { kluis: true }), 409).json().error, /Maak eerst je Kluis/);
  assert.equal((await json("GET", "/api/bestanden")).kluis, undefined); assert.equal((await json("GET", "/api/kluis/plek")).bestaat, false);
  const g = await G.maakKluis("paarse-olifant-fietst-42"); await json("POST", "/api/kluis", g.verzoek); open = await G.openKluis((await json("GET", "/api/kluis")).id, g.hoofd); await leeg();
});

test("wat in een Kluismap komt wacht, en gaat met zijn mappen op slot; de map blijft in Bestanden staan", async () => {
  const m = await map("Medisch"), sub = await map("Bloed", m), groot = crypto.randomBytes(5_000_000); await kluismap(m);
  const a = await bestand("a.txt", "een", m), b = await bestand("b.bin", groot, sub); await bestand("gewoon.txt", "x");
  const lijst = await json("GET", "/api/bestanden"); assert.deepEqual(lijst.kluis, { wacht: 2 }); assert.equal(lijst.items.find((f: any) => f.id === m).kluis, true); assert.equal(lijst.items.find((f: any) => f.naam === "gewoon.txt").kluis, undefined);
  assert.equal((await json("GET", `/api/bestanden?map=${sub}`)).kluismap, m);
  let w = await wacht(); assert.deepEqual(namen(w.items), ["a.txt", "b.bin"]); assert.deepEqual(w.items.find((f: any) => f.id === b).mappen, [{ id: m, name: "Medisch" }, { id: sub, name: "Bloed" }].map(({ id, name }) => ({ id, naam: name })));
  // Afgebroken na het eerste bestand: de rest staat er nog, en de volgende keer gaat alleen die mee.
  stopNa = 1; await assert.rejects(P.zetErbij(k, w.items), /De rest staat nog in Bestanden/); assert.equal(inBestanden(a), false); assert.equal(inBestanden(b), true); stopNa = Infinity;
  w = await wacht(); let laatste = 0; assert.deepEqual(await P.zetErbij(k, w.items, { voortgang: (_: string, p: number) => { laatste = p; } }), { aantal: 1, mis: [] }); assert.ok(laatste > 50);
  assert.deepEqual(inKluis(), ["Medisch/Bloed/b.bin", "Medisch/a.txt"]); assert.deepEqual((await wacht()).items, []); assert.ok(inBestanden(m) && inBestanden(sub)); assert.deepEqual((await json("GET", "/api/bestanden")).kluis, { wacht: 0 });
  const i = [...items.values()].find((x) => x.naam === "b.bin"), doos = await G.inhoud(i.sleutel, i.id, i.delen), delen = []; for (let n = 0; n < i.delen; n++) delen.push(await doos.open(n, await api("GET", `/api/kluis/items/${i.id}/delen/${n}`)));
  assert.ok(Buffer.concat(delen).equals(groot));
  // Zelfde naam, andere inhoud: allebei houden. Uit de prullenbak teruggezet: die inhoud is er al en gaat niet nog een keer.
  await bestand("a.txt", "twee", m); ok(await roep("POST", `/api/bestanden/${b}/terugzetten`)); gelezen = 0; await P.zetErbij(k, (await wacht()).items);
  assert.deepEqual(inKluis(), ["Medisch/Bloed/b.bin", "Medisch/a (2).txt", "Medisch/a.txt"]); assert.equal(gelezen, 1); assert.equal(inBestanden(b), false);
  await leeg();
});

test("is een bestand intussen gewijzigd, dan blijft het staan en komt er geen oude kopie in de Kluis", async () => {
  const m = await map("Map"); await kluismap(m); const id = await bestand("x.txt", "oud", m), { items: l } = await wacht();
  assert.deepEqual(await P.zetErbij(k, [{ ...l[0], sha: "0".repeat(64) }]), { aantal: 0, mis: ["x.txt"] }); assert.ok(inBestanden(id)); assert.deepEqual(inKluis(), []);
  // Net na het lezen gewijzigd: de kopie in de Kluis gaat weer weg.
  const echt = k.zet; k.zet = async (...a) => { const i = await echt(...a); db.prepare("UPDATE files SET sha256 = ? WHERE id = ?").run("1".repeat(64), id); return i; };
  try { assert.deepEqual(await P.zetErbij(k, l), { aantal: 0, mis: ["x.txt"] }); } finally { k.zet = echt; } assert.ok(inBestanden(id)); assert.deepEqual(inKluis(), []);
  // Een kopie die niet compleet is of van iets anders, telt niet als bewijs.
  const los = await kop(crypto.randomUUID(), 1, 1, { soort: "bestand", naam: "half" }), r = await json("POST", "/api/kluis/bron/weg", { bestanden: [{ id, sha: "1".repeat(64), item: los.id }], definitief: true }); assert.deepEqual(r, { weg: [], bleef: [id] }); assert.ok(inBestanden(id));
  await leeg();
});

test("per soort document kies je waar het hoort; wat je laat staan komt niet terug in de lijst", async () => {
  const p = await bestand("Paspoort.pdf", "p"), l = await bestand("Loonstrook.pdf", "l"), d = await bestand("Dagboek.txt", "d"); await bestand("Vakantie.jpg", "v");
  assert.deepEqual(namen((await wacht()).items), ["Paspoort.pdf"]);
  ok(await roep("PUT", "/api/settings/kluisgedrag", { geld: "kluis", identiteit: "bestanden" })); assert.deepEqual((await json("PUT", "/api/kluis/plek/woorden", { woorden: "dagboek,, Dagboek " })).woorden, "dagboek");
  assert.deepEqual((await wacht()).items.map((f: any) => [f.naam, f.soort]), [["Loonstrook.pdf", "geld"], ["Dagboek.txt", "eigen"]]);
  await json("PUT", "/api/kluis/plek/blijft", { ids: [d], blijft: true }); const w = (await wacht()).items; assert.deepEqual(namen(w), ["Loonstrook.pdf"]);
  await P.zetErbij(k, w, { definitief: true }); assert.deepEqual(inKluis(), ["Geld/Loonstrook.pdf"]); assert.equal(db.prepare("SELECT 1 FROM files WHERE id = ?").get(l), undefined, "definitief weg");
  await json("DELETE", "/api/kluis/plek/blijft"); assert.deepEqual(namen((await wacht()).items), ["Dagboek.txt"]);
  // Zelf een map gekozen gaat voor. De volgende van dezelfde soort komt in dezelfde map, ook als die anders heet.
  const eigen = await k.schrijf({ soort: "map", naam: "Van mij" }); await P.zetErbij(k, (await wacht()).items, { doel: eigen.id }); assert.ok(inKluis().includes("Van mij/Dagboek.txt"));
  await k.schrijf([...items.values()].find((i) => i.voor === "geld"), { naam: "Salaris" }); await bestand("Loonstrook feb.pdf", "2"); await P.zetErbij(k, (await wacht()).items); assert.ok(inKluis().includes("Salaris/Loonstrook feb.pdf"));
  await json("PUT", "/api/settings/kluisgedrag", { geld: null, identiteit: null }); await json("PUT", "/api/kluis/plek/woorden", { woorden: "" }); assert.ok(inBestanden(p)); await leeg();
});

test("de soort die je bij Papieren koos telt, ook als de naam niets zegt", async () => {
  const scan = await bestand("scan-0012.pdf", "s"), polis = await bestand("Medisch dossier.pdf", "d"), los = await bestand("scan-0013.pdf", "t");
  const papier = (id: number, soort: string, status = "goed") => db.prepare("INSERT INTO papieren (id, user_id, status, bron, ding, file_id, naam, soort, gemaakt, gewijzigd) VALUES (?, 1, ?, 'bestand', ?, ?, '', ?, 0, 0)").run(crypto.randomUUID(), status, id, id, soort);
  const teller = async () => (await json("GET", "/api/bestanden")).kluis.wacht; assert.equal(await teller(), 1);
  papier(scan, "zorg"); papier(polis, "belasting"); papier(los, "zorg", "nieuw"); // nog niet nagekeken telt niet
  assert.deepEqual((await wacht()).items.map((f: any) => [f.naam, f.soort]), [["scan-0012.pdf", "medisch"]]); assert.equal((await json("GET", `/api/kluis/naast/bestand/${scan}`)).soort, "medisch");
  await json("PUT", "/api/kluis/plek/blijft", { ids: [scan], blijft: true }); assert.deepEqual((await wacht()).items, []); assert.equal((await json("GET", `/api/kluis/naast/bestand/${scan}`)).soort, "medisch");
  db.prepare("DELETE FROM papieren").run(); await json("PUT", "/api/kluis/plek/blijft", { ids: [scan], blijft: false }); await leeg();
});

test("wat gedeeld is gaat niet vanzelf op slot, en een Kluismap kun je niet delen", async () => {
  const g = await map("Gezin"), p = await bestand("Paspoort kind.pdf", "p", g), leden = await json("GET", "/api/sharing/people"), deel = (id: number) => roep("POST", "/api/sharing", { kind: "file", resourceId: id, member: leden[0].address, role: "read" });
  assert.equal((await wacht()).items.length, 1); ok(await deel(g)); assert.equal((await wacht()).items.length, 0);
  assert.match(ok(await roep("PUT", `/api/kluis/plek/map/${g}`, { kluis: true }), 409).json().error, /wordt gedeeld/); assert.equal((await json("GET", `/api/kluis/naast/bestand/${p}`)).gedeeld, true);
  const m = await map("Geheim"), sub = await map("Diep", m), boven = await map("Boven"); await kluismap(m);
  for (const id of [m, sub]) assert.match(ok(await deel(id), 409).json().error, /hoort in je Kluis/);
  await json("PUT", "/api/gebruik", { soort: "bedrijf" }); assert.match(ok(await roep("POST", "/api/team/akkoord", { bestand: await bestand("contract.txt", "c", sub), wie: [leden[0].id] }), 409).json().error, /hoort in je Kluis/);
  // Er een map omheen delen, of hem in een gedeelde map zetten: ook niet.
  ok(await roep("PATCH", `/api/bestanden/${m}`, { map: boven })); ok(await deel(boven), 409); assert.match(ok(await roep("PATCH", `/api/bestanden/${m}`, { map: g }), 409).json().error, /die je deelt/);
  // Ook niet langs een omweg: via de map op je computer, of bij verplaatsen naar een andere omgeving.
  const pas = await json("POST", "/api/security/credentials", { password: "een-lang-wachtwoord", label: "pc", scopes: ["bestanden"] }), schuif = await app.inject({ method: "MOVE" as "GET", url: "/dav/files/Boven/Geheim", headers: { host: "huis.test", destination: "/dav/files/Gezin/Geheim", authorization: `Basic ${Buffer.from(`${pas.username}:${pas.password}`).toString("base64")}` } }); assert.equal(schuif.statusCode, 409, schuif.body);
  await json("POST", "/api/omgevingen/begin"); const hier = (await json("GET", "/api/omgevingen")).lijst[0].id, { verplaatst } = await json("POST", `/api/omgevingen/${hier}/breng`, { keuze: [{ soort: "bestand", ids: [m] }], plek: { bestand: g } }); assert.match(verplaatst.over[0].reden, /die je deelt/); assert.deepEqual(db.prepare("SELECT parent_id FROM files WHERE id = ?").pluck().get(m), boven);
  // Het programma op je computer (src/computers) evenmin.
  const geheim = "g".repeat(43), start = await json("POST", "/api/security/computers", { naam: "pc", systeem: "linux", poort: 21747, uitdaging: crypto.createHash("sha256").update(geheim).digest("base64url"), staat: "s".repeat(20), password: "een-lang-wachtwoord" });
  const pc = await json("POST", "/dav/computer/koppel", { code: new URL(start.url).searchParams.get("code"), geheim }); assert.match(ok(await roep("POST", "/dav/computer/verplaats", { id: m, map: g, naam: "Geheim" }, pc.sleutel), 409).json().error, /die je deelt/);
  // Weer een gewone map: dan kan het wel.
  await kluismap(m, false); ok(await deel(boven)); await leeg();
});

test("ook op een klantpagina komt niets uit een Kluismap", async () => {
  await json("PUT", "/api/gebruik", { soort: "zelfstandige" }); setSetting("file_links", "on"); const { id: klant } = await json("POST", "/api/klanten", { naam: "Bakkerij Jansen" }), pagina = `/api/klanten/${klant}/pagina`;
  const zet = (id: number) => roep("PUT", `${pagina}/dingen`, { erop: [{ soort: "bestand", id: String(id) }] }), link = () => roep("POST", `${pagina}/link`, {});
  const m = await map("Geheim"), los = await map("Voor de klant"), pas = await bestand("Paspoort klant.pdf", "p", los); await kluismap(m);
  assert.match(ok(await zet(m), 409).json().error, /hoort in je Kluis/); ok(await zet(los));
  // Zonder link kijkt er niemand mee; daarna telt het als gedeeld en gaat het niet vanzelf op slot.
  assert.equal((await wacht()).items.length, 1); ok(await link()); assert.equal((await wacht()).items.length, 0); assert.equal((await json("GET", `/api/kluis/naast/bestand/${pas}`)).gedeeld, true);
  assert.match(ok(await roep("PATCH", `/api/bestanden/${m}`, { map: los }), 409).json().error, /die je deelt/);
  // Link eraf, de Kluismap erin: dan komt er ook geen nieuwe link.
  await json("DELETE", `${pagina}/link`); ok(await roep("PATCH", `/api/bestanden/${m}`, { map: los })); assert.match(ok(await link(), 409).json().error, /hoort in je Kluis/);
  await kluismap(m, false); ok(await link()); await json("DELETE", `${pagina}/link`); setSetting("file_links", "off"); await leeg();
});

test("terug uit de Kluis: naar de plek die je kiest, en daarna blijft het in Bestanden", async () => {
  const thuis = await map("Thuis"), id = await bestand("Paspoort.pdf", "p", thuis); await P.zetErbij(k, (await wacht()).items); assert.deepEqual(inKluis(), ["Identiteitsbewijzen/Paspoort.pdf"]);
  assert.deepEqual(await json("GET", `/api/kluis/uit/plek/${id}`), { id: thuis, naam: "Thuis" });
  const terug = (naam: string, o?: object) => T.zetTerug(k, [...items.values()].find((i) => !i.weg && i.naam === naam), o); await terug("Paspoort.pdf", { doel: thuis });
  assert.deepEqual((await json("GET", `/api/bestanden?map=${thuis}`)).items.map((f: any) => f.naam), ["Paspoort.pdf"]); assert.deepEqual((await wacht()).items, []);
  // Uit een Kluismap: niet terug in die map, want dan ging het meteen weer op slot.
  const m = await map("Medisch"); await kluismap(m); const x = await bestand("x.txt", "x", m); await P.zetErbij(k, (await wacht()).items); assert.deepEqual(await json("GET", `/api/kluis/uit/plek/${x}`), { id: 0, naam: "" });
  await assert.rejects(terug("x.txt", { doel: m }), /Dit is een Kluismap/);
  // Weer een gewone map: alles komt terug op dezelfde plek, ook in de mappen die er nog staan.
  const sub = await map("Sub", m); await bestand("y.txt", "y", sub); await P.zetErbij(k, (await wacht()).items); await kluismap(m, false);
  await k.schrijf(P.mapBij(items, m), { naar: m }); assert.equal((await terug("Medisch")).aantal, 2); assert.deepEqual((await json("GET", `/api/kluis/bron/${m}`)).items.map((f: any) => [f.ouder, f.naam]), [[m, "Sub"], [m, "x.txt"], [sub, "y.txt"]]); assert.equal((await wacht()).items.length, 0);
  // Iets nieuws uit de Kluis meteen in Bestanden bewaren.
  const nieuw = await T.zetInBestanden(api, new Blob(["kopie"]), "Paspoort kopie.pdf", thuis); assert.ok(inBestanden(nieuw.id)); assert.deepEqual((await wacht()).items, []); await leeg();
});

test("een map uit de Kluis kun je ook in Bestanden tonen, en vanuit de Kluis blader en zoek je in Bestanden", async () => {
  const een = await json("POST", "/api/kluis/plek/map", { naam: "Recepten / arts" }), nog = await json("POST", "/api/kluis/plek/map", { naam: "Recepten / arts" }); assert.deepEqual(nog, een); assert.equal(een.naam, "Recepten _ arts");
  const m = await map("Werk"); await bestand("Verslag één.txt", "v", m); await bestand("Wachtwoorden.txt", "w", m);
  const top = await json("GET", "/api/kluis/naast/0"); assert.deepEqual(top.items.map((f: any) => [f.naam, f.isMap, f.kluis]), [["Recepten _ arts", true, true], ["Werk", true, false]]);
  assert.deepEqual((await json("GET", `/api/kluis/naast/${m}`)).items.map((f: any) => [f.naam, f.soort]), [["Verslag één.txt", null], ["Wachtwoorden.txt", "codes"]]);
  assert.deepEqual((await json("POST", "/api/kluis/naast/zoek", { q: "EEN" })).items.map((f: any) => [f.naam, f.in]), [["Verslag één.txt", "Werk"]]);
  // Een ander komt nergens bij.
  for (const [methode, url, body] of [["GET", `/api/kluis/naast/${m}`], ["PUT", `/api/kluis/plek/map/${m}`, { kluis: true }]] as const) ok(await roep(methode, url, body, ander), 404);
  assert.deepEqual((await json("POST", "/api/kluis/naast/zoek", { q: "een" }, ander)).items, []); assert.deepEqual((await json("GET", "/api/kluis/plek", undefined, ander)).mappen, []);
  await leeg();
});

test("de laatste plek wordt onthouden, en met de Kluis gaan ook de keuzes per map weg", async () => {
  const m = await map("Map"); await kluismap(m); await json("PUT", "/api/kluis/plek/laatst", { soort: "formulier", waar: "bestanden", map: m }); assert.deepEqual((await json("GET", "/api/kluis/plek")).laatst, { formulier: { waar: "bestanden", map: m } });
  await json("POST", "/api/kluis/verwijderen", { wachtwoord: "een-lang-wachtwoord" }); const p = await json("GET", "/api/kluis/plek"); assert.deepEqual([p.bestaat, p.mappen, p.laatst], [false, [], {}]);
  assert.equal((await json("GET", "/api/bestanden")).items.find((f: any) => f.id === m).kluis, undefined);
});
