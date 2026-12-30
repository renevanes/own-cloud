/**
 * Mail klaarzetten om later te openen (Mijn cloud, Domein en mail): de controle vooraf, het beleid voor een veilige verbinding en de verslagen van
 * andere mailservers. Hier gaat mail nooit open; dat kan alleen bij Mailadres en verzenden, met je wachtwoord (security/account.ts).
 */
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { domain } from "../adres.js";
import { requireAuth, requireOwner } from "../auth.js";
import { verslagDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { config } from "../config.js";
import { gmailHooks } from "../gmail/sync.js";
import { gmailMode } from "../gmail/stand.js";
import { dkimPublic, generateDkim } from "../health.js";
import { mailSettings } from "../mail/instellingen.js";
import { mailOutOpen } from "../mail/slot.js";
import { opnieuw } from "../mailprogramma/kijk.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { beleidTekst, keuze, kiesSts, modus, PAD, STS_FEATURE, stsDomeinen, type Kies } from "./beleid.js";
import { dnsZelf, laatste, nakijken } from "./nakijken.js";
import { samenvatting } from "./verslagen.js";

FEATURES.push(STS_FEATURE);
const DAGEN = 30;
const fail = (message: string, statusCode = 409) => Object.assign(new Error(message), { statusCode });
const dicht = () => !domain() ? "Vul eerst je eigen mailadres in bij Mailadres en verzenden." : runtime.featuresBlocked() ?? (runtime.featureMissing(STS_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien." : null);
const eis = () => { const waarom = dicht(); if (waarom) throw fail(waarom); };
/** Na een wijziging: de webserver en de DNS (als de cloud die zelf beheert) gaan mee. */
const veranderd = () => { opnieuw(); gmailHooks.changed?.(); };

function beeld() {
  const u = laatste(), k = keuze();
  return {
    reden: dicht(), domein: domain(), open: mailOutOpen(), dienst: !!mailSettings().relay, zelf: dnsZelf(), naast: gmailMode() === "naast",
    beleid: k && { kies: k.kies, sinds: k.sinds, tot: k.tot ?? null, domeinen: stsDomeinen().map((domein) => ({ domein, modus: modus(domein) })) },
    uitslag: u, verslagen: { dagen: DAGEN, bewaren: verslagDagen(), ...samenvatting(DAGEN) },
  };
}

export async function mailKlaar(app: FastifyInstance) {
  // Dit leest elke andere mailserver, zonder inloggen, op elke server van je cloud. Alleen onder de naam die ervoor bedoeld is.
  app.get(PAD, async (req, reply) => {
    checkRateLimit(`mta-sts:${visitorKey(req.ip)}`, 100, 60_000);
    const naam = (req.hostname ?? "").replace(/:\d+$/, "").toLowerCase(), tekst = naam.startsWith("mta-sts.") ? beleidTekst(naam.slice(8)) : null;
    return tekst ? reply.type("text/plain; charset=utf-8").header("Cache-Control", "no-cache").send(tekst) : reply.code(404).send();
  });
  await app.register(async (s) => {
    s.addHook("preHandler", requireAuth); s.addHook("preHandler", requireOwner);
    s.get("/api/mailklaar", async () => beeld());
    s.post("/api/mailklaar/nakijken", async () => { eis(); checkRateLimit("mailklaar", 10); await nakijken(); return beeld(); });
    /** Maakt wat er aan onze kant mist. Opent niets en zet niets in een DNS die je zelf beheert. */
    s.post("/api/mailklaar/klaarzetten", async () => {
      eis(); checkRateLimit("mailklaar", 10);
      if (!dkimPublic() && !(config.dkimKeyFile && fs.existsSync(config.dkimKeyFile))) generateDkim();
      if (!keuze() && gmailMode() !== "naast") kiesSts("proef");
      veranderd(); await nakijken(); return beeld();
    });
    s.put<{ Body: { kies: Kies } }>("/api/mailklaar/beleid", { schema: { body: object({ kies: { type: "string", enum: ["proef", "streng", "weg"] } }, ["kies"]) } }, async (req) => {
      eis(); checkRateLimit("mailklaar", 10);
      const { kies } = req.body;
      if (kies === "streng") {
        const kan = (await nakijken()).streng.filter((x) => x.kan).map((x) => x.domein);
        if (!kan.length) throw fail(`Streng kan nog niet. ${laatste()?.streng[0]?.waarom ?? ""}`.trim());
        kiesSts("streng", kan);
      } else kiesSts(kies);
      veranderd(); await nakijken(); return beeld();
    });
  });
}
