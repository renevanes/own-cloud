/** Omgevingen en anderen (src/omgevingen/samen.ts): groepen, wat iemand met je deelt en gasten. Niemand ziet de indeling van een ander. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omg-samen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");

const { getUser } = await import("../src/users.js");

let app: Awaited<ReturnType<typeof buildApp>>, sanne = 0;
const doe = async (wie: number, method: string, url: string, payload?: unknown, omgeving?: number) => {
  const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${createToken(getUser(wie)!)}`, ...(omgeving ? { cookie: `omgeving=${omgeving}` } : {}) } });
  assert.equal(r.statusCode, 200, r.body); return r.json();
};
const begin = async (wie: number) => (await doe(wie, "POST", "/api/omgevingen/begin", {})).lijst as { id: number; naam: string }[];
const plek = async (wie: number, soort: string, id: number) => (await doe(wie, "GET", "/api/omgevingen")).dingen[soort].find((d: { id: number }) => d.id === id)?.omgeving;
before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord");
  await doe(1, "POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" }); sanne = (await doe(1, "GET", "/api/users")).users.find((u: { name: string }) => u.name === "Sanne").id;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een groep hangt bij ieder in een eigen omgeving, met alles wat van de groep is", async () => {
  const [prive, werk] = await begin(1), [haarPrive, haarWerk] = await begin(sanne);
  const { id, groepen } = await doe(1, "POST", "/api/groepen", { naam: "Bouwteam", leden: [{ id: 1, beheer: true }, { id: sanne }], delen: ["file", "calendar", "tasklist"] }, werk.id), delen = groepen[0].delen;
  // Gemaakt met Werk open: bij mij in Werk. Bij Sanne in haar vaste omgeving, tot zij kiest.
  assert.equal(await plek(1, "groep", id), werk.id); assert.equal(await plek(1, "bestand", delen.file), werk.id); assert.equal(await plek(1, "agenda", delen.calendar), werk.id); assert.equal(await plek(sanne, "groep", id), haarPrive.id);
  await doe(sanne, "PUT", `/api/omgevingen/${haarWerk.id}/dingen`, { soort: "groep", ids: [id] }); assert.equal(await plek(sanne, "takenlijst", delen.tasklist), haarWerk.id);
  await doe(1, "PUT", `/api/omgevingen/${prive.id}/dingen`, { soort: "groep", ids: [id] }); assert.equal(await plek(sanne, "groep", id), haarWerk.id); assert.equal(await plek(1, "takenlijst", delen.tasklist), prive.id);
  await doe(1, "PUT", `/api/omgevingen/${werk.id}/dingen`, { soort: "groep", ids: [id] });
  assert.deepEqual((await doe(1, "GET", `/api/omgevingen/${werk.id}/samen`)).groepen, [{ id, naam: "Bouwteam", leden: ["Sanne"] }]);
});

test("wat je aanneemt komt in de open omgeving, en de ander ziet daar niets van", async () => {
  const [, werk] = (await doe(1, "GET", "/api/omgevingen")).lijst, [haarPrive, haarWerk] = (await doe(sanne, "GET", "/api/omgevingen")).lijst;
  const map = (await doe(1, "POST", "/api/bestanden/map", { naam: "Tekeningen" }, werk.id)).id;
  const { id } = await doe(1, "POST", "/api/sharing", { kind: "file", resourceId: map, member: "sanne@huis.test", role: "write" }); await doe(sanne, "POST", `/api/sharing/${id}/respond`, { accept: true }, haarWerk.id);
  assert.equal(await plek(sanne, "bestand", map), haarWerk.id); assert.equal((await doe(sanne, "GET", `/api/bestanden/gedeeld?omgeving=${haarPrive.id}`)).items.length, 0);
  assert.deepEqual((await doe(1, "GET", `/api/omgevingen/${werk.id}/samen`)).mensen, [{ id: sanne, naam: "Sanne", gast: false, dingen: ["Tekeningen"] }]);
  // Andermans omgeving bestaat voor jou niet, en in wat gedeeld is staat er niets over.
  assert.equal((await app.inject({ url: `/api/omgevingen/${werk.id}/samen`, headers: { authorization: `Bearer ${createToken(getUser(sanne)!)}` } })).statusCode, 404);
  for (const url of ["/api/sharing", "/api/groepen", "/api/bestanden/gedeeld"]) assert.ok(!(await app.inject({ url, headers: { authorization: `Bearer ${createToken(getUser(sanne)!)}` } })).body.includes(`"omgeving":${werk.id}`), url);
});

test("een partner van buiten doet mee als gast", async () => {
  const [prive, werk] = (await doe(1, "GET", "/api/omgevingen")).lijst, vrij = (await doe(1, "GET", `/api/omgevingen/${werk.id}/samen`)).dingen, map = vrij.find((d: { naam: string }) => d.naam === "Tekeningen");
  assert.equal(vrij.some((d: { naam: string }) => d.naam === "Bouwteam"), false); // van de groep, niet van jou
  await doe(1, "POST", "/api/gasten", { naam: "Kim", email: "kim@bureau.test", dagen: 30 }); await doe(1, "POST", "/api/sharing", { kind: map.kind, resourceId: map.id, member: "kim@bureau.test", role: "write" });
  const kim = (await doe(1, "GET", `/api/omgevingen/${werk.id}/samen`)).mensen.find((m: { naam: string }) => m.naam === "Kim"); assert.equal(kim.gast, true); assert.deepEqual(kim.dingen, ["Tekeningen"]);
  assert.deepEqual((await doe(1, "GET", `/api/omgevingen/${prive.id}/samen`)).mensen, []);
  assert.equal((await app.inject({ url: "/api/omgevingen", headers: { authorization: `Bearer ${createToken(getUser(kim.id)!)}` } })).statusCode, 401); // nog niet binnen geweest
});
