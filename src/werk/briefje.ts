/** Een urenbriefje: wat je in een periode voor een klant deed, als pdf of met een link waarop je klant akkoord geeft. De inhoud ligt vast zodra je het maakt. */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { bedrijfVan, klantKeuzes, makerBij } from "../facturen/index.js";
import { urenPdf, type UrenBrief } from "../facturen/urenpdf.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { parseDay } from "../taken/store.js";
import { akkoord, akkoordPagina, stuurPdf, versieVan, type Voorgelegd } from "./akkoord.js";
import { fail, werkSetup } from "./basis.js";
import { klantVan } from "./klanten.js";
import { publicBase } from "../adres.js";
import { linksOn } from "../bestanden/linksaan.js";
import { vanzelfErop } from "../klantpagina/opslag.js";

registreerSoort({ id: "werk.briefje", onderdeel: "werk", naam: "Antwoord op een urenbriefje", uitleg: "Als je klant via de link je uren goedkeurt of afwijst.",
  doen: ["Goedgekeurd? Dan kun je de uren op een factuur zetten.", "Afgewezen? Pas ze aan en stuur het briefje opnieuw."], knop: "Naar de klant" });
interface Rij { id: string; user_id: number; klant_id: string; van: string; tot: string; minuten: number; inhoud: string; status: "open" | "akkoord" | "nee"; token: string | null; door: string; bericht: string; antwoord: number | null; gemaakt: number }
/** Zo lang kan je klant via de link antwoorden. */
export const BRIEFJE_DAGEN = 60;
const dicht = () => !!runtime.featuresBlocked() || !!runtime.featureMissing("offertes-v1");
const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
type Id = { Params: { id: string } };

export async function briefjeRoutes(app: FastifyInstance) {
  await app.register(async (s) => beheer(s));
  await app.register(async (s) => akkoordPagina(s, "uren", briefjeVraag, (token) => voorgelegd(db.prepare("SELECT * FROM urenbriefjes WHERE token = ?").get(token) as Rij | undefined)));
}

// ───────── Voor je klant ─────────

type Voorleg = Voorgelegd & { r: Rij; b: UrenBrief };
function voorgelegd(r: Rij | undefined): Voorleg | undefined {
  if (!r) return undefined; const b = JSON.parse(r.inhoud) as UrenBrief;
  return { eigenaar: r.user_id, titel: b.bedrijf.naam, status: r.status, verlopen: r.gemaakt < Date.now() - BRIEFJE_DAGEN * 864e5, versie: versieVan(r.inhoud), pdf: () => urenPdf(b), r, b };
}
/** Van deze ene klant (src/klantpagina). */
export const briefjeVoor = (me: number, klant: string, id: string) => voorgelegd(db.prepare("SELECT * FROM urenbriefjes WHERE id = ? AND user_id = ? AND klant_id = ?").get(id, me, klant) as Rij | undefined);
export const briefjeVraag = akkoord<Voorleg>({
  bestand: "uren", dicht,
  kop: ({ r, b }, z, h) => `<h1>${z("Gewerkte uren")}</h1><p>${z("Van")} ${h.esc(b.bedrijf.naam)}, ${z("voor")} ${h.esc(b.aan.naam)}</p><p><b>${Math.floor(r.minuten / 60)}:${String(r.minuten % 60).padStart(2, "0")} ${z("uur")}</b><br>${h.esc(h.dag(r.van))} ${z("tot en met")} ${h.esc(h.dag(r.tot))}</p>`,
  tekst: { bekijk: "Uren bekijken", akkoord: "Je bent akkoord gegaan met deze uren.", nee: "Je bent niet akkoord gegaan met deze uren.", verlopen: "Deze link is verlopen. Vraag een nieuwe aan." },
  bewaar({ r }, a) {
    if (!db.prepare("UPDATE urenbriefjes SET status=?, door=?, bericht=?, antwoord=? WHERE id=? AND status='open'").run(a.ja ? "akkoord" : "nee", a.naam, a.bericht, Date.now(), r.id).changes) return;
    const taal = taalVoor(r.user_id); meld(r.user_id, "werk.briefje", { titel: vertaalBericht(taal, a.ja ? "Je uren zijn goedgekeurd" : "Je uren zijn afgewezen", { los: true }), tekst: [a.naam, a.bericht].filter(Boolean).join(": "), vertaald: true, link: `werk/klant/${r.klant_id}`, sleutel: `briefje:${r.id}` });
  },
});

