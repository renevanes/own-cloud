/** Wat iemand zelf kiest over hoe Agenda werkt, en hoe lang een snel toegevoegde afspraak dan duurt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agendagedrag-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data") });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { STANDAARD } = (await import("../src/calendar/gedrag.js")).agendagedrag;
// @ts-expect-error gewoon JavaScript, ook gebruikt door de webapp
const { lees, zetDuur } = await import("../web/features/snel.js"), { WEERGAVEN } = await import("../web/shared/agendaweergave.js" as string);
let app: Awaited<ReturnType<typeof buildApp>>, rene = "";
const call = (method: string, url: string, payload?: unknown, token = rene) => app.inject({ method: method as "GET", url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} });
const zet = (body: unknown, token = rene) => call("PUT", "/api/settings/agendagedrag", body, token);
const mij = async (token = rene) => (await call("GET", "/api/me", undefined, token)).json().user;

before(async () => { app = await buildApp(); setPassword("long-test-password"); rene = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("keuzes per stuk, los van die van Mail, en weg met het account", async () => {
  assert.equal((await mij()).agendagedrag, undefined);
  await zet({ duur: "30" }); await zet({ herinnering: "10" }); await call("PUT", "/api/settings/mailgedrag", { gelezen: "zelf" });
  const ik = await mij(); assert.deepEqual(ik.agendagedrag, { duur: "30", herinnering: "10" }); assert.deepEqual(ik.mailgedrag, { gelezen: "zelf" });
  assert.deepEqual((await zet({ duur: null, herinnering: null })).json().agendagedrag, STANDAARD);
  for (const fout of [{ duur: "7" }, { begin: "25" }, { gelezen: "zelf" }]) assert.equal((await zet(fout)).statusCode, 400, JSON.stringify(fout));
  assert.equal((await zet({ duur: "30" }, "")).statusCode, 401);
  // Met elke weergave die je in de agenda kunt kiezen, kan hij ook openen.
  for (const weergave of Object.keys(WEERGAVEN)) assert.equal((await zet({ weergave })).statusCode, 200, weergave);
  await zet({ weergave: null });

  await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  const sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token, { id } = await mij(sanne);
  await zet({ duur: "15" }, sanne); assert.equal((await mij()).agendagedrag, undefined);
  await deleteUserData(id); assert.equal(db.prepare("SELECT count(*) n FROM settings WHERE key = ?").pluck().get(`agendagedrag:${id}`), 0);
});

test("snel toevoegen gebruikt de gekozen duur, behalve als de zin zelf iets zegt", () => {
  const nu = new Date(2026, 5, 1, 9), minuten = (zin: string) => { const p = lees(zin, nu); return (p.eind - p.start) / 6e4; };
  assert.equal(minuten("morgen 15 uur tandarts"), 60);
  zetDuur(30); assert.equal(minuten("morgen 15 uur tandarts"), 30); assert.equal(minuten("morgen 15 tot 17 uur tandarts"), 120); zetDuur(60);
});
