/**
 * Wat de app over jezelf moet weten naast je naam en adres (komt mee met /api/me). Eén regel per onderdeel, zodat wie iets toevoegt
 * niet dezelfde regel wijzigt als een ander.
 */
import { meetMee } from "./cijfers/index.js";
import { gebruik } from "./gebruik/index.js";
import { heeftRegels } from "./beleid/index.js";
import { groepenVan } from "./groepen/index.js";
import { eigenaarGevraagd } from "./eigenaar/index.js";
import { bewaarDagen, KORTST } from "./prullenbak.js";
import { noodhulp } from "./noodhulp/stand.js";
import { vertrekGevraagd } from "./vertrek/index.js";
import { agendagedrag } from "./calendar/gedrag.js";
import { mailgedrag } from "./mail/gedrag.js";
import { regels } from "./inlogregels.js";
import { OWNER_ID } from "./users.js";

/** `id` is het gekozen postvak of jijzelf; `persoon` is altijd wie er is ingelogd. */
export const overMij = (id: number, persoon: number) => ({
  ...regels.gasten.wie(persoon),
  cijfers: meetMee(id),
  ...mailgedrag.mijn(persoon),
  ...agendagedrag.mijn(persoon),
  ...(id === OWNER_ID && gebruik() === "bedrijf" ? { bedrijf: true } : {}),
  ...(bewaarDagen(id) > KORTST ? { prullenbak: bewaarDagen(id) } : {}),
  ...(noodhulp()?.user_id === id ? { noodhulp: true } : {}),
  groepen: groepenVan(id).map((g) => ({ id: g.id, naam: g.naam, soort: g.soort })),
  ...(vertrekGevraagd(id) ? { vertrek: true } : {}),
  ...(eigenaarGevraagd(id) ? { eigenaarGevraagd: true } : {}),
  ...(heeftRegels(id) ? { regels: true } : {}),
});
