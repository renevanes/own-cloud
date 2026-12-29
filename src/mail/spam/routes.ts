/** Het scherm Spam en nepmail, wat er bij een bericht in Spam staat, en nepmail melden. */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { object } from "../../apiContract.js";
import { persoon, requireAuth, uid } from "../../auth.js";
import { magMailNaar } from "../../bewaartermijn/vast.js";
import { cloudGeldt } from "../../beleid/index.js";
import { runtime } from "../../cluster/runtime.js";
import { db } from "../../db.js";
import { meld, registreerSoort } from "../../meldingen/index.js";
import { OWNER_ID, getUser } from "../../users.js";
import { onthoudAfzender } from "../filter.js";
import { linksUit } from "./kenmerken.js";
import { leer, begonnen } from "./leren.js";
import { verdachteLinks } from "./links.js";
import { NODIG } from "./model.js";
import { dicht, eis, gemeld, keuze, modelVan, sporen, zetKeuze, type Keuze } from "./stand.js";

const DAG = 864e5;
registreerSoort({ id: "mail.nepmail", onderdeel: "mail", naam: "Iemand meldt nepmail", uitleg: "Je ziet van wie de mail leek te komen en waar de links heen gaan, niet de tekst.", eigenaar: true, standaard: { telefoon: false, computer: false, belang: "stil" },
  doen: ["Je hoeft niets te doen. De mail staat in Spam, en je cloud waarschuwt anderen voor dezelfde links.", "Klikte iemand al op de link? Laat diegene dan meteen het wachtwoord wijzigen dat daar is ingevuld."], knop: "Naar gemelde nepmail" });

interface Kern { id: number; folder: string; from_addr: string | null; body_text: string | null; body_html: string | null }
/** Bij een geopend bericht: waarom het in Spam staat, en welke links ergens anders heen gaan. */
export function bijBericht(postvak: number, m: Kern, nieuwsbrief: boolean) {
  if (["sent", "drafts"].includes(m.folder)) return {};
  const o = m.folder === "spam" ? db.prepare("SELECT redenen FROM spam_oordeel WHERE message_id=?").pluck().get(m.id) as string | undefined : undefined;
  const links = keuze(postvak).links ? verdachteLinks({ adres: m.from_addr ?? "", html: m.body_html ?? "", tekst: m.body_text ?? "" }, { nieuwsbrief, gemeld: (h) => gemeld(h, m.from_addr ?? "", modelVan(postvak).model) }) : [];
  return { ...(o ? { spam: { uitleg: JSON.parse(o) as string[] } } : {}), ...(links.length ? { links } : {}), nepmail: m.folder === "spam" && !!db.prepare("SELECT 1 FROM nepmail WHERE message_id=?").get(m.id) };
}

interface Nep { id: string; user_id: number; door: number; message_id: number | null; adres: string; naam: string; onderwerp: string; hosts: string; at: number }
/** Gemelde nepmail blijft zo lang als de eigenaar bij Regels koos. */
export function ruimNepmail(now = Date.now()) { if (runtime.isLeader() && !dicht()) db.prepare("DELETE FROM nepmail WHERE at<?").run(now - (cloudGeldt("nepmail-bewaren") as number) * DAG); }

