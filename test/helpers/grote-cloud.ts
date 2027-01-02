/**
 * Vult een lege cloud met een groot, nagemaakt archief: mails, foto's, bestanden, afspraken, contacten, taken en wat er verder in staat. De andere
 * aantallen volgen de mails: half zoveel foto's, een derde bestanden, een vijfde afspraken. Voor scripts/proef-schermen.ts en proef-browser.ts.
 */
import fs from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";

const DAG = 864e5;
export interface Groot { db: Database; agenda: number; mails: number; nu: number; /** Map met de gegevens: dan krijgen de foto's ook een echte kleine foto. */ dataDir?: string }

export async function vulGroot({ db, agenda, mails, nu, dataDir }: Groot) {
  const WOORDEN = "factuur vergadering vakantie rekening school foto bestelling afspraak verslag groeten bevestiging recept offerte project planning huis tuin auto trein muziek".split(" ");
  const w = (n: number) => WOORDEN[(n * 7919 + (n >> 4)) % WOORDEN.length], zin = (n: number, k: number) => Array.from({ length: k }, (_, i) => w(n * 13 + i * 31)).join(" ");
  const dag = (n: number) => new Date(nu + n * DAG).toISOString().slice(0, 10);
  /** Rijen in een tabel; kolommen die verplicht zijn en hier niet genoemd worden krijgen iets kleins. */
  function vul(tabel: string, aantal: number, rij: (i: number) => Record<string, unknown>) {
    const kolommen = db.pragma(`table_info(${tabel})`) as { name: string; type: string; notnull: number; dflt_value: unknown; pk: number }[], voorbeeld = rij(0);
    const nodig = kolommen.filter((k) => k.name in voorbeeld || (k.notnull && k.dflt_value === null && !(k.pk && k.type === "INTEGER")));
    const zet = db.prepare(`INSERT INTO ${tabel} (${nodig.map((k) => k.name).join(",")}) VALUES (${nodig.map(() => "?").join(",")})`);
    db.transaction(() => { for (let i = 0; i < aantal; i++) { const r = rij(i); zet.run(...nodig.map((k) => (k.name in r ? r[k.name] : k.name === "user_id" ? 1 : k.type === "INTEGER" ? nu : `${tabel}-${i}`))); } })();
  }
  // Een mail van een bedrijf is al gauw 20 tot 120 kB. Alleen de nieuwste zijn hier zo groot: die staan op het scherm, en zo blijft de proef klein.
  const NIEUW = 1000, blok = zin(7, 400), opmaak = (i: number) => `<p>${i}</p>${`<td style="padding:0">${blok}</td>`.repeat(6 + (i * 7) % 30)}`;
  const deel = (n: number) => Math.max(20, Math.round(mails * n)), mini = dataDir ? await miniatuur(dataDir) : [];
  vul("messages", mails, (i) => ({ message_id: `<${i}@x.test>`, thread_key: `t${i >> 1}`, folder: i % 9 === 0 ? "sent" : i % 4 ? "archive" : "inbox", labels: i % 6 ? "[]" : '["Werk"]', from_addr: `afzender${i % 3000}@elders${i % 400}.test`, from_name: `${w(i)} ${i % 3000}`,
    to_addrs: '[{"address":"rene@groot.test","name":"Rene"}]', cc_addrs: "[]", subject: `${zin(i, 3)} ${i}`, snippet: zin(i, 12), body_text: zin(i, 60 + (i % 300)), body_html: i < NIEUW && i % 5 < 3 ? opmaak(i) : i % 2 ? `<p>${zin(i, 900)}</p>` : null, date: nu - i * 30 * 60_000, is_read: Number(i > 50), is_starred: Number(i % 90 === 0), raw_path: `mail/raw/${i}.eml`, size: 9000 + (i % 5000), user_id: 1 }));
  vul("attachments", deel(0.3), (i) => ({ message_id: i * 3 + 1, filename: `${w(i)}-${i}.pdf`, mime: "application/pdf", size: 60_000 + i, path: `mail/attachments/${i}` }));
  vul("photos", deel(0.5), (i) => ({ sha256: `foto${i}`, filename: `IMG_${i}.jpg`, mime: "image/jpeg", size: 3e6, width: 4000, height: 3000, taken_at: nu - i * 3 * 3600e3, lat: i % 3 ? 50 + (i % 900) / 200 : null, lon: i % 3 ? 4 + (i % 700) / 200 : null, camera: "Telefoon", path: `photos/originals/${i}.jpg`, thumb_path: mini.length ? mini[i % mini.length] : null, added: nu, user_id: 1 }));
  const mappen = Math.round(deel(0.3) / 40);
  vul("files", deel(0.3), (i) => ({ user_id: 1, parent_id: i < mappen ? (i < 40 ? null : (i % 40) + 1) : (i % mappen) + 1, name: i < mappen ? `Map ${i}` : `${zin(i, 2)} ${i}.pdf`, ...(i < mappen ? { is_folder: 1 } : { size: 2e5, mime: "application/pdf", path: `files/${i}`, sha256: `best${i}` }), created: nu, updated: nu - i }));
  vul("events", deel(0.2), (i) => ({ uid: `e${i}`, calendar_id: agenda, title: zin(i, 2), start: nu + (i - deel(0.2) * 0.8) * 4 * 3600e3, end: nu + (i - deel(0.2) * 0.8) * 4 * 3600e3 + 3600e3, tz: "Europe/Amsterdam", rrule: i % 100 ? null : "FREQ=WEEKLY", updated: nu, user_id: 1 }));
  vul("contacts", deel(0.05), (i) => ({ id: `c${i}`, user_id: 1, name: `${w(i)} Achternaam${i}`, email: `afzender${i}@elders${i % 400}.test`, phone: `06${10000000 + i}`, vcard: `BEGIN:VCARD\r\nVERSION:3.0\r\nUID:c${i}\r\nFN:${w(i)} Achternaam${i}\r\nEMAIL:afzender${i}@elders${i % 400}.test\r\nBDAY:19${60 + (i % 40)}-0${1 + (i % 9)}-1${i % 9}\r\nEND:VCARD\r\n`, revision: 1, updated: nu }));
  vul("tasks", deel(0.1), (i) => ({ user_id: 1, title: zin(i, 4), due: i % 3 ? dag((i % 400) - 200) : null, tz: "Europe/Amsterdam", done_at: i % 5 ? nu - i * 60_000 : null, created: nu, updated: nu }));
  vul("user_notes", deel(0.05), (i) => { const k = (db.pragma("table_info(user_notes)") as { name: string }[]).map((c) => c.name); return { user_id: 1, ...(k.includes("title") ? { title: zin(i, 3) } : {}), ...(k.includes("body") ? { body: zin(i, 200) } : {}), created: nu, updated: nu - i }; });
  vul("klanten", Math.min(5000, deel(0.02)), (i) => ({ id: `k${i}`, user_id: 1, naam: `Klant ${w(i)} ${i}`, adressen: JSON.stringify([`@elders${i % 400}.test`]) }));
  vul("uren", deel(0.2), (i) => ({ id: `u${i}`, user_id: 1, klant_id: `k${i % 200}`, dag: dag(-(i % 1500)), minuten: 60, tekst: zin(i, 4), tarief: 9000 }));
  vul("leveranciers", deel(0.005), (i) => ({ user_id: 1 }));
  vul("inkoop", deel(0.05), (i) => ({ id: `i${i}`, user_id: 1, soort: "mail", ding: i + 1, naam: `factuur-${i}.pdf`, status: i % 10 ? "goed" : "nieuw", leverancier: `Leverancier ${i % 300}`, nummer: `N${i}`, datum: dag(-(i % 1500)), incl: 12100, btw: 2100, betaald: i % 7 ? dag(-(i % 1500)) : null }));
  vul("meldingen", 500, (i) => ({ user_id: 1, soort: "mail.nieuw", titel: zin(i, 3), bericht: i + 1, lijst: 1, telefoon: 0, computer: 0 }));
  vul("cloud_log", 10_000, (i) => ({ user_id: 1 }));
}

/** Honderd kleine foto's die er echt zijn; de foto's delen ze. */
async function miniatuur(dataDir: string) {
  const { default: sharp } = await import("sharp"), map = "photos/thumbs/proef"; fs.mkdirSync(path.join(dataDir, map), { recursive: true });
  return Promise.all(Array.from({ length: 100 }, async (_, i) => {
    const naam = `${map}/${i}.webp`, kleur = (n: number) => `hsl(${(i * 47 + n * 60) % 360} 60% ${40 + n * 15}%)`;
    const vlekken = Array.from({ length: 40 }, (_, k) => `<circle cx="${(k * 97 + i * 13) % 400}" cy="${(k * 61 + i * 29) % 300}" r="${10 + (k * 7 + i) % 60}" fill="${kleur(k % 3)}" opacity=".5"/>`).join("");
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${kleur(1)}"/>${vlekken}</svg>`)).webp({ quality: 80 }).toFile(path.join(dataDir, naam));
    return naam;
  }));
}
