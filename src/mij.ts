/**
 * Wat de app over jezelf moet weten naast je naam en adres (komt mee met /api/me). Eén regel per onderdeel, zodat wie iets toevoegt
 * niet dezelfde regel wijzigt als een ander.
 */
import { meetMee } from "./cijfers/index.js";
import { heeftRegels } from "./beleid/index.js";
import { groepenVan } from "./groepen/index.js";
import { noodhulp } from "./noodhulp/stand.js";
import { vertrekGevraagd } from "./vertrek/index.js";
import { regels } from "./inlogregels.js";

/** `id` is het gekozen postvak of jijzelf; `persoon` is altijd wie er is ingelogd. */
export const overMij = (id: number, persoon: number) => ({
  ...regels.gasten.wie(persoon),
  cijfers: meetMee(id),
  ...(noodhulp()?.user_id === id ? { noodhulp: true } : {}),
  groepen: groepenVan(id).map((g) => ({ id: g.id, naam: g.naam, soort: g.soort })),
  ...(vertrekGevraagd(id) ? { vertrek: true } : {}),
  ...(heeftRegels(id) ? { regels: true } : {}),
});