function beheer(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => { if (!["GET", "HEAD"].includes(req.method) && dicht()) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." }); });
  const mijn = (me: number, id: string) => { const r = db.prepare("SELECT * FROM urenbriefjes WHERE id = ? AND user_id = ?").get(id, me) as Rij | undefined; if (!r) throw fail(404, "Dit urenbriefje bestaat niet meer"); return r; };
  const toon = (req: FastifyRequest, r: Rij) => ({ id: r.id, klant: r.klant_id, van: r.van, tot: r.tot, minuten: r.minuten, status: r.status, door: r.door, bericht: r.bericht, antwoord: r.antwoord, link: r.token && linksOn() ? `${publicBase(req)}/d/uren/${r.token}` : null, mail: klantKeuzes(klantVan(r.user_id, r.klant_id)).mail });
  app.get<Id>("/api/klanten/:id/briefjes", async (req) => ({ items: (db.prepare("SELECT * FROM urenbriefjes WHERE user_id = ? AND klant_id = ? ORDER BY gemaakt DESC LIMIT 50").all(uid(req), klantVan(uid(req), req.params.id).id) as Rij[]).map((r) => toon(req, r)) }));
  app.post<Id & { Body: { van: string; tot: string } }>("/api/klanten/:id/briefjes", { schema: { body: object({ van: dag, tot: dag }, ["van", "tot"]) } }, async (req) => {
    const me = uid(req), k = klantVan(me, req.params.id), { van, tot } = req.body, b = bedrijfVan(me, makerBij(me, k.id)); if (parseDay(tot) < parseDay(van)) throw fail(400, "De laatste dag ligt voor de eerste");
    const uren = db.prepare("SELECT uren.dag, uren.minuten, uren.tekst, p.naam AS project FROM uren LEFT JOIN klant_projecten p ON p.id = uren.project_id WHERE uren.user_id = ? AND uren.klant_id = ? AND uren.declarabel = 1 AND uren.dag BETWEEN ? AND ? ORDER BY uren.dag, uren.gemaakt LIMIT 2000").all(me, k.id, van, tot) as { dag: string; minuten: number; tekst: string; project: string | null }[];
    if (!uren.length) throw fail(409, "In deze periode staan geen uren voor deze klant");
    const id = crypto.randomUUID(), inhoud: UrenBrief = { taal: klantKeuzes(k).taal, van, tot, bedrijf: { naam: b.naam || "", kleur: b.kleur, kvk: b.kvk, mail: b.mail }, aan: { naam: k.naam }, uren: uren.map((u) => ({ dag: u.dag, minuten: u.minuten, tekst: [u.project, u.tekst].filter(Boolean).join(": ") })) };
    db.prepare("INSERT INTO urenbriefjes (id,user_id,klant_id,van,tot,minuten,inhoud,token,gemaakt) VALUES (?,?,?,?,?,?,?,?,?)").run(id, me, k.id, van, tot, uren.reduce((n, u) => n + u.minuten, 0), JSON.stringify(inhoud), crypto.randomBytes(24).toString("base64url"), Date.now());
    vanzelfErop(me, k.id, "uren", id);
    return toon(req, mijn(me, id));
  });
  app.delete<Id>("/api/briefjes/:id", async (req) => { db.prepare("DELETE FROM urenbriefjes WHERE id = ?").run(mijn(uid(req), req.params.id).id); return { ok: true }; });
  app.get<Id & { Querystring: { download?: string } }>("/api/briefjes/:id/pdf", { schema: { querystring: object({ download: string(1) }) } }, async (req, reply) => { const r = mijn(uid(req), req.params.id); return stuurPdf(reply, urenPdf(JSON.parse(r.inhoud)), `uren-${r.van}`, !!req.query.download); });
}
