import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { openOmgeving } from "../omgevingen/index.js";
import { meerZaken, zaakVan, zetZaak } from "../omgevingen/zaken.js";
import { getUser, OWNER_ID } from "../users.js";
import { veiligAdres } from "../veiligophalen.js";
import { aangemeld, beginAanmelden, neemAanmeldingMee, nogAanmelden, rondAf, terugAdres } from "./aanmelden.js";
import { blocked, maak, rijenVan, vergaderlink } from "./index.js";
import "./diensten.js";
import { alleDiensten, dicht, dienst, fout, veldenVan, type Dienst, type Rij, type Velden } from "./basis.js";

const MAX = 30;

/** Controleert wat er is ingevuld. Een geheim dat leeg blijft, blijft zoals het was. */
function lees(d: Dienst, invoer: Velden, oud: Velden = {}): Velden {
  const uit: Velden = {};
  for (const v of d.velden) {
    let w = (invoer[v.id] ?? "").trim();
    if (!w && (v.geheim || invoer[v.id] === undefined)) w = oud[v.id] ?? "";
    if (!w && !v.optioneel) throw fout("Vul alle velden in");
    if (w && /[\0-\x1f\x7f]/.test(w)) throw fout("Er staat een teken in dat hier niet kan");
    uit[v.id] = w && v.adres ? veiligAdres(w).href : w;
  }
  return uit;
}

