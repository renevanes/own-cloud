/**
 * Ondertekenen: een pdf of contract klaarzetten, de links doorgeven, volgen wie er tekende, en zelf tekenen. Wat er bewaard wordt staat in opslag.ts, de
 * pagina voor de ander in pagina.ts, en de getekende pdf maakt klaar.ts.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { publicBase } from "../adres.js";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { blocked as bestandenDicht, fail, getFile } from "../bestanden/basis.js";
import { linkStand } from "../bestanden/linkslot.js";
import { childByName, createFolder, freeName } from "../bestanden/store.js";
import { view } from "../bestanden/stuur.js";
import { ensureLocal } from "../blobs.js";
import { dagHier } from "../dag.js";
import { bijlageVoor } from "../compliance/verwerker.js";
import { db } from "../db.js";
import { bedrijfVan, klantKeuzes, makerBij } from "../facturen/index.js";
import { onderdeelAan, registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { magDelen } from "../gezin/kinderen.js";
import { bestandsnaam, legNeer } from "../inkoop/index.js";
import { vanzelfErop } from "../klantpagina/opslag.js";
import { magGedeeld } from "../kluis/plek.js";
import { isVertrouwelijk } from "../lekken/label.js";
import { linkRegel } from "../lekken/labellink.js";
import { apparaat } from "../security/logboek.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { parseDay } from "../taken/store.js";
import { getUser } from "../users.js";
import { klantVan, mapVanKlant } from "../werk/klanten.js";
import { boundedWork } from "../work.js";
import { perWoord, zoekbron } from "../zoeken.js";
import { stuurTekst } from "./bewijs.js";
import { contractPdf, SOORTEN, TALEN, voorbeeld, vul, WOORDEN, woorden, type Contract, type Partij, type Soort, type Velden } from "./contract.js";
import { afzenderVan, onderteken } from "./klaar.js";
import { leesTekening } from "./lijnen.js";
import { bestandVan, DEEL, dicht, geefLink, geheimVan, haal, keuzesVan, legVast, log, logVan, maakLos, MAX_BYTES, MAX_MENSEN, MAX_STUKKEN, mensenVan, raak, schoon, sluitLink, sluitLinks, veldVan, verleng, wis, zetKeuzes, type Keuzes, type Mens, type Stuk } from "./opslag.js";
import { tekenPaginas } from "./pagina.js";
import { bekijk, MAX_BLADEN, type Bekeken, type Veld } from "./pdfdraad.js";

registreerOnderdeel({ id: DEEL, naam: "Ondertekenen", uitleg: "Laat een pdf of een contract ondertekenen door iemand zonder account, met een link die je zelf stuurt.", voor: ["vereniging", "zelfstandige", "bedrijf"], label: "proef", pakket: "documenten", icoon: "schrijf", scherm: true,
  kan: ["Een pdf uit je cloud laten ondertekenen", "Een contract maken van een voorbeeldtekst", "Een getekende pdf met een bewijspagina"],
  gegevens: "Alles blijft in je eigen cloud. Wie tekent, ziet alleen dat ene stuk. Wij mailen niets.",
});
zoekbron({ soort: DEEL, titel: "Ondertekenen", icoon: "schrijf", zoek(me, w, hoeveel, vanaf) {
  if (!onderdeelAan(DEEL, me) || dicht()) return { totaal: 0, items: [] };
  const waar = perWoord("instr(plat(s.titel || ' ' || COALESCE((SELECT group_concat(m.naam, ' ') FROM teken_mensen m WHERE m.stuk_id = s.id), '')), ?)", w), alle = db.prepare(`SELECT s.id, s.titel, s.gewijzigd FROM teken_stukken s WHERE s.user_id = ? AND ${waar.sql} ORDER BY s.gewijzigd DESC, s.id`).all(me, ...waar.params) as Pick<Stuk, "id" | "titel" | "gewijzigd">[];
  return { totaal: alle.length, items: alle.slice(vanaf, vanaf + hoeveel).map((s) => ({ id: s.id, titel: s.titel, sub: "", datum: s.gewijzigd, naar: `#deel/${DEEL}/${s.id}` })) };
} });

const TAAL = { type: "string", enum: TALEN }, bool = { type: "boolean" }, deel = { type: "number", minimum: 0, maximum: 1 }, dagKeuze = { type: ["integer", "null"], minimum: 1, maximum: 90 };
const mens = object({ id: string(60), naam: string(100), mail: string(200), ik: bool, veld: { anyOf: [{ type: "null" }, object({ blad: integer(0, MAX_BLADEN - 1), x: deel, y: deel, b: deel, h: deel }, ["blad", "x", "y", "b", "h"])] } }, ["naam"]);
const partij = object({ naam: string(200), adres: string(300), kvk: string(40) }, ["naam", "adres", "kvk"]), dag = { type: ["string", "null"], maxLength: 10 };
const velden = object({ opdracht: string(4000), bedrag: string(200), begin: dag, eind: dag, opzeg: { type: "string", pattern: "^([1-9]\\d{0,2}[dwm])?$" }, betalen: integer(1, 365) }, ["opdracht", "bedrag", "begin", "eind", "opzeg", "betalen"]);
const contractVraag = { titel: string(200), taal: TAAL, soort: string(60), tekst: string(60_000), velden, ik: partij, klant: partij };
interface MensVraag { id?: string; naam: string; mail?: string; ik?: boolean; veld?: Veld | null }
interface ContractVraag extends Contract { titel: string; taal: string; klant_id?: string | null }
type Id = { Params: { id: string } };
const VAST = "Dit staat al klaar om te ondertekenen en ligt vast. Trek het in, of maak een kopie als je iets anders wilt.";

export async function tekenRoutes(app: FastifyInstance) {
  await app.register(async (s) => beheer(s));
  await app.register(async (s) => tekenPaginas(s));
}

/** Opent de pdf en zegt in gewone taal wat er niet kan. */
async function kijkNa(pad: string, grootte: number): Promise<Bekeken> {
  if (grootte > MAX_BYTES) throw fail(413, "Deze pdf is te groot. Ondertekenen kan tot 25 MB.");
  const local = await ensureLocal(pad); if (!local) throw fail(404, "De inhoud van dit bestand is nu niet beschikbaar");
  try { return await boundedWork("tekenen", 1, () => bekijk(fs.readFileSync(local))); } catch (e) {
    const waarom = (e as Error).message; if ((e as { statusCode?: number }).statusCode) throw e;
    throw fail(400, waarom === "slot" ? "Deze pdf heeft een wachtwoord of is beveiligd. Sla hem eerst op zonder beveiliging, bijvoorbeeld met Pdf bewerken." : waarom === "te veel" ? `Deze pdf heeft te veel bladzijden. Ondertekenen kan tot ${MAX_BLADEN} bladzijden.` : "Deze pdf is beschadigd of kan hier niet worden gelezen.");
  }
}
const kommas = (...delen: string[]) => delen.map((s) => s.trim()).filter(Boolean).join(", ");

