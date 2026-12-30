/**
 * Wie waarbij kan in deze cloud, op één plek: rollen, postvakken, wat mensen met elkaar delen en links naar buiten. De eigenaar
 * en de controleur zien het; alleen de eigenaar trekt iets in. Wát er gedeeld wordt staat er niet bij, alleen welke soort:
 * van wie het is, ziet het zelf bij Samen.
 */
import type { FastifyInstance } from "fastify";
import { persoon, requireAuth, requireOwner, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { lopend, stopId } from "../meekijken/kern.js";
import { meld } from "../meldingen/index.js";
import { ontkoppel, schermen } from "../gezin/keuken.js";
import { openVoorNabestaanden, opId, stop as stopNabestaande } from "../nabestaanden/index.js";
import { eindes, stopEen } from "../delen/einde.js";
import { delingId, delingenVan, uitGroep } from "../groepen/delen.js";
import { alleGroepen, groepenVan, ledenVan } from "../groepen/index.js";
import { OWNER_ID, getUser, listUsers, userRow } from "../users.js";
import { noodhulp, stand } from "../noodhulp/stand.js";
import { alleKoppelingen } from "../koppelingen/index.js";
import { sleutelsVan } from "../platform/sleutels.js";
import { haalWeg, rechtenVan, vanMij } from "../apps/index.js";
import { postvak, postvakkenVan } from "../postvakken/toegang.js";
import { vergeet } from "../verbonden/mensen.js";
import { bijSchaduw, mens } from "../verbonden/schaduw.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { gast } from "../groepen/index.js";
import { rolMet, requireRecht, rolVan, zetRol } from "./index.js";
import { rolDicht } from "../rechten/index.js";
import { totFout } from "../rechten/stand.js";
import { csv } from "../werk/basis.js";
import { HEET, MAX_REGELS, lees, schrijf, type Groep } from "./logboek.js";
import { linksOn } from "../bestanden/linksaan.js";
import { trekIn, type Pagina } from "../klantpagina/opslag.js";
import { haal as geheimVan, wis as wisGeheim } from "../geheimlink/opslag.js";
import { sluitLink } from "../tekenen/opslag.js";
import { uitNamens } from "../machtigen/agenda.js";
import { trekIn as stopNamens, wieNamensWie } from "../machtigen/index.js";

/** Tabellen met links naar buiten. Een boekingspagina gaat uit in plaats van weg, net als bij Samen. */
const LINKS = { file: "file_links", album: "album_links", ontvangen: "ontvang_links" } as const;
const naam = (id: number) => getUser(id)?.name ?? "";

export function overzicht(nu = Date.now()) {
  const tot = eindes();
  const nood = noodhulp();
  const links = [
    ...Object.entries(LINKS).flatMap(([soort, tabel]) => (db.prepare(`SELECT id, user_id, expires FROM ${tabel} WHERE expires > ? ORDER BY expires`).all(nu) as { id: string; user_id: number; expires: number }[]).map((l) => ({ soort, id: l.id, van: naam(l.user_id), tot: l.expires as number | null }))),
    ...(db.prepare("SELECT id, user_id FROM boekingspaginas WHERE aan = 1 ORDER BY gemaakt").all() as { id: string; user_id: number }[]).map((p) => ({ soort: "boeken", id: p.id, van: naam(p.user_id), tot: null })),
    ...(db.prepare("SELECT id, user_id, link_tot FROM vragenlijsten WHERE token IS NOT NULL AND link_tot > ? ORDER BY link_tot").all(nu) as { id: string; user_id: number; link_tot: number }[]).map((l) => ({ soort: "vragen", id: l.id, van: naam(l.user_id), tot: l.link_tot })),
    ...(db.prepare("SELECT id, user_id FROM bestelformulieren WHERE aan = 1 ORDER BY gemaakt").all() as { id: string; user_id: number }[]).map((f) => ({ soort: "bestellen", id: f.id, van: naam(f.user_id), tot: null })),
    ...(db.prepare("SELECT b.loket AS id FROM ticket_loket_buiten b JOIN ticket_loketten l ON l.id = b.loket WHERE l.weg = 0 AND (b.link = 1 OR b.klantpagina = 1) ORDER BY b.loket").all() as { id: number }[]).map((x) => ({ soort: "melden", id: String(x.id), van: naam(OWNER_ID), tot: null })),
    ...(db.prepare("SELECT id, user_id, expires FROM klant_paginas WHERE token_hash IS NOT NULL AND expires > ? ORDER BY expires").all(nu) as { id: string; user_id: number; expires: number }[]).map((p) => ({ soort: "klantpagina", id: p.id, van: naam(p.user_id), tot: p.expires })),
    ...(db.prepare("SELECT id, user_id, expires FROM teken_mensen WHERE token_hash IS NOT NULL AND expires > ? ORDER BY expires").all(nu) as { id: string; user_id: number; expires: number }[]).map((p) => ({ soort: "tekenen", id: p.id, van: naam(p.user_id), tot: p.expires })),
    ...(db.prepare("SELECT id, user_id, expires FROM geheimlinks WHERE klaar = 1 AND expires > ? AND (max IS NULL OR opened < max) ORDER BY expires").all(nu) as { id: string; user_id: number; expires: number }[]).map((p) => ({ soort: "geheim", id: p.id, van: naam(p.user_id), tot: p.expires })),
    ...schermen().map((s) => ({ soort: "keuken", id: s.id, van: naam(s.user_id), tot: null })),
    ...openVoorNabestaanden(nu).map((n) => ({ soort: "nabestaande", id: n.id, van: naam(n.user_id), tot: n.tot })),
  ];
  return {
    // Gasten van buiten (src/gasten); weghalen staat bij Gasten.
    gasten: (db.prepare("SELECT g.user_id AS id, u.name AS naam, g.email, g.tot, g.door, (SELECT COUNT(*) FROM chat_leden c WHERE c.user_id = g.user_id) AS gesprekken FROM gasten g JOIN users u ON u.id = g.user_id AND u.status != 'removed' WHERE g.user_id NOT IN (SELECT schaduw FROM verbonden_mensen) ORDER BY u.name COLLATE NOCASE").all() as { id: number; naam: string; email: string; tot: number | null; door: number; gesprekken: number }[])
      .map(({ door, ...g }) => ({ ...g, door: naam(door), verlopen: !!g.tot && g.tot <= nu })),
    // Mensen in andere clouds die iemand hier kent (src/verbonden). Wat ze delen staat gewoon bij `delen`.
    clouds: (db.prepare("SELECT id, user_id, naam, host, gestopt FROM verbonden_mensen ORDER BY naam COLLATE NOCASE, id").all() as { id: string; user_id: number; naam: string; host: string; gestopt: number }[]).map((m) => ({ id: m.id, naam: m.naam, host: m.host, van: naam(m.user_id), gestopt: !!m.gestopt })),
    mensen: listUsers().map((u) => ({ id: u.id, naam: u.name, adres: u.address, status: u.status, eigenaar: u.owner, ...rolVan(u.id, nu), rolNaam: rolMet(rolVan(u.id, nu).rol)!.naam, ...(nood?.user_id === u.id ? { noodhulp: stand(nood, nu) } : {}), postvakken: postvakkenVan(u.id).map((p) => p.name), groepen: groepenVan(u.id).map((g) => g.naam) })),
    groepen: alleGroepen().map((g) => ({ id: g.id, naam: g.naam, adres: !!g.adres, leden: ledenVan(g.id).map((l) => naam(l.id)), heeft: delingenVan({ groep: g.id }).filter((d) => d.owner_id === g.id).map((d) => d.kind) })),
    delen: [...delingenVan().filter((d) => d.owner_id !== d.groep_id).map((d) => ({ id: delingId(d), soort: d.kind as string, van: naam(d.owner_id), met: naam(d.groep_id), wijzigen: d.role === "write", open: false, tot: tot.get(delingId(d)) ?? null })),
      ...(db.prepare("SELECT id, kind, owner_id, member_id, role, status FROM resource_shares WHERE status != 'declined' ORDER BY owner_id, created DESC").all() as { id: string; kind: string; owner_id: number; member_id: number; role: string; status: string }[])
        .filter((s) => !uitGroep(s.id) && !uitNamens(s.id)).map((s) => ({ id: s.id, soort: s.kind, van: naam(s.owner_id), met: naam(s.member_id), wijzigen: s.role === "write", open: s.status === "invited", tot: tot.get(s.id) ?? null }))],
    links, linksAan: linksOn(), meekijken: lopend(nu),
    // Andere programma's waar mensen met hun account van deze cloud inloggen (src/inloggen/programmas.ts); intrekken staat bij Inloggen.
    programmas: db.prepare("SELECT id, naam FROM oidc_programmas WHERE aan = 1 ORDER BY naam COLLATE NOCASE").all() as { id: string; naam: string }[],
    namens: wieNamensWie(),
    // Programma's met een sleutel: van wie, hoe hij heet en waar hij bij mag. Een verlopen sleutel doet niets meer.
    sleutels: listUsers().flatMap((u) => sleutelsVan(u.id, nu).filter((s) => s.werkt).map((s) => ({ id: s.id, van: u.name, naam: s.naam, rechten: s.rechten, tot: s.verloopt }))),
    // Diensten van buiten waar deze cloud namens iemand gegevens naartoe stuurt of ophaalt (src/koppelingen).
    koppelingen: alleKoppelingen().map((k) => ({ id: k.id, naam: k.naam, soort: k.soort, van: naam(k.user_id), gedeeld: k.gedeeld, werkt: k.werkt })),
    apps: listUsers().flatMap((u) => vanMij(u.id).map((r) => ({ id: r.id, van: u.name, naam: r.naam_id, rechten: rechtenVan(r) }))),
  };
}

export function toegangRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/api/toegang", { preHandler: requireRecht("logboek") }, async (req) => ({ ...overzicht(), beheer: uid(req) === OWNER_ID }));
  app.get<{ Querystring: { groep?: Groep; aantal?: number } }>("/api/logboek", {
    preHandler: requireRecht("logboek"), schema: { querystring: object({ groep: { type: "string", enum: ["mensen", "delen", "inloggen", "weg"] }, aantal: { ...integer(1), maximum: 1000 } }) },
  }, async (req) => {
    const r = lees({ groep: req.query.groep, aantal: req.query.aantal ?? 20 }), taal = taalVan(req);
    return { ...r, regels: r.regels.map((x) => (/^(veilig|recht)-|^rol$/.test(x.soort) ? { ...x, detail: vertaalBericht(taal, x.detail, { los: true }) } : x)) }; // "Chrome op Windows"
  });

  /** Wat anderen over jou regelden: je rol, groepen, postvakken en wat er met je gedeeld of ingetrokken is. */
  app.get<{ Querystring: { aantal?: number } }>("/api/logboek/mij", { schema: { querystring: object({ aantal: { ...integer(1), maximum: 1000 } }) } }, async (req) => lees({ over: persoon(req), aantal: req.query.aantal ?? 20 }));
  /** Alles wat er nog staat, als lijst voor een spreadsheet. Dat iemand dit opsloeg, staat zelf ook in het logboek. */
  app.get("/api/logboek.csv", { preHandler: requireRecht("logboek") }, async (req, reply) => {
    const taal = taalVan(req), zeg = (s: string) => vertaalBericht(taal, s, { los: true }), { regels } = lees({ aantal: MAX_REGELS });
    schrijf(uid(req), { soort: "logboek-mee" });
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", 'attachment; filename="logboek.csv"').header("Cache-Control", "no-store")
      .send(csv([["Wanneer (UTC)", "Wie", "Wat", "Over wie", "Bijzonderheid", "Aantal"].map(zeg), ...regels.map((r) => [new Date(r.at).toISOString().slice(0, 16).replace("T", " "), r.wie, zeg(HEET[r.soort] ?? r.soort), r.over ?? "", r.detail, r.aantal])]));
  });

  app.put<{ Params: { id: string }; Body: { rol: string; tot?: number | null } }>("/api/users/:id/rol", {
    preHandler: requireOwner, schema: { body: object({ rol: string(40), tot: { type: ["integer", "null"], minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }, ["rol"]) },
  }, async (req, reply) => {
    const id = Number(req.params.id), row = userRow(id), dicht = rolDicht(req.body.rol), rol = rolMet(req.body.rol);
    if (!rol) return reply.code(400).send({ error: "Deze rol bestaat niet" });
    if (id === OWNER_ID || !row || row.status === "removed" || postvak(id) || gast(id)) return reply.code(400).send({ error: "Deze persoon kan geen rol krijgen" });
    if (dicht) return reply.code(409).send({ error: dicht });
    const tot = req.body.rol === "lid" ? null : req.body.tot ?? null, mis = totFout(rol, tot);
    if (mis) return reply.code(400).send({ error: mis });
    zetRol(id, req.body.rol, tot);
    return { ok: true, ...rolVan(id) };
  });

  /** Intrekken namens de cloud. Wie het deelde, krijgt daar bericht van. */
  app.delete<{ Params: { soort: string; id: string } }>("/api/toegang/:soort/:id", { preHandler: requireOwner }, async (req, reply) => {
    const { soort, id } = req.params, me = uid(req);
    let van: number | undefined, detail = soort;
    if (soort === "delen") { const s = stopEen(id); if (s) { van = s.owner_id; detail = s.kind; } }
    else if (soort === "namens") { if (stopNamens(id, me)) return { ok: true }; } // zet zelf in het logboek en vertelt het beiden
    else if (soort === "keuken") van = ontkoppel(id)?.door;
    else if (soort === "nabestaande") { const n = opId(id); if (n?.vanaf) { stopNabestaande(n); van = n.user_id; } }
    else if (soort === "boeken") van = db.prepare("UPDATE boekingspaginas SET aan = 0 WHERE id = ? AND aan = 1 RETURNING user_id").pluck().get(id) as number | undefined;
    else if (soort === "bestellen") van = db.prepare("UPDATE bestelformulieren SET aan = 0 WHERE id = ? AND aan = 1 RETURNING user_id").pluck().get(id) as number | undefined;
    else if (soort === "vragen") van = db.prepare("UPDATE vragenlijsten SET token = NULL, link_tot = NULL WHERE id = ? AND token IS NOT NULL RETURNING user_id").pluck().get(id) as number | undefined;
    else if (soort === "melden") van = db.prepare("UPDATE ticket_loket_buiten SET link = 0, klantpagina = 0, gewijzigd = ? WHERE loket = ? AND (link = 1 OR klantpagina = 1)").run(Date.now(), Number(id)).changes ? OWNER_ID : undefined;
    else if (soort === "klantpagina") { const p = db.prepare("SELECT * FROM klant_paginas WHERE id = ? AND token_hash IS NOT NULL").get(id) as Pagina | undefined; if (p) { trekIn(p); van = p.user_id; } }
    else if (soort === "tekenen") van = sluitLink(id);
    else if (soort === "geheim") { van = geheimVan(id)?.user_id; wisGeheim([id]); }
    else if (soort === "meekijken") van = stopId(id);
    else if (soort === "clouds") { const m = mens(id); if (m) { van = m.user_id; vergeet(m); } }
    else if (soort === "apps") { van = db.prepare("SELECT user_id FROM apps WHERE id = ?").pluck().get(id) as number | undefined; if (van !== undefined) haalWeg(id); }
    else if (soort === "koppelingen") van = db.prepare("DELETE FROM koppelingen WHERE id = ? RETURNING user_id").pluck().get(id) as number | undefined;
    else if (soort === "sleutels") van = db.prepare("DELETE FROM koppelsleutels WHERE id = ? RETURNING user_id").pluck().get(id) as number | undefined;
    else if (Object.hasOwn(LINKS, soort)) van = db.prepare(`DELETE FROM ${LINKS[soort as keyof typeof LINKS]} WHERE id = ? RETURNING user_id`).pluck().get(id) as number | undefined;
    if (van === undefined) return reply.code(404).send({ error: "Dit is al ingetrokken" });
    van = bijSchaduw(van)?.user_id ?? van; // deelde iemand uit een andere cloud het, dan gaat het om degene hier die hem kent
    schrijf(me, { soort: "ingetrokken", over: van, detail });
    if (van !== me) meld(van, "delen.ingetrokken", { eigen: true, titel: "De eigenaar van de cloud stopte iets wat jij deelde", tekst: "Bij Samen zie je wat je nog deelt.", link: "instellingen/delen" });
    return { ok: true };
  });
}
