/**
 * De pagina voor wie een geheim krijgt: /d/geheim/<link>#<sleutel>, zonder account. Wat achter het hekje staat stuurt een browser nooit mee; het script op de
 * pagina (web/geheim.js) maakt de inhoud daarmee open, op het toestel van de ontvanger.
 *
 * Alleen de pagina bekijken telt niet mee: een chatprogramma of virusscanner doet dat ook. Pas na een tik op Openen gaat er een keer af, en alleen als de
 * pagina kan bewijzen dat hij de hele link (en het wachtwoord) heeft. Wie alleen het stuk vóór het hekje kent, krijgt niets en kan ook niets opmaken.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { integer, object } from "../apiContract.js";
import { tokenFrom, tokenUser } from "../auth.js";
import { fail } from "../bestanden/basis.js";
import { linksOn } from "../bestanden/linksaan.js";
import { esc, html, linkPaginas, linksMag, zegIn } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { deelPad } from "../kluis/deel.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { visitorKey } from "../net.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { getUser } from "../users.js";
import { DEEL, dicht, isOp, magDeel, MAX_DELEN, OP, open, sha, WEG, type Geheim } from "./opslag.js";

// Rene wil voorlopig geen meldingen op de telefoon (27-12-2026): deze staat alleen in de lijst, tot je hem zelf aanzet.
registreerSoort({ id: "delen.geheim", onderdeel: "delen", deel: DEEL, naam: "Iemand opende je geheim", uitleg: "Als iemand een tekst of bestand opent dat jij met een tijdelijke link verstuurde.", standaard: { telefoon: false, computer: false }, direct: true });

const PAD = "/d/geheim", KAART = "^[A-Za-z0-9_-]{43}$", LATER = "Dit is niet gelukt. Probeer het over een minuut opnieuw.";
type Vraag = { Params: { token: string; n: number }; Body: { bewijs: string; kaart: string } };

/** `proef`: de afzender bekijkt zijn eigen link. Dat telt niet mee. */
function vind(req: FastifyRequest): { g: Geheim; proef: boolean } {
  checkRateLimit(`geheimlink:${visitorKey(req.ip)}`, 1500);
  const { token } = req.params as Vraag["Params"], g = linksOn() && /^[\w-]{22}$/.test(token) ? db.prepare("SELECT * FROM geheimlinks WHERE token_hash = ?").get(sha(token)) as Geheim | undefined : undefined;
  if (!g || !g.klaar || g.expires <= Date.now() || !linksMag(g.user_id) || getUser(g.user_id)?.status !== "active" || !onderdeelAan(DEEL, g.user_id)) throw fail(404, WEG);
  return { g, proef: tokenUser(tokenFrom(req)) === g.user_id };
}
const zelfde = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const moment = (reply: FastifyReply, ms: number) => new Date(ms).toLocaleString(streek(taalVan(reply.request)), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });

