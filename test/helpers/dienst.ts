/** Een draaiende Dienst met medewerkers en klanten die al bestaan, voor tests van het beheer (inloggen en bestellen staan in dienst-beheer.test.ts). */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../src/broker/config.js";
import { createBroker } from "../../src/broker/app.js";
import { sha256 } from "../../src/broker/db.js";
import { freePort } from "./cluster.js";
import type { Role } from "../../src/broker/verslag.js";

export async function proefDienst(env: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dienst-proef-")), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const broker = await createBroker(loadConfig({ BROKER_DATA_DIR: dir, BROKER_PORT: String(port), BROKER_PUBLIC_URL: url, BROKER_LIST_URL: "uit", BROKER_COMPANY_NAME: "Proef B.V.", ...env }), { zonderSlot: true });
  const db = broker.ctx.db, mails: { to: string; subject: string; text: string }[] = [];
  broker.ctx.mail = { send: async (to, subject, text) => { mails.push({ to, subject, text }); } };
  await broker.app.listen({ port, host: "127.0.0.1" });
  const token = () => crypto.randomBytes(32).toString("hex");
  const api = async (method: string, p: string, body?: unknown, auth = "") => {
    const r = await fetch(url + p, { method, headers: { ...(auth ? { authorization: auth } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* geen JSON */ }
    return { status: r.status, json, text, headers: r.headers };
  };
  return {
    url, dir, broker, ctx: broker.ctx, db, mails, api,
    ok: async (method: string, p: string, body?: unknown, auth = "") => { const r = await api(method, p, body, auth); assert.ok(r.status < 300, `${method} ${p} → ${r.status} ${r.text}`); return r.json; },
    /** Een ingelogde medewerker; geeft de inhoud van de Authorization-kop. */
    medewerker(role: Role | string, name: string, id = crypto.randomBytes(6).toString("hex")) {
      const t = token();
      db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES (?, ?, ?, ?, ?)").run(id, `${name.toLowerCase()}@dienst.test`, name, role, Date.now());
      db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, ?, ?, ?)").run(sha256(t), id, Date.now(), Date.now());
      return { id, auth: `Staff ${t}` };
    },
    /** Een ingelogde klant met een cloud die draait en betaald is. */
    klant(naam: string, o: { bundle?: string; status?: string; paidAt?: number; amount?: string } = {}) {
      const id = `k-${naam}`, order = crypto.randomBytes(8).toString("hex"), t = token(), dns = token(), at = o.paidAt ?? Date.now();
      db.prepare("INSERT INTO customers (id, email, created_at) VALUES (?, ?, ?)").run(id, `${naam}@klant.test`, at);
      db.prepare("INSERT INTO sessions (token_hash, customer_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(sha256(t), id, Date.now() + 1e9, at);
      db.prepare("INSERT INTO orders (id, customer_id, bundle, domain, domain_mode, status, amount, dns_token_hash, created_at, paid_at) VALUES (?, ?, ?, ?, 'own', ?, ?, ?, ?, ?)")
        .run(order, id, o.bundle ?? "compleet", `${naam}.test`, o.status ?? "ready", o.amount ?? "34.95", sha256(dns), at, at);
      return { id, order, auth: `Bearer ${t}`, cloud: `Token ${dns}` };
    },
    async stop() { await broker.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
