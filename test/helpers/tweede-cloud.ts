/**
 * Een tweede, echte Eigen Cloud in een eigen proces: de database en de instellingen horen bij één proces, dus twee clouds kunnen niet samen in de test.
 *   const b = await tweedeCloud("Anna"); await b.doe("GET", "/api/verbonden"); await b.bij(); await b.stop();
 */
import { fork } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface Cloud { adres: string; host: string; token: string; doe: (method: string, url: string, body?: unknown, code?: number) => Promise<any>; sql: (vraag: string, ...w: unknown[]) => Promise<any[]>; /** Alles met andere clouds nu bijwerken. */ bij: () => Promise<void>; stop: () => Promise<void> }

export async function tweedeCloud(naam: string): Promise<Cloud> {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "tweede-cloud-")), mail = `${naam.toLowerCase()}@${naam.toLowerCase()}.test`;
  const kind = fork(fileURLToPath(import.meta.url), [], { execArgv: ["--import", path.resolve("scripts/ts.mjs")], stdio: ["ignore", "inherit", "inherit", "ipc"], env: { ...process.env, NODE_TEST_CONTEXT: undefined, TWEEDE_CLOUD: naam, DATA_DIR: map, MAIL_DOMAINS: mail.split("@")[1], MAIL_FROM: mail, SESSION_SECRET: `geheim-van-${naam}` } });
  const klaar = await new Promise<{ poort: number; token: string }>((ok, mis) => { kind.once("message", (m) => ok(m as never)); kind.once("exit", (c) => mis(new Error(`de tweede cloud stopte (${c})`))); });
  const host = `127.0.0.1:${klaar.poort}`, adres = `http://${host}`; let nr = 0;
  const vraag = (wat: object) => new Promise<any>((ok, mis) => { const n = ++nr, op = (m: any) => { if (m.nr !== n) return; kind.off("message", op); m.fout ? mis(new Error(m.fout)) : ok(m.uit); }; kind.on("message", op); kind.send({ nr: n, ...wat }); });
  return {
    adres, host, token: klaar.token,
    doe: async (method, url, body, code = 200) => { const r = await fetch(adres + url, { method, headers: { authorization: `Bearer ${klaar.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }), t = await r.text(); if (r.status !== code) throw new Error(`${naam} ${method} ${url}: ${r.status} ${t}`); return t && JSON.parse(t); },
    sql: (sql, ...w) => vraag({ sql, w }), bij: () => vraag({ bij: true }),
    stop: async () => { const weg = new Promise((r) => kind.once("exit", r)); kind.kill("SIGKILL"); await weg; fs.rmSync(map, { recursive: true, force: true }); },
  };
}

if (process.env.TWEEDE_CLOUD && process.send) {
  const { buildApp } = await import("../../src/server.js"), { setPassword, createToken } = await import("../../src/auth.js"), { db } = await import("../../src/db.js"), { lokaalVoorTests } = await import("../../src/veiligophalen.js"), { werkMensBij } = await import("../../src/verbonden/ronde.js");
  lokaalVoorTests(true); const app = await buildApp(); setPassword("een-lang-wachtwoord");
  db.prepare("INSERT INTO settings (key, value) VALUES ('owner_name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(process.env.TWEEDE_CLOUD);
  await app.listen({ port: 0, host: "127.0.0.1" });
  process.on("message", async (m: any) => {
    try {
      if (m.bij) for (const id of db.prepare("SELECT id FROM verbonden_mensen").pluck().all() as string[]) await werkMensBij(id);
      const s = m.sql && db.prepare(m.sql); process.send!({ nr: m.nr, uit: s ? (s.reader ? s.all(...m.w) : [s.run(...m.w).changes]) : null });
    } catch (e) { process.send!({ nr: m.nr, fout: (e as Error).message }); }
  });
  process.on("disconnect", () => process.exit(0));
  process.send({ poort: (app.server.address() as { port: number }).port, token: createToken() });
}