function beheer(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? dicht() : dicht() ?? bestandenDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });

  const mijn = (req: FastifyRequest) => { const s = haal((req.params as { id: string }).id); if (!s || s.user_id !== uid(req)) throw fail(404, "Dit stuk bestaat niet meer"); return s; };
  const concept = (req: FastifyRequest) => { const s = mijn(req); if (s.status !== "concept") throw fail(409, VAST); return s; };
  const klantNaam = (s: Pick<Stuk, "user_id" | "klant_id">) => (s.klant_id ? db.prepare("SELECT naam FROM klanten WHERE id = ? AND user_id = ?").pluck().get(s.klant_id, s.user_id) as string | undefined : undefined);
  const kort = (s: Stuk, m = mensenVan(s.id)) => { const links = m.filter((x) => x.token_hash && x.status === "wacht").map((x) => x.expires); return { id: s.id, titel: s.titel, status: s.status, klant: s.klant_id && klantNaam(s) ? { id: s.klant_id, naam: klantNaam(s) } : null, namen: m.filter((x) => !x.ik).map((x) => x.naam).filter(Boolean).join(", "), aantal: m.length, getekend: m.filter((x) => x.status === "getekend").length, ikNog: s.status === "open" && m.some((x) => x.ik && x.status === "wacht"), tot: s.status === "open" && links.length ? Math.min(...links) : null, contract: !!s.contract, gewijzigd: s.gewijzigd, klaarOp: s.klaar_op }; };
  const lang = (req: FastifyRequest, id: string) => {
    const s = haal(id)!, m = mensenVan(id), f = s.file_id === null ? undefined : getFile(s.file_id), k = s.klaar_id === null ? undefined : getFile(s.klaar_id), er = f && !f.deleted_at && f.user_id === s.user_id ? f : undefined, van = afzenderVan(s), naar = (token: string) => `${publicBase(req)}/d/tekenen/${token}`;
    return { ...kort(s, m), ...linkStand(s.user_id), bericht: s.bericht, taal: s.taal, dagenKeus: s.dagen, code: !!s.code, bladen: JSON.parse(s.bladen) as [number, number][], had: !!s.had, versie: s.sha256, fout: s.fout, bestand: er ? view(er) : null, veranderd: s.status === "concept" && !!er && er.sha256 !== s.sha256, getekendBestand: k && !k.deleted_at && k.user_id === s.user_id ? view(k) : null, tekst: s.contract ? JSON.parse(s.contract) as Contract : null, inPapieren: k ? (db.prepare("SELECT id FROM papieren WHERE user_id = ? AND file_id = ?").pluck().get(s.user_id, k.id) as string | undefined) ?? null : null, papieren: onderdeelAan("papieren", s.user_id),
      mensen: m.map((x) => { const g = geheimVan(x); return { id: x.id, naam: x.naam, mail: x.mail, ik: !!x.ik, veld: veldVan(x), status: x.status, op: x.op, tekende: x.tekende, reden: x.reden, geopend: x.opened, laatst: x.last_opened, tot: x.token_hash ? x.expires : null, werkt: !!x.token_hash && x.expires > Date.now(), link: g ? naar(g.token) : null, tekst: g ? stuurTekst(s, x, naar(g.token), van) : "", code: g?.code || null }; }),
      log: logVan(id).map(({ id: _i, ...r }) => r) };
  };

  // ───────── Lijst en instellingen ─────────
  app.get<{ Querystring: { klant?: string } }>("/api/tekenen", { schema: { querystring: object({ klant: string(60) }) } }, async (req) => {
    const me = uid(req), { klant } = req.query, alle = db.prepare(`SELECT * FROM teken_stukken WHERE user_id = ?${klant ? " AND klant_id = ?" : ""} ORDER BY gewijzigd DESC, id`).all(...(klant ? [me, klant] : [me])) as Stuk[];
    // In één keer, geen vraag per regel.
    const per = new Map<string, Mens[]>(); for (const m of db.prepare("SELECT * FROM teken_mensen WHERE user_id = ? ORDER BY nr, id").all(me) as Mens[]) { const l = per.get(m.stuk_id); if (l) l.push(m); else per.set(m.stuk_id, [m]); }
    return { ...linkStand(me), items: alle.map((s) => kort(s, per.get(s.id) ?? [])) };
  });
  app.get("/api/tekenen/keuzes", async (req) => ({ ...keuzesVan(uid(req)), hooguit: linkStand(uid(req)).hooguit, standaard: linkStand(uid(req)).dagen }));
  app.put<{ Body: Partial<Keuzes> }>("/api/tekenen/keuzes", { schema: { body: object({ dagen: dagKeuze, code: bool, ik: bool }) } }, async (req) => zetKeuzes(uid(req), req.body));

  // ───────── Een nieuw stuk ─────────
  /** Waar iets nieuws komt te staan: bij de klant, of in een eigen map. */
  function mapVoorNieuw(req: FastifyRequest, klant?: string | null): number {
    const me = uid(req); if (klant) return mapVanKlant(me, klantVan(me, klant));
    const naam = vertaalBericht(taalVoor(me), "Ondertekenen", { los: true }), er = childByName(me, null, naam); if (er?.is_folder) return er.id;
    const id = createFolder(me, null, freeName(me, null, naam, true)).id; plaatsNieuw(req, me, "bestand", id); return id;
  }
  /** Wie er vast tekent: de klant, en jijzelf als je dat standaard doet. */
  function beginMensen(me: number, klant: string | null | undefined, naamKlant = ""): MensVraag[] {
    const k = klant ? klantVan(me, klant) : null, x = k && klantKeuzes(k), l: MensVraag[] = [{ naam: x ? x.tav || k!.naam : naamKlant, mail: x?.mail ?? "" }];
    return keuzesVan(me).ik ? [...l, { naam: getUser(me)?.name ?? "", mail: "", ik: true }] : l;
  }
  const zetMensen = (s: Pick<Stuk, "id" | "user_id">, l: MensVraag[]) => {
    const er = new Map(mensenVan(s.id).map((m) => [m.id, m])); db.prepare("DELETE FROM teken_mensen WHERE stuk_id = ?").run(s.id);
    l.forEach((m, nr) => db.prepare("INSERT INTO teken_mensen (id,stuk_id,user_id,nr,naam,mail,ik,veld) VALUES (?,?,?,?,?,?,?,?)").run(m.id && er.has(m.id) ? m.id : crypto.randomUUID(), s.id, s.user_id, nr, schoon(m.naam, 100), schoon(m.mail, 200), Number(!!m.ik), m.veld ? JSON.stringify(m.veld) : null));
  };
  function maakStuk(me: number, o: { titel: string; klant: string | null; file: number; sha: string; grootte: number; gezien: Bekeken; taal: string; contract?: Contract; mensen: MensVraag[] }): string {
    if ((db.prepare("SELECT COUNT(*) FROM teken_stukken WHERE user_id = ?").pluck().get(me) as number) >= MAX_STUKKEN) throw fail(400, `Je hebt al ${MAX_STUKKEN} stukken. Haal er eerst een weg; de getekende pdf's blijven staan.`);
    const id = crypto.randomUUID(), nu = Date.now(), k = keuzesVan(me);
    db.transaction(() => {
      db.prepare("INSERT INTO teken_stukken (id,user_id,klant_id,titel,taal,file_id,sha256,grootte,bladen,had,dagen,code,contract,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id, me, o.klant, o.titel, o.taal, o.file, o.sha, o.grootte, JSON.stringify(o.gezien.bladen), Number(o.gezien.getekend), k.dagen, Number(k.code), o.contract ? JSON.stringify(o.contract) : null, nu, nu);
      zetMensen({ id, user_id: me }, o.mensen);
    })();
    return id;
  }
  app.post<{ Body: { klant?: string } }>("/api/tekenen/map", { schema: { body: object({ klant: string(60) }) } }, async (req) => ({ map: mapVoorNieuw(req, req.body.klant) }));
  app.post<{ Body: { bestand: number; klant?: string } }>("/api/tekenen", { schema: { body: object({ bestand: integer(1), klant: string(60) }, ["bestand"]) } }, async (req) => {
    const me = uid(req), f = getFile(req.body.bestand), klant = req.body.klant || null;
    if (!f || f.is_folder || f.deleted_at || !f.path) throw fail(404, "Dit bestand bestaat niet meer");
    if (f.user_id !== me) throw fail(403, "Dit bestand is van iemand anders. Zet eerst een kopie bij je eigen bestanden.");
    if (!/\.pdf$/i.test(f.name)) throw fail(400, "Ondertekenen kan alleen met een pdf. Open een document eerst met Pdf bewerken, dan maak je er een pdf van.");
    if (klant) klantVan(me, klant);
    const gezien = await kijkNa(f.path, f.size), titel = f.name.replace(/\.pdf$/i, "").slice(0, 200);
    return lang(req, maakStuk(me, { titel, klant, file: f.id, sha: f.sha256!, grootte: f.size, gezien, taal: klant && klantKeuzes(klantVan(me, klant)).taal === "en" ? "en" : taalVoor(me) === "en" ? "en" : "nl", mensen: beginMensen(me, klant) }));
  });

  // ───────── Een contract ─────────
  const eigenTeksten = (me: number) => db.prepare("SELECT id, naam, soort, taal, tekst FROM teken_teksten WHERE user_id = ? ORDER BY naam COLLATE NOCASE, id").all(me) as { id: string; naam: string; soort: string; taal: string; tekst: string }[];
  app.get<{ Querystring: { klant?: string; soort?: string; taal?: string } }>("/api/tekenen/contract/begin", { schema: { querystring: object({ klant: string(60), soort: string(60), taal: TAAL }) } }, async (req) => {
    const me = uid(req), { klant, soort = "opdracht" } = req.query, k = klant ? klantVan(me, klant) : null, x = k && klantKeuzes(k), eigen = eigenTeksten(me), mijne = eigen.find((t) => t.id === soort), taal = req.query.taal ?? mijne?.taal ?? (x?.taal === "en" ? "en" : k ? "nl" : taalVoor(me) === "en" ? "en" : "nl"), b = bedrijfVan(me, k ? makerBij(me, k.id) : undefined);
    if (!mijne && !(SOORTEN as readonly string[]).includes(soort)) throw fail(404, "Deze tekst bestaat niet meer");
    return { klant_id: k?.id ?? null, soort, taal, tekst: mijne?.tekst ?? voorbeeld(soort as Soort, taal, soort === "verwerker" ? await bijlageVoor(me, taal) : undefined), woorden: WOORDEN, eigen: eigen.map(({ tekst: _t, ...t }) => t),
      ik: { naam: b.naam, adres: kommas(b.straat, `${b.postcode} ${b.plaats}`), kvk: b.kvk } satisfies Partij, klant: { naam: k?.naam ?? "", adres: x ? kommas(x.straat, `${x.postcode} ${x.plaats}`) : "", kvk: k?.kvk ?? "" } satisfies Partij,
      velden: { opdracht: "", bedrag: "", begin: dagHier(), eind: null, opzeg: soort === "geheim" || soort === "verwerker" ? "" : "1m", betalen: x?.dagen ?? b.dagen } satisfies Velden };
  });
  async function legContract(req: FastifyRequest, c: ContractVraag, oud?: Stuk, wie?: MensVraag[]) {
    const me = uid(req), v = c.velden, titel = schoon(c.titel, 200), klant = c.klant_id || null; if (klant) klantVan(me, klant);
    if (!titel) throw fail(400, "Geef het contract een naam"); if (!c.klant.naam.trim() || !c.ik.naam.trim()) throw fail(400, "Vul in wie de afspraak maken"); if (!v.opdracht.trim()) throw fail(400, "Schrijf op wat jullie afspreken");
    for (const d of [v.begin, v.eind]) if (d) parseDay(d); if (v.begin && v.eind && v.eind < v.begin) throw fail(400, "De einddatum ligt vóór de begindatum");
    const contract: Contract = { soort: c.soort, tekst: c.tekst, velden: v, ik: c.ik, klant: c.klant }, { tekst, mist } = vul(c.tekst, woorden(contract, c.taal, dagHier())); if (!tekst.trim()) throw fail(400, "De tekst van het contract is leeg");
    // Een contract teken je altijd zelf ook.
    const mensen: MensVraag[] = wie ?? (oud ? mensenVan(oud.id).map((m) => ({ id: m.id, naam: m.naam, mail: m.mail, ik: !!m.ik })) : beginMensen(me, klant, c.klant.naam)); if (!mensen.some((m) => m.ik)) mensen.push({ naam: getUser(me)?.name ?? "", mail: "", ik: true });
    const { pdf, velden: plekken } = contractPdf({ titel, maker: c.ik.naam, taal: c.taal, tekst, namen: mensen.map((m) => (m.ik ? c.ik.naam : mensen.filter((x) => !x.ik).length === 1 ? c.klant.naam : m.naam)) }), met = mensen.map((m, i) => ({ ...m, veld: plekken[i] }));
    const gezien = await boundedWork("tekenen", 1, () => bekijk(pdf)), er = oud?.file_id ? getFile(oud.file_id) : undefined, zelfde = er && !er.deleted_at && er.user_id === me ? er : undefined;
    const f = await legNeer(me, pdf, zelfde ? zelfde.parent_id as number : mapVoorNieuw(req, klant), zelfde?.name ?? bestandsnaam([titel, klant ? "" : c.klant.naam].filter(Boolean), ".pdf"), !!zelfde);
    if (oud) { concept(req); db.transaction(() => { db.prepare("UPDATE teken_stukken SET titel=?, taal=?, file_id=?, sha256=?, grootte=?, bladen=?, contract=?, gewijzigd=? WHERE id=?").run(titel, c.taal, f.id, f.sha256, f.size, JSON.stringify(gezien.bladen), JSON.stringify(contract), Date.now(), oud.id); zetMensen(oud, met); })(); }
    const id = oud?.id ?? maakStuk(me, { titel, klant, file: f.id, sha: f.sha256!, grootte: f.size, gezien, taal: c.taal, contract, mensen: met });
    return { ...lang(req, id), mist };
  }
  app.post<{ Body: ContractVraag }>("/api/tekenen/contract", { bodyLimit: 400_000, schema: { body: object({ ...contractVraag, klant_id: { type: ["string", "null"], maxLength: 60 } }, Object.keys(contractVraag)) } }, async (req) => legContract(req, req.body));
  app.put<Id & { Body: ContractVraag }>("/api/tekenen/:id/contract", { bodyLimit: 400_000, schema: { body: object({ ...contractVraag, klant_id: { type: ["string", "null"], maxLength: 60 } }, Object.keys(contractVraag)) } }, async (req) => {
    const s = concept(req); if (!s.contract) throw fail(400, "Dit is geen contract dat je hier maakte"); return legContract(req, { ...req.body, klant_id: s.klant_id }, s);
  });
  app.post<{ Body: { naam: string; soort: string; taal: string; tekst: string } }>("/api/tekenen/teksten", { bodyLimit: 200_000, schema: { body: object({ naam: string(100), soort: string(60), taal: TAAL, tekst: string(60_000) }, ["naam", "soort", "taal", "tekst"]) } }, async (req) => {
    const me = uid(req), b = req.body, naam = schoon(b.naam, 100), nu = Date.now(); if (!naam || !b.tekst.trim()) throw fail(400, "Geef je tekst een naam");
    const er = db.prepare("SELECT id FROM teken_teksten WHERE user_id = ? AND naam = ?").pluck().get(me, naam) as string | undefined, id = er ?? crypto.randomUUID();
    if (!er && eigenTeksten(me).length >= 50) throw fail(400, "Je hebt al 50 eigen teksten. Haal er eerst een weg.");
    if (er) db.prepare("UPDATE teken_teksten SET soort=?, taal=?, tekst=?, gewijzigd=? WHERE id=?").run(b.soort, b.taal, b.tekst, nu, id); else db.prepare("INSERT INTO teken_teksten (id,user_id,naam,soort,taal,tekst,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?)").run(id, me, naam, b.soort, b.taal, b.tekst, nu, nu);
    return { id };
  });
  app.delete<Id>("/api/tekenen/teksten/:id", async (req) => { db.prepare("DELETE FROM teken_teksten WHERE id = ? AND user_id = ?").run(req.params.id, uid(req)); return { ok: true }; });

  // ───────── Eén stuk ─────────
  app.get<Id>("/api/tekenen/:id", async (req) => lang(req, mijn(req).id));
  app.put<Id & { Body: { titel?: string; bericht?: string; taal?: string; dagen?: number | null; code?: boolean; mensen?: MensVraag[] } }>("/api/tekenen/:id", {
    schema: { body: object({ titel: string(200), bericht: string(2000), taal: TAAL, dagen: dagKeuze, code: bool, mensen: list(mens, MAX_MENSEN) }) },
  }, async (req) => {
    const s = concept(req), b = req.body, bladen = (JSON.parse(s.bladen) as unknown[]).length;
    if (b.titel !== undefined && !schoon(b.titel, 200)) throw fail(400, "Geef het een naam");
    if (b.mensen?.some((m) => m.veld && (m.veld.blad >= bladen || m.veld.x + m.veld.b > 1.001 || m.veld.y + m.veld.h > 1.001 || m.veld.b < 0.05 || m.veld.h < 0.01))) throw fail(400, "Deze plek past niet op de bladzijde");
    if (b.mensen && b.mensen.filter((m) => m.ik).length > 1) throw fail(400, "Jij kunt er maar één keer bij staan");
    db.transaction(() => {
      db.prepare("UPDATE teken_stukken SET titel=?, bericht=?, taal=?, dagen=?, code=?, gewijzigd=? WHERE id=?").run(b.titel === undefined ? s.titel : schoon(b.titel, 200), b.bericht?.trim() ?? s.bericht, b.taal ?? s.taal, b.dagen === undefined ? s.dagen : b.dagen, Number(b.code ?? !!s.code), Date.now(), s.id);
      if (b.mensen) zetMensen(s, b.mensen);
    })();
    return lang(req, s.id);
  });
  /** Is de pdf na het kiezen nog gewijzigd, dan gaat het verder met zoals hij nu is. */
  app.post<Id>("/api/tekenen/:id/ververs", async (req) => {
    const s = concept(req), f = bestandVan(s), gezien = await kijkNa(f.path!, f.size); concept(req);
    db.transaction(() => { db.prepare("UPDATE teken_stukken SET sha256=?, grootte=?, bladen=?, had=?, gewijzigd=? WHERE id=?").run(f.sha256, f.size, JSON.stringify(gezien.bladen), Number(gezien.getekend), Date.now(), s.id); for (const m of mensenVan(s.id)) { const v = veldVan(m); if (v && v.blad >= gezien.bladen.length) db.prepare("UPDATE teken_mensen SET veld=NULL WHERE id=?").run(m.id); } })();
    return lang(req, s.id);
  });
  /** Vanaf hier ligt het bestand vast en werken de links. Wij sturen ze niet: dat doe je zelf. */
  app.post<Id>("/api/tekenen/:id/klaar", async (req) => {
    const s = concept(req), me = s.user_id, l = mensenVan(s.id), f = bestandVan(s);
    if (!l.some((m) => !m.ik)) throw fail(400, "Kies minstens één ander die tekent"); if (l.some((m) => !m.naam)) throw fail(400, "Vul bij iedereen een naam in");
    if (f.sha256 !== s.sha256) throw fail(409, "De pdf is intussen gewijzigd. Bekijk hem nog eens voordat je hem klaarzet.");
    if (!linkStand(me).linksAan) throw fail(403, "Delen met een link staat uit."); magGedeeld(me, f.id);
    if (isVertrouwelijk(f.id) && !linkRegel(me).mag) throw fail(403, "Dit is vertrouwelijk. Volgens de regels van je cloud mag dat niet met een link naar buiten."); if (isVertrouwelijk(f.id) && !s.code) throw fail(400, "Dit is vertrouwelijk. Zet de aparte code aan, zodat alleen wie die heeft het kan openen."); magDelen(me, `tekenen:${s.id}`, s.titel);
    db.transaction(() => {
      for (const m of l) if (!m.ik) geefLink(m, s.dagen === null ? undefined : Math.min(s.dagen, linkStand(me).hooguit), !!s.code);
      db.prepare("UPDATE teken_stukken SET status='open', basis=?, gewijzigd=? WHERE id=?").run(publicBase(req), Date.now(), s.id); legVast(s, f.id); log(s, "klaargezet");
      if (s.klant_id) vanzelfErop(me, s.klant_id, DEEL, s.id);
    })();
    return lang(req, s.id);
  });
  /** Zelf tekenen, in de app. */
  app.post<Id & { Body: { naam: string; lijnen?: number[][] | null; versie: string } }>("/api/tekenen/:id/teken", { bodyLimit: 200_000, schema: { body: object({ naam: string(100), lijnen: { type: ["array", "null"], maxItems: 200, items: { type: "array", maxItems: 12_000, items: { type: "integer" } } }, versie: string(64) }, ["naam", "versie"]) } }, async (req) => {
    const s = mijn(req), ik = mensenVan(s.id).find((m) => m.ik), naam = schoon(req.body.naam, 100), tekening = req.body.lijnen?.length ? leesTekening(req.body.lijnen) : null;
    if (!ik || s.status !== "open") throw fail(409, "Hier valt voor jou niets te ondertekenen"); if (req.body.versie !== s.sha256) throw fail(409, "Dit is net gewijzigd. Open het opnieuw en bekijk het nog eens.");
    if (!naam) throw fail(400, "Vul je naam in"); if (req.body.lijnen?.length && !tekening) throw fail(400, "Dit is te weinig voor een handtekening. Teken hem opnieuw.");
    await onderteken(ik, { naam, tekening, ip: req.ip, toestel: apparaat(req.headers["user-agent"]), code: false }); return lang(req, s.id);
  });
  const loopt = (req: FastifyRequest) => { const s = mijn(req); if (s.status !== "open") throw fail(409, "Dit loopt niet meer"); return s; };
  app.post<Id & { Body: { dagen: number } }>("/api/tekenen/:id/langer", { schema: { body: object({ dagen: integer(1, 90) }, ["dagen"]) } }, async (req) => { const s = loopt(req); verleng(s, req.body.dagen); log(s, "verlengd"); raak(s.id); return lang(req, s.id); });
  /** Een nieuwe link voor één persoon, als de oude bij de verkeerde terechtkwam. */
  app.post<{ Params: { id: string; mens: string }; Body: { code?: boolean } }>("/api/tekenen/:id/mensen/:mens/link", { schema: { body: object({ code: bool }) } }, async (req) => {
    const s = loopt(req), m = mensenVan(s.id).find((x) => x.id === req.params.mens); if (!m || m.ik || m.status !== "wacht") throw fail(409, "Deze persoon hoeft niet meer te tekenen");
    db.transaction(() => { geefLink(m, s.dagen === null ? undefined : Math.min(s.dagen, linkStand(s.user_id).hooguit), req.body.code ?? !!m.password_hash); log(s, "link", m.naam); raak(s.id); })(); return lang(req, s.id);
  });
  app.delete<{ Params: { id: string; mens: string } }>("/api/tekenen/:id/mensen/:mens/link", async (req) => {
    const s = mijn(req), m = mensenVan(s.id).find((x) => x.id === req.params.mens); if (!m) throw fail(404, "Deze persoon staat er niet meer bij"); sluitLink(m.id); raak(s.id); return lang(req, s.id);
  });
  app.post<Id>("/api/tekenen/:id/intrekken", async (req) => {
    const s = mijn(req); if (!["open", "nee"].includes(s.status)) throw fail(409, "Dit loopt niet meer");
    db.transaction(() => { sluitLinks(s); maakLos(s); log(s, "ingetrokken"); db.prepare("UPDATE teken_stukken SET status='ingetrokken', gewijzigd=? WHERE id=?").run(Date.now(), s.id); })(); return lang(req, s.id);
  });
  /** Opnieuw beginnen met dezelfde pdf en dezelfde mensen: iets aanpassen aan wat al loopt kan niet. */
  app.post<Id>("/api/tekenen/:id/kopie", async (req) => {
    const s = mijn(req), klant = s.klant_id && klantNaam(s) ? s.klant_id : null, mensen = mensenVan(s.id).map((m) => ({ naam: m.naam, mail: m.mail, ik: !!m.ik, veld: veldVan(m) }));
    // Een contract maken we opnieuw, als eigen bestand: zo blijft de getekende versie zoals hij is.
    if (s.contract) return legContract(req, { ...JSON.parse(s.contract) as Contract, titel: s.titel, taal: s.taal, klant_id: klant }, undefined, mensen);
    const f = bestandVan(s), gezien = await kijkNa(f.path!, f.size), id = maakStuk(s.user_id, { titel: s.titel, klant, file: f.id, sha: f.sha256!, grootte: f.size, gezien, taal: s.taal, mensen });
    db.prepare("UPDATE teken_stukken SET bericht=?, dagen=?, code=? WHERE id=?").run(s.bericht, s.dagen, s.code, id); return lang(req, id);
  });
  /** Weg uit Ondertekenen. De pdf's blijven staan en liggen daarna niet meer vast. */
  app.delete<Id>("/api/tekenen/:id", async (req) => { const s = mijn(req); db.transaction(() => wis(s))(); return { ok: true }; });
}
