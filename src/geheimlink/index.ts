/**
 * Geheim versturen: een wachtwoord, tekst of bestand met een link die na een tijd of na een paar keer openen vanzelf ophoudt. Wat er bewaard wordt staat in
 * opslag.ts, de pagina voor de ander in pagina.ts.
 *
 * De adressen staan onder /api/kluis, omdat de Kluis in de app op je telefoon alleen daarbij mag: zo kan een login ook daarvandaan worden verstuurd.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { publicBase } from "../adres.js";
import { integer, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { fail } from "../bestanden/basis.js";
import { linkStand } from "../bestanden/linkslot.js";
import { db } from "../db.js";
import { registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { magDelen } from "../gezin/kinderen.js";
import { MAX_PART, zetDeel } from "../kluis/deel.js";
import { linkRegel } from "../lekken/labellink.js";
import { reserveSpace } from "../work.js";
import { DEEL, dicht, haal, isOp, keuzesVan, MAX_DELEN, MAX_GEHEIMEN, sha, UUR, wis, zetKeuzes, type Geheim, type Keuzes } from "./opslag.js";
import { geheimPaginas } from "./pagina.js";

registreerOnderdeel({ id: DEEL, naam: "Geheim versturen", uitleg: "Stuur een wachtwoord, tekst of bestand met een link die vanzelf verdwijnt.", voor: ["alleen", "gezin", "vereniging", "zelfstandige", "bedrijf"], label: "proef", pakket: "documenten", icoon: "verzonden", scherm: true, nodig: "kluis",
  kan: ["Eén keer te openen, of vaker als jij dat wilt", "Met een einddatum en een wachtwoord", "Ook een login of notitie uit je Kluis"],
  gegevens: "Gaat op je eigen toestel op slot. De sleutel staat alleen in de link, dus ook je cloud kan het niet lezen.",
});

const PAD = "/api/kluis/geheimlinks", b64 = (min: number, max = min) => ({ type: "string", minLength: min, maxLength: max, pattern: "^[A-Za-z0-9_-]+$" }), bool = { type: "boolean" };
const uuid = { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" }, keer = { type: ["integer", "null"], minimum: 1, maximum: 100 }, MAX_UREN = 90 * 24;
interface Nieuw { id: string; token: string; soort: Geheim["soort"]; naam: string; kop: string; bewijs: string; slot: boolean; toon: boolean; delen: number; uren: number; keer: number | null }

export async function geheimlinkRoutes(app: FastifyInstance) {
  await app.register(async (s) => beheer(s));
  await app.register(async (s) => geheimPaginas(s));
}

function beheer(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : dicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const mijn = (req: FastifyRequest) => { const g = haal((req.params as { id: string }).id); if (!g || g.user_id !== uid(req)) throw fail(404, "Dit is al weg"); return g; };
  const params = object({ id: uuid }, ["id"]);

  app.get(PAD, async (req) => {
    const me = uid(req);
    // `vertrouwelijk`: wat er mag met een bestand dat dat label heeft. De cloud ziet niet welk bestand het is, dus het scherm houdt zich daaraan.
    return { ...linkStand(me), vertrouwelijk: linkRegel(me), keuzes: keuzesVan(me), items: (db.prepare("SELECT * FROM geheimlinks WHERE user_id = ? AND klaar = 1 AND expires > ? ORDER BY created DESC, id").all(me, Date.now()) as Geheim[])
      .map((g) => ({ id: g.id, soort: g.soort, naam: g.naam, slot: !!g.slot, keer: g.max, geopend: g.opened, laatst: g.last_opened, gemaakt: g.created, tot: g.expires, op: isOp(g) })) };
  });
  app.put<{ Body: Keuzes }>(`${PAD}/keuzes`, { schema: { body: object({ uren: { type: ["integer", "null"], minimum: 1, maximum: MAX_UREN }, keer, verberg: bool, toon: bool }, ["uren", "keer", "verberg", "toon"]) } }, async (req) => { zetKeuzes(uid(req), req.body); return { ok: true }; });

  /**
   * Alles is dan al versleuteld. De link zelf staat niet in het antwoord: die kent alleen het toestel dat hem maakte. Hetzelfde verzoek nog een keer sturen mag.
   */
  app.post<{ Body: Nieuw }>(PAD, {
    schema: { body: object({ id: uuid, token: b64(22), soort: { enum: ["tekst", "bestand"] }, naam: { ...string(200), minLength: 1 }, kop: b64(40, 200_000), bewijs: b64(43), slot: bool, toon: bool, delen: integer(0, MAX_DELEN), uren: integer(1, MAX_UREN), keer }, ["id", "token", "soort", "naam", "kop", "bewijs", "slot", "toon", "delen", "uren", "keer"]) },
  }, async (req) => {
    const me = uid(req), b = req.body, nu = Date.now(), stand = linkStand(me), al = haal(b.id);
    if (!stand.linksAan) throw fail(403, "Delen met een link staat uit.");
    if ((b.soort === "bestand") !== b.delen > 0) throw fail(400, "Dit bestand kwam niet goed over. Probeer het opnieuw.");
    if (al && (al.user_id !== me || al.token_hash !== sha(b.token))) throw fail(409, "Dit nummer is al in gebruik");
    if (!al) {
      if (b.uren > stand.hooguit * 24) throw fail(400, stand.hooguit === 1 ? "Een link mag hier hooguit 1 dag werken" : `Een link mag hier hooguit ${stand.hooguit} dagen werken`);
      if ((db.prepare("SELECT COUNT(*) FROM geheimlinks WHERE user_id = ? AND expires > ?").pluck().get(me, nu) as number) >= MAX_GEHEIMEN) throw fail(400, `Je hebt al ${MAX_GEHEIMEN} geheimen met een link. Trek er eerst een in.`);
      // Een ouder kan niet zien wat erin staat, en zegt dus één keer ja op het versturen zelf.
      magDelen(me, DEEL, "Geheim versturen");
      const release = reserveSpace(me, b.kop.length, { voor: "post" });
      try {
        db.prepare("INSERT INTO geheimlinks (id,user_id,token_hash,soort,naam,kop,bewijs,slot,toon,delen,klaar,max,created,expires) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .run(b.id, me, sha(b.token), b.soort, b.naam.replace(/\s+/g, " ").trim() || "?", b.kop, sha(b.bewijs), Number(b.slot), Number(b.toon), b.delen, b.delen ? 0 : 1, b.keer, nu, nu + b.uren * UUR);
      } finally { release(); }
    }
    return { id: b.id, adres: `${publicBase(req)}/d/geheim/`, tot: haal(b.id)!.expires };
  });
  app.put<{ Params: { id: string; n: number }; Body: Buffer }>(`${PAD}/:id/delen/:n`, { bodyLimit: MAX_PART, schema: { params: object({ id: uuid, n: integer(0, MAX_DELEN - 1) }, ["id", "n"]) } }, async (req) => {
    const g = mijn(req);
    zetDeel({ item: g.id, user: g.user_id, n: req.params.n, delen: g.delen, klaar: !!g.klaar }, req.body, (aantal) => { if (aantal === g.delen) db.prepare("UPDATE geheimlinks SET klaar = 1 WHERE id = ?").run(g.id); });
    return { ok: true };
  });
  app.delete(`${PAD}/:id`, { schema: { params } }, async (req) => { wis([mijn(req).id]); return { ok: true }; });
}
