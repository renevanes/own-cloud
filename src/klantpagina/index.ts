/** De klantpagina inrichten vanuit het dossier van een klant: wat erop staat, de link, en antwoord geven op vragen. De pagina zelf staat in pagina.ts. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { publicBase } from "../adres.js";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { linkStand } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { magDelen } from "../gezin/kinderen.js";
import { magGedeeld } from "../kluis/plek.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { streek } from "../taal/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { fail, werkSetup } from "../werk/basis.js";
import { klantVan, type KlantRij } from "../werk/klanten.js";
import { bestaan, keuze, kort, opPagina } from "./dingen.js";
import { actief, dicht, gekozen, haalAf, maakPagina, MAX_DINGEN, paginaVan, SOORTEN, tokenVan, trekIn, VANZELF, vanzelfVan, vragenVan, zetLink, zetOp, type Pagina, type Soort, type Vanzelf, type Vraag } from "./opslag.js";

const DAG = 864e5;
registreerSoort({ id: "werk.klantpagina", onderdeel: "werk", naam: "Een klantpagina verloopt bijna", uitleg: "Een paar dagen voordat de link van een pagina die je klant gebruikt niet meer werkt.",
  doen: ["Tik bij de klant op Klantpagina, dan op Link, en laat hem langer werken. Het blijft dezelfde link.", "Is het klaar met deze klant? Dan hoef je niets te doen."], knop: "Naar de klantpagina" });

interface DingVraag { soort: Soort; id: string }
type Id = { Params: { id: string } };
const dingen = list(object({ soort: { enum: SOORTEN }, id: string(2000) }, ["soort", "id"]), 200);

export function klantpaginaRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => { const waarom = ["GET", "HEAD"].includes(req.method) ? null : dicht(); if (waarom) return reply.code(503).header("Retry-After", "30").send({ error: waarom }); });
  const van = (req: FastifyRequest) => klantVan(uid(req), (req.params as { id: string }).id);
  const vraagUit = (v: Vraag) => ({ id: v.id, naam: v.naam, tekst: v.tekst, gemaakt: v.gemaakt, antwoord: v.antwoord, beantwoord: v.beantwoord });
  function toon(req: FastifyRequest, k: KlantRij) {
    const me = uid(req), p = paginaVan(me, k.id), op = p && opPagina(p, k, undefined, { alles: true }), token = p && tokenVan(p), nu = Date.now();
    return {
      ...linkStand(me), klant: k.naam,
      pagina: p ? { werkt: actief(p, nu), tot: p.token_hash ? p.expires : null, link: token ? `${publicBase(req)}/d/klant/${token}` : null, wachtwoord: !!p.password_hash, geopend: p.opened, laatst: p.last_opened, tekst: p.tekst, vragen: !!p.vragen, boeken: p.boeken, vanzelf: vanzelfVan(p) } : null,
      erop: op ? SOORTEN.flatMap((s) => op[s].map(kort)) : [], vragen: vragenVan(k.id).map(vraagUit),
      boekpaginas: db.prepare("SELECT id, titel FROM boekingspaginas WHERE user_id = ? AND aan = 1 ORDER BY gemaakt, id").all(me) as { id: string; titel: string }[],
    };
  }

  app.get<Id>("/api/klanten/:id/pagina", async (req) => toon(req, van(req)));
  /** Alles van deze klant wat je erop kunt zetten. */
  app.get<Id>("/api/klanten/:id/pagina/keuze", async (req) => { const me = uid(req), k = van(req); return { items: keuze(me, k, paginaVan(me, k.id)).map(({ erop, ...d }) => ({ ...kort(d), erop })) }; });
  app.put<Id & { Body: { tekst?: string; vragen?: boolean; boeken?: string | null; vanzelf?: Vanzelf[] } }>("/api/klanten/:id/pagina", {
    schema: { body: object({ tekst: string(2000), vragen: { type: "boolean" }, boeken: { type: ["string", "null"], maxLength: 60 }, vanzelf: list({ enum: VANZELF }, VANZELF.length) }) },
  }, async (req) => {
    const me = uid(req), k = van(req), b = req.body;
    if (b.boeken && !db.prepare("SELECT 1 FROM boekingspaginas WHERE id = ? AND user_id = ?").get(b.boeken, me)) throw fail(400, "Deze boekingspagina bestaat niet meer");
    const p = maakPagina(me, k.id);
    db.prepare("UPDATE klant_paginas SET tekst=?, vragen=?, boeken=?, vanzelf=?, gewijzigd=? WHERE id=?").run(b.tekst?.trim() ?? p.tekst, Number(b.vragen ?? !!p.vragen), b.boeken === undefined ? p.boeken : b.boeken, b.vanzelf ? VANZELF.filter((v) => b.vanzelf!.includes(v)).join(",") : p.vanzelf, Date.now(), p.id);
    return toon(req, k);
  });
  /** Iets op de pagina zetten of eraf halen. Eraf halen verwijdert nooit het ding zelf. */
  app.put<Id & { Body: { erop?: DingVraag[]; eraf?: DingVraag[] } }>("/api/klanten/:id/pagina/dingen", { schema: { body: object({ erop: dingen, eraf: dingen }) } }, async (req) => {
    const me = uid(req), k = van(req);
    db.transaction(() => {
      const p = maakPagina(me, k.id);
      for (const d of req.body.eraf ?? []) haalAf(p, d.soort, d.id);
      for (const s of SOORTEN) {
        const ids = (req.body.erop ?? []).filter((d) => d.soort === s).map((d) => d.id); if (!ids.length) continue;
        if (!bestaan(me, k, s, ids)) throw fail(404, s === "bestand" ? "Je kunt alleen je eigen bestanden op de pagina zetten" : "Dit bestaat niet meer, of het hoort niet bij deze klant");
        if (s === "bestand") for (const id of ids) magGedeeld(me, Number(id));
        for (const id of ids) zetOp(p, s, id);
      }
      if ((db.prepare("SELECT COUNT(*) FROM klant_pagina_dingen WHERE pagina_id = ?").pluck().get(p.id) as number) > MAX_DINGEN) throw fail(400, `Er kunnen hooguit ${MAX_DINGEN} dingen op een klantpagina`);
    })();
    return toon(req, k);
  });
  /** De link maken, langer laten werken, een wachtwoord geven, of een nieuw adres nemen. */
  app.post<Id & { Body: { dagen?: number; wachtwoord?: string; nieuw?: boolean } }>("/api/klanten/:id/pagina/link", { schema: { body: object({ dagen: integer(1, 90), wachtwoord: string(200), nieuw: { type: "boolean" } }) } }, async (req) => {
    const me = uid(req), k = van(req), b = req.body; magDelen(me, `klantpagina:${k.id}`, k.naam);
    db.transaction(() => { const p = maakPagina(me, k.id); for (const id of gekozen(p).bestand) magGedeeld(me, Number(id)); zetLink(p, b); })();
    return toon(req, k);
  });
  app.delete<Id>("/api/klanten/:id/pagina/link", async (req) => { const k = van(req), p = paginaVan(uid(req), k.id); if (p) trekIn(p); return toon(req, k); });

  const vraagVan = (req: FastifyRequest<Id>) => { const v = db.prepare("SELECT * FROM klant_vragen WHERE id = ? AND user_id = ?").get(req.params.id, uid(req)) as Vraag | undefined; if (!v) throw fail(404, "Deze vraag bestaat niet meer"); return v; };
  /** Je antwoord staat daarna op de klantpagina. Leeg = het antwoord weer weghalen. */
  app.put<Id & { Body: { antwoord: string } }>("/api/klant-vragen/:id", { schema: { body: object({ antwoord: string(5000) }, ["antwoord"]) } }, async (req) => {
    const v = vraagVan(req), a = req.body.antwoord.trim(); db.prepare("UPDATE klant_vragen SET antwoord = ?, beantwoord = ? WHERE id = ?").run(a, a ? Date.now() : null, v.id); return { ok: true };
  });
  app.delete<Id>("/api/klant-vragen/:id", async (req) => { db.prepare("DELETE FROM klant_vragen WHERE id = ?").run(vraagVan(req).id); return { ok: true }; });
}

