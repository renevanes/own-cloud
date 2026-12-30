/**
 * De routes voor kastjes thuis (leden.ts): voor de eigenaar in de app, en voor het kastje zelf met zijn eigen geheim.
 *
 * Het kastje vraagt altijd zelf; je cloud belt het nooit. Wat het terugkrijgt is een rol uit een vaste lijst met een paar getallen erbij, nooit een opdracht
 * of een programma. Bij de bestanden mag het pas als het de rol "kopie" heeft, en dan alleen bij wat ook een NAS krijgt: alles op slot.
 */
import { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { passwordHashOf, requireOwner, uid, verifyPassword } from "../auth.js";
import { kopieThuisDagen } from "../bewaren.js";
import { FEATURES } from "../cluster/updates.js";
import { clusterService } from "../cluster/routes.js";
import { visitorKey } from "../net.js";
import { secondFactor } from "../security/account.js";
import { strafpunt } from "../security/blokkade.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { OWNER_ID } from "../users.js";
import { slotVan } from "../zekerheid/telefoonkopie.js";
import { bestandUit, bestandenIn, etag } from "../zekerheid/thuiskopie.js";
import { controlecode, geefRol, GEHEIM, hernoem, hoorde, kastje, kastjes, maakCode, meldAan, trekIn, vanWie, VINGER, vraagNu, type Kastje } from "./leden.js";
import { kastjeCheck } from "./gezond.js";
import { isRol, MET_SCHIJF, ROLLEN, ruimteVoor } from "./rollen.js";
import { leesStand } from "./stand.js";

FEATURES.push("kastjes-v1");
/** Zo vaak vraagt een kastje of er iets is, in seconden. Wacht het nog op een rol, dan kijkt er vaak iemand mee. */
const WACHT = 15, GEWOON = 60;
const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

/** Een kastje met een geldig geheim is geen onbekende bezoeker: iemand anders in huis met een oud wachtwoord mag de kopie niet stilzetten. */
export const kentKastje = (req: FastifyRequest) => req.url.startsWith("/api/thuiskastje/") && !!vanWie(req.headers.authorization);

const cloud = () => { const svc = clusterService(); if (!svc?.db) throw fout(400, "Deze cloud heeft nog geen back-up buiten de server. Regel dat eerst."); return svc; };
/** Zonder wat alleen je cloud hoeft te weten. */
const tonen = (k: Kastje) => ({ id: k.id, naam: k.naam, vinger: k.vinger, code: controlecode(k.vinger), check: kastjeCheck(k), gemaakt: k.gemaakt, gezien: k.gezien, rol: k.rol, rolOp: k.rolOp, nu: !!k.nu, schijf: k.schijf && { id: k.schijf.id, naam: k.schijf.naam, bytes: k.schijf.bytes }, stand: k.stand });

export function kastjesRoutes(app: FastifyInstance) {
  const eigenaar = { preHandler: requireOwner };
  const zoek = (id: string) => { const k = kastje(id); if (!k) throw fout(404, "Dit kastje hoort niet meer bij je cloud"); return k; };

  app.get("/api/kastjes", eigenaar, async () => ({ kan: !!clusterService()?.db, dagen: kopieThuisDagen(), rollen: ROLLEN, kastjes: kastjes().map(tonen) }));

  /** Hoeveel ruimte een kopie nu vraagt. Apart, want daarvoor lezen we de lijst van de opslag. */
  app.get("/api/kastjes/ruimte", eigenaar, async () => { const bytes = (await bestandenIn(cloud())).reduce((n, i) => n + i.size, 0); return { bytes, ruim: ruimteVoor(bytes) }; });

  /** De eigenaar zei "dit kastje is van mij". De app brengt de code naar het kastje, over de verbinding met precies dit certificaat. */
  app.post<{ Body: { vinger: string } }>("/api/kastjes/code", { ...eigenaar, schema: { body: object({ vinger: string(64) }, ["vinger"]) } }, async (req) => {
    checkRateLimit(`kastje-code:${uid(req)}`, 30);
    if (!VINGER.test(req.body.vinger)) throw fout(400, "Dit kastje is niet te herkennen. Zoek het opnieuw.");
    return maakCode(req.body.vinger);
  });

  app.patch<{ Params: { id: string }; Body: { naam: string } }>("/api/kastjes/:id", { ...eigenaar, schema: { body: object({ naam: string(60) }, ["naam"]) } }, async (req) => {
    const k = zoek(req.params.id), naam = req.body.naam.replace(/\s+/g, " ").trim();
    if (!naam) throw fout(400, "Geef het kastje een naam");
    hernoem(k.id, naam); return tonen(zoek(k.id));
  });

  app.post<{ Params: { id: string } }>("/api/kastjes/:id/nu", eigenaar, async (req) => {
    const k = zoek(req.params.id); if (!k.rol) throw fout(409, "Kies eerst wat dit kastje gaat doen");
    vraagNu(k.id); return { ok: true };
  });

  /** Met je wachtwoord: vanaf hier haalt het kastje de kopie van iedereen in je cloud op, en een schijf wissen is niet terug te draaien. */
  app.post<{ Params: { id: string }; Body: { rol: string; schijf?: string; bytes?: number; wissen?: boolean; password: string; code?: string } }>("/api/security/kastjes/:id/rol", {
    ...eigenaar, schema: { body: object({ rol: string(20), schijf: string(80), bytes: integer(), wissen: { type: "boolean" }, password: string(1024), code: string(100) }, ["rol", "password"]) },
  }, async (req) => {
    checkRateLimit(`security:${uid(req)}`);
    const k = zoek(req.params.id), { rol } = req.body, hash = passwordHashOf(uid(req));
    if (!hash || !verifyPassword(req.body.password, hash) || !secondFactor(uid(req), req.body.code ?? "")) throw fout(400, "Controleer je wachtwoord en tweede inlogcode");
    if (!isRol(rol) || !k.stand.kan.includes(rol)) throw fout(400, "Dat kan dit kastje niet");
    if (rol === "kopie") cloud();
    let schijf = null;
    if (MET_SCHIJF.includes(rol)) {
      const d = k.stand.schijven.find((x) => x.id === req.body.schijf);
      if (!d) throw fout(409, "Deze schijf zit niet meer in het kastje. Kies opnieuw.");
      if (d.zelf) throw fout(400, "Op deze schijf draait het kastje zelf. Kies een andere.");
      if (d.bytes !== req.body.bytes) throw fout(409, "Er zit nu een andere schijf in het kastje. Kies opnieuw.");
      // Staat er al een kopie op, dan wissen we nooit: het kastje gaat ernaast verder.
      if (!d.van && req.body.wissen !== true) throw fout(400, "Zeg eerst dat deze schijf gewist mag worden");
      schijf = { id: d.id, naam: d.naam, bytes: d.bytes, wissen: !d.van };
    }
    geefRol(k.id, rol, schijf);
    clusterService()?.event("node", schijf?.wissen ? `${k.naam} gaat een kopie van je cloud bewaren. De schijf ${schijf.naam} wordt eerst gewist` : `${k.naam} gaat een kopie van je cloud bewaren`);
    noteer(uid(req), "kastje-rol", { ip: req.ip, ua: req.headers["user-agent"], detail: schijf ? `${k.naam}, ${schijf.naam}` : k.naam });
    return tonen(zoek(k.id));
  });

  app.delete<{ Params: { id: string } }>("/api/kastjes/:id", eigenaar, async (req) => {
    const k = zoek(req.params.id); trekIn(k.id);
    clusterService()?.event("node", `${k.naam} hoort niet meer bij je cloud`);
    noteer(uid(req), "kastje-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: k.naam });
    return { ok: true };
  });
}

/** Voor het kastje zelf. Zonder inloggen, dus elk antwoord hangt aan de code of aan het geheim. */
export function thuiskastjeRoutes(app: FastifyInstance) {
  app.addHook("onSend", async (_req, reply, payload) => { reply.header("Cache-Control", "no-store"); return payload; });
  const stand = { type: "object" }; // wat erin staat kijkt leesStand na: een kastje met een nieuwere versie mag meer vertellen

  app.post<{ Body: { code: string; geheim: string; vinger: string; stand: unknown } }>("/api/thuiskastje/aanmelden", {
    bodyLimit: 32 * 1024, schema: { body: object({ code: string(64), geheim: string(64), vinger: string(64), stand }, ["code", "geheim", "vinger", "stand"]) },
  }, async (req, reply) => {
    checkRateLimit(`kastje-aanmelden:${visitorKey(req.ip)}`, 30);
    const { code, geheim, vinger } = req.body, r = GEHEIM.test(code) && GEHEIM.test(geheim) && VINGER.test(vinger) ? meldAan({ code, geheim, vinger, stand: leesStand(req.body.stand) }) : null;
    if (!r) { strafpunt(req.ip, 1, code); return reply.code(403).send({ error: "Deze code is verlopen of al gebruikt" }); }
    if (r.nieuw) { const k = kastje(r.id)!; clusterService()?.event("node", `${k.naam} heeft zich aangemeld`); noteer(OWNER_ID, "kastje-bij", { ip: req.ip, ua: "Kastje thuis", detail: k.naam }); }
    return { id: r.id, elke: WACHT };
  });

  /** 410 zegt het kastje dat het weg is. Alleen dan vergeet het zijn geheim; bij elke andere fout probeert het gewoon weer. */
  const wie = (req: FastifyRequest, reply: FastifyReply): Kastje | null => {
    const k = vanWie(req.headers.authorization);
    if (k === "weg") { void reply.code(410).send({ weg: true }); return null; }
    if (!k) { strafpunt(req.ip, 1, req.headers.authorization ?? ""); checkRateLimit(`thuiskastje:${visitorKey(req.ip)}`, 60); void reply.code(401).send({ error: "Onbekend kastje" }); return null; }
    return k;
  };

  app.post<{ Body: unknown }>("/api/thuiskastje/stand", { bodyLimit: 32 * 1024, schema: { body: stand } }, async (req, reply) => {
    const k = wie(req, reply); if (!k) return reply;
    hoorde(k, leesStand(req.body));
    const n = kastje(k.id)!;
    return { naam: n.naam, rol: n.rol, schijf: n.schijf && { id: n.schijf.id, bytes: n.schijf.bytes, wissen: n.schijf.wissen, keuze: n.schijf.keuze }, dagen: kopieThuisDagen(), nu: n.nu, elke: n.rol ? GEWOON : WACHT };
  });

  const mag = (req: FastifyRequest, reply: FastifyReply) => { const k = wie(req, reply); if (k && k.rol !== "kopie") { void reply.code(403).send({ error: "Dit kastje bewaart geen kopie" }); return null; } return k; };
  /** De lijst: per regel de grootte, een kenmerk van de inhoud en de naam. De laatste regel zegt hoeveel het er zijn, zodat een halve lijst nooit voor een hele doorgaat. */
  app.get("/api/thuiskastje/lijst", async (req, reply) => {
    if (!mag(req, reply)) return reply;
    const svc = cloud(), alles = (await bestandenIn(svc)).filter((i) => !/[\p{Cc}]/u.test(i.sleutel!));
    function* regels() {
      let deel: string[] = [];
      for (const i of alles) { deel.push(`${i.size} ${etag(i).slice(1, -1)} ${i.sleutel}\n`); if (deel.length === 500) { yield deel.join(""); deel = []; } }
      yield `${deel.join("")}einde ${alles.length}\n`;
    }
    return reply.type("text/plain; charset=utf-8").header("x-kopie-slot", slotVan(svc.keys)).send(Readable.from(regels()));
  });
  app.get<{ Querystring: { naam: string } }>("/api/thuiskastje/bestand", { schema: { querystring: object({ naam: string(1000) }, ["naam"]) } }, async (req, reply) => {
    if (!mag(req, reply)) return reply;
    const r = await bestandUit(cloud(), req.query.naam);
    if (!r) return reply.code(404).send({ error: "Dit bestand staat niet meer in de back-up" });
    if (r === "later") return reply.code(503).header("Retry-After", "3600").send({ error: "Dit bestand is nu niet op te halen" });
    return reply.type("application/octet-stream").header("Content-Length", r.size).send(r.inhoud);
  });
}
