import { db } from "../db.js";

/** Waar je klant deze factuur online betaalt (src/geld/betaallink.ts). Alleen als het bedrag van de link nog klopt. */
export const betaalAdres = (factuur: string, open: number) => (open > 0 && db.prepare("SELECT adres FROM betaallinks WHERE factuur_id = ? AND status = 'open' AND bedrag = ? ORDER BY gemaakt DESC LIMIT 1").pluck().get(factuur, open) as string | undefined) || "";
