/**
 * Een klant van begin tot eind: de echte console, een echte Dienst en nagebootste betalingen, met een klok die maanden vooruit kan.
 * Gebruikt door klantreis.test.ts en browser/klantreis.spec.ts.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addMonths } from "../../src/broker/context.js";
import { todayNl } from "../../src/broker/dag.js";
import { fakeMandate } from "./broker-fakes.js";
import { twoDiensten } from "./two-diensten.js";

/** De klok van dit proces verzetten. Hij loopt gewoon door, zodat wachttijden blijven werken. */
const Echt = globalThis.Date;
let schuif = 0;
class Klok extends Echt {
  constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(Echt.now() + schuif); }
  static override now() { return Echt.now() + schuif; }
}
export const klok = {
  aan() { globalThis.Date = Klok as DateConstructor; },
  uit() { globalThis.Date = Echt; schuif = 0; },
  /** Naar 12 uur 's middags op deze dag (JJJJ-MM-DD). */
  naar(dag: string) { schuif = Echt.parse(`${dag}T11:00:00Z`) - Echt.now(); },
};

export type Wereld = Awaited<ReturnType<typeof twoDiensten>>;
type Dienst = Wereld["A"];

/** Mollie: de klant rondt een betaling af (of niet), en de maandelijkse incasso op de dag dat hij komt. */
export function mollie(w: Wereld, d: Dienst = w.A) {
  const m = w.up.st.mollie;
  const webhook = async (id: string) => {
    await fetch(`${d.PUBLIC}/v1/mollie/webhook`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `id=${id}` });
    await d.broker.idle();
  };
  const alle = () => [...m.payments.values()];
  let n = 0;
  return {
    webhook,
    /** De laatste betaallink van deze bestelling. */
    laatste: (orderId: string) => alle().filter((p) => p.metadata?.orderId === orderId).at(-1)!,
    async rondAf(orderId: string, status: "paid" | "failed" | "canceled" | "expired" = "paid") {
      const p = this.laatste(orderId);
      Object.assign(p, { status, method: "ideal" });
      if (status === "paid") {
        p.paidAt = new Date().toISOString();
        if (p.sequenceType === "first") { p.mandateId = `mdt_${p.id}`; m.mandates.push({ ...fakeMandate(p.mandateId, p.customerId, "directdebit") }); }
      }
      await webhook(p.id);
      return p;
    },
    /** Alles wat vandaag of eerder afgeschreven moest worden. */
    async incasso(status: "paid" | "failed" = "paid") {
      const ids: string[] = [];
      for (const s of m.subscriptions) while (s.status === "active" && s.nextPaymentDate <= todayNl()) {
        const id = `tr_incasso${++n}`, at = new Date(`${s.nextPaymentDate}T08:00:00Z`).toISOString();
        m.payments.set(id, { id, status, method: "directdebit", sequenceType: "recurring", subscriptionId: s.id, customerId: s.customerId, mandateId: s.mandateId, metadata: s.metadata, amount: { ...s.amount }, description: s.description, createdAt: at, ...(status === "paid" ? { paidAt: at } : {}) });
        s.nextPaymentDate = addMonths(s.nextPaymentDate, 1);
        await webhook(id); ids.push(id);
      }
      return ids;
    },
    async stornering(id: string) { const p = m.payments.get(id); p.amountChargedBack = { ...p.amount }; await webhook(id); },
    lopend: () => m.subscriptions.filter((s) => s.status === "active"),
    terug: () => m.refunds.filter((r) => r.amount.value !== "0.01").map((r) => r.amount.value as string),
  };
}

export const ZIN = "vier losse woorden hier";
let eigenMap = "";
/** De beheerconsole van de klant, met een nieuwe kluis in een eigen map (één per proces: de console leest de plek van de kluis maar één keer). */
export async function klantConsole() {
  const map = eigenMap ||= fs.mkdtempSync(path.join(os.tmpdir(), "klantreis-"));
  fs.mkdirSync(map, { recursive: true });
  Object.assign(process.env, { EIGEN_VAULT: path.join(map, "kluis.json"), EIGEN_CONSOLE_LOCAL: "1", EIGEN_TEST_KIT_LOCAL: "1" });
  const { buildConsole } = await import("../../src/console/server.js");
  const app = await buildConsole();
  let cookie = "";
  const doe = async (method: "GET" | "POST", url: string, body?: object) => {
    const r = await app.inject({ method, url, ...(body ? { payload: body } : {}), headers: cookie ? { cookie } : {} });
    const c = r.headers["set-cookie"]; if (c) cookie = String(Array.isArray(c) ? c[0] : c).split(";")[0];
    let json: any = null; try { json = r.json(); } catch { /* geen JSON */ }
    return { status: r.statusCode, json, text: r.body };
  };
  const ok = async (method: "GET" | "POST", url: string, body?: object) => { const r = await doe(method, url, body); assert.equal(r.status, 200, `${method} ${url}: ${r.text}`); return r.json; };
  /** Wat er nu in de kluis staat. */
  const kluis = async () => { const { Vault } = await import("../../src/console/vault.js"), v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); return v.config!; };
  return { app, map, doe, ok, kluis, open: () => ok("POST", "/api/unlock", { passphrase: ZIN }), async stop() { await app.close(); fs.rmSync(map, { recursive: true, force: true }); } };
}

/** Alle "servers" (processen) stoppen die de console op deze computer startte. */
export function killAll(map: string) {
  for (const d of fs.readdirSync(map).filter((x) => x.startsWith("servers-"))) {
    const f = path.join(map, d, "servers.json");
    if (fs.existsSync(f)) for (const s of Object.values(JSON.parse(fs.readFileSync(f, "utf8"))) as { pid: number }[]) { try { process.kill(-s.pid, "SIGKILL"); } catch { /* al gestopt */ } }
  }
}
