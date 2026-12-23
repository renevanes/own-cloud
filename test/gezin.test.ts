import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-gezin-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "gezin.test";
process.env.MAIL_FROM = "owner@gezin.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData, storageLimit } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number, tim: string, timId: number;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.includes("json") ? r.json() : r.body; };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password`, invite: false })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as [number, string]; };
let shade = 0;
const upload = async (token = owner, album?: number) => {
  const b = "grens123", image = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: ++shade * 9, g: 80, b: 20 } } }).png().toBuffer();
  return call("POST", `/api/photos/upload${album ? `?album=${album}` : ""}`, Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="foto${shade}.png"\r\nContent-Type: image/png\r\n\r\n`), image, Buffer.from(`\r\n--${b}--\r\n`)]), token, { "content-type": `multipart/form-data; boundary=${b}` });
};
const share = async (kind: string, resourceId: number, role: string, member = "sanne", token = sanne) => {
  const id = ok(await call("POST", "/api/sharing", { kind, resourceId, member, role })).id as string;
  ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, token)); return id;
};
const inAlbum = async (album: number, token = owner) => ok(await call("GET", `/api/photos?album=${album}`, undefined, token)).map((p: any) => p.id).sort();

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim");
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("met wie je kunt delen: alleen actieve anderen in deze cloud, en alleen als je bent ingelogd", async () => {
  assert.deepEqual(ok(await call("GET", "/api/sharing/people", undefined, sanne)).map((p: any) => p.id), [1, timId]);
  ok(await call("PATCH", `/api/users/${timId}`, { disabled: true }));
  assert.deepEqual(ok(await call("GET", "/api/sharing/people")).map((p: any) => p.address), ["sanne@gezin.test"]);
  ok(await call("PATCH", `/api/users/${timId}`, { disabled: false })); tim = ok(await call("POST", "/api/login", { user: "tim", password: "Tim-password" })).token;
  ok(await app.inject({ method: "GET", url: "/api/sharing/people" }), 401);
});

test("gedeelde agenda: van wie hij is, alleen bekijken of samen wijzigen, ook in agenda-apps", async () => {
  const id = ok(await call("POST", "/api/calendars", { name: "Gezin", color: "#2f6db3" })).id as number;
  const find = async (token: string) => ok(await call("GET", "/api/calendars", undefined, token)).find((c: any) => c.id === id);
  assert.equal((await find(owner)).shared, false);
  let s = await share("calendar", id, "read");
  assert.equal((await find(owner)).shared, true);
  const seen = await find(sanne); assert.deepEqual([seen.role, seen.shareId, seen.shared], ["read", s, false]); assert.ok(seen.ownerName);
  assert.equal(await find(tim), undefined);
  const event = { title: "Zwemles", start: 1798016400000, end: 1798020000000, calendar_id: id };
  ok(await call("POST", "/api/events", event, sanne), 400);
  const xml = { "content-type": "application/xml", depth: "0" }, url = `/dav/calendars/${sanneId}/${id}/`;
  const rights = async () => (await call("PROPFIND", url, "", sanne, xml)).body;
  assert.match(await rights(), /<D:read\/>/); assert.doesNotMatch(await rights(), /<D:write\/>/);
  ok(await call("PUT", `${url}x.ics`, "BEGIN:VCALENDAR", sanne, { "content-type": "text/calendar" }), 403);
  ok(await call("PUT", `/dav/calendars/${timId}/${id}/x.ics`, "BEGIN:VCALENDAR", tim, { "content-type": "text/calendar" }), 404);
  s = await share("calendar", id, "write");
  assert.match(await rights(), /<D:write\/>/);
  const made = ok(await call("POST", "/api/events", event, sanne)).id;
  assert.equal(ok(await call("GET", `/api/events/${made}`)).title, "Zwemles");
  ok(await call("DELETE", `/api/sharing/${s}`, undefined, sanne));
  assert.equal(await find(sanne), undefined); ok(await call("GET", `/api/events/${made}`, undefined, sanne), 404); ok(await call("GET", `/api/events/${made}`));
});

test("een afspraak zonder herinnering, plaats en beschrijving blijft dat ook", async () => {
  const id = ok(await call("POST", "/api/events", { title: "Stil", start: 1798016400000, end: 1798020000000, reminder_min: null, location: null, description: null, tz: null })).id;
  const e = ok(await call("GET", `/api/events/${id}`)); assert.deepEqual([e.reminder_min, e.location, e.description, e.tz], [null, null, null, "Europe/Amsterdam"]);
  ok(await call("PATCH", `/api/events/${id}`, { reminder_min: 10 })); ok(await call("PATCH", `/api/events/${id}`, { reminder_min: null }));
  assert.equal(ok(await call("GET", `/api/events/${id}`)).reminder_min, null);
});

test("gedeeld album: bekijken, samen vullen, en bij stoppen neemt ieder zijn eigen foto's mee", async () => {
  const album = ok(await call("POST", "/api/albums", { name: "Vakantie" })).id as number;
  const mine = ok(await upload(owner, album))[0].id as number, apart = ok(await upload())[0].id as number;
  assert.deepEqual(await inAlbum(album), [mine]);
  let s = await share("album", album, "read");
  assert.deepEqual(await inAlbum(album, sanne), [mine]); ok(await call("GET", `/api/photos/${mine}/original`, undefined, sanne));
  ok(await call("GET", `/api/photos/${apart}/original`, undefined, sanne), 404); ok(await call("GET", `/api/photos?album=${album}`, undefined, tim), 404);
  ok(await upload(sanne, album), 404); ok(await call("DELETE", `/api/albums/${album}/photos/${mine}`, undefined, sanne), 404); ok(await call("DELETE", `/api/photos/${mine}`, undefined, sanne), 404);
  s = await share("album", album, "write");
  const hers = ok(await upload(sanne, album))[0].id as number, secret = ok(await upload(sanne))[0].id as number;
  assert.deepEqual(await inAlbum(album), [mine, hers].sort());
  ok(await call("POST", `/api/albums/${album}/photos`, { photo_ids: [secret] })); // andermans foto van buiten het album: telt niet
  assert.deepEqual(await inAlbum(album), [mine, hers].sort());
  const detail = ok(await call("GET", `/api/photos/${hers}`)); assert.equal(detail.own, false); assert.deepEqual(detail.albums.map((a: any) => a.id), [album]);
  // Haar eigen albums ziet de ander niet bij de foto.
  const own = ok(await call("POST", "/api/albums", { name: "Van mij" }, sanne)).id; ok(await call("POST", `/api/albums/${own}/photos`, { photo_ids: [hers] }, sanne));
  assert.deepEqual(ok(await call("GET", `/api/photos/${hers}`)).albums.map((a: any) => a.id), [album]);
  ok(await call("DELETE", `/api/sharing/${s}`, undefined, tim), 404);
  ok(await call("DELETE", `/api/sharing/${s}`));
  assert.deepEqual(await inAlbum(album), [mine]); ok(await call("GET", `/api/photos/${hers}/original`), 404); ok(await call("GET", `/api/photos/${hers}/original`, undefined, sanne));
  ok(await call("GET", `/api/photos/${mine}/original`, undefined, sanne), 404); assert.deepEqual(await inAlbum(own, sanne), [hers]);
});

test("album hernoemen: alleen de eigenaar, en geen dubbele namen", async () => {
  const a = ok(await call("POST", "/api/albums", { name: "Een" })).id; ok(await call("POST", "/api/albums", { name: "Twee" }));
  ok(await call("PATCH", `/api/albums/${a}`, { name: "Twee" }), 409); ok(await call("PATCH", `/api/albums/${a}`, { name: "  " }), 400); ok(await call("PATCH", `/api/albums/${a}`, { name: "Drie" }, sanne), 404);
  ok(await call("PATCH", `/api/albums/${a}`, { name: "Drie" })); assert.ok(ok(await call("GET", "/api/albums")).some((x: any) => x.name === "Drie"));
});

test("opslag per persoon: een eigen limiet, terug naar de standaard, en vol is vol", async () => {
  const set = (bytes: number | null, userId?: number, token = owner) => call("PUT", "/api/admin/resources", { bytes, userId }, token);
  const row = async () => { const v = ok(await call("GET", "/api/users")); return v.users.find((u: any) => u.id === timId); };
  ok(await set(1000, timId, tim), 403); ok(await set(1000, 999), 404); ok(await set(-1, timId), 400);
  ok(await set(5e9)); assert.deepEqual([(await row()).limit, (await row()).ownLimit], [5e9, false]);
  ok(await set(0, timId)); assert.deepEqual([(await row()).limit, (await row()).ownLimit], [0, true]); ok(await upload(tim));
  ok(await set(1, timId)); assert.equal(ok(await call("GET", "/api/account", undefined, tim)).limit, 1);
  const full = await upload(tim); assert.equal(full.statusCode, 507); assert.match(full.json().error, /account is vol/); ok(await upload(sanne));
  ok(await set(null, timId)); assert.equal((await row()).limit, 5e9); ok(await upload(tim));
  ok(await set(1, timId)); deleteUserData(timId); assert.equal(storageLimit(timId), 5e9);
  ok(await set(null)); assert.equal(storageLimit(timId), 0);
});
