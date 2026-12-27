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
import { appNummer, zetAppNummer } from "./apps.js";
import { begin, kijk, plak, vergeet } from "./inloggen.js";
import { trekToegangIn } from "./intrekken.js";
import { knopVoor } from "./viadienst.js";
import { blocked, maak, rijenVan, vergaderlink } from "./index.js";
import "./diensten.js";
import { alleDiensten, dicht, dienst, fout, logtIn, veldenVan, type Dienst, type Rij, type Velden } from "./basis.js";

const MAX = 30, INLOGGEN_FEATURE = "koppel-inloggen-v1";

/** Controleert wat er is ingevuld. Een geheim dat leeg blijft, blijft zoals het was. */
function lees(d: Dienst, invoer: Velden, oud: Velden = {}, alleen?: string[]): Velden {
  const uit: Velden = {};
  for (const v of d.velden) {
    if (alleen && !alleen.includes(v.id)) continue;
    let w = (invoer[v.id] ?? "").trim();
    if (!w && (v.geheim || invoer[v.id] === undefined)) w = oud[v.id] ?? "";
    if (!w && !v.optioneel) throw fout("Vul alle velden in");
    if (w && /[\0-\x1f\x7f]/.test(w)) throw fout("Er staat een teken in dat hier niet kan");
    uit[v.id] = w && v.adres ? veiligAdres(/^[a-z]+:\/\//i.test(w) ? w : `https://${w}`).href : w;
  }
  return uit;
}

export function koppelingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => {
    if (req.method === "GET") return;
    const why = blocked(); if (why) throw fout(why, 409);
    if (req.routeOptions.url?.endsWith("/kijk")) return checkRateLimit(`koppel-kijk:${uid(req)}`, 900); // het scherm vraagt dit elke paar seconden
    checkRateLimit(`koppelingen:${uid(req)}`, 60);
  });
  const eigen = (req: FastifyRequest<{ Params: { id: string } }>) => {
    const r = db.prepare("SELECT * FROM koppelingen WHERE id = ? AND user_id = ?").get(req.params.id, uid(req)) as Rij | undefined, d = r && dienst(r.dienst);
    if (!r || !d || d.verborgen) throw fout("Deze koppeling bestaat niet meer", 404);
    return { r, d };
  };
  const toon = (r: Rij, me: number) => {
    const d = dienst(r.dienst)!, v = r.user_id === me ? veldenVan(r) : {};
    return { id: r.id, dienst: r.dienst, soort: d.soort, naam: r.naam, gedeeld: !!r.gedeeld, vanMij: r.user_id === me, van: r.user_id === me ? null : getUser(r.user_id)?.name ?? "", ...(r.user_id === me && meerZaken(me).length && d.soort !== "videobellen" ? { bedrijf: zaakVan(me, "koppeling", r.id)!.id } : {}), gelukt: r.gelukt, fout: r.fout, zelfIngelogd: !!v._via, aanmelden: logtIn(d, v) && r.user_id === me && (!aangemeld(v) || !!r.fout),
      velden: Object.fromEntries(d.velden.filter((x) => !x.geheim).map((x) => [x.id, v[x.id] ?? ""])) };
  };
  /** Is de app bij deze dienst er al, van jezelf of van de eigenaar van de cloud? Dan hoef je alleen nog in te loggen. We nemen alleen de gegevens van de app over, nooit de aanmelding. */
  const zelfdeApp = (d: Dienst, me: number): Velden | undefined => { if (knopVoor(d)) return { _via: "dienst" }; if (d.app) return appNummer(d.app) ? { id: appNummer(d.app) } : undefined; const r = rijMetApp(d, me); return r && veldenVan(r); };
  const rijMetApp = (d: Dienst, me: number) => (d.familie ? (db.prepare("SELECT * FROM koppelingen WHERE user_id IN (?, ?) AND fout IS NULL ORDER BY user_id <> ?, gemaakt DESC").all(me, OWNER_ID, me) as Rij[]).find((r) => dienst(r.dienst)?.familie === d.familie && !veldenVan(r)._via && aangemeld(veldenVan(r))) : undefined);
  // Een 401 van die dienst is geen 401 van ons: dan zou de app denken dat je hier niet meer bent ingelogd.
  const test = async (id: string, d: Dienst, v: Velden) => { try { return (await d.test?.(maak(id, d, v)))?.slice(0, 80) || null; } catch (e) { if ((e as { statusCode?: number }).statusCode === 401) (e as { statusCode: number }).statusCode = 400; throw e; } };
  /** Het wachtwoord dat de dienst voor ons maakte. Lukt het niet, dan kan iemand het daar zelf weghalen. */
  const trekIn = (d: Dienst, v: Velden) => void d.inloggen?.weg(v).catch(() => undefined);
  const delen = (req: FastifyRequest, d: Dienst, wil: boolean | undefined) => {
    if (wil && d.alleenJij) throw fout("Deze koppeling is alleen voor jezelf");
    if (wil && uid(req) !== OWNER_ID) throw fout("Alleen de eigenaar kan een koppeling met iedereen delen", 403);
    return wil ? 1 : 0;
  };

  app.get("/api/koppelingen", async (req) => {
    const me = uid(req), taal = taalVan(req), zeg = (s: string) => vertaalBericht(taal, s, { los: true });
    return {
      bedrijven: meerZaken(me).map(({ id, naam }) => ({ id, naam })), reden: blocked(), terug: terugAdres(req), eigenaar: me === OWNER_ID,
      diensten: alleDiensten().filter((d) => !d.verborgen).map((d) => ({ id: d.id, soort: d.soort, naam: zeg(d.naam), uitleg: zeg(d.uitleg), site: d.site ?? null, stappen: (d.stappen ?? []).map(zeg), inloggen: !!d.oauth && !d.app, app: !!d.app, direct: d.inloggen?.velden ?? null, zelfde: !!zelfdeApp(d, me), samen: !!d.familie, familie: d.familie ?? null, knop: knopVoor(d), elders: !!d.elders, alleenJij: !!d.alleenJij, velden: d.velden.map((v) => ({ ...v, naam: zeg(v.naam), uitleg: v.uitleg ? zeg(v.uitleg) : "" })) })),
      koppelingen: rijenVan(me).filter((r) => { const d = dienst(r.dienst); return d && !d.verborgen; }).map((r) => toon(r, me)),
    };
  });

  const velden = { type: "object", additionalProperties: string(4000), maxProperties: 20 }, naam = string(80), gedeeld = { type: "boolean" }, bedrijf = integer(1);
  app.post<{ Body: { dienst: string; naam?: string; velden: Velden; zelfde?: boolean; inloggen?: boolean; gedeeld?: boolean; bedrijf?: number } }>("/api/koppelingen", { schema: { body: object({ dienst: string(40), naam, velden, zelfde: { type: "boolean" }, inloggen: { type: "boolean" }, gedeeld, bedrijf }, ["dienst", "velden"]) } }, async (req) => {
    const d = dienst(req.body.dienst), me = uid(req);
    if (!d || d.verborgen) throw fout("Deze dienst kennen we niet", 404);
    const via = !!req.body.inloggen && !!d.inloggen, later = !!d.oauth || via;
    if ((d.functie && runtime.featureMissing(d.functie)) || ((d.app || via) && runtime.featureMissing(INLOGGEN_FEATURE))) throw fout("Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien.", 409);
    const deel = delen(req, d, req.body.gedeeld), al = req.body.zelfde ? zelfdeApp(d, me) : undefined;
    if (rijenVan(me).filter((r) => r.user_id === me && !dienst(r.dienst)?.verborgen).length >= MAX) throw fout(`Je kunt hooguit ${MAX} koppelingen maken`);
    const id = crypto.randomUUID(), v: Velden = al?._via ? al : { ...lees(d, req.body.velden, al, via ? d.inloggen!.velden : undefined), ...(via ? { _via: "inloggen" } : {}) };
    if (d.app && v.id !== appNummer(d.app) && me !== OWNER_ID) throw fout("Inloggen bij deze dienst kan nog niet in jouw cloud. Vraag het de eigenaar.", 403);
    // Kan er niet worden ingelogd, dan blijft er ook niets half staan.
    if (d.app || via) await begin(id, d, v);
    const gevonden = later ? null : await test(id, d, v), nu = Date.now();
    db.prepare("INSERT INTO koppelingen (id, user_id, dienst, naam, velden, gedeeld, gemaakt, gelukt, fout) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, me, d.id, req.body.naam?.trim() || gevonden || vertaalBericht(taalVan(req), d.naam, { los: true }), dicht(id, v), deel, nu, later ? null : nu, later ? nogAanmelden(d) : null);
    const hier = d.soort === "bestanden" || d.soort === "agenda" ? undefined : req.body.bedrijf ?? meerZaken(me).find((z) => z.id === openOmgeving(req, me))?.id; if (hier) zetZaak(me, "koppeling", id, hier);
    if (!later) d.klaar?.(me, id);
    return toon(db.prepare("SELECT * FROM koppelingen WHERE id = ?").get(id) as Rij, me);
  });
  app.patch<{ Params: { id: string }; Body: { naam?: string; velden?: Velden; gedeeld?: boolean; bedrijf?: number } }>("/api/koppelingen/:id", { schema: { body: object({ naam, velden, gedeeld, bedrijf }) } }, async (req) => {
    const { r, d } = eigen(req), b = req.body, oud = veldenVan(r), v = b.velden && !oud._via && neemAanmeldingMee(lees(d, b.velden, oud), d.oauth ? oud : {}), wacht = !!d.oauth && !!v && !aangemeld(v), deel = b.gedeeld === undefined ? r.gedeeld : delen(req, d, b.gedeeld);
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
  /** Zelf inloggen bij de dienst: het adres om naartoe te gaan, en hoe het daarna verder gaat (inloggen.ts). */
  app.post<{ Params: { id: string } }>("/api/koppelingen/:id/aanmelden", async (req) => { const { r, d } = eigen(req); const v = veldenVan(r); if (!logtIn(d, v)) throw fout("Bij deze dienst hoef je niet in te loggen"); return d.app || !d.oauth ? begin(r.id, d, v) : { adres: await beginAanmelden(req, r, d), manier: "terug" as const }; });
  /** Alles is er: bewaren, proberen en aan de slag. */
  const binnen = async (req: FastifyRequest<{ Params: { id: string } }>, r: Rij, d: Dienst, v: Velden) => {
    const oud = veldenVan(r); db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(r.id, v), r.id);
    if (oud._via && oud.wachtwoord && oud.wachtwoord !== v.wachtwoord) trekIn(d, oud);
    if (oud._vernieuw !== v._vernieuw) void trekToegangIn(d, oud); // een ander account dan eerst
    let mis: string | null = null, gevonden: string | null = null; try { gevonden = await test(r.id, d, v); } catch (e) { if (!(e as { statusCode?: number }).statusCode) throw e; mis = (e as Error).message; }
    db.prepare("UPDATE koppelingen SET naam = ?, gelukt = ?, fout = ? WHERE id = ?").run((r.gelukt ? null : gevonden) ?? r.naam, mis ? r.gelukt : Date.now(), mis, r.id);
    if (!mis && d.app && uid(req) === OWNER_ID) zetAppNummer(d.app, v.id);
    if (!mis) d.klaar?.(uid(req), r.id);
    return toon(eigen(req).r, uid(req));
  };
  app.post<{ Params: { id: string }; Body: { code: string } }>("/api/koppelingen/:id/afronden", { schema: { body: object({ code: string(400) }, ["code"]) } }, async (req) => { const { r, d } = eigen(req); return binnen(req, r, d, d.app ? await plak(r.id, d, req.body.code) : rondAf(r, req.body.code)); });
  app.post<{ Params: { id: string } }>("/api/koppelingen/:id/kijk", async (req) => { const { r, d } = eigen(req), v = await kijk(r.id); return v ? binnen(req, r, d, v) : { wacht: true }; });
  app.delete<{ Params: { id: string } }>("/api/koppelingen/:id", async (req) => { const { r, d } = eigen(req), v = veldenVan(r); vergeet(r.id); if (v._via && v.wachtwoord) trekIn(d, v); db.prepare("DELETE FROM koppelingen WHERE id = ?").run(r.id); return { ok: true, ingetrokken: await trekToegangIn(d, v) }; });

  /** Een adres voor een videogesprek, voor in een afspraak. */
  app.post("/api/koppelingen/vergaderlink", async (req) => {
    const link = vergaderlink(uid(req));
    if (!link) throw fout("Stel eerst bij Koppelingen in hoe je videobelt", 404);
    return { link };
  });
}
