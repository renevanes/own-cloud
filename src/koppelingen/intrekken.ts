/**
 * Wie ontkoppelt, wil ook daar geen open deur laten staan. Google trekt dan meteen alles in wat iemand ooit aan deze app gaf, ook voor een andere
 * koppeling. Dus pas als geen andere koppeling in deze cloud nog met dezelfde app en hetzelfde account werkt.
 */
import { db } from "../db.js";
import { stuur } from "../veiligophalen.js";
import { dienst, veldenVan, type Dienst, type Rij, type Velden } from "./basis.js";

const app = (d: Dienst, v: Velden) => JSON.stringify([d.familie ?? d.id, v._via ?? "", v.id ?? ""]);
function nogNodig(d: Dienst, v: Velden): boolean {
  return (db.prepare("SELECT * FROM koppelingen").all() as Rij[]).some((r) => {
    const e = dienst(r.dienst); if (!e?.oauth || (e.familie ?? e.id) !== (d.familie ?? d.id)) return false;
    const w = veldenVan(r); return !!w._vernieuw && app(e, w) === app(d, v) && (!w._mail || !v._mail || w._mail === v._mail);
  });
}
/** Roep dit aan als de koppeling al weg is. Geeft false als het daar niet lukte: dan moet iemand het daar zelf doen. */
export async function trekToegangIn(d: Dienst, v: Velden): Promise<boolean> {
  const adres = d.oauth?.().intrekken; if (!adres || !v._vernieuw || nogNodig(d, v)) return true;
  try {
    const r = await stuur(adres, { methode: "POST", kop: { "Content-Type": "application/x-www-form-urlencoded" }, inhoud: new URLSearchParams({ token: v._vernieuw }).toString(), tijd: 8000 });
    return r.status === 200 || r.status === 400; // 400: daar was hij al ingetrokken
  } catch (e) { console.error("toegang intrekken:", (e as Error).message); return false; }
}
/** Iemand gaat weg uit deze cloud. Aanroepen terwijl zijn koppelingen er nog zijn; intrekken doen we als ze gewist zijn. */
export function trekAllesIn(userId: number): void {
  const weg = (db.prepare("SELECT * FROM koppelingen WHERE user_id = ?").all(userId) as Rij[]).flatMap((r) => { const d = dienst(r.dienst); return d?.oauth ? [{ d, v: veldenVan(r) }] : []; });
  if (weg.length) setImmediate(() => { for (const { d, v } of weg) void trekToegangIn(d, v).catch((e) => console.error("toegang intrekken:", (e as Error).message)); });
}
