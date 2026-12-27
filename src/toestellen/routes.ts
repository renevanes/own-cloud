/** De schermen van Toestellen (web/features/toestellen.js), en wat een afgesloten toestel zelf nog vraagt. Het hoe en waarom staat in index.ts. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { passwordHashOf, persoon, requireAuth, sessieVan, tokenFrom } from "../auth.js";
import { geldt } from "../beleid/index.js";
import { db } from "../db.js";
import { regelsVan } from "../gezin/stil.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { seintje } from "../push.js";
import { inPostvak, noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser, OWNER_ID } from "../users.js";
import { beheerdersVan, beheert, dicht, gewist, mensenVoor, programmasVan, sluit, stand, toestellenVan, voorAnder } from "./index.js";

registreerSoort({ id: "veilig.toestel", onderdeel: "cloud", naam: "Een ander sloot je toestel af", uitleg: "De eigenaar van de cloud of een ouder sloot een van je toestellen af. Het staat ook in je postvak.", standaard: { telefoon: false, computer: false },
  doen: ["Klopt het? Dan hoef je niets te doen.", "Klopt het niet? Vraag het aan wie het deed. Opnieuw inloggen kan met je wachtwoord."], knop: "Naar Toestellen" });

/** Wat iemand leest als een ander zijn toestel afsloot. */
function vertel(wie: number, door: number, namen: string[]) {
  const naam = getUser(door)?.name ?? "", wat = namen.join(", "), titel = `${naam} sloot een toestel van je af`;
  const tekst = `Afgesloten: ${wat}. Je bent daar uitgelogd. De app wist er wat hij bewaarde; in je cloud staat alles er nog.`;
  void (async () => {
    await inPostvak(wie, titel, `${tekst}\n\nWil je dat toestel weer gebruiken? Log er dan opnieuw in met je wachtwoord.`);
    meld(wie, "veilig.toestel", { titel, tekst, link: "instellingen/toestellen" });
  })().catch((e) => console.error("toestel afgesloten:", (e as Error).message));
}

