/**
 * Vragenlijsten en peilingen: vragen opstellen, ze delen met mensen in de cloud of met een link, en de antwoorden bekijken.
 * (Een pdf-formulier invullen is iets anders: dat zit in de Kluis, onderdeel "formulieren".)
 *
 * - Alleen de maker ziet de antwoorden. Met `samen` ziet wie antwoordde ook de uitslag, zonder namen en zonder wat mensen schreven.
 * - Anoniem is echt anoniem: we bewaren niet van wie een antwoord is en niet wanneer het kwam, de maker ziet alleen hoeveel mensen er
 *   antwoordden, en de uitslag verschijnt pas vanaf ANONIEM_VANAF antwoorden.
 * - Zodra er een antwoord is, liggen de vragen vast. Wie iets anders wil vragen, maakt een kopie.
 * - De link volgt dezelfde regels als elke deellink (bestanden/linkslot.ts). Er gaat nooit mail uit.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { antwoordenWegOp } from "../bewaartermijn/buiten.js";
import { linkHooguit, linkStand, linksVan } from "../bestanden/linkslot.js";
import { db } from "../db.js";
import { onderdeelAan, registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { magDelen } from "../gezin/kinderen.js";
import { groepenVan } from "../groepen/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { taalVan } from "../taal/index.js";
import { mensen, naam } from "../team/mensen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { csv } from "../werk/basis.js";
import { perWoord, zoekbron } from "../zoeken.js";
import { aantal, antwoord, DEEL, dicht, fout, haal, ingevuld, isOpen, linkWerkt, rijen, teWeinig, uitslagVan, versie, vragenVan, type Lijst } from "./lijsten.js";
import { vragenPaginas } from "./paginas.js";
import { alsTekst, ANONIEM_VANAF, leesVragen, MAX_OPTIES, MAX_VRAGEN, SOORTEN, type Vraag } from "./vragen.js";
import { publicBase } from "../adres.js";

registreerOnderdeel({ id: DEEL, naam: "Vragenlijsten en peilingen", uitleg: "Stel een vraag aan je gezin, team of klanten, deel hem in de cloud of met een link, en zie meteen de uitslag.", voor: ["vereniging"], label: "proef", pakket: "documenten", icoon: "vraag", scherm: true,
  kan: ["Een snelle peiling of een hele vragenlijst", "Delen in je cloud of met een link", "De uitslag meteen zien"],
  gegevens: "Vragen en antwoorden staan in je eigen cloud, ook als je een link deelt.",
});
registreerSoort({ id: "delen.vragenlijst", onderdeel: "delen", deel: DEEL, naam: "Iemand stelt je een vraag", uitleg: "Een vragenlijst of peiling om in te vullen.", direct: true });
registreerSoort({ id: "delen.vragenantwoord", onderdeel: "delen", deel: DEEL, naam: "Antwoord op je vragenlijst", uitleg: "Hooguit één keer per uur voor elke vragenlijst.", direct: true });
registreerVertrek({ id: "vragenlijsten", naam: "Vragenlijsten en peilingen", tabellen: ["vragenlijsten"], wissen: (wie) => { for (const l of vanMij(wie)) wisBij(l.id); } });
registreerVertrek({ id: "vragenlijsten-eigen", naam: "Antwoorden op vragenlijsten", eigen: true, tabellen: ["vragenlijst_wie", "vragenlijst_antwoorden"] });

const MAX_LIJSTEN = 200, DAG = 864e5, LIJST = 50;
const vanMij = (ik: number) => db.prepare("SELECT * FROM vragenlijsten WHERE user_id = ? ORDER BY gemaakt DESC, id").all(ik) as Lijst[];
const wisBij = (id: string) => { for (const t of ["vragenlijst_antwoorden", "vragenlijst_wie"]) db.prepare(`DELETE FROM ${t} WHERE lijst_id = ?`).run(id); };
const wieVan = (id: string) => db.prepare("SELECT user_id, klaar FROM vragenlijst_wie WHERE lijst_id = ? ORDER BY user_id").all(id) as { user_id: number; klaar: number }[];
/** Aan wie je iets kunt vragen: iedereen die dit onderdeel ook heeft, en jijzelf. */
const vraagbaar = (ik: number) => mensen().filter((m) => m.id === ik || onderdeelAan(DEEL, m.id));

