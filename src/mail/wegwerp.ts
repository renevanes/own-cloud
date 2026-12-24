import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { adresFout, mailDomain, wegwerpadres } from "../users.js";
import { mailOutOpen } from "./slot.js";

/**
 * Wegwerpadressen: een eigen adres per winkel of site, dat in je gewone inbox uitkomt en dat je los kunt uitzetten.
 *
 * Een uitgezet adres weigert alle mail en komt nooit bij een ander terecht (users.ts, recipientUser); daarom is er wel een knop om
 * het uit te zetten, maar niet om het te verwijderen. Zolang mail naar buiten dichtstaat, neemt de mailserver ook van buiten niets
 * aan voor deze adressen (smtp.ts). Binnen je eigen cloud werken ze dan al wel.
 */
export const WEGWERP_FEATURE = "wegwerp-v1";
const MAX = 200, LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
function eis() {
  const why = runtime.featuresBlocked() ?? (runtime.featureMissing(WEGWERP_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
  if (why) throw fout(why, 409);
}

interface Rij { localpart: string; user_id: number; doel: string; aan: number; gemaakt: number; aantal: number; laatst: number | null }
const toon = (r: Rij) => ({ id: r.localpart, adres: `${r.localpart}@${mailDomain()}`, doel: r.doel, aan: !!r.aan, gemaakt: r.gemaakt, aantal: r.aantal, laatst: r.laatst });
/** "Bol.com" wordt bol-com-k7p2: te herkennen, en niet te raden. */
export function bedenk(doel: string): string {
  const woord = doel.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24).replace(/^-|-$/g, "");
  return `${woord || "post"}-${Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join("")}`;
}

/** Het wegwerpadres waarop een bericht binnenkwam, voor bij het geopende bericht. */
export function wegwerpVan(userId: number, ...lijsten: unknown[]) {
  for (const { address } of lijsten.flatMap((l) => JSON.parse((l as string | null) || "[]") as { address: string }[])) {
    const [local, domein] = address.toLowerCase().split("@"), r = domein && config.mailDomains.includes(domein) ? wegwerpadres(local) : undefined;
    if (r?.user_id === userId) return toon(db.prepare("SELECT * FROM wegwerpadressen WHERE localpart=?").get(r.localpart) as Rij);
  }
  return null;
}
/** Er kwam iets binnen op deze adressen. */
export function telWegwerp(ontvangers: string[] | null) {
  for (const o of ontvangers ?? []) { const r = wegwerpadres(o.split("@")[0]); if (r) db.prepare("UPDATE wegwerpadressen SET aantal=aantal+1, laatst=? WHERE localpart=?").run(Date.now(), r.localpart); }
}

export function wegwerpRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/mail/wegwerp", async (req) => ({
    open: mailOutOpen(), domein: mailDomain(), adressen: (db.prepare("SELECT * FROM wegwerpadressen WHERE user_id=? ORDER BY aan DESC, gemaakt DESC, localpart").all(uid(req)) as Rij[]).map(toon),
  }));
  app.post<{ Body: { doel: string } }>("/api/mail/wegwerp", { schema: { body: object({ doel: string(60) }, ["doel"]) } }, async (req) => {
    eis();
    const me = uid(req), doel = req.body.doel.replace(/\s+/g, " ").trim();
    if (!doel) throw fout("Vul in waar je het adres voor gebruikt");
    if (!mailDomain()) throw fout("Je cloud heeft nog geen eigen domein voor mail");
    if ((db.prepare("SELECT COUNT(*) FROM wegwerpadressen WHERE user_id=?").pluck().get(me) as number) >= MAX) throw fout(`Je kunt hooguit ${MAX} wegwerpadressen maken`);
    let naam = bedenk(doel); while (adresFout(naam)) naam = bedenk(doel);
    db.prepare("INSERT INTO wegwerpadressen (localpart,user_id,doel,gemaakt) VALUES (?,?,?,?)").run(naam, me, doel, Date.now());
    return toon(db.prepare("SELECT * FROM wegwerpadressen WHERE localpart=?").get(naam) as Rij);
  });
  app.patch<{ Params: { id: string }; Body: { aan?: boolean; doel?: string } }>("/api/mail/wegwerp/:id", { schema: { body: object({ aan: { type: "boolean" }, doel: string(60) }) } }, async (req) => {
    eis();
    const { aan, doel } = req.body, r = db.prepare("UPDATE wegwerpadressen SET aan=COALESCE(?,aan), doel=COALESCE(?,doel) WHERE localpart=? AND user_id=?").run(aan === undefined ? null : Number(aan), doel?.replace(/\s+/g, " ").trim() || null, req.params.id, uid(req));
    if (!r.changes) throw fout("Dit adres bestaat niet", 404);
    return toon(db.prepare("SELECT * FROM wegwerpadressen WHERE localpart=?").get(req.params.id) as Rij);
  });
}