/** Elk uur: gebruikt je klant de pagina en verloopt de link binnen drie dagen, dan hoor je dat één keer. */
export function klantpaginaRonde(nu = Date.now()) {
  if (!runtime.isLeader() || dicht()) return;
  // Wat voorgoed weg is, hoeft niet meer op een lijst te staan.
  for (const [soort, waar] of [["bestand", "files t WHERE t.id"], ["offerte", "offertes t WHERE t.id"], ["tekenen", "teken_stukken t WHERE t.id"], ["factuur", "facturen t WHERE t.id"], ["uren", "urenbriefjes t WHERE t.id"], ["vragen", "vragenlijsten t WHERE t.id"], ["afspraak", "events t WHERE t.uid"]])
    db.prepare(`DELETE FROM klant_pagina_dingen WHERE soort = ? AND NOT EXISTS (SELECT 1 FROM ${waar} = ding)`).run(soort);
  for (const p of db.prepare("SELECT p.*, k.naam FROM klant_paginas p JOIN klanten k ON k.id = p.klant_id WHERE p.token_hash IS NOT NULL AND p.expires BETWEEN ? AND ? AND p.last_opened > ?").all(nu, nu + 3 * DAG, nu - 30 * DAG) as (Pagina & { naam: string })[]) {
    const taal = taalVoor(p.user_id), dag = new Date(p.expires).toLocaleDateString(streek(taal), { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Amsterdam" });
    meld(p.user_id, "werk.klantpagina", { titel: vertaalBericht(taal, "Een klantpagina verloopt bijna", { los: true }), tekst: vertaalBericht(taal, `De link voor ${p.naam} werkt tot ${dag}.`, { los: true }), vertaald: true, link: `werk/klant/${p.klant_id}/pagina`, sleutel: `klantpagina:${p.id}:${p.expires}` }, nu);
  }
}