zoekbron({ soort: DEEL, titel: "Vragenlijsten", icoon: "vraag", zoek(me, woorden, hoeveel, vanaf) {
  if (!onderdeelAan(DEEL, me)) return { totaal: 0, items: [] };
  const w = perWoord("instr(plat(l.titel || ' ' || l.uitleg), ?)", woorden);
  const alle = db.prepare(`SELECT l.* FROM vragenlijsten l WHERE (l.user_id = ? OR (l.status <> 'concept' AND EXISTS (SELECT 1 FROM vragenlijst_wie w WHERE w.lijst_id = l.id AND w.user_id = ?))) AND ${w.sql} ORDER BY l.gemaakt DESC, l.id`).all(me, me, ...w.params) as Lijst[];
  return { totaal: alle.length, items: alle.slice(vanaf, vanaf + hoeveel).map((l) => ({ id: l.id, titel: l.titel, sub: l.user_id === me ? "" : naam(l.user_id), datum: l.gemaakt, naar: `#deel/${DEEL}/${l.user_id === me ? "" : "invullen/"}${l.id}` })) };
} });

const bool = { type: "boolean" }, tijd = { type: ["integer", "null"], minimum: 1, maximum: 7_258_118_400_000 };
const inhoud = { titel: string(200), uitleg: string(2000), anoniem: bool, samen: bool, tot: tijd,
  vragen: { ...list(object({ soort: { type: "string", enum: SOORTEN }, tekst: string(500), verplicht: bool, opties: list(string(200), MAX_OPTIES), tot: { type: "integer", enum: [5, 10] } }, ["soort", "tekst"]), MAX_VRAGEN), minItems: 1 } };
interface Inhoud { titel: string; uitleg?: string; vragen: Vraag[]; anoniem?: boolean; samen?: boolean; tot?: number | null }
type Req = FastifyRequest<{ Params: { id: string } }>;

export async function vragenlijstRoutes(app: FastifyInstance) {
  await app.register(async (s) => beheer(s));
  await app.register(async (s) => vragenPaginas(s));
}

