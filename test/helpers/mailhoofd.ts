/** Een hoofdcloud in een eigen proces, met alleen de twee poorten voor mailprogramma's. Gebruikt door test/voordeur.test.ts. */
const { buildApp } = await import("../../src/server.js");
const { setPassword, createToken } = await import("../../src/auth.js");
const { startImapServer } = await import("../../src/mail/imap/server.js");
const { startSubmissionServer } = await import("../../src/mail/submission.js");
const { db } = await import("../../src/db.js");
const app = await buildApp(); setPassword("long-test-password");
const r = await app.inject({ method: "POST", url: "/api/security/credentials", headers: { authorization: `Bearer ${createToken()}` }, payload: { password: "long-test-password", label: "Outlook", scopes: ["mail"] } });
const host = process.env.HOOFD_HOST!, [imap, smtp] = process.env.HOOFD_POORTEN!.split(",").map(Number);
const a = startImapServer({ host, port: imap })!, b = startSubmissionServer({ host, port: smtp })! as { server: import("node:net").Server };
await Promise.all([a, b.server].map((s) => s.listening || new Promise((k) => s.once("listening", k))));
process.on("message", (m) => { if (m === "blokkades") process.send!({ blokkades: db.prepare("SELECT ip FROM security_events WHERE soort='geblokkeerd'").pluck().all() }); });
process.send!({ pass: r.json().password });
