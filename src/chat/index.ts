/**
 * Chat: praten met iemand in je cloud, met een groep, of bij een project, klant of bestand. Het scherm is web/uitbreidingen/chat.js.
 *
 *   wie.ts        wie er in een gesprek zit
 *   berichten.ts  schrijven, lezen en opruimen
 *   bijlagen.ts   foto's en bestanden uit je cloud in een gesprek
 *
 * Nieuwe berichten hoort de app over de open lijn (src/lijn): `chat: { id, nr }`, en dan haalt hij ze zelf op. Zonder lijn komt het via src/stand.ts.
 * Van een gesprek is altijd de mens zelf, ook als hij een ander postvak open heeft staan.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { persoon, requireAuth } from "../auth.js";
import { chatDagen } from "../bewaren.js";
import { childByName, createFolder } from "../bestanden/store.js";
import { db } from "../db.js";
import { onderdeelAan, registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { gast, groepenVan, ledenVan } from "../groepen/index.js";
import { regels } from "../inlogregels.js";
import { registreerSoort } from "../meldingen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { ECHTE_GAST } from "../verbonden/schaduw.js";
import { bladzijde, perWoord, zoekbron, zoekIn } from "../zoeken.js";
import { plat } from "../plat.js";
import { HOE, stuur, type Hoe, type Keuze } from "./bijlagen.js";
import { BIJLAGEN, bijlage, blad, gebeurde, haalWeg, laatste, LANGST, nieuwIn, schrijf, vertel, vertrek, wijzig } from "./berichten.js";
import { chatDicht, DEEL, fout, haal, heet, kanChatten, leden, magOver, mijn, mijne, OVER, type Gesprek, type Lid, type Over } from "./wie.js";

export { ruimChat } from "./berichten.js";

registreerOnderdeel({ id: DEEL, naam: "Chat", uitleg: "Berichten sturen aan iemand in je cloud, een groep, of bij een project.", voor: ["gezin", "vereniging", "zelfstandige", "bedrijf"], label: "proef", icoon: "gesprek", scherm: true,
  kan: ["Chatten met iemand of met een groep", "Foto's en bestanden uit je cloud delen", "Van een bericht een taak of afspraak maken"],
  gegevens: "Berichten staan in je eigen cloud. In de app opent alleen wie in een gesprek zit het, dus de eigenaar van de cloud ook niet.",
});
// Staat uit tot je het zelf aanzet: in de app zie je altijd hoeveel er nieuw is.
registreerSoort({ id: "chat.bericht", onderdeel: "chat", deel: DEEL, naam: "Nieuw bericht in Chat", uitleg: "Alleen als je de app nergens open hebt, en niet voor gesprekken die je stil zette.", kort: "Er is een nieuw bericht",
  standaard: { telefoon: false, computer: false, lijst: false }, direct: true });
registreerVertrek({ id: "chat", naam: "Gesprekken in Chat", eigen: true, wissen: vertrek });

zoekbron({ soort: DEEL, titel: "Chat", icoon: "gesprek", async zoek(me, woorden, aantal, vanaf) {
  if (!onderdeelAan(DEEL, me)) return { totaal: 0, items: [] };
  const er = new Map(mijne(me).map((x) => [x.g.id, x])), w = perWoord("instr(plat(concat_ws(' ', b.tekst, (SELECT group_concat(naam, ' ') FROM chat_bijlagen WHERE bericht_id = b.id))), ?)", woorden);
  const r = await bladzijde("b.gesprek_id, b.nr, b.user_id, b.gemaakt, substr(b.tekst, 1, 4000) AS tekst, (SELECT group_concat(naam, ', ') FROM chat_bijlagen WHERE bericht_id = b.id) AS mee",
    `FROM chat_berichten b JOIN chat_leden l ON l.gesprek_id = b.gesprek_id AND l.user_id = ? WHERE b.nr > l.vanaf AND b.weg = 0 AND b.wat IS NULL AND b.gesprek_id IN (SELECT value FROM json_each(?)) AND ${w.sql}`, [me, JSON.stringify([...er.keys()]), ...w.params], "b.gemaakt DESC, b.id DESC", aantal, vanaf);
  return { totaal: r.totaal, items: (r.rijen as { gesprek_id: number; nr: number; user_id: number; gemaakt: number; tekst: string; mee: string | null }[]).map((b) => {
    const x = er.get(b.gesprek_id)!, tekst = b.tekst.replace(/\s+/g, " ").trim() || b.mee || "", at = Math.max(0, plat(tekst).indexOf(woorden[0] ?? "") - 40);
    return { id: `${b.gesprek_id}-${b.nr}`, titel: (at ? "… " : "") + tekst.slice(at, at + 120), sub: [heet(b.user_id), x.g.soort === "mens" ? "" : x.g.naam].filter(Boolean).join(" · "), datum: b.gemaakt, naar: `#deel/${DEEL}/${b.gesprek_id}/${b.nr}` };
  }) };
} });

const mens = (id: number) => ({ id, naam: heet(id), ...(gast(id) ? { gast: true } : {}) });
/** Zoals het in de lijst staat. `heel`: met iedereen erbij, voor het open gesprek. */
function toonGesprek({ g, ik, leden: l }: { g: Gesprek; ik: Lid; leden: Lid[] }, heel = false) {
  const anderen = l.filter((x) => x.user_id !== ik.user_id).map((x) => x.user_id), zelf = !anderen.length && g.sleutel === `mens:${ik.user_id}:${ik.user_id}`;
  // Is de ander uit de cloud, dan weten we van een gesprek van twee nog wie dat was.
  const weg = g.soort === "mens" && !zelf && !anderen.some(kanChatten);
  return { id: g.id, soort: g.soort, ding: g.ding, naam: g.naam, zelf, mensen: (heel ? l.map((x) => x.user_id) : anderen.slice(0, 4)).map(mens), aantal: l.length, nieuw: nieuwIn(g, ik), stil: !!ik.stil, laatst: laatste(g, ik), nr: g.nr, anders: g.anders, op: g.laatst, weg, begonnen: g.user_id === ik.user_id };
}
/** Projecten waar je met anderen aan werkt; wat klaar is staat er niet meer bij. */
const samenOp = (ik: number) => (onderdeelAan("werk", ik) ? db.prepare(`SELECT p.id, p.naam, k.naam AS klant FROM klant_projecten p JOIN klanten k ON k.id = p.klant_id WHERE COALESCE(p.klaar, 0) = 0 AND p.id IN (SELECT project_id FROM project_team)
  AND (p.user_id = @ik OR p.id IN (SELECT project_id FROM project_team WHERE user_id = @ik)) ORDER BY p.naam LIMIT 50`).all({ ik }) as { id: string; naam: string; klant: string }[] : []);