function beheer(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : dicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });

  const WEG = "Deze vragenlijst bestaat niet meer";
  const mijn = (req: Req) => { const l = haal(req.params.id); if (!l || l.user_id !== uid(req)) throw fout(404, WEG); return l; };
  /** Wie hem kreeg. De maker hoort daar alleen bij als hij zichzelf ook aanvinkte. */
  const aanMij = (req: Req) => {
    const l = haal(req.params.id), w = l && wieVan(l.id).find((x) => x.user_id === uid(req));
    if (!l || !w || l.status === "concept") throw fout(404, WEG);
    return { l, klaar: !!w.klaar };
  };
  const kort = (l: Lijst) => ({ id: l.id, titel: l.titel, status: l.status === "open" && !isOpen(l) ? "dicht" : l.status, tot: l.tot, anoniem: !!l.anoniem, aantal: aantal(l), gevraagd: wieVan(l.id).length, link: linkWerkt(l) });
  const toon = (req: FastifyRequest, l: Lijst) => {
    const wie = wieVan(l.id), n = aantal(l);
    return { ...kort(l), wegOp: antwoordenWegOp(l.user_id, l.id), uitleg: l.uitleg, samen: !!l.samen, vragen: vragenVan(l), vast: n > 0,
      // Anoniem: alleen hoeveel er antwoordden, niet wie.
      wie: wie.map((w) => ({ id: w.user_id, naam: naam(w.user_id), ik: w.user_id === l.user_id, ...(l.anoniem ? {} : { klaar: !!w.klaar }) })), klaar: wie.filter((w) => w.klaar).length,
      url: linkWerkt(l) ? `${publicBase(req)}/d/vragen/${l.token}` : null, linkTot: linkWerkt(l) ? l.link_tot : null };
  };
  const nieuw = (ik: number, b: Inhoud) => {
    if (vanMij(ik).length >= MAX_LIJSTEN) throw fout(400, `Je hebt al ${MAX_LIJSTEN} vragenlijsten. Haal er eerst een weg.`);
    const id = crypto.randomUUID(), v = lees(b), nu = Date.now();
    db.prepare("INSERT INTO vragenlijsten (id,user_id,titel,uitleg,vragen,tot,anoniem,samen,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id, ik, v.titel, v.uitleg, v.vragen, v.tot, v.anoniem, v.samen, nu, nu);
    return haal(id)!;
  };
  const lees = (b: Inhoud) => {
    if (!b.titel.trim()) throw fout(400, "Geef je vragenlijst een naam");
    return { titel: b.titel.trim(), uitleg: (b.uitleg ?? "").trim(), vragen: JSON.stringify(leesVragen(b.vragen)), anoniem: Number(!!b.anoniem), samen: Number(!!b.samen), tot: b.tot ?? null };
  };

  app.get("/api/vragenlijsten", async (req) => {
    const ik = uid(req);
    const voorMij = db.prepare("SELECT l.*, w.klaar FROM vragenlijsten l JOIN vragenlijst_wie w ON w.lijst_id = l.id AND w.user_id = ? WHERE l.status <> 'concept' ORDER BY l.gemaakt DESC, l.id LIMIT 200").all(ik) as (Lijst & { klaar: number })[];
    return { mijn: vanMij(ik).map(kort), voorMij: voorMij.map((l) => ({ id: l.id, titel: l.titel, van: naam(l.user_id), ik: l.user_id === ik, open: isOpen(l), tot: l.tot, klaar: !!l.klaar })) };
  });
  app.post<{ Body: Inhoud }>("/api/vragenlijsten", { schema: { body: object(inhoud, ["titel", "vragen"]) } }, async (req) => toon(req, nieuw(uid(req), req.body)));
  app.get<{ Params: { id: string } }>("/api/vragenlijsten/:id", async (req) => toon(req, mijn(req)));
  app.put<{ Params: { id: string }; Body: Inhoud }>("/api/vragenlijsten/:id", { schema: { body: object(inhoud, ["titel", "vragen"]) } }, async (req) => {
    const l = mijn(req), v = lees(req.body);
    db.transaction(() => {
      if (aantal(l) && (v.vragen !== l.vragen || v.anoniem !== l.anoniem || v.samen !== l.samen)) throw fout(409, "Er zijn al antwoorden, dus de vragen liggen vast. Maak een kopie als je iets anders wilt vragen.");
      db.prepare("UPDATE vragenlijsten SET titel=?, uitleg=?, vragen=?, tot=?, anoniem=?, samen=?, gewijzigd=? WHERE id=?").run(v.titel, v.uitleg, v.vragen, v.tot, v.anoniem, v.samen, Date.now(), l.id);
    })();
    return toon(req, haal(l.id)!);
  });
  app.delete<{ Params: { id: string } }>("/api/vragenlijsten/:id", async (req) => {
    const l = mijn(req);
    db.transaction(() => { wisBij(l.id); db.prepare("DELETE FROM vragenlijsten WHERE id = ?").run(l.id); })();
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/vragenlijsten/:id/kopie", async (req) => {
    const l = mijn(req);
    return toon(req, nieuw(uid(req), { titel: l.titel, uitleg: l.uitleg, vragen: vragenVan(l), anoniem: !!l.anoniem, samen: !!l.samen }));
  });

  // ───────── Delen ─────────

  app.get<{ Params: { id: string } }>("/api/vragenlijsten/:id/delen", async (req) => {
    const l = mijn(req), ik = uid(req), er = vraagbaar(ik), mag = new Set(er.map((m) => m.id));
    return { ...toon(req, l), ...linkStand(ik), mensen: er.map((m) => ({ ...m, ik: m.id === ik })), groepen: groepenVan(ik).map((g) => ({ id: g.id, naam: g.naam, leden: mensen().filter((m) => mag.has(m.id) && groepenVan(m.id).some((x) => x.id === g.id)).map((m) => m.id) })) };
  });
  /** Zet de lijst open. Wie al antwoordde blijft erin staan; `dagen` = zo lang werkt de link, null = geen link. */
  app.put<{ Params: { id: string }; Body: { wie: number[]; dagen: number | null } }>("/api/vragenlijsten/:id/delen", {
    schema: { body: object({ wie: list(integer(1), 1000), dagen: { type: ["integer", "null"], minimum: 1, maximum: 90 } }, ["wie", "dagen"]) },
  }, async (req) => {
    const l = mijn(req), ik = uid(req), { dagen } = req.body, wie = [...new Set(req.body.wie)], stond = wieVan(l.id), mag = new Set(vraagbaar(ik).map((m) => m.id));
    if (wie.some((w) => !mag.has(w) && !stond.some((s) => s.user_id === w))) throw fout(400, "Kies mensen uit deze cloud die dit onderdeel ook gebruiken");
    if (!wie.length && dagen === null) throw fout(400, "Kies minstens één persoon, of maak een link");
    if (l.tot !== null && l.tot <= Date.now()) throw fout(400, "De einddatum is al geweest. Kies eerst een nieuwe.");
    if (dagen !== null) {
      if (!linksVan(ik)) throw fout(403, "Delen met een link staat uit.");
      const hooguit = linkHooguit(ik);
      if (dagen > hooguit) throw fout(400, hooguit === 1 ? "Een link mag hier hooguit 1 dag werken" : `Een link mag hier hooguit ${hooguit} dagen werken`);
      magDelen(ik, `vragen:${l.id}`, l.titel);
    }
    const erbij = wie.filter((w) => !stond.some((s) => s.user_id === w));
    db.transaction(() => {
      for (const s of stond) if (!s.klaar && !wie.includes(s.user_id)) db.prepare("DELETE FROM vragenlijst_wie WHERE lijst_id = ? AND user_id = ?").run(l.id, s.user_id);
      for (const w of erbij) db.prepare("INSERT INTO vragenlijst_wie (lijst_id, user_id) VALUES (?,?)").run(l.id, w);
      // Een link die je weghaalt komt nooit terug: een nieuwe krijgt een ander adres.
      const token = dagen === null ? null : l.token ?? crypto.randomBytes(16).toString("base64url");
      db.prepare("UPDATE vragenlijsten SET status='open', token=?, link_tot=?, gewijzigd=? WHERE id=?").run(token, dagen === null ? null : Date.now() + dagen * DAG, Date.now(), l.id);
    })();
    vraagAan(l, l.status === "open" ? erbij : wie.filter((w) => !stond.some((s) => s.user_id === w && s.klaar)), "vraag");
    return toon(req, haal(l.id)!);
  });
  app.delete<{ Params: { id: string } }>("/api/vragenlijsten/:id/link", async (req) => {
    db.prepare("UPDATE vragenlijsten SET token=NULL, link_tot=NULL WHERE id=?").run(mijn(req).id);
    return { ok: true };
  });
  function vraagAan(l: Lijst, wie: number[], waarom: string) {
    for (const w of wie) if (w !== l.user_id) meld(w, "delen.vragenlijst", { vertaald: true, titel: vertaalBericht(taalVoor(w), `${naam(l.user_id)} stelt je een vraag`), tekst: l.titel, link: `deel/${DEEL}/invullen/${l.id}`, sleutel: `vragenlijst:${l.id}:${waarom}` });
  }
  app.post<{ Params: { id: string }; Body: { open: boolean } }>("/api/vragenlijsten/:id/status", { schema: { body: object({ open: bool }, ["open"]) } }, async (req) => {
    const l = mijn(req);
    if (l.status === "concept") throw fout(400, "Deel de vragenlijst eerst");
    if (req.body.open && l.tot !== null && l.tot <= Date.now()) throw fout(400, "De einddatum is al geweest. Kies eerst een nieuwe.");
    db.prepare("UPDATE vragenlijsten SET status=?, gewijzigd=? WHERE id=?").run(req.body.open ? "open" : "dicht", Date.now(), l.id);
    return toon(req, haal(l.id)!);
  });
  /** Alleen wie nog niet antwoordde, en hooguit één keer per dag. */
  app.post<{ Params: { id: string } }>("/api/vragenlijsten/:id/herinner", async (req) => {
    const l = mijn(req), nu = Date.now();
    if (!isOpen(l)) throw fout(409, "Deze vragenlijst is gesloten");
    if (l.herinnerd && nu - l.herinnerd < DAG) throw fout(429, "Je hebt vandaag al een herinnering gestuurd");
    db.prepare("UPDATE vragenlijsten SET herinnerd=? WHERE id=?").run(nu, l.id);
    vraagAan(l, wieVan(l.id).filter((w) => !w.klaar).map((w) => w.user_id), String(nu));
    return { ok: true };
  });

  // ───────── Antwoorden bekijken ─────────

  app.get<{ Params: { id: string } }>("/api/vragenlijsten/:id/uitslag", async (req) => { const l = mijn(req); return { ...toon(req, l), vanaf: ANONIEM_VANAF, uitslag: uitslagVan(l, true) }; });
  app.get<{ Params: { id: string }; Querystring: { vanaf?: number } }>("/api/vragenlijsten/:id/antwoorden", { schema: { querystring: object({ vanaf: integer(0, 100_000) }) } }, async (req) => {
    const l = mijn(req), vragen = vragenVan(l), vanaf = req.query.vanaf ?? 0, alle = teWeinig(l) ? [] : rijen(l);
    return { totaal: alle.length, items: alle.slice(vanaf, vanaf + LIJST).map((r) => ({ id: r.id, naam: r.naam, gemaakt: r.gemaakt, buiten: !l.anoniem && r.user_id === null, antwoorden: ingevuld(r).antwoorden.map((a, i) => alsTekst(vragen[i], a)) })) };
  });
  /** Onzin of dubbel. Wie uit de cloud antwoordde, kan daarna opnieuw antwoorden. */
  app.delete<{ Params: { id: string; nr: string } }>("/api/vragenlijsten/:id/antwoorden/:nr", async (req) => {
    const l = mijn(req), weg = db.transaction(() => {
      const r = db.prepare("DELETE FROM vragenlijst_antwoorden WHERE id = ? AND lijst_id = ? RETURNING user_id").get(req.params.nr, l.id) as { user_id: number | null } | undefined;
      if (r?.user_id) db.prepare("UPDATE vragenlijst_wie SET klaar = 0 WHERE lijst_id = ? AND user_id = ?").run(l.id, r.user_id);
      return r;
    })();
    if (!weg) throw fout(404, "Dit antwoord is al weg");
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>("/api/vragenlijsten/:id/antwoorden.csv", async (req, reply) => {
    const l = mijn(req), vragen = vragenVan(l), zeg = (s: string) => vertaalBericht(taalVan(req), s, { los: true });
    if (teWeinig(l)) throw fout(409, `Een anonieme uitslag zie je vanaf ${ANONIEM_VANAF} antwoorden, zodat niemand te herkennen is.`);
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", 'attachment; filename="antwoorden.csv"').header("Cache-Control", "no-store")
      .send(csv([[...(l.anoniem ? [] : [zeg("Naam"), zeg("Wanneer (UTC)")]), ...vragen.map((v) => v.tekst)],
        ...rijen(l).map((r) => [...(l.anoniem ? [] : [r.naam, new Date(r.gemaakt ?? 0).toISOString().slice(0, 16).replace("T", " ")]), ...ingevuld(r).antwoorden.map((a, i) => alsTekst(vragen[i], a))])]));
  });

  // ───────── Zelf invullen ─────────

  app.get<{ Params: { id: string } }>("/api/vragenlijsten/:id/invullen", async (req) => {
    const { l, klaar } = aanMij(req), eigen = klaar && !l.anoniem ? db.prepare("SELECT antwoorden FROM vragenlijst_antwoorden WHERE lijst_id = ? AND user_id = ?").pluck().get(l.id, uid(req)) as string | undefined : undefined;
    return { id: l.id, titel: l.titel, uitleg: l.uitleg, van: naam(l.user_id), vragen: vragenVan(l), anoniem: !!l.anoniem, samen: !!l.samen, open: isOpen(l), tot: l.tot, versie: versie(l), klaar, mijn: eigen ? JSON.parse(eigen) : null, uitslag: klaar && l.samen ? uitslagVan(l, false) : null, aantal: klaar && l.samen ? aantal(l) : 0, vanaf: ANONIEM_VANAF };
  });
  // Geen schema op de antwoorden zelf: dat zou een leeg antwoord stil in 0 veranderen. leesAntwoorden controleert ze per vraag.
  app.post<{ Params: { id: string }; Body: { antwoorden: unknown[]; versie: string } }>("/api/vragenlijsten/:id/antwoord", {
    bodyLimit: 512 * 1024, schema: { body: object({ antwoorden: { type: "array", maxItems: MAX_VRAGEN }, versie: string(20) }, ["antwoorden", "versie"]) },
  }, async (req) => { antwoord(aanMij(req).l, uid(req), req.body.antwoorden, req.body.versie); return { ok: true }; });
}