export function koppelingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => {
    if (req.method === "GET") return;
    const why = blocked(); if (why) throw fout(why, 409);
    checkRateLimit(`koppelingen:${uid(req)}`, 60);
  });
  const eigen = (req: FastifyRequest<{ Params: { id: string } }>) => {
    const r = db.prepare("SELECT * FROM koppelingen WHERE id = ? AND user_id = ?").get(req.params.id, uid(req)) as Rij | undefined, d = r && dienst(r.dienst);
    if (!r || !d) throw fout("Deze koppeling bestaat niet meer", 404);
    return { r, d };
  };
  const toon = (r: Rij, me: number) => {
    const d = dienst(r.dienst)!, v = r.user_id === me ? veldenVan(r) : {};
    return { id: r.id, dienst: r.dienst, soort: d.soort, naam: r.naam, gedeeld: !!r.gedeeld, vanMij: r.user_id === me, van: r.user_id === me ? null : getUser(r.user_id)?.name ?? "", ...(r.user_id === me && meerZaken(me).length && d.soort !== "videobellen" ? { bedrijf: zaakVan(me, "koppeling", r.id)!.id } : {}), gelukt: r.gelukt, fout: r.fout, aanmelden: !!d.oauth && r.user_id === me && (!aangemeld(v) || !!r.fout),
      velden: Object.fromEntries(d.velden.filter((x) => !x.geheim).map((x) => [x.id, v[x.id] ?? ""])) };
  };
  /** Is de app bij deze dienst er al, van jezelf of van de eigenaar van de cloud? Dan hoef je alleen nog in te loggen. We nemen alleen de gegevens van de app over, nooit de aanmelding. */
  const zelfdeApp = (d: Dienst, me: number) => (d.familie ? (db.prepare("SELECT * FROM koppelingen WHERE user_id IN (?, ?) AND fout IS NULL ORDER BY user_id <> ?, gemaakt DESC").all(me, OWNER_ID, me) as Rij[]).find((r) => dienst(r.dienst)?.familie === d.familie && aangemeld(veldenVan(r))) : undefined);
  // Een 401 van die dienst is geen 401 van ons: dan zou de app denken dat je hier niet meer bent ingelogd.
  const test = async (id: string, d: Dienst, v: Velden) => { try { return (await d.test?.(maak(id, d, v)))?.slice(0, 80) || null; } catch (e) { if ((e as { statusCode?: number }).statusCode === 401) (e as { statusCode: number }).statusCode = 400; throw e; } };
  const delen = (req: FastifyRequest, d: Dienst, wil: boolean | undefined) => {
    if (wil && d.alleenJij) throw fout("Deze koppeling is alleen voor jezelf");
    if (wil && uid(req) !== OWNER_ID) throw fout("Alleen de eigenaar kan een koppeling met iedereen delen", 403);
    return wil ? 1 : 0;
  };

  app.get("/api/koppelingen", async (req) => {
    const me = uid(req), taal = taalVan(req), zeg = (s: string) => vertaalBericht(taal, s, { los: true });
    return {
      bedrijven: meerZaken(me).map(({ id, naam }) => ({ id, naam })), reden: blocked(), terug: terugAdres(req), eigenaar: me === OWNER_ID,
      diensten: alleDiensten().map((d) => ({ id: d.id, soort: d.soort, naam: zeg(d.naam), uitleg: zeg(d.uitleg), site: d.site ?? null, stappen: (d.stappen ?? []).map(zeg), inloggen: !!d.oauth, zelfde: !!zelfdeApp(d, me), samen: !!d.familie, elders: !!d.elders, alleenJij: !!d.alleenJij, velden: d.velden.map((v) => ({ ...v, naam: zeg(v.naam), uitleg: v.uitleg ? zeg(v.uitleg) : "" })) })),
      koppelingen: rijenVan(me).filter((r) => dienst(r.dienst)).map((r) => toon(r, me)),
    };
  });

  const velden = { type: "object", additionalProperties: string(4000), maxProperties: 20 }, naam = string(80), gedeeld = { type: "boolean" }, bedrijf = integer(1);
  app.post<{ Body: { dienst: string; naam?: string; velden: Velden; zelfde?: boolean; gedeeld?: boolean; bedrijf?: number } }>("/api/koppelingen", { schema: { body: object({ dienst: string(40), naam, velden, zelfde: { type: "boolean" }, gedeeld, bedrijf }, ["dienst", "velden"]) } }, async (req) => {
    const d = dienst(req.body.dienst), me = uid(req);
    if (!d) throw fout("Deze dienst kennen we niet", 404);
    if (d.functie && runtime.featureMissing(d.functie)) throw fout("Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien.", 409);
    const deel = delen(req, d, req.body.gedeeld), al = req.body.zelfde ? zelfdeApp(d, me) : undefined;
    if ((db.prepare("SELECT COUNT(*) FROM koppelingen WHERE user_id = ?").pluck().get(me) as number) >= MAX) throw fout(`Je kunt hooguit ${MAX} koppelingen maken`);
    const id = crypto.randomUUID(), v = lees(d, req.body.velden, al && veldenVan(al)), gevonden = d.oauth ? null : await test(id, d, v), nu = Date.now();
    db.prepare("INSERT INTO koppelingen (id, user_id, dienst, naam, velden, gedeeld, gemaakt, gelukt, fout) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, me, d.id, req.body.naam?.trim() || gevonden || vertaalBericht(taalVan(req), d.naam, { los: true }), dicht(id, v), deel, nu, d.oauth ? null : nu, d.oauth ? nogAanmelden(d) : null);
    const hier = d.soort === "bestanden" || d.soort === "agenda" ? undefined : req.body.bedrijf ?? meerZaken(me).find((z) => z.id === openOmgeving(req, me))?.id; if (hier) zetZaak(me, "koppeling", id, hier);
    if (!d.oauth) d.klaar?.(me, id);
    return toon(db.prepare("SELECT * FROM koppelingen WHERE id = ?").get(id) as Rij, me);
  });
  app.patch<{ Params: { id: string }; Body: { naam?: string; velden?: Velden; gedeeld?: boolean; bedrijf?: number } }>("/api/koppelingen/:id", { schema: { body: object({ naam, velden, gedeeld, bedrijf }) } }, async (req) => {
    const { r, d } = eigen(req), b = req.body, oud = veldenVan(r), v = b.velden && neemAanmeldingMee(lees(d, b.velden, oud), d.oauth ? oud : {}), wacht = !!d.oauth && !!v && !aangemeld(v), deel = b.gedeeld === undefined ? r.gedeeld : delen(req, d, b.gedeeld);
    if (b.bedrijf) zetZaak(r.user_id, "koppeling", r.id, b.bedrijf);
    if (v && !wacht) await test(r.id, d, v);
    db.prepare("UPDATE koppelingen SET naam = ?, velden = ?, gedeeld = ?, gelukt = ?, fout = ? WHERE id = ?")
      .run(b.naam?.trim() || r.naam, v ? dicht(r.id, v) : r.velden, deel, v && !wacht ? Date.now() : r.gelukt, wacht ? nogAanmelden(d) : v ? null : r.fout, r.id);
    return toon(eigen(req).r, uid(req));
  });
  app.post<{ Params: { id: string } }>("/api/koppelingen/:id/test", async (req) => {
    const { r, d } = eigen(req); let mis: string | null = null;
    try { await test(r.id, d, veldenVan(r)); } catch (e) { if (!(e as { statusCode?: number }).statusCode) throw e; mis = (e as Error).message; }
    db.prepare("UPDATE koppelingen SET gelukt = ?, fout = ? WHERE id = ?").run(mis ? r.gelukt : Date.now(), mis, r.id);
    return toon(eigen(req).r, uid(req));
  });
  /** Zelf inloggen bij de dienst: het adres om naartoe te gaan, en daarna de code van de pagina waarop je terugkomt. */
  app.post<{ Params: { id: string } }>("/api/koppelingen/:id/aanmelden", async (req) => { const { r, d } = eigen(req); if (!d.oauth) throw fout("Bij deze dienst hoef je niet in te loggen"); return { adres: beginAanmelden(req, r, d) }; });
  app.post<{ Params: { id: string }; Body: { code: string } }>("/api/koppelingen/:id/afronden", { schema: { body: object({ code: string(20) }, ["code"]) } }, async (req) => {
    const { r, d } = eigen(req), v = rondAf(r, req.body.code); db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(r.id, v), r.id);
    let mis: string | null = null, gevonden: string | null = null; try { gevonden = await test(r.id, d, v); } catch (e) { if (!(e as { statusCode?: number }).statusCode) throw e; mis = (e as Error).message; }
    db.prepare("UPDATE koppelingen SET naam = ?, gelukt = ?, fout = ? WHERE id = ?").run((r.gelukt ? null : gevonden) ?? r.naam, mis ? r.gelukt : Date.now(), mis, r.id);
    if (!mis) d.klaar?.(uid(req), r.id);
    return toon(eigen(req).r, uid(req));
  });
  app.delete<{ Params: { id: string } }>("/api/koppelingen/:id", async (req) => { db.prepare("DELETE FROM koppelingen WHERE id = ?").run(eigen(req).r.id); return { ok: true }; });

  /** Een adres voor een videogesprek, voor in een afspraak. */
  app.post("/api/koppelingen/vergaderlink", async (req) => {
    const link = vergaderlink(uid(req));
    if (!link) throw fout("Stel eerst bij Koppelingen in hoe je videobelt", 404);
    return { link };
  });
}