export async function geheimPaginas(app: FastifyInstance) {
  // De link hoort niet in het logboek van de server, ook niet zonder het stuk achter het hekje.
  const quiet = { logLevel: "silent" as const }, params = (meer = {}) => object({ token: { type: "string", maxLength: 100 }, ...meer }, ["token", ...Object.keys(meer)]);

  await app.register(async (s) => {
    linkPaginas(s);
    s.get(`${PAD}/:token`, { ...quiet, schema: { params: params() } }, async (req, reply) => {
      const { g, proef } = vind(req), z = zegIn(reply), van = g.toon ? getUser(g.user_id)?.name ?? "" : "";
      if (!g.kop || (isOp(g) && !proef)) return html(reply.code(410), z("Al geopend"), `<h1>${z("Al geopend")}</h1><p>${z(OP)}</p><p>${z("Was jij dat niet? Laat het dan weten aan degene die je de link stuurde. Misschien heeft iemand anders het gelezen.")}</p>`);
      const over = g.max === null ? "" : z(g.max - g.opened > 1 ? `Je kunt het nog ${g.max - g.opened} keer openen.` : "Je kunt het één keer openen.");
      return html(reply, z("Een geheim voor jou"), `<h1>${z("Een geheim voor jou")}</h1><p>${van ? `<b>${esc(van)}</b> ${z("stuurt je iets dat alleen voor jou bedoeld is.")}` : z("Iemand stuurt je iets dat alleen voor jou bedoeld is.")}</p>
        ${proef ? `<p class="melding">${z("Dit is je eigen link. Kijken telt voor jou niet mee.")}</p>` : ""}<noscript><p class="fout">${z("Zet JavaScript aan om dit te openen. Het wordt pas in je browser leesbaar gemaakt.")}</p></noscript>
        <form id="open" data-soort="${g.soort}" data-slot="${g.slot}" hidden>${g.slot ? `<label>${z("Wachtwoord")}<input type="password" name="wachtwoord" required autocomplete="off"></label>` : ""}<p class="fout" id="mis" role="alert" hidden></p><p class="knoppen"><button>${z("Openen")}</button></p></form>
        <div id="inhoud" aria-live="polite"></div><p class="klein" id="grens">${over} ${z(`De link werkt tot ${moment(reply, g.expires)}.`)}</p>`, "geheim", "/geheim.js");
    });
  });

  await app.register(async (s) => {
    s.setErrorHandler((err: FastifyError, req, reply) => {
      const code = err.statusCode ?? 500; if (code >= 500 && code !== 503) console.error(err);
      return reply.code(code).send({ error: vertaalBericht(taalVan(req), code >= 500 && code !== 503 ? LATER : err.validation ? WEG : err.message, { los: true }) });
    });
    s.addHook("onSend", async (_req, reply, payload) => { reply.header("Cache-Control", "private, no-store"); return payload; });

    s.post<Vraag>(`${PAD}/:token/open`, { ...quiet, bodyLimit: 1024, schema: { params: params(), body: object({ bewijs: { type: "string", pattern: KAART }, kaart: { type: "string", pattern: KAART } }, ["bewijs", "kaart"]) } }, async (req) => {
      const { g, proef } = vind(req), { bewijs, kaart } = req.body;
      if (dicht() || !runtime.isLeader()) throw fail(503, LATER);
      if (g.slot) { checkRateLimit(`deelslot:${visitorKey(req.ip)}`, 10); checkRateLimit(`deelslot:${g.id}`, 50, 3600_000); }
      if (!zelfde(sha(bewijs), g.bewijs)) { strafpunt(req.ip, 1, `geheim|${g.id}|${bewijs}`); throw fail(403, g.slot ? "Dat wachtwoord klopt niet." : "Deze link is niet compleet. Kopieer de hele link, ook het stuk achter het #."); }
      const uit = open(g.id, kaart, !proef);
      if (uit.nieuw) {
        const taal = taalVoor(g.user_id), nog = uit.g.max === null ? null : uit.g.max - uit.g.opened;
        meld(g.user_id, "delen.geheim", { vertaald: true, titel: vertaalBericht(taal, "Je geheim is geopend", { los: true }), tekst: `${g.naam}${nog === 0 ? ` · ${vertaalBericht(taal, "de link werkt nu niet meer", { los: true })}` : ""}`, link: `deel/${DEEL}`, sleutel: `geheim:${g.id}:${uit.g.opened}` });
      }
      // In een cloud met meer servers eerst zeker weten dat het geteld is: anders kan het na een storing nog een keer open.
      if (!proef && runtime.enabled && !(await runtime.waitDurable())) throw fail(503, LATER);
      return { kop: uit.g.kop, delen: uit.g.delen };
    });
    s.get<Vraag>(`${PAD}/:token/deel/:n`, { ...quiet, schema: { params: params({ n: integer(0, MAX_DELEN - 1) }) } }, async (req, reply) => {
      const { g } = vind(req), kaart = String(req.headers["x-kaart"] ?? "").slice(0, 100);
      if (!magDeel(g.id, kaart)) throw fail(410, OP);
      const pad = await deelPad(g.id, Number(req.params.n)); if (!pad) throw fail(503, LATER);
      return reply.type("application/octet-stream").send(await fs.promises.readFile(pad));
    });
  });
}