export function toestelRoutes(app: FastifyInstance) {
  // ── Het toestel zelf, zonder dat het nog is ingelogd ──
  const sessie = (req: FastifyRequest) => sessieVan(tokenFrom(req));
  /** Ben ik afgesloten? De app vraagt dit voordat hij zelf opnieuw inlogt, en als hij niet meer is ingelogd. */
  app.get("/api/toestel/stand", async (req) => stand(req, sessie(req)));
  app.post("/api/toestel/gewist", async (req, reply) => {
    if (!gewist(req, sessie(req))) return { ok: false };
    for (const naam of ["session", "toestel"]) reply.clearCookie(naam, { path: "/" });
    return { ok: true };
  });

  app.register(async (s) => {
    s.addHook("preHandler", requireAuth);
    const alles = (wie: number, req?: FastifyRequest) => ({ toestellen: req ? toestellenVan(wie, req.sessionId) : voorAnder(toestellenVan(wie)), programmas: programmasVan(wie) });

    s.get("/api/toestellen", async (req) => {
      const ik = persoon(req), keuze = geldt("toestellen-beheer", ik);
      return {
        ...alles(ik, req), blocked: dicht(), wachtwoord: !!passwordHashOf(ik), beheerders: beheerdersVan(ik), mensen: mensenVoor(ik),
        /** Alleen wie er zelf over gaat, krijgt de keuze. Bij een kind gaan de ouders erover. */
        keuze: ik === OWNER_ID || regelsVan(ik) ? null : { aan: keuze.waarde === true, vast: keuze.stand === "verplicht" },
      };
    });
    const ander = (req: FastifyRequest, reply: FastifyReply, wie: number) => {
      if (beheert(persoon(req), wie)) return true;
      reply.code(getUser(wie) && persoon(req) === OWNER_ID ? 403 : 404).send({ error: getUser(wie) && persoon(req) === OWNER_ID ? "Diegene beheert de eigen toestellen zelf." : "Niet gevonden" });
      return false;
    };
    s.get<{ Params: { persoon: number } }>("/api/toestellen/:persoon", { schema: { params: object({ persoon: { type: "integer" } }, ["persoon"]) } }, async (req, reply) => {
      const wie = req.params.persoon; if (!ander(req, reply, wie)) return reply;
      const u = getUser(wie)!;
      return { id: wie, naam: u.name, wachtwoord: !!passwordHashOf(wie), ...alles(wie, wie === persoon(req) ? req : undefined) };
    });
    s.patch<{ Params: { id: string }; Body: { naam: string } }>("/api/toestellen/:id", { schema: { body: object({ naam: string(60) }, ["naam"]) } }, async (req, reply) => {
      const why = dicht(); if (why) return reply.code(409).send({ error: why });
      const r = db.prepare("UPDATE toestellen SET naam = ? WHERE id = ? AND user_id = ? AND dicht_op IS NULL").run(req.body.naam.trim(), req.params.id, persoon(req));
      return r.changes ? { ok: true } : reply.code(404).send({ error: "Niet gevonden" });
    });
    /**
     * Eén toestel (`id`), één programma met een app-wachtwoord (`programma`), of zonder allebei alles; van jezelf altijd behalve waar je nu op werkt.
     * `kwijt`: ook wat elders nog binnen laat, dus passkeys, telefoons die inloggen goedkeuren en app-wachtwoorden. Wie geen wachtwoord heeft houdt
     * zijn passkeys en telefoons: anders kan diegene zelf niet meer naar binnen.
     */
    s.post<{ Body: { persoon?: number; id?: string; programma?: string; kwijt?: boolean } }>("/api/toestellen/dicht", {
      schema: { body: object({ persoon: { type: "integer" }, id: string(64), programma: string(64), kwijt: { type: "boolean" } }) },
    }, async (req, reply) => {
      const ik = persoon(req), wie = req.body.persoon ?? ik, { id, programma } = req.body, why = dicht();
      checkRateLimit(`security:${ik}`);
      if (why) return reply.code(409).send({ error: why });
      if (!ander(req, reply, wie)) return reply;
      const open = toestellenVan(wie, wie === ik ? req.sessionId : undefined).filter((t) => !t.dicht);
      if (id && open.find((t) => t.id === id)?.dit) return reply.code(400).send({ error: "Dit is het toestel waar je nu op werkt. Kies daar Uitloggen." });
      const doel = programma ? [] : open.filter((t) => (id ? t.id === id : !t.dit)), apps = programmasVan(wie).filter((p) => p.id === programma || (!programma && (!id || req.body.kwijt)));
      if (id ? !doel.length : !doel.length && !apps.length) return reply.code(404).send({ error: "Dit is al afgesloten of uitgelogd." });
      const weg = [...doel, ...apps].map((t) => t.naam);
      db.transaction(() => {
        if (!programma) sluit(wie, ik, id ? [id] : undefined, wie === ik ? req.sessionId : undefined);
        for (const p of apps) db.prepare("DELETE FROM app_credentials WHERE id = ? AND user_id = ?").run(p.id, wie);
        if (req.body.kwijt && passwordHashOf(wie)) for (const tabel of ["passkeys", "telefoon_sleutels"]) db.prepare(`DELETE FROM ${tabel} WHERE user_id = ?`).run(wie);
      })();
      noteer(wie, "toestel-dicht", { ip: wie === ik ? req.ip : "", detail: [weg.join(", ").slice(0, 120), wie === ik ? "" : `Door ${getUser(ik)?.name ?? ""}`].filter(Boolean).join(" · ") });
      if (wie !== ik) vertel(wie, ik, weg);
      // De telefoon kijkt meteen, en merkt dan dat hij dicht is. Er komt geen melding van in beeld.
      seintje(wie, "melding", "telefoon");
      return { ok: true, weg: weg.length };
    });
  });
}
