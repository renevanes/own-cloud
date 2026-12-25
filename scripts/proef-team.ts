/**
 * Een bedrijf van vijftig mensen: iedereen heeft mail, afspraken, taken en verlof, en ze werken tegelijk. Alles nagemaakt en in een eigen
 * tijdelijke map; er is geen echte cloud bij betrokken.
 *
 *   npx tsx scripts/proef-team.ts [mensen=50] [seconden=20]
 *
 * Laat per vraag zien hoe lang iemand wacht (de helft, en 95 van de 100 keer). Eindigt met een fout als er iets misgaat of als het te lang duurt.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [mensen = 50, seconden = 20] = process.argv.slice(2).map(Number), DAG = 864e5, GRENS = 1000;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proef-team-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "groot.test", MAIL_FROM: "rene@groot.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { defaultCalendar, getUser } = await import("../src/users.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { zetEigen } = await import("../src/beleid/index.js");
const app = await buildApp(); setPassword("proef-wachtwoord"); setSetting("soort_gebruik", "bedrijf");
const adres = await app.listen({ port: 0, host: "127.0.0.1" }), nu = Date.now(), dagen = (n: number) => new Date(nu + n * DAG).toISOString().slice(0, 10);

// Mensen rechtstreeks erin: vijftig keer een wachtwoord versleutelen hoort niet bij wat we meten.
const ids = [1], maak = db.prepare("INSERT INTO users (id,localpart,name,status,session_gen,created,updated) VALUES (?,?,?,'active',0,?,?)");
for (let i = 2; i <= mensen; i++) { maak.run(i, `mens${i}`, `Mens ${i}`, nu, nu); ids.push(i); }
const lijst = Number(db.prepare("INSERT INTO task_lists (user_id,name,created) VALUES (1,'Samen',?)").run(nu).lastInsertRowid);
db.transaction(() => {
  const afspraak = db.prepare("INSERT INTO events (user_id,calendar_id,uid,title,start,end,all_day,tz,updated) VALUES (?,?,?,?,?,?,0,'Europe/Amsterdam',?)");
  const taak = db.prepare("INSERT INTO tasks (user_id,list_id,title,due,tz,created,updated) VALUES (1,?,?,?,'Europe/Amsterdam',?,?)"), team = db.prepare("INSERT INTO taak_team VALUES (?,?,1,'',?)");
  for (const id of ids) {
    zetEigen(id, "vrij-bezet", true); const agenda = defaultCalendar(id);
    for (let i = 0; i < 400; i++) { const start = Math.floor(nu / DAG) * DAG + ((i % 200) - 100) * DAG + (8 + ((id * 7 + i * 3) % 9)) * 3600e3; afspraak.run(id, agenda, `p-${id}-${i}`, `Afspraak ${i}`, start, start + 45 * 60e3, nu); }
    if (id !== 1) db.prepare("INSERT INTO resource_shares VALUES (?,'tasklist',?,1,?,'write','accepted',?)").run(`deel-${id}`, lijst, id, nu);
    for (let i = 0; i < 20; i++) team.run(taak.run(lijst, `Taak ${i} voor ${id}`, dagen(i - 5), nu, nu).lastInsertRowid, id, nu);
    db.prepare("INSERT INTO afwezig (user_id,soort,van,tot,stand,door,created) VALUES (?,'verlof',?,?,'goed',1,?)").run(id, dagen(id % 30), dagen((id % 30) + 4), nu);
  }
  for (let i = 0; i < 40; i++) db.prepare("INSERT INTO mededelingen (user_id,titel,created) VALUES (1,?,?)").run(`Mededeling ${i}`, nu + 1);
})();
for (const id of ids) for (let i = 0; i < 20; i++) await storeRawMessage(Buffer.from(`From: Klant <klant@buiten.test>\r\nTo: ${id === 1 ? "rene" : `mens${id}`}@groot.test\r\nSubject: Bericht ${i}\r\nMessage-ID: <${id}-${i}@buiten.test>\r\nContent-Type: text/plain\r\n\r\n${"Een gewone mail met wat tekst. ".repeat(40)}`), { userId: id });
console.log(`${mensen} mensen, ${ids.length * 400} afspraken, ${ids.length * 20} taken, ${db.prepare("SELECT COUNT(*) FROM messages").pluck().get()} berichten`);

const tijden = new Map<string, number[]>(), fouten: string[] = [];
async function vraag(kop: Record<string, string>, naam: string, url: string, body?: unknown) {
  const t = performance.now(), r = await fetch(adres + url, { method: body ? "POST" : "GET", headers: { ...kop, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); await r.arrayBuffer();
  if (!r.ok) fouten.push(`${naam}: ${r.status}`); else (tijden.get(naam) ?? tijden.set(naam, []).get(naam)!).push(performance.now() - t);
}
/** Eerst één vraag tegelijk: wat kost elke vraag op zich? */
const vragen = (id: number, n: number): [string, string, unknown?][] => [["is er iets nieuws", "/api/stand"], ["mail", "/api/mail/messages?folder=inbox"], ["agenda (maand)", `/api/events?from=${nu - 15 * DAG}&to=${nu + 15 * DAG}`], ["team vandaag", "/api/team"],
  ["taken op mijn naam", "/api/taken?voor=mij"], ["moment zoeken met acht mensen", `/api/agenda/samen/momenten?mensen=${ids.filter((x) => x !== id).slice(n % 40, (n % 40) + 8).join()}&van=${nu}&tot=${nu + 14 * DAG}&duur=60`], ["mededelingen", "/api/team/mededelingen"],
  ["afspraak maken", "/api/events", { title: "Nieuw", start: nu + DAG, end: nu + DAG + 3600e3 }], ["zoeken", "/api/zoeken?q=afspraak"]];
function toon(kop: string): number {
  let traag = 0; console.log(`\n${kop}`);
  for (const [naam, t] of [...tijden].sort()) { t.sort((a, b) => a - b); const p = (q: number) => t[Math.min(t.length - 1, Math.floor(t.length * q))]; traag = Math.max(traag, p(0.95)); console.log(`${naam.padEnd(32)} ${String(t.length).padStart(5)}x  helft ${p(0.5).toFixed(0).padStart(5)} ms  95% ${p(0.95).toFixed(0).padStart(5)} ms`); }
  tijden.clear(); return traag;
}
for (let i = 0; i < 6; i++) for (const [naam, url, body] of vragen(ids[i + 1], i)) await vraag({ authorization: `Bearer ${createToken(getUser(ids[i + 1])!)}` }, naam, url, body);
toon("Eén tegelijk");
const eind = Date.now() + seconden * 1000, wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Iemand die flink doorwerkt: elke seconde iets anders openen, terwijl de app op de achtergrond vraagt of er iets nieuws is. */
await Promise.all(ids.map(async (id, n) => {
  const kop = { authorization: `Bearer ${createToken(getUser(id)!)}` }, doe = vragen(id, n);
  await wacht(n * (1000 / ids.length));
  for (let i = n; Date.now() < eind; i++) { const [naam, url, body] = doe[i % doe.length], t = Date.now(); await vraag(kop, naam, url, body); await wacht(Math.max(0, 1000 - (Date.now() - t))); }
}));
const traag = toon("Iedereen tegelijk");
await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true });
if (fouten.length) console.error(`Mislukt: ${[...new Set(fouten)].join(", ")}`);
if (fouten.length || traag > GRENS) { console.error("Niet goed genoeg."); process.exit(1); }
console.log("Goed."); process.exit(0);
