import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-adresboeken-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "boek.test";
process.env.MAIL_FROM = "owner@boek.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { draagOver } = await import("../src/vertrek/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number, tim: string;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.includes("json") ? r.json() : r.body; };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password`, invite: false })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };
const deel = async (boek: number, role: string) => { const id = ok(await call("POST", "/api/sharing", { kind: "addressbook", resourceId: boek, member: "sanne", role })).id as string; ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, sanne)); return id; };
const nieuw = async (name: string, extra: object = {}, token = owner) => ok(await call("POST", "/api/contacts", { name, ...extra }, token)).id as string;
const boek = async (naam: string, token = owner) => ok(await call("POST", "/api/adresboeken", { naam }, token)).id as number;
const lijst = async (token = owner) => ok(await call("GET", "/api/contacts", undefined, token)) as any[];
const zie = async (id: string, token = owner) => (await lijst(token)).find((c) => c.id === id);

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); [sanneId, sanne] = await add("Sanne"); [, tim] = await add("Tim"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een adresboek maken, een andere naam geven en verwijderen; de contacten blijven", async () => {
  ok(await call("POST", "/api/adresboeken", { naam: "  " }), 400);
  const b = await boek("  Ons   gezin "), c = await nieuw("Huisarts", { boek: b });
  assert.deepEqual(ok(await call("GET", "/api/adresboeken")), [{ id: b, naam: "Ons gezin", aantal: 1, gedeeld: false, eigenaar: null, schrijven: true, deling: null }]);
  ok(await call("PATCH", `/api/adresboeken/${b}`, { naam: "Gezin" }));
  ok(await call("PATCH", `/api/adresboeken/${b}`, { naam: "Van mij" }, sanne), 404); ok(await call("DELETE", `/api/adresboeken/${b}`, undefined, sanne), 404);
  assert.equal((await zie(c)).boek, b);
  ok(await call("DELETE", `/api/adresboeken/${b}`));
  assert.equal((await zie(c)).boek, undefined); assert.deepEqual(ok(await call("GET", "/api/adresboeken")), []);
  ok(await call("POST", "/api/contacts", { name: "Weg", boek: b }), 404); assert.ok(!(await lijst()).some((x) => x.name === "Weg"));
});

test("alleen bekijken: zien, zoeken en mailen wel, wijzigen niet; een ander ziet niets", async () => {
  const b = await boek("Familie"), c = await nieuw("Oma Riet", { email: "riet@voorbeeld.test", boek: b, details: { emails: [{ waarde: "riet@voorbeeld.test", soort: "" }], verjaardag: "1940-03-02" } }), eigen = await nieuw("Geheim contact");
  assert.equal(await zie(c, sanne), undefined);
  const s = await deel(b, "read"), gezien = await zie(c, sanne);
  assert.deepEqual([gezien.boek, gezien.kijken], [b, true]); assert.equal(await zie(eigen, sanne), undefined); assert.equal(await zie(c, tim), undefined);
  const van = ok(await call("GET", "/api/adresboeken", undefined, sanne))[0]; assert.deepEqual([van.naam, van.schrijven, van.deling], ["Familie", false, s]); assert.ok(van.eigenaar);
  assert.match(JSON.stringify(ok(await call("GET", "/api/zoeken?q=Riet", undefined, sanne))), /Oma Riet/); assert.doesNotMatch(JSON.stringify(ok(await call("GET", "/api/zoeken?q=Riet", undefined, tim))), /Oma Riet/);
  ok(await call("PUT", `/api/contacts/${c}`, { name: "Anders", revision: 1 }, sanne), 403);
  ok(await call("DELETE", `/api/contacts/${c}`, undefined, sanne), 403); ok(await call("PUT", `/api/contacts/${c}`, { name: "Oma Riet", revision: 1, boek: null }, sanne), 403);
  ok(await call("POST", "/api/contacts", { name: "Erbij", boek: b }, sanne), 403); ok(await call("PATCH", `/api/adresboeken/${b}`, { naam: "X" }, sanne), 403);
  ok(await call("PUT", `/api/contacts/${c}`, { name: "Anders", revision: 1 }, tim), 404); ok(await call("DELETE", `/api/contacts/${c}`, undefined, tim), 404);
  ok(await call("DELETE", `/api/sharing/${s}`, undefined, sanne)); assert.equal(await zie(c, sanne), undefined); assert.equal((await zie(c)).name, "Oma Riet");
});

test("samen wijzigen: toevoegen, verplaatsen, verwijderen en ongedaan maken", async () => {
  const b = await boek("Samen"); await deel(b, "write");
  const c = await nieuw("Oppas", { boek: b }, sanne);
  assert.equal(db.prepare("SELECT user_id FROM contacts WHERE id=?").pluck().get(c), 1);
  ok(await call("PUT", `/api/contacts/${c}`, { name: "Oppas Lies", revision: 1 }, sanne)); assert.deepEqual([(await zie(c)).name, (await zie(c)).boek], ["Oppas Lies", b]);
  ok(await call("PUT", `/api/contacts/${c}`, { name: "Oud", revision: 1, boek: null }, sanne), 409); assert.equal((await zie(c)).boek, b);
  const weg = ok(await call("DELETE", `/api/contacts/${c}`, undefined, sanne)); assert.equal(weg.boek, b); assert.equal(await zie(c), undefined);
  const terug = ok(await call("POST", "/api/contacts/terugzetten", { kaart: weg.kaart, boek: weg.boek }, sanne)).id; assert.equal((await zie(terug)).name, "Oppas Lies");
  const eigen = await nieuw("Buurvrouw", {}, sanne); assert.equal(await zie(eigen), undefined);
  ok(await call("PUT", `/api/contacts/${eigen}`, { name: "Buurvrouw", revision: 1, boek: b }, sanne)); assert.equal((await zie(eigen)).boek, b);
  ok(await call("PUT", `/api/contacts/${eigen}`, { name: "Buurvrouw", revision: 2, boek: null }, sanne)); assert.equal(await zie(eigen), undefined); assert.ok(await zie(eigen, sanne));
});

test("adresboek-apps: elk adresboek apart, met de juiste rechten, en een kaart verhuizen onder dezelfde naam", async () => {
  const b = await boek("Vereniging"), s = await deel(b, "read"), xml = { "content-type": "application/xml", depth: "1" }, vcf = { "content-type": "text/vcard" };
  const kaart = "BEGIN:VCARD\r\nVERSION:3.0\r\nUID:kaart-1\r\nFN:Penningmeester\r\nEND:VCARD\r\n", bij = (u: number, p: string) => `/dav/addressbooks/${u}/${p}/`;
  assert.match(ok(await call("PROPFIND", `/dav/addressbooks/${sanneId}/`, "", sanne, xml), 207), new RegExp(`boek-${b}/`));
  const zelfde = "a.vcf"; ok(await call("PUT", `${bij(1, "contacts")}${zelfde}`, kaart, owner, vcf), 201); ok(await call("PUT", `${bij(1, `boek-${b}`)}${zelfde}`, kaart, owner, vcf), 201);
  const etag = (await call("GET", `${bij(1, "contacts")}${zelfde}`)).headers.etag as string; ok(await call("DELETE", `${bij(1, "contacts")}${zelfde}`, undefined, owner, { "if-match": etag }), 204);
  assert.match(ok(await call("GET", `${bij(sanneId, `boek-${b}`)}${zelfde}`, undefined, sanne)), /Penningmeester/); ok(await call("GET", `${bij(sanneId, "contacts")}${zelfde}`, undefined, sanne), 404);
  ok(await call("PUT", `${bij(sanneId, `boek-${b}`)}b.vcf`, kaart, sanne, vcf), 403); ok(await call("PROPFIND", bij(sanneId, "boek-9999"), "", sanne, xml), 404);
  ok(await call("DELETE", `/api/sharing/${s}`)); ok(await call("PROPFIND", bij(sanneId, `boek-${b}`), "", sanne, xml), 404);
  await deel(b, "write"); ok(await call("PUT", `${bij(sanneId, `boek-${b}`)}b.vcf`, kaart.replace("kaart-1", "kaart-2").replace("Penningmeester", "Voorzitter"), sanne, vcf), 201);
  assert.ok((await lijst()).some((c) => c.name === "Voorzitter" && c.boek === b));
});

test("overdragen: een adresboek gaat mee met zijn contacten", async () => {
  const b = await boek("Klanten", tim), c = await nieuw("Bakker", { boek: b }, tim), timId = db.prepare("SELECT user_id FROM adresboeken WHERE id=?").pluck().get(b) as number;
  db.transaction(() => draagOver(timId, 1))(); assert.equal((await zie(c)).boek, b); assert.equal(await zie(c, tim), undefined);
});

test("wie vertrekt neemt zijn eigen adresboek mee; wat van een ander is blijft staan", async () => {
  const b = await boek("Van Sanne", sanne), c = await nieuw("Collega", { boek: b }, sanne);
  const erbij = await boek("Blijft"); await deel(erbij, "write"); const blijft = await nieuw("Tandarts", { boek: erbij }, sanne);
  deleteUserData(sanneId);
  assert.equal(db.prepare("SELECT COUNT(*) FROM adresboeken WHERE id=?").pluck().get(b), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM contact_boek WHERE contact_id=?").pluck().get(c), 0); assert.equal((await zie(blijft)).boek, erbij);
});
