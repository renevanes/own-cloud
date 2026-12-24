import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "bereik-"));
const { db } = await import("../src/db.js");
const { friendlyError } = await import("../src/gmail/sync.js");

test("Gmail onbereikbaar: in de proefperiode van de aanbieder staat erbij wat je kunt doen", () => {
  const zet = (state: string) => db.prepare("INSERT INTO settings (key, value) VALUES ('host_firewall', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ n1: { state, ports: "993", at: 1 } }));
  const fout = (code: string) => friendlyError(Object.assign(new Error("x"), { code }));
  assert.match(fout("CONNECT_TIMEOUT"), /niet bereikbaar \(CONNECT_TIMEOUT\)/);
  zet("proef");
  assert.match(fout("CONNECT_TIMEOUT"), /proefperiode/);
  assert.match(fout("ENOTFOUND"), /niet bereikbaar/, "een onbekende naam ligt niet aan de proefperiode");
  zet("dicht");
  assert.match(fout("CONNECT_TIMEOUT"), /niet bereikbaar/);
});
