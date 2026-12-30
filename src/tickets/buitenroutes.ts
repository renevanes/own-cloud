/** Wat het loket en de eigenaar regelen voor mensen zonder account: wie het is, zijn eigen link, en waar een loket voor openstaat. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { publicBase } from "../adres.js";
import { integer, list, object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { linkStand } from "../bestanden/linkslot.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { mailOutOpen } from "../mail/slot.js";
import { allePostvakken, kanVersturen, postvak } from "../postvakken/toegang.js";
import { OWNER_ID } from "../users.js";
import { ding } from "../verwijzen.js";
import { achter, fout, loket, loketten, type Ticket } from "./basis.js";
import { anderAdres, buitenDicht, buitenVan, klantVan, loketBuiten, MELD_PAD, paginasAan, paginaWerkt, TICKET_PAD, tokenVan, wijzigWie, zetLoketBuiten, zetPagina, type Buiten, type LoketVraag } from "./buiten.js";
import { mailStand } from "./post.js";

/** Voor wie achter het loket zit: wie het meldde, en hoe het antwoord bij hem komt. `pad` maakt de webapp af met het adres van de cloud. */
export const contact = (ik: number, t: Ticket, b: Buiten) => {
  const tok = tokenVan(b), k = b.klant_id ? ding(ik, "klanten", b.klant_id) : null;
  return { via: b.via, naam: b.naam, mail: b.mail, telefoon: b.telefoon, klant: k ? { id: b.klant_id, naam: k.titel } : null, verdacht: !!b.verdacht, geopend: b.geopend, linksAan: paginasAan(), pagina: !!b.token_hash && paginaWerkt(t), pad: tok && paginaWerkt(t) ? `${TICKET_PAD}/${tok}` : null, mailt: mailStand(loketBuiten(t.loket)) };
};
type Id = { Params: { id: string } };
const ja = { type: "boolean" };

export function buitenRoutes(app: FastifyInstance, id: (req: FastifyRequest) => number, toon: (ik: number, id: number) => unknown) {
  const klaar = async () => { const why = buitenDicht(); if (why) throw fout(503, why); };
  const van = (req: FastifyRequest) => { const t = achter(uid(req), id(req)); if (!buitenVan(t.id)) throw fout(404, "Dit ticket is van iemand met een account"); return t; };
  app.put<Id & { Body: { naam: string; mail: string; telefoon: string; klant: string | null } }>("/api/tickets/:id/buiten", { preHandler: klaar, schema: { body: object({ naam: { ...string(100), minLength: 1 }, mail: string(200), telefoon: string(40), klant: { type: ["string", "null"], maxLength: 60 } }, ["naam", "mail", "telefoon", "klant"]) } }, async (req) => {
    const ik = uid(req), t = van(req), was = buitenVan(t.id)!.klant_id, k = req.body.klant; if (k && k !== was && !klantVan(ik, k)) throw fout(404, "Deze klant is er niet meer"); wijzigWie(t.id, req.body); return toon(ik, t.id);
  });
  /** Zijn eigen pagina: een ander adres, of helemaal dicht. Het oude adres werkt dan meteen niet meer. */
  app.post<Id & { Body: { aan: boolean } }>("/api/tickets/:id/buiten/link", { preHandler: klaar, schema: { body: object({ aan: ja }, ["aan"]) } }, async (req) => { const t = van(req); zetPagina(t.id, req.body.aan); return toon(uid(req), t.id); });
  app.post<Id>("/api/tickets/:id/buiten/echt", { preHandler: klaar }, async (req) => { const t = van(req); db.prepare("UPDATE ticket_buiten SET verdacht = 0 WHERE ticket_id = ?").run(t.id); return toon(uid(req), t.id); });

  // ───────── Voor de eigenaar ─────────
  app.get("/api/tickets/buiten", { preHandler: requireOwner }, async (req) => ({
    dicht: buitenDicht(), ...linkStand(OWNER_ID), mailUit: !mailOutOpen(), werk: onderdeelAan("werk", OWNER_ID),
    postvakken: allePostvakken().map((p) => ({ id: p.id, naam: p.name, adres: p.address, stuurt: kanVersturen(p.id) })),
    loketten: loketten().map((l) => { const { token, post_sinds: _s, post_vanaf: _v, ...b } = loketBuiten(l.id); return { ...b, naam: l.naam, groep: l.groep_id !== null, adres: token ? `${publicBase(req)}${MELD_PAD}/${token}` : null, postvak: b.postvak !== null && postvak(b.postvak) ? b.postvak : null, mailt: mailStand(loketBuiten(l.id)) }; }),
  }));
  const eigen = { preHandler: [requireOwner, klaar] };
  app.put<Id & { Body: LoketVraag }>("/api/tickets/loketten/:id/buiten", { ...eigen, schema: { body: object({ link: ja, uitleg: string(1000), keuzes: list(integer(1), 100), bijlagen: ja, klantpagina: ja, postvak: { type: ["integer", "null"], minimum: 1 }, antwoord: ja, bevestig: ja }, ["link", "uitleg", "keuzes", "bijlagen", "klantpagina", "postvak", "antwoord", "bevestig"]) } }, async (req) => {
    const l = loket(id(req)), b = req.body; if (!l || l.weg) throw fout(404, "Dit loket is er niet meer");
    if (b.postvak !== null && !allePostvakken().some((p) => p.id === b.postvak)) throw fout(400, "Dit postvak is er niet meer");
    if (b.postvak !== null && loketten().some((x) => x.id !== l.id && loketBuiten(x.id).postvak === b.postvak)) throw fout(409, "Dit postvak hoort al bij een ander loket");
    zetLoketBuiten(l.id, b); return { ok: true };
  });
  app.post<Id>("/api/tickets/loketten/:id/buiten/adres", eigen, async (req) => { const l = loket(id(req)); if (!l || l.weg) throw fout(404, "Dit loket is er niet meer"); anderAdres(l.id); return { ok: true }; });
}
