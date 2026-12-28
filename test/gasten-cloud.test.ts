/** Gasten van buiten: uitnodigen, wat ze wel en vooral niet kunnen, de einddatum en weghalen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gasten-cloud-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { countUsers } = await import("../src/users.js");

const W = "een-goed-wachtwoord-9";
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", gast = "", gastId = 0, map = 0, prive = 0, lijst = 0;
const call = (method: string, url: string, payload?: unknown, token = owner, extra = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const deel = (kind: string, resourceId: number, role = "write", member = "kim@klant.test", token = sanne) => call("POST", "/api/sharing", { kind, resourceId, member, role }, token);
const upload = (url: string, token: string) => app.inject({ method: "POST", url, headers: { authorization: `Bearer ${token}`, "content-type": "multipart/form-data; boundary=x" }, payload: '--x\r\nContent-Disposition: form-data; name="f"; filename="offerte.txt"\r\nContent-Type: text/plain\r\n\r\nHallo\r\n--x--\r\n' });

before(async () => {
  app = await buildApp(); setPassword(W); owner = createToken();
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: W })); sanne = ok(await call("POST", "/api/login", { user: "sanne", password: W }, "")).token;
  map = ok(await call("POST", "/api/bestanden/map", { naam: "Project" }, sanne)).id; prive = ok(await call("POST", "/api/bestanden/map", { naam: "Prive" }, sanne)).id; lijst = ok(await call("POST", "/api/taken/lijsten", { naam: "Klus" }, sanne)).id;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("uitnodigen mag pas als de cloud het toestaat; een gast telt niet mee als gebruiker en staat nergens tussen de collega's", async () => {
  const uitnodiging = { naam: "Kim", email: "Kim@klant.test", dagen: 30 };
  ok(await call("POST", "/api/gasten", uitnodiging, sanne), 403); zetBeleid("cloud", { "gasten-uitnodigen": { stand: "verplicht", waarde: true } });
  ok(await call("POST", "/api/gasten", { ...uitnodiging, email: "geen adres" }, sanne), 400); ok(await call("POST", "/api/gasten", { ...uitnodiging, email: "x@zaak.test" }, sanne), 400);
  const r = ok(await call("POST", "/api/gasten", uitnodiging, sanne)); gastId = r.id; ok(await call("POST", "/api/gasten", uitnodiging, sanne), 409);
  ok(await deel("file", map)); ok(await deel("tasklist", lijst)); ok(await deel("note", 1), 403); // al vóór het eerste bezoek
  const code = new URL(r.inviteUrl).searchParams.get("uitnodiging")!; assert.deepEqual(ok(await call("GET", `/api/invite/${code}`, undefined, "")), { name: "Kim", address: "kim@klant.test" });
  gast = ok(await call("POST", `/api/invite/${code}`, { password: W }, "")).token; assert.ok(ok(await call("POST", "/api/login", { user: "kim@klant.test", password: W }, "")).token);
  assert.equal(countUsers(), 2); assert.ok(!JSON.stringify(ok(await call("GET", "/api/users"))).includes("Kim"));
  assert.ok(ok(await call("GET", "/api/sharing/people", undefined, sanne)).some((p: any) => p.gast && p.name === "Kim"));
  for (const m of ["PATCH", "DELETE"]) ok(await call(m, `/api/users/${gastId}`, m === "PATCH" ? { disabled: true } : { confirm: "" }), 400); ok(await call("PUT", `/api/users/${gastId}/rol`, { rol: "controleur" }), 400);
  assert.equal((db.prepare("SELECT COUNT(*) FROM api_operations WHERE response LIKE '%uitnodiging=%'").pluck().get()), 0);
});

test("wat een gast wel kan: in de gedeelde map en lijst werken, en alles daarvan blijft van de ander", async () => {
  const me = ok(await call("GET", "/api/me", undefined, gast)); assert.equal(me.user.gast.email, "kim@klant.test"); assert.equal(me.user.gasten, undefined);
  assert.deepEqual(ok(await call("GET", "/api/bestanden/gedeeld", undefined, gast)).items.map((f: any) => f.naam), ["Project"]);
  assert.equal((await upload(`/api/bestanden/upload?map=${map}`, gast)).statusCode, 200); const f = ok(await call("GET", `/api/bestanden?map=${map}`, undefined, gast)).items[0];
  assert.equal((await call("GET", `/api/bestanden/${f.id}/inhoud/offerte.txt`, undefined, gast)).body, "Hallo"); ok(await call("POST", "/api/bestanden/map", { naam: "Bijlagen", map }, gast));
  const t = ok(await call("POST", "/api/taken", { titel: "Foto's sturen", lijst }, gast)); ok(await call("PATCH", `/api/taken/${t.id}`, { titel: "Foto's opsturen" }, gast)); ok(await call("POST", `/api/taken/${t.id}/reacties`, { tekst: "Komt eraan" }, gast)); ok(await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true }, gast));
  assert.equal(ok(await call("GET", `/api/taken/${t.id}/reacties`, undefined, sanne))[0].naam, "Kim");
  for (const tabel of ["files", "tasks", "task_lists", "calendars", "events"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${tabel} WHERE user_id = ?`).pluck().get(gastId), 0, tabel);
});

test("al het andere is dicht, ook wat later nog bijkomt", async () => {
  const t = ok(await call("GET", `/api/taken?lijst=${lijst}&klaar=1`, undefined, gast)).items?.[0] ?? { id: 1 };
  const dicht: [string, string, unknown?][] = [["GET", "/api/bestanden"], ["GET", `/api/bestanden?map=${map}&q=a`], ["POST", "/api/bestanden/map", { naam: "Van mij" }], ["POST", "/api/bestanden/map", { naam: "Van mij", map: null }], ["POST", `/api/bestanden/${map}/links`, {}],
    ["POST", "/api/taken", { titel: "Van mij" }], ["POST", "/api/taken", { titel: "Van mij", lijst: null }], ["PATCH", `/api/taken/${t.id}`, { lijst: null }], ["POST", "/api/taken/lijsten", { naam: "x" }], ["GET", "/api/taken"],
    ["GET", "/api/calendars"], ["POST", "/api/calendars", { name: "x" }], ["GET", "/api/contacts"], ["GET", "/api/photos"], ["POST", "/api/sharing", { kind: "file", resourceId: map, member: "rene", role: "read" }], ["GET", "/api/sharing/people"],
    ["POST", "/api/gasten", { naam: "a", email: "a@b.test", dagen: 7 }], ["GET", "/api/gasten"], ["POST", "/api/security/credentials", { password: W, label: "x", scopes: ["mail"] }], ["GET", "/api/users"], ["GET", "/api/toegang"], ["GET", "/api/beleid/mij"],
    ["GET", "/api/chat/mensen"], ["GET", "/api/chat/zoek?q=a"], ["POST", "/api/chat/gesprekken", { mens: 1 }], ["POST", "/api/chat/map", {}]];
  for (const [m, u, b] of dicht) { const r = await call(m, u, b, gast); assert.equal(r.statusCode, 403, `${m} ${u}: ${r.statusCode} ${r.body.slice(0, 80)}`); }
  // Elk adres in de broncode dat iets ophaalt: alleen deze zijn voor een gast. De uitleg bij /api/v1 is voor iedereen, zonder inloggen; op /api/spotify/terug telt alleen de code die Spotify terugstuurt, en /api/toestel/stand zegt alleen of dit toestel zelf is afgesloten.
  // Chat (`test/chat.test.ts`): alleen gesprekken waar iemand de gast bij zette; de open lijn zegt alleen dat daar iets nieuws is, en blijft openstaan.
  const open = ["/api/chat", "/api/chat/aantal", "/api/lijn", "/api/me", "/api/stand", "/api/security", "/api/sharing", "/api/bestanden/gedeeld", "/api/events", "/api/albums", "/api/taken/lijsten"], paden = new Set<string>();
  for (const f of fs.readdirSync("src", { recursive: true }) as string[]) if (f.endsWith(".ts") && !/^(broker|console|adressen)/.test(f)) for (const m of fs.readFileSync(path.join("src", f), "utf8").matchAll(/\.get(?:<[^"]*)?\("(\/api\/[^":*]*)"/g)) paden.add(m[1]);
  assert.ok(paden.size > 60, String(paden.size)); const zonder = /^\/api\/(?:login|invite|cluster\/local|health|v1(?:\/openapi\.json)?$|spotify\/terug$|toestel\/stand$)/, mis: string[] = [];
  for (const u of paden) if (!open.includes(u) && !zonder.test(u)) { const r = await call("GET", u, undefined, gast); if (![400, 401, 403].includes(r.statusCode)) mis.push(`${u} ${r.statusCode}`); }
  assert.deepEqual(mis, []);
  assert.equal((await upload("/api/bestanden/upload", gast)).statusCode, 403);
  ok(await call("GET", `/api/bestanden/${prive}`, undefined, gast), 404); ok(await call("GET", `/api/bestanden?map=${prive}`, undefined, gast), 404);
  assert.equal((await app.inject({ method: "PROPFIND" as never, url: "/dav/", headers: { authorization: `Bearer ${gast}` } })).statusCode, 401);
});

test("de einddatum sluit meteen, verlengen opent weer, en weghalen laat het werk staan", async () => {
  db.prepare("UPDATE gasten SET tot = ? WHERE user_id = ?").run(Date.now() - 1, gastId); ok(await call("GET", "/api/me", undefined, gast), 401);
  assert.match(ok(await call("POST", "/api/login", { user: "kim@klant.test", password: W }, ""), 403).error, /voorbij/); assert.equal(ok(await call("GET", "/api/gasten", undefined, sanne)).gasten[0].verlopen, true);
  ok(await call("PATCH", `/api/gasten/${gastId}`, { dagen: 0 }, sanne)); ok(await call("GET", "/api/me", undefined, gast));
  assert.equal(ok(await call("GET", "/api/toegang")).gasten[0].door, "Sanne"); // de eigenaar ziet elke gast
  const link = ok(await call("POST", `/api/gasten/${gastId}/link`, {}, sanne)); assert.match(link.inviteUrl, /uitnodiging=/); ok(await call("GET", "/api/me", undefined, gast), 401);
  ok(await call("DELETE", `/api/gasten/${gastId}`, undefined, sanne)); ok(await call("POST", "/api/login", { user: "kim@klant.test", password: W }, ""), 401);
  assert.equal(ok(await call("GET", `/api/bestanden?map=${map}`, undefined, sanne)).items.length, 2); assert.equal(db.prepare("SELECT COUNT(*) FROM resource_shares WHERE member_id = ?").pluck().get(gastId), 0);
  assert.ok(ok(await call("GET", "/api/logboek?groep=mensen")).regels.some((r: any) => r.soort === "gast-weg" && r.detail === "Kim"));
});

test("gaat wie uitnodigde weg, dan neemt de eigenaar de gast over", async () => {
  const { id } = ok(await call("POST", "/api/gasten", { naam: "Bo", email: "bo@klant.test", dagen: 7 }, sanne));
  const wie = ok(await call("GET", "/api/users")).users.find((u: any) => u.name === "Sanne"); ok(await call("DELETE", `/api/users/${wie.id}`, { confirm: "sanne" }));
  assert.equal(db.prepare("SELECT door FROM gasten WHERE user_id = ?").pluck().get(id), 1);
});
