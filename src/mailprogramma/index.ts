/**
 * Mailprogramma's die zichzelf instellen. Outlook, Thunderbird en andere vragen bij het domein van een mailadres met welke servers ze
 * moeten praten; hier staat het antwoord. Inloggen gaat altijd met een app-wachtwoord (security/appCredentials.ts).
 *
 * Deze adressen werken zonder inloggen en op elke server, ook als die niet de hoofdcloud is.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { object } from "../apiContract.js";
import { publicBase } from "../adres.js";
import { config } from "../config.js";
import { setSetting } from "../db.js";
import { extraAdressen, onsDomein } from "../domeinen/index.js";
import { gmailHooks } from "../gmail/sync.js";
import { lees as huisstijl } from "../huisstijl/stand.js";
import { mailClientsAvailable } from "../mail/certificaat.js";
import { visitorKey } from "../net.js";
import { postvakkenVan } from "../postvakken/toegang.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser, OWNER_ID } from "../users.js";
import { leesOutlook, outlookFout, voorOutlook, voorThunderbird, type Servers } from "./antwoord.js";
import { opnieuw, vindt } from "./kijk.js";
import { mailDomeinen, mailnamen, PROGRAMMAS, wijstHier, ZOEKT_ZELF, zoektZelf } from "./namen.js";

const servers = (): Servers => { const h = huisstijl(); return { naam: (h.buiten && h.naam) || "Eigen Cloud", host: config.hostname, imap: 993, smtp: 465 }; };
const open = () => zoektZelf() && mailClientsAvailable();
/** Het domein uit het meegestuurde adres, of uit de naam waaronder gevraagd wordt (autoconfig.voorbeeld.nl). */
function welkDomein(req: FastifyRequest<{ Querystring: { emailaddress?: string } }>): string | undefined {
  const uitAdres = String(req.query.emailaddress ?? "").split("@")[1], host = (req.hostname ?? "").replace(/:\d+$/, "").replace(/^auto(?:config|discover)\./i, "");
  return [uitAdres, host].map((d) => (d ?? "").trim().toLowerCase()).find((d) => d && mailDomeinen().includes(d));
}

/** Alles van dit onderdeel in één keer; de vraag van Outlook is xml, en dat geldt alleen hierbinnen. */
export async function mailprogrammas(app: FastifyInstance) {
  await app.register(async (s) => openbaar(s));
  await app.register(async (s) => scherm(s));
}

function openbaar(app: FastifyInstance) {
  for (const type of ["text/xml", "application/xml"]) app.addContentTypeParser(type, { parseAs: "string", bodyLimit: 16 * 1024 }, (_r, body, done) => done(null, body));
  const rem = (req: FastifyRequest) => checkRateLimit(`mailprogramma:${visitorKey(req.ip)}`, 100, 60_000);
  for (const pad of ["/mail/config-v1.1.xml", "/.well-known/autoconfig/mail/config-v1.1.xml", "/.well-known/client-autoconfig.xml"]) {
    app.get<{ Querystring: { emailaddress?: string } }>(pad, async (req, reply) => {
      rem(req);
      const domein = open() && welkDomein(req);
      return domein ? reply.type("text/xml; charset=utf-8").send(voorThunderbird(domein, servers())) : reply.code(404).send();
    });
  }
  // Outlook en telefoons schrijven dit pad elk met andere hoofdletters.
  for (const map of ["autodiscover", "Autodiscover", "AutoDiscover"]) for (const bestand of ["autodiscover", "Autodiscover", "AutoDiscover"]) {
    app.route<{ Body: unknown }>({ method: ["GET", "POST"], url: `/${map}/${bestand}.xml`, bodyLimit: 16 * 1024, handler: async (req, reply) => {
      rem(req);
      if (!open()) return reply.code(404).send();
      const vraag = typeof req.body === "string" ? leesOutlook(req.body) : null;
      reply.type("text/xml; charset=utf-8");
      if (!vraag) return reply.send(outlookFout(600));
      return reply.send(vraag.mail && onsDomein(vraag.adres.split("@")[1]) ? voorOutlook(vraag.adres, servers()) : outlookFout(601));
    } });
  }
  /** De webserver vraagt dit voordat hij een certificaat haalt (cluster/cloudinit.ts): 200 = doen. */
  app.get<{ Querystring: { domain?: string } }>("/mailprogramma/mag", async (req, reply) => {
    const naam = String(req.query.domain ?? "").toLowerCase();
    return reply.code(mailnamen().includes(naam) && (await wijstHier(naam)).length ? 200 : 404).send();
  });
}

function scherm(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const stand = (domein: string) => ({ thunderbird: open() ? vindt("thunderbird", domein) : "nee", outlook: open() ? vindt("outlook", domein) : "nee" });
  const beeld = (req: FastifyRequest) => {
    const id = uid(req), eigenaar = id === OWNER_ID;
    const adressen = [...new Set([getUser(id)?.address ?? "", ...extraAdressen(id), ...postvakkenVan(id).filter((p) => p.kind === "adres").map((p) => getUser(p.id)?.address ?? "")])].filter(Boolean);
    return {
      beschikbaar: mailClientsAvailable(), aan: zoektZelf(), eigenaar, host: config.hostname, imap: 993, smtp: 465, cloud: publicBase(req),
      adressen: adressen.map((adres) => ({ adres, ...stand(adres.split("@")[1]) })),
      ...(eigenaar ? { domeinen: mailDomeinen().map((domein) => ({ domein, namen: Object.values(PROGRAMMAS).map((p) => `${p}.${domein}`), ...stand(domein) })) } : {}),
    };
  };
  app.get("/api/mailprogramma", async (req) => beeld(req));
  app.put<{ Body: { aan: boolean } }>("/api/mailprogramma", { preHandler: requireOwner, schema: { body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req) => {
    setSetting(ZOEKT_ZELF, req.body.aan ? "" : "1"); opnieuw(); gmailHooks.changed?.(); // ook de DNS, als de cloud die beheert
    return beeld(req);
  });
}
