/**
 * De cloud waarin een filmpje wordt opgenomen (scripts/films.ts): leeg, in een eigen tijdelijke map, en alleen op deze computer te bereiken. Alles wat
 * erin staat is verzonnen en komt uit het filmpje zelf (`klaar` in scripts/films/film/…). Schrijft op de uitvoer waar hij staat.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-film-"));
Object.assign(process.env, { NODE_ENV: "test", DATA_DIR: path.join(tmp, "data"), MAIL_FROM: "sanne@voorbeeld.nl", MAIL_DOMAINS: "voorbeeld.nl" });
const praat = process.stdout.write.bind(process.stdout); console.log = console.info = console.warn = () => undefined;
const { buildApp } = await import("../../src/server.js"), { setPassword, createToken } = await import("../../src/auth.js"), { db, setSetting } = await import("../../src/db.js"), { storeRawMessage } = await import("../../src/mail/store.js");
const app = await buildApp(); setPassword(process.env.FILM_WACHTWOORD!);
app.post<{ Body: { ruw: string } }>("/__film/mail", async (req) => ({ id: await storeRawMessage(Buffer.from(req.body.ruw)) }));
app.post<{ Body: Record<string, string> }>("/__film/stand", async (req) => { for (const [k, v] of Object.entries(req.body)) setSetting(k, v); return { ok: true }; });
// Wat de cloud zelf meldt over het inloggen voor de opname, hoort niet in beeld.
app.post("/__film/stil", async () => { db.prepare("DELETE FROM meldingen").run(); db.prepare("DELETE FROM messages WHERE from_addr LIKE '%Eigen Cloud%' OR subject LIKE 'Nieuw apparaat%' OR subject LIKE 'New device%'").run(); return { ok: true }; });
// Een link die je deelt, met het adres dat zo'n cloud in het echt heeft.
app.addHook("onSend", async (req, _reply, inhoud) => (typeof inhoud === "string" && req.headers.host ? inhoud.replaceAll(`http://${req.headers.host}`, "https://cloud.voorbeeld.nl") : inhoud));
await app.listen({ port: 0, host: "127.0.0.1" });
praat(`${JSON.stringify({ adres: `http://127.0.0.1:${(app.server.address() as { port: number }).port}`, sleutel: createToken() })}\n`);
const dicht = () => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); };
process.on("SIGTERM", dicht); process.on("disconnect", dicht);
