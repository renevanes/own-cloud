/**
 * Wat de app over jezelf moet weten naast je naam en adres (komt mee met /api/me). Eén regel per onderdeel, zodat wie iets toevoegt
 * niet dezelfde regel wijzigt als een ander.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { teOpenen } from "./apps/index.js";
import { meetMee } from "./cijfers/index.js";
import { gebruik, onderdelenAan, schermenVan, uitbreidbaar } from "./gebruik/index.js";
import { heeftRegels } from "./beleid/index.js";
import { gast, groepenVan } from "./groepen/index.js";
import { magGroepMaken } from "./groepen/maken.js";
import { eigenaarGevraagd } from "./eigenaar/index.js";
import { opKastje } from "./kastje/host.js";
import { publicBase } from "./adres.js";
import { heeftKinderen } from "./gezin/stil.js";
import { overgezet } from "./bedrijfover/routes.js";
import { bewaarDagen, KORTST } from "./prullenbak.js";
import { noodhulp } from "./noodhulp/stand.js";
import { technisch } from "./techniek/stand.js";
import { vertrekGevraagd } from "./vertrek/index.js";
import { GEDRAGEN } from "./gedragen.js";
import { regels } from "./inlogregels.js";
import { samenAan } from "./compliance/akkoord.js";
import { OWNER_ID, getUser } from "./users.js";
import { persoon, requireAuth, sessieVan, tokenFrom, uid } from "./auth.js";
import { taalGezien, taalKeuze, taalVoor } from "./taal/gebruiker.js";
import { taalVan } from "./taal/index.js";
import { config } from "./config.js";
import { VERSION } from "./version.js";
import { indelingNu } from "./indeling.js";
import { heeftRecht } from "./rollen/index.js";
import { magNiet } from "./rechten/index.js";
import { getSetting } from "./db.js";
import { inEenKeer } from "./momentopname.js";

/** `id` is het gekozen postvak of jijzelf; `persoon` is altijd wie er is ingelogd. */
export const overMij = (id: number, persoon: number) => ({
  ...regels.gasten.wie(persoon),
  cijfers: meetMee(id),
  apps: teOpenen(id, taalVoor(id)),
  ...Object.assign({}, ...GEDRAGEN.map((g) => g.mijn(persoon))) as Record<string, Record<string, string>>,
  ...(id === OWNER_ID && gebruik() === "bedrijf" ? { bedrijf: true } : {}),
  ...(bewaarDagen(id) > KORTST ? { prullenbak: bewaarDagen(id) } : {}),
  ...(noodhulp()?.user_id === id ? { noodhulp: true } : {}),
  ...(persoon !== OWNER_ID && technisch(persoon) ? { techniek: true } : {}),
  groepen: groepenVan(id).map((g) => ({ id: g.id, naam: g.naam, soort: g.soort })),
  ...(magGroepMaken(persoon) ? { groepmaken: true } : {}),
  ...(heeftKinderen(persoon) ? { kinderen: true } : {}),
  ...(samenAan() && !gast(persoon) ? { veiligwerken: true } : {}),
  ...(vertrekGevraagd(id) ? { vertrek: true } : {}),
  ...(eigenaarGevraagd(id) ? { eigenaarGevraagd: true } : {}),
  ...(id === OWNER_ID && opKastje() ? { kastje: true } : {}),
  ...(heeftRegels(id) ? { regels: true } : {}),
  ...(overgezet(persoon) ? { overgezet: true } : {}),
  ...((niet) => (niet.length ? { magNiet: niet } : {}))(magNiet(persoon)),
});

export function mijRoutes(app: FastifyInstance) {
  app.get("/api/me", { preHandler: requireAuth }, async (req, reply) => {
    const u = getUser(uid(req))!;
    taalGezien(u.id, req); regels.toestellen.koppel(req, reply, sessieVan(tokenFrom(req)));
    const cloudInstance = crypto.createHmac("sha256", config.sessionSecret).update("offline-cache-identity").digest("hex").slice(0, 32);
    return { ok: true, version: VERSION(), mailFrom: u.address, taal: taalKeuze(u.id), indeling: indelingNu(u.id), tweedeStap: regels.eisen.wacht(persoon(req)) ?? undefined, user: { id: u.id, name: u.name, address: u.address, owner: u.owner, costs: heeftRecht(u.id, "kosten") || getSetting("cost_show_users") === "1", logboek: heeftRecht(u.id, "logboek"), gebruik: gebruik(), ...inEenKeer(() => ({ onderdelen: onderdelenAan(u.id), uitbreidingen: schermenVan(u.id, taalVan(req)), uitbreidbaar: uitbreidbaar(u.id) })), ...overMij(u.id, persoon(req)), ...(opKastje() ? { cloudAdres: publicBase(req) } : {}), klant: u.owner && !!getSetting("dienst_report"), ...(u.owner ? {} : { eigenaar: { naam: getUser(OWNER_ID)?.name ?? "", adres: getUser(OWNER_ID)?.address ?? "" } }), sessionGeneration: u.sessionGen, cloudInstance } };
  });
}