const nieuwVoor = (ik: number) => mijne(ik).reduce((n, x) => n + (x.ik.stil ? 0 : nieuwIn(x.g, x.ik)), 0);

const nummer = { schema: { params: object({ id: integer(1) }) } }, bijNr = object({ id: integer(1), nr: integer(1) }), mensenLijst = list(integer(1), 200);
type Id = { Params: { id: number } };
type IdNr = { Params: { id: number; nr: number } };
const keuzes = list(object({ soort: { enum: ["bestand", "foto"] }, id: integer(1) }, ["soort", "id"]), BIJLAGEN);

export function chatRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : chatDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const hier = (req: FastifyRequest) => mijn((req.params as { id: number }).id, persoon(req));
  /** Wie je in een gesprek mag zetten. Een gast erbij vragen is hetzelfde als iemand van buiten uitnodigen. */
  const kies = (ik: number, ids: number[]) => {
    const uit = [...new Set(ids)].filter((id) => id !== ik);
    if (uit.some((id) => !kanChatten(id))) throw fout(400, "Kies mensen uit deze cloud die Chat gebruiken");
    if (uit.some((id) => gast(id)) && !regels.gasten.magUitnodigen(ik)) throw fout(403, "Je mag hier geen gasten uitnodigen. De eigenaar van de cloud kan dat aanzetten.");
    return uit;
  };
  const nieuw = (soort: Gesprek["soort"], ik: number, wie: number[], o: { ding?: string; naam?: string; sleutel?: string } = {}) => {
    const nu = Date.now(), id = Number(db.prepare("INSERT INTO chat_gesprekken (soort, ding, naam, sleutel, user_id, gemaakt, laatst) VALUES (?,?,?,?,?,?,?)").run(soort, o.ding ?? null, o.naam ?? "", o.sleutel ?? null, ik, nu, nu).lastInsertRowid);
    for (const w of new Set([ik, ...wie])) db.prepare("INSERT INTO chat_leden (gesprek_id, user_id, sinds) VALUES (?,?,?)").run(id, w, nu);
    return haal(id)!;
  };

  app.get("/api/chat", async (req) => {
    const ik = persoon(req);
    return { items: mijne(ik).filter((x) => x.g.nr > x.ik.vanaf && laatste(x.g, x.ik) || x.g.soort === "groep").slice(0, 300).map((x) => toonGesprek(x)), bewaren: chatDagen(), gast: !!gast(ik) };
  });
  app.get("/api/chat/aantal", async (req) => ({ nieuw: nieuwVoor(persoon(req)) }));
  /** Met wie je een gesprek kunt beginnen. */
  app.get("/api/chat/mensen", async (req) => {
    const ik = persoon(req), gasten = regels.gasten.magUitnodigen(ik) ? db.prepare(`SELECT user_id FROM gasten WHERE ${ECHTE_GAST} AND (tot IS NULL OR tot > ?)`).pluck().all(Date.now()) as number[] : [];
    return { mensen: [...new Set([...listUsers().map((u) => u.id), ...gasten])].filter((id) => id !== ik && kanChatten(id)).map(mens).sort((a, b) => a.naam.localeCompare(b.naam)), groepen: groepenVan(ik).map((g) => ({ id: g.id, naam: g.naam, aantal: ledenVan(g.id).length })), projecten: samenOp(ik), ik: mens(ik) };
  });
  app.get<{ Querystring: { q: string } }>("/api/chat/zoek", { schema: { querystring: object({ q: string(200) }, ["q"]) } }, async (req) => {
    const w = plat(req.query.q).split(/\s+/).filter(Boolean).slice(0, 10); return w.length ? zoekIn(DEEL, persoon(req), w, 30) : { totaal: 0, items: [] };
  });
  /** Een gesprek openen of beginnen: met één mens (ook jezelf), met meer mensen, of over iets waar je bij mag. Bestaat het al, dan krijg je dat. */
  app.post<{ Body: { mens?: number; mensen?: number[]; naam?: string; over?: Over; ding?: string } }>("/api/chat/gesprekken", {
    schema: { body: object({ mens: integer(1), mensen: mensenLijst, naam: string(80), over: { enum: OVER }, ding: string(40) }) },
  }, async (req) => {
    const ik = persoon(req), b = req.body; checkRateLimit(`chat-nieuw:${ik}`, 60);
    if (b.over) {
      if (!b.ding || !magOver(b.over, b.ding, ik)) throw fout(404, "Hier kun je geen gesprek over beginnen");
      const sleutel = `${b.over}:${b.ding}`, al = db.prepare("SELECT id FROM chat_gesprekken WHERE sleutel = ?").pluck().get(sleutel) as number | undefined;
      if (al) { leden(haal(al)!); return { id: al }; }
      return { id: db.transaction(() => { const g = nieuw(b.over!, ik, [], { ding: b.ding, sleutel }); leden(g); gebeurde(g, ik, "begin", ""); return g.id; })() };
    }
    const wie = kies(ik, b.mens !== undefined ? [b.mens] : b.mensen ?? []);
    if (b.mens !== undefined) {
      const sleutel = `mens:${Math.min(ik, b.mens)}:${Math.max(ik, b.mens)}`, al = db.prepare("SELECT id FROM chat_gesprekken WHERE sleutel = ?").pluck().get(sleutel) as number | undefined;
      return { id: al ?? db.transaction(() => nieuw("mens", ik, wie, { sleutel }).id)() };
    }
    if (!wie.length) throw fout(400, "Kies met wie je wilt praten");
    const id = db.transaction(() => { const g = nieuw("mensen", ik, wie, { naam: b.naam?.trim() }); gebeurde(g, ik, "begin", ""); return g.id; })();
    void vertel([ik, ...wie], { id, nr: 1 }); return { id };
  });

  app.get<Id & { Querystring: { voor?: number; na?: number; rond?: number; aantal?: number } }>("/api/chat/:id", { schema: { ...nummer.schema, querystring: object({ voor: integer(1), na: integer(0), rond: integer(1), aantal: integer(1, 100) }) } }, async (req) => {
    const x = hier(req), b = blad(x.g, x.ik, { ...req.query, aantal: req.query.aantal ?? 40 }), er = new Set(x.leden.map((l) => l.user_id));
    // Ook de namen van wie er niet meer in zit, maar er nog wel iets schreef.
    const namen = [...new Set(b.berichten.flatMap((r) => [r.van, ...("wie" in r && r.wie ? r.wie : []), ...("antwoord" in r && r.antwoord?.van ? [r.antwoord.van] : [])]))].filter((id) => !er.has(id)).map(mens);
    return { gesprek: toonGesprek(x, true), ...b, namen, gelezen: Math.max(x.ik.gelezen, x.ik.vanaf), bewaren: chatDagen(), gast: !!gast(x.ik.user_id) };
  });
  app.patch<Id & { Body: { naam?: string; stil?: boolean } }>("/api/chat/:id", { schema: { ...nummer.schema, body: object({ naam: string(80), stil: { type: "boolean" } }) } }, async (req) => {
    const x = hier(req), naam = req.body.naam?.trim();
    if (naam !== undefined && x.g.soort !== "mensen") throw fout(400, "Dit gesprek heeft geen eigen naam");
    db.transaction(() => {
      if (naam !== undefined && naam !== x.g.naam) { db.prepare("UPDATE chat_gesprekken SET naam = ? WHERE id = ?").run(naam, x.g.id); gebeurde(x.g, x.ik.user_id, "naam", naam); }
      if (req.body.stil !== undefined) db.prepare("UPDATE chat_leden SET stil = ? WHERE gesprek_id = ? AND user_id = ?").run(Number(req.body.stil), x.g.id, x.ik.user_id);
    })();
    if (naam !== undefined) void vertel(x.leden.map((l) => l.user_id), { id: x.g.id, nr: x.g.nr }); return { ok: true };
  });
  /** Voor jezelf leegmaken: bij de anderen blijft alles staan. */
  app.post<Id>("/api/chat/:id/leeg", nummer, async (req) => {
    const x = hier(req); db.prepare("UPDATE chat_leden SET vanaf = ?, gelezen = ? WHERE gesprek_id = ? AND user_id = ?").run(x.g.nr, x.g.nr, x.g.id, x.ik.user_id); return { ok: true };
  });
  app.post<Id & { Body: { mensen: number[] } }>("/api/chat/:id/leden", { schema: { ...nummer.schema, body: object({ mensen: mensenLijst }, ["mensen"]) } }, async (req) => {
    const x = hier(req), er = new Set(x.leden.map((l) => l.user_id)); if (x.g.soort !== "mensen" || gast(x.ik.user_id)) throw fout(400, "Hier kun je niemand bij zetten");
    const wie = kies(x.ik.user_id, req.body.mensen).filter((id) => !er.has(id)); if (er.size + wie.length > 200) throw fout(400, "Er kunnen hooguit 200 mensen in een gesprek");
    if (wie.length) db.transaction(() => {
      // Wie erbij komt ziet wat er vanaf nu geschreven wordt, niet wat jullie eerder zeiden.
      for (const id of wie) db.prepare("INSERT INTO chat_leden (gesprek_id, user_id, vanaf, gelezen, sinds) VALUES (?,?,?,?,?)").run(x.g.id, id, x.g.nr, x.g.nr, Date.now());
      gebeurde(x.g, x.ik.user_id, "erbij", wie);
    })();
    void vertel([...er, ...wie], { id: x.g.id, nr: x.g.nr }); return { ok: true };
  });
  /** Zelf weggaan, of iemand eruit halen als jij het gesprek begon. */
  app.delete<{ Params: { id: number; wie: number } }>("/api/chat/:id/leden/:wie", { schema: { params: object({ id: integer(1), wie: integer(1) }) } }, async (req) => {
    const x = hier(req), wie = req.params.wie, zelf = wie === x.ik.user_id; if (x.g.soort !== "mensen" || !x.leden.some((l) => l.user_id === wie)) throw fout(400, "Dat kan bij dit gesprek niet");
    if (!zelf && x.g.user_id !== x.ik.user_id) throw fout(403, "Alleen wie het gesprek begon kan iemand eruit halen");
    db.transaction(() => {
      gebeurde(x.g, x.ik.user_id, zelf ? "verliet" : "eruit", [wie]);
      db.prepare("DELETE FROM chat_leden WHERE gesprek_id = ? AND user_id = ?").run(x.g.id, wie);
      const over = x.leden.filter((l) => l.user_id !== wie); if (!over.length) db.prepare("DELETE FROM chat_gesprekken WHERE id = ?").run(x.g.id);
      else if (x.g.user_id === wie) db.prepare("UPDATE chat_gesprekken SET user_id = ? WHERE id = ?").run((over.find((l) => !gast(l.user_id)) ?? over[0]).user_id, x.g.id);
    })();
    void vertel(x.leden.map((l) => l.user_id), { id: x.g.id, nr: x.g.nr }); return { ok: true };
  });

  app.post<Id & { Body: { tekst: string; sleutel: string; antwoord?: number; bijlagen?: Keuze[] } }>("/api/chat/:id/berichten", {
    schema: { ...nummer.schema, body: object({ tekst: string(LANGST), sleutel: { type: "string", pattern: "^[A-Za-z0-9-]{8,64}$" }, antwoord: integer(1), bijlagen: keuzes }, ["tekst", "sleutel"]) },
  }, async (req) => { const x = hier(req); checkRateLimit(`chat:${x.ik.user_id}`, 120, 60_000); return schrijf(x.g, x.ik, x.leden, req.body); });
  app.patch<IdNr & { Body: { tekst: string } }>("/api/chat/:id/berichten/:nr", { schema: { params: bijNr, body: object({ tekst: string(LANGST) }, ["tekst"]) } }, async (req) => { const x = hier(req); return wijzig(x.g, x.ik, x.leden, req.params.nr, req.body.tekst); });
  app.delete<IdNr>("/api/chat/:id/berichten/:nr", { schema: { params: bijNr } }, async (req) => { const x = hier(req); haalWeg(x.g, x.ik, x.leden, req.params.nr); return { ok: true }; });
  app.post<Id & { Body: { nr: number } }>("/api/chat/:id/gelezen", { schema: { ...nummer.schema, body: object({ nr: integer(0) }, ["nr"]) } }, async (req) => {
    const x = hier(req), nr = Math.min(req.body.nr, x.g.nr);
    if (nr > x.ik.gelezen) db.prepare("UPDATE chat_leden SET gelezen = ? WHERE gesprek_id = ? AND user_id = ? AND gelezen < ?").run(nr, x.g.id, x.ik.user_id, nr);
    return { nieuw: nieuwVoor(x.ik.user_id) };
  });
  /** Even laten zien dat je typt. Er wordt niets van bewaard. */
  app.post<Id>("/api/chat/:id/typt", nummer, async (req) => {
    const x = hier(req); checkRateLimit(`chat-typt:${x.ik.user_id}`, 60, 60_000);
    void vertel(x.leden.map((l) => l.user_id).filter((id) => id !== x.ik.user_id), { id: x.g.id, typt: mens(x.ik.user_id) }); return { ok: true };
  });

  app.get<Id & { Params: { hoe: Hoe }; Querystring: { download?: string } }>("/api/chat/bijlage/:id/:hoe", { schema: { params: object({ id: integer(1), hoe: { enum: HOE } }), querystring: object({ download: string(5) }) } }, async (req, reply) => {
    const b = bijlage(req.params.id), x = b && !b.weg ? mijn(b.gesprek, persoon(req)) : null; if (!b || !x || b.nr <= x.ik.vanaf) throw fout(404, "Dit bericht is er niet meer");
    return stuur(req, reply, b, b.van, req.params.hoe, !!req.query.download);
  });
  /** Wat je vanaf je toestel stuurt, bewaart de app eerst in deze map bij je Bestanden. */
  app.post("/api/chat/map", async (req) => {
    const ik = persoon(req); if (gast(ik)) throw fout(403, "Als gast kun je hier geen bestanden toevoegen");
    const er = childByName(ik, null, "Chat"); return { map: (er?.is_folder ? er : createFolder(ik, null, "Chat")).id };
  });
}