export function spamRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/mail/spamfilter", async (req) => {
    const me = uid(req), m = db.prepare("SELECT goed, spam FROM spam_model WHERE user_id=?").get(me) as { goed: number; spam: number } | undefined, sinds = Date.now() - 30 * DAG;
    return { ...keuze(me), goed: m?.goed ?? 0, spamGeleerd: m?.spam ?? 0, nodig: NODIG,
      weg: db.prepare("SELECT COUNT(*) FROM spam_oordeel WHERE user_id=? AND at>?").pluck().get(me, sinds), terug: db.prepare("SELECT COUNT(*) FROM spam_oordeel o JOIN spam_geleerd g ON g.message_id=o.message_id WHERE o.user_id=? AND o.at>? AND g.zelf=1 AND g.moet=0").pluck().get(me, sinds) };
  });
  app.put<{ Body: Partial<Keuze> }>("/api/mail/spamfilter", { schema: { body: object({ aan: { type: "boolean" }, streng: { enum: ["voorzichtig", "gewoon", "streng"] }, opgehaald: { enum: ["duidelijk", "gelijk", "nee"] }, links: { type: "boolean" } }) } }, async (req) => { zetKeuze(uid(req), req.body); return { ok: true, ...keuze(uid(req)) }; });
  app.post("/api/mail/spamfilter/opnieuw", async (req) => { eis(); begonnen(uid(req)); return { ok: true }; });

  /** De eigenaar ziet alles wat gemeld is, een ander alleen wat hij zelf meldde. Nooit de tekst van de mail. */
  app.get("/api/mail/nepmail", async (req) => {
    const ik = persoon(req), alles = ik === OWNER_ID;
    return { lijst: (db.prepare(`SELECT * FROM nepmail ${alles ? "" : "WHERE door=?"} ORDER BY at DESC, id LIMIT 200`).all(...(alles ? [] : [ik])) as Nep[]).map((r) => ({ id: r.id, adres: r.adres, naam: r.naam, onderwerp: r.onderwerp, hosts: JSON.parse(r.hosts), at: r.at, door: r.door === ik ? null : getUser(r.door)?.name ?? "" })) };
  });
  /** Naar Spam, het filter leert ervan, en wie dezelfde link krijgt wordt gewaarschuwd. */
  app.post<{ Params: { id: string } }>("/api/mail/messages/:id/nepmail", async (req, reply) => {
    eis();
    const me = uid(req), ik = persoon(req), m = db.prepare("SELECT id, folder, from_addr, from_name, subject, body_text, substr(body_html,1,200000) AS body_html FROM messages WHERE id=? AND user_id=?").get(req.params.id, me) as Kern & { from_name: string | null; subject: string | null } | undefined;
    if (!m) return reply.code(404).send({ error: "Bericht niet gevonden" });
    if (["sent", "drafts"].includes(m.folder)) return reply.code(400).send({ error: "Dit bericht is van jezelf" });
    magMailNaar(me, [m.id], "spam");
    const echt = /"Afzender bevestigd/.test((db.prepare("SELECT details FROM mail_security WHERE message_id=?").pluck().get(m.id) as string | undefined) ?? "");
    const hosts = sporen([...new Set(linksUit({ html: m.body_html ?? "", tekst: m.body_text ?? "" }).map((l) => l.host))], m.from_addr ?? "", echt, modelVan(me).model), id = crypto.randomUUID();
    db.transaction(() => {
      if (m.folder !== "spam") db.prepare("UPDATE messages SET folder='spam' WHERE id=?").run(m.id);
      leer(me, m.id, true); onthoudAfzender(me, m, "spam");
      db.prepare("DELETE FROM nepmail WHERE message_id=?").run(m.id);
      db.prepare("INSERT INTO nepmail VALUES (?,?,?,?,?,?,?,?,?)").run(id, me, ik, m.id, (m.from_addr ?? "").slice(0, 320), (m.from_name ?? "").slice(0, 200), (m.subject ?? "").slice(0, 300), JSON.stringify(hosts), Date.now());
    })();
    if (ik !== OWNER_ID) meld(OWNER_ID, "mail.nepmail", { titel: "Iemand meldde nepmail", tekst: (m.from_addr ?? "").slice(0, 200), link: "instellingen/spam", sleutel: `nepmail:${id}` });
    return { ok: true, id, map: m.folder };
  });
  /** Toch geen nepmail. Met `terug` gaat het bericht ook weer uit Spam, als het er nog is. */
  app.post<{ Params: { id: string }; Body: { terug?: "inbox" | "archive" | "spam" } }>("/api/mail/nepmail/:id/weg", { schema: { body: object({ terug: { enum: ["inbox", "archive", "spam", "trash"] } }) } }, async (req, reply) => {
    eis();
    const ik = persoon(req), r = db.prepare("SELECT * FROM nepmail WHERE id=?").get(req.params.id) as Nep | undefined;
    if (!r || (ik !== OWNER_ID && r.door !== ik)) return reply.code(404).send({ error: "Deze melding bestaat niet meer" });
    const terug = req.body.terug;
    db.transaction(() => {
      db.prepare("DELETE FROM nepmail WHERE id=?").run(r.id);
      // Alleen wie het bericht zelf heeft, zet het terug: de eigenaar komt niet aan de mail van een ander.
      const m = terug && r.user_id === uid(req) ? db.prepare("SELECT id, from_addr FROM messages WHERE id=? AND user_id=? AND folder='spam'").get(r.message_id, r.user_id) as { id: number; from_addr: string | null } | undefined : undefined;
      if (!m) return;
      if (terug !== "spam") db.prepare("UPDATE messages SET folder=? WHERE id=?").run(terug, m.id);
      leer(r.user_id, m.id, terug === "spam");
      db.prepare("DELETE FROM mail_rules WHERE user_id=? AND field='from' AND lower(pattern)=? AND folder='spam' AND id NOT IN (SELECT rule_id FROM mail_rule_extra)").run(r.user_id, (m.from_addr ?? "").trim().toLowerCase());
    })();
    return { ok: true };
  });
}
