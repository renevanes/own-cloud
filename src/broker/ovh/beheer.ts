/** De servers bij OVHcloud in het beheer: kopen aan of uit, wat er staat, en waar jij iets moet doen. */
import type { FastifyInstance } from "fastify";
import { getAdapter } from "../../cluster/adapters.js";
import { fromCents } from "../bedrag.js";
import type { Ctx } from "../context.js";
import { getOrder } from "../db.js";
import { UserError } from "../fout.js";
import { lopendJaar } from "../prijs/jaarstand.js";
import { type StaffRow, audit } from "../verslag.js";
import { type AdminHandler, inhoud } from "../werkplek/vraag.js";
import { type OvhServer, type Stand, alle, eentje, gekocht, kopenVan, zetKopen } from "./stand.js";
import { type Vps, catalogus, heeftOvh } from "./winkel.js";
import { losOp } from "./werk.js";

const STANDEN: Record<Stand, string> = {
  kopen: "Wordt besteld", besteld: "Besteld, wordt geleverd", leveren: "Wordt geleverd", leeg: "Staat klaar", inrichten: "Wordt ingericht", draait: "In gebruik", uit: "Staat uit",
  wissen: "Wordt gewist", nakijken: "Kijk hiernaar", weg: "Afgelopen",
};
/** Na de bedenktijd van de klant pas een jaar vastleggen: daarvoor kan hij nog kosteloos weg. */
const BEDENKTIJD = 15 * 86_400_000;
export const MAX_KOPEN = 100;

export function registerOvh(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  const plek = (id: string) => getAdapter("ovh")?.servers?.regions.find((r) => r.id === id)?.label ?? id;
  const toon = (s: OvhServer, lijst: Vps[]) => {
    const o = s.order_id ? getOrder(ctx.db, s.order_id) : undefined, vps = lijst.find((v) => v.code === s.formaat), jaar = o && lopendJaar(ctx, o);
    // De klant legde een jaar vast en wij nog niet: dan betalen we meer dan nodig.
    const vastleggen = !!jaar && !!vps?.jaar && !s.vast_tot && !!s.dienst && (o!.paid_at ?? Infinity) < Date.now() - BEDENKTIJD;
    return {
      id: s.id, naam: s.dienst, plek: plek(s.plek), formaat: vps?.naam ?? s.formaat, klant: o ? { id: o.id, domein: o.domain } : null, stand: s.stand, statusLabel: s.order_id || s.stand !== "leeg" ? STANDEN[s.stand] : "Vrij voor een volgende klant",
      betaaldTot: s.betaald_tot, vastTot: s.vast_tot, stopt: !!s.opgezegd, prijs: fromCents(s.prijs), fout: s.fout, bestelling: s.bestelling, zonderNummer: s.stand === "nakijken" && !s.dienst,
      vastleggen: vastleggen ? { jaar: fromCents(vps!.jaar!), scheelt: fromCents(s.prijs - vps!.jaar!) } : null,
    };
  };
  const beeld = async (s: StaffRow) => {
    const aan = heeftOvh(ctx), lijst = aan ? await catalogus(ctx).catch(() => [] as Vps[]) : [];
    return { gekoppeld: aan, eigenaar: s.role === "eigenaar", kopen: kopenVan(ctx), gekocht: gekocht(ctx.db), max: MAX_KOPEN, servers: alle(ctx.db).map((x) => toon(x, lijst)) };
  };
  const eigenaar = (s: StaffRow) => { if (s.role !== "eigenaar") throw new UserError(403, "Alleen een eigenaar kan servers laten kopen"); };
  type Id = { Params: { id: string }; Body: any };

  app.get("/v1/admin/ovh", admin("offering", async (s) => beeld(s)));
  app.put<{ Body: any }>("/v1/admin/ovh", admin<{ Body: any }>("offering", async (s, req) => {
    eigenaar(s);
    const b = inhoud(req), hoogstens = Number(b.hoogstens);
    if (typeof b.aan !== "boolean" || !Number.isInteger(hoogstens) || hoogstens < 1 || hoogstens > MAX_KOPEN) throw new UserError(400, `Kies een aantal van 1 tot ${MAX_KOPEN}`);
    if (b.aan && !heeftOvh(ctx)) throw new UserError(409, "Koppel eerst je account bij OVHcloud");
    zetKopen(ctx, { aan: b.aan, hoogstens }); audit(ctx, s, "ovh-kopen", null, { aan: b.aan, hoogstens });
    return beeld(s);
  }));
  app.post<Id>("/v1/admin/ovh/:id/nakijken", admin<Id>("offering", async (s, req) => {
    eigenaar(s);
    const b = inhoud(req), nummer = Number(b.bestelling), x = eentje(ctx.db, req.params.id);
    if (!x || x.stand !== "nakijken") throw new UserError(404, "Deze server hoeft niet nagekeken te worden");
    if (b.weg !== true && !(Number.isInteger(nummer) && nummer > 0)) throw new UserError(400, "Vul het bestelnummer van OVHcloud in");
    await losOp(ctx, x.id, b.weg === true ? { weg: true } : { bestelling: nummer }); audit(ctx, s, "ovh-nakijken", x.id, b.weg === true ? { weg: true } : { bestelling: nummer });
    return beeld(s);
  }));
}
