import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { mailOutOpen } from "./slot.js";

/** Handtekening, afwezigheidsbericht, mail later terugzien en uitnodigingen delen deze mogelijkheid (tabellen uit migratie 11). */
export const MAILGEMAK_FEATURE = "mailgemak-v1";
export const gemakBlocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(MAILGEMAK_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);

/** Voor routes die in de nieuwe tabellen schrijven. */
export function assertGemak() {
  const why = gemakBlocked();
  if (why) throw Object.assign(new Error(why), { statusCode: 409 });
}

const DAY = 864e5;
export interface MailPrefs { signature: string; away_on: number; away_from: number; away_until: number; away_text: string }
export function mailPrefs(userId: number): MailPrefs {
  return (db.prepare("SELECT signature,away_on,away_from,away_until,away_text FROM mail_prefs WHERE user_id=?").get(userId) as MailPrefs | undefined)
    ?? { signature: "", away_on: 0, away_from: 0, away_until: 0, away_text: "" };
}

/** Het bericht stopt vanzelf: na de einddatum is er niets meer dat antwoordt. */
export const awayActive = (p: MailPrefs, now = Date.now()) => !!p.away_on && p.away_from <= now && now < p.away_until;

function view(userId: number) {
  const p = mailPrefs(userId);
  return {
    signature: p.signature, mailOutOpen: mailOutOpen(),
    away: { on: !!p.away_on && Date.now() < p.away_until, active: awayActive(p), from: p.away_from, until: p.away_until, text: p.away_text },
  };
}

type Away = { on: boolean; from?: number; until?: number; text?: string };
export function gemakRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/mail/prefs", async (req) => view(uid(req)));
  app.put<{ Body: { signature?: string; away?: Away } }>("/api/mail/prefs", {
    schema: { body: object({ signature: string(2000), away: object({ on: { type: "boolean" }, from: integer(), until: integer(), text: string(5000) }, ["on"]) }) },
  }, async (req, reply) => {
    assertGemak();
    const me = uid(req), p = mailPrefs(me), { signature, away } = req.body;
    if (signature !== undefined) p.signature = signature.replace(/\r\n/g, "\n").trimEnd();
    if (away) {
      p.away_on = away.on ? 1 : 0;
      p.away_from = away.from ?? p.away_from; p.away_until = away.until ?? p.away_until; p.away_text = (away.text ?? p.away_text).trim();
      if (away.on) {
        if (!p.away_text) return reply.code(400).send({ error: "Schrijf eerst je afwezigheidsbericht" });
        if (p.away_until <= Date.now()) return reply.code(400).send({ error: "Kies een einddatum die nog moet komen" });
        if (p.away_until <= p.away_from) return reply.code(400).send({ error: "De einddatum ligt vóór de begindatum" });
        if (p.away_until - p.away_from > 367 * DAY) return reply.code(400).send({ error: "Kies een periode van hooguit een jaar" });
      }
    }
    db.prepare(`INSERT INTO mail_prefs (user_id,signature,away_on,away_from,away_until,away_text,updated) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET signature=excluded.signature, away_on=excluded.away_on, away_from=excluded.away_from,
        away_until=excluded.away_until, away_text=excluded.away_text, updated=excluded.updated`)
      .run(me, p.signature, p.away_on, p.away_from, p.away_until, p.away_text, Date.now());
    return { ok: true, ...view(me) };
  });
}
