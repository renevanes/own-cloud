/**
 * Wat de app over jezelf moet weten naast je naam en adres (komt mee met /api/me). Eén regel per onderdeel, zodat wie iets toevoegt
 * niet dezelfde regel wijzigt als een ander.
 */
import { meetMee } from "./cijfers/index.js";
import { groepenVan } from "./groepen/index.js";
import { noodhulp } from "./noodhulp/stand.js";

export const overMij = (id: number) => ({
  cijfers: meetMee(id),
  ...(noodhulp()?.user_id === id ? { noodhulp: true } : {}),
  groepen: groepenVan(id).map((g) => ({ id: g.id, naam: g.naam, soort: g.soort })),
});
