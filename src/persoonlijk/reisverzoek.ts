/**
 * Reisverzoek: iemand mailt je een toestemmingsformulier voor reizen met een kind. De cloud vindt die mail en zet later het antwoord klaar bij
 * Concepten. Invullen en ondertekenen gebeurt in de Kluis op het toestel, want daar staan je gegevens; de cloud krijgt alleen het
 * ingevulde formulier te zien, omdat dat met de mail meegaat. Versturen doet de gebruiker zelf vanuit Mail.
 *
 * De adressen beginnen met /api/kluis: iets anders laat de app niet toe vanuit de Kluis (KluisActivity).
 */
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { list, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { ensureLocal } from "../blobs.js";
import { db } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { registreerOnderdeel } from "../gebruik/index.js";
import { bijlageNaam } from "../mail/bijlagen.js";
import { reserveSpace } from "../work.js";
import { beschermd, DAG, mis } from "./bak.js";

const DEEL = "reisverzoek", MAX_PDF = 15 * 1024 ** 2, DAGEN = 60;
registreerOnderdeel({ id: DEEL, naam: "Reisverzoek", uitleg: "Vindt een toestemming voor reizen met een kind in je mail, en helpt met invullen, ondertekenen en antwoorden.", voor: [], label: "prive", pakket: "persoonlijk", icoon: "wereld", scherm: true, nodig: "kluis",
  kan: ["Je deel wordt ingevuld uit je stamgegevens", "Zelf je handtekening eronder", "Het antwoord staat klaar bij Concepten"],
  gegevens: "Alles blijft in je eigen cloud, tot jij het antwoord verstuurt.",
});

interface Mail { id: number; from_addr: string | null; from_name: string | null; subject: string | null; date: number }
interface Pdf { id: number; filename: string | null; size: number; path: string }
/** Woorden waaraan zo'n mail te herkennen is: in het onderwerp, de tekst of de naam van de bijlage. */
const WOORDEN = ["reistoestemming", "minderjarige", "toestemming reis", "toestemming reizen", "toestemming voor reizen", "reizen met een kind", "travel consent", "consent to travel"];
const IS_PDF = "(lower(a.filename) LIKE '%.pdf' OR a.mime = 'application/pdf')";

export function reisverzoekRoutes(app: FastifyInstance) {
  beschermd(app, DEEL);
  const mailVan = (ik: number, id: unknown) => {
    const m = db.prepare("SELECT id, from_addr, from_name, subject, date FROM messages WHERE id = ? AND user_id = ? AND folder NOT IN ('trash', 'spam')").get(id, ik) as Mail | undefined;
    if (!m) throw mis("Deze mail bestaat niet meer", 404);
    return m;
  };

  app.get("/api/kluis/reisverzoek", async (req) => {
    const ik = uid(req), raak = WOORDEN.map(() => "instr(plat(m.subject || ' ' || replace(replace(a.filename, '-', ' '), '_', ' ') || ' ' || substr(COALESCE(m.body_text, ''), 1, 4000)), ?)").join(" OR ");
    const rijen = await ernaast<Mail & { pdf: number; filename: string | null; size: number }>(`SELECT m.id, m.from_addr, m.from_name, m.subject, m.date, a.id AS pdf, a.filename, a.size FROM messages m JOIN attachments a ON a.message_id = m.id
      WHERE m.user_id = ? AND m.folder IN ('inbox', 'archive') AND m.date > ? AND ${IS_PDF} AND a.size <= ? AND (${raak}) ORDER BY m.date DESC, a.id LIMIT 40`).all(ik, Date.now() - DAGEN * DAG, MAX_PDF, ...WOORDEN);
    const klaar = db.prepare("SELECT 1 FROM mail_drafts WHERE id = ? AND user_id = ?").pluck();
    return { items: rijen.map((r) => ({ mail: r.id, pdf: r.pdf, van: r.from_name || r.from_addr || "", adres: r.from_addr ?? "", onderwerp: r.subject ?? "", op: r.date, naam: bijlageNaam(r.filename), grootte: r.size, concept: !!klaar.get(conceptId(ik, r.id), ik) })) };
  });
  app.get<{ Params: { id: string } }>("/api/kluis/reisverzoek/pdf/:id", async (req, reply) => {
    const a = db.prepare(`SELECT a.id, a.filename, a.size, a.path FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ? AND m.user_id = ? AND ${IS_PDF} AND a.size <= ?`).get(req.params.id, uid(req), MAX_PDF) as Pdf | undefined, bron = a && await ensureLocal(a.path);
    if (!bron) throw mis("Deze bijlage is nu niet beschikbaar", 404);
    return reply.header("Content-Type", "application/octet-stream").header("Cache-Control", "no-store").send(fs.createReadStream(bron));
  });

  /** Het antwoord klaarzetten bij Concepten, altijd aan wie het verzoek stuurde. Nog een keer vervangt het vorige concept van dit verzoek. */
  app.post<{ Params: { mail: string }; Body: { tekst: string; bijlagen: { naam: string; base64: string }[] } }>("/api/kluis/reisverzoek/:mail/antwoord", {
    bodyLimit: 30 * 1024 ** 2,
    schema: { body: object({ tekst: string(20_000), bijlagen: { ...list(object({ naam: string(200), base64: { ...string(20 * 1024 ** 2), minLength: 8 } }, ["naam", "base64"]), 3), minItems: 1 } }, ["tekst", "bijlagen"]) },
  }, async (req) => {
    const ik = uid(req), m = mailVan(ik, req.params.mail);
    if (!m.from_addr) throw mis("Er is geen adres om naar te antwoorden");
    if (req.body.bijlagen.some((b) => !Buffer.from(b.base64.slice(0, 8), "base64").toString("latin1").startsWith("%PDF"))) throw mis("De bijlage is geen pdf");
    const id = conceptId(ik, m.id), onderwerp = (m.subject ?? "").trim() || "Toestemming voor reizen";
    const mail = JSON.stringify({ to: [m.from_addr], cc: [], bcc: [], subject: /^(re|antw|aw)\s*:/i.test(onderwerp) ? onderwerp : `Re: ${onderwerp}`, text: req.body.tekst, replyToId: m.id,
      attachments: req.body.bijlagen.map((b) => ({ filename: bijlageNaam(b.naam), base64: b.base64, contentType: "application/pdf" })) });
    const vrij = reserveSpace(ik, Buffer.byteLength(mail), { voor: "post" });
    try { db.prepare("INSERT INTO mail_drafts (id, user_id, mail, updated) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET mail = excluded.mail, updated = MAX(excluded.updated, updated + 1)").run(id, ik, mail, Date.now()); } finally { vrij(); }
    return { ok: true, concept: id };
  });
}
const conceptId = (ik: number, mail: number) => `reisverzoek-${ik}-${mail}`;
