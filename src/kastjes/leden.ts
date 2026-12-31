/**
 * De kastjes thuis die bij deze cloud horen: aanmelden, een rol geven en intrekken. Hoe het gesprek met het kastje gaat staat in kastje/LEESMIJ.md.
 *
 * Aanmelden geeft nog nergens toegang toe. Pas als de eigenaar een rol kiest, met zijn wachtwoord, kan het kastje bij de versleutelde kopie, en bij niets anders.
 * Het geheim bedenkt het kastje zelf; hier staat alleen de SHA-256. Het hangt met opzet niet aan het wachtwoord van de eigenaar: er zit geen scherm aan een
 * kastje, dus een nieuw wachtwoord mag de kopie niet stilletjes laten stoppen. Intrekken kan altijd.
 */
import crypto from "node:crypto";
import { db } from "../db.js";
import { isRol, type KastjeRol } from "./rollen.js";
import { kern, leesStand, type Stand } from "./stand.js";

export const CODE_MS = 10 * 60_000, MAX_KASTJES = 10;
/** Vaker schrijven hoeft niet: elke wijziging gaat ook naar de andere servers. */
const BEWAAR_MS = 5 * 60_000;
export const sha = (x: string) => crypto.createHash("sha256").update(x).digest("hex");
export const VINGER = /^[0-9a-f]{64}$/, GEHEIM = /^[0-9a-f]{64}$/;

export interface GekozenSchijf { id: string; naam: string; bytes: number; /** De eigenaar zei dat hij gewist mag worden. */ wissen: boolean; /** Elke keuze een eigen nummer: zo wist het kastje nooit twee keer voor hetzelfde ja. */ keuze: string }
export interface Kastje { id: string; naam: string; vinger: string; gemaakt: number; gezien: number | null; rol: KastjeRol | null; schijf: GekozenSchijf | null; rolOp: number | null; nu: string | null; stand: Stand; ingetrokken: number | null }
interface Rij { id: string; naam: string; vinger: string; geheim: string; gemaakt: number; gezien: number | null; rol: string | null; schijf: string | null; rol_op: number | null; nu: string | null; stand: string; ingetrokken: number | null }

/** Wat een kastje net vertelde, voordat het in de database staat. */
const TEKENS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Acht tekens uit de vingerafdruk van het certificaat; dezelfde als op het scherm van het kastje en in de app (KastjeRegel.java). */
export const controlecode = (vinger: string) => Array.from({ length: 8 }, (_, i) => TEKENS[Number(BigInt(`0x${vinger.slice(0, 10)}`) >> BigInt(5 * (7 - i)) & 31n)]).join("").replace(/^.{4}/, "$& ");
const vers = new Map<string, { gezien: number; stand: Stand }>();
const json = <T>(x: string | null): T | null => { try { return x ? JSON.parse(x) as T : null; } catch { return null; } };
function van(r: Rij): Kastje {
  const v = vers.get(r.id), nieuwer = v && v.gezien >= (r.gezien ?? 0) ? v : null;
  return { id: r.id, naam: r.naam, vinger: r.vinger, gemaakt: r.gemaakt, gezien: nieuwer?.gezien ?? r.gezien, rol: isRol(r.rol) ? r.rol : null, schijf: json<GekozenSchijf>(r.schijf), rolOp: r.rol_op, nu: r.nu, stand: nieuwer?.stand ?? leesStand(json(r.stand)), ingetrokken: r.ingetrokken };
}
const lees = (id: string) => db.prepare("SELECT * FROM kastjes WHERE id = ?").get(id) as Rij | undefined;
export const kastjes = (): Kastje[] => (db.prepare("SELECT * FROM kastjes WHERE ingetrokken IS NULL ORDER BY gemaakt").all() as Rij[]).map(van);
export const kastje = (id: string): Kastje | null => { const r = lees(id); return r && !r.ingetrokken ? van(r) : null; };

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

/** Een code voor het kastje waarvan de eigenaar zei dat het van hem is. */
export function maakCode(vinger: string, nu = Date.now()): { code: string; tot: number } {
  if (kastjes().length >= MAX_KASTJES) throw fout(409, "Er horen al tien kastjes bij je cloud. Haal er eerst een weg.");
  const code = crypto.randomBytes(32).toString("hex"), tot = nu + CODE_MS;
  db.transaction(() => {
    db.prepare("DELETE FROM kastje_codes WHERE tot < ? OR vinger = ?").run(nu, vinger);
    db.prepare("INSERT INTO kastje_codes (hash, vinger, tot) VALUES (?, ?, ?)").run(sha(code), vinger, tot);
  })();
  return { code, tot };
}

/** Het kastje meldt zich met de code. null: onbekend, verlopen, of door een ander gebruikt. `nieuw`: false als hetzelfde kastje het nog eens vraagt. */
export function meldAan(o: { code: string; geheim: string; vinger: string; stand: Stand }, nu = Date.now()): { id: string; nieuw: boolean } | null {
  return db.transaction(() => {
    const c = db.prepare("SELECT vinger, tot, geheim, kastje FROM kastje_codes WHERE hash = ?").get(sha(o.code)) as { vinger: string; tot: number; geheim: string | null; kastje: string | null } | undefined, h = sha(o.geheim);
    if (!c || c.tot < nu || c.vinger !== o.vinger) return null;
    if (c.geheim) return c.geheim === h && c.kastje && kastje(c.kastje) ? { id: c.kastje, nieuw: false } : null;
    const id = `k-${crypto.randomBytes(6).toString("hex")}`, er = kastjes(), al = new Set(er.map((k) => k.naam)); let naam = er.find((k) => k.vinger === o.vinger)?.naam ?? "";
    for (let n = 1; !naam; n++) { const x = n === 1 ? "Kastje thuis" : `Kastje thuis ${n}`; if (!al.has(x)) naam = x; }
    // Hetzelfde kastje opnieuw aangemeld: de vorige keer telt niet meer, de naam blijft.
    db.prepare("UPDATE kastjes SET ingetrokken = ? WHERE vinger = ? AND ingetrokken IS NULL").run(nu, o.vinger);
    db.prepare("DELETE FROM kastjes WHERE ingetrokken < ?").run(nu - 365 * 864e5);
    db.prepare("INSERT INTO kastjes (id, naam, vinger, geheim, gemaakt, gezien, stand) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, naam, o.vinger, h, nu, nu, JSON.stringify(o.stand));
    db.prepare("UPDATE kastje_codes SET geheim = ?, kastje = ? WHERE hash = ?").run(h, id, sha(o.code));
    return { id, nieuw: true };
  })();
}

/** Van wie is dit verzoek? "weg": het kastje hoorde bij deze cloud en is ingetrokken. null: onbekend. */
export function vanWie(kop: string | undefined): Kastje | "weg" | null {
  const m = /^Kastje (k-[0-9a-f]{12})\.([0-9a-f]{64})$/.exec(kop ?? ""), r = m && lees(m[1]);
  if (!m || !r || !crypto.timingSafeEqual(Buffer.from(sha(m[2])), Buffer.from(r.geheim))) return null;
  return r.ingetrokken ? "weg" : van(r);
}

export function hoorde(k: Kastje, stand: Stand, nu = Date.now()) {
  const r = lees(k.id)!, was = leesStand(json(r.stand)), klaar = k.nu !== null && stand.kopie?.klaar && stand.kopie.klaar > Number(k.nu);
  vers.set(k.id, { gezien: nu, stand });
  if (klaar) db.prepare("UPDATE kastjes SET nu = NULL WHERE id = ?").run(k.id);
  if (nu - (r.gezien ?? 0) >= BEWAAR_MS || kern(was) !== kern(stand)) db.prepare("UPDATE kastjes SET gezien = ?, stand = ? WHERE id = ?").run(nu, JSON.stringify(stand), k.id);
}

export function geefRol(id: string, rol: KastjeRol, schijf: Omit<GekozenSchijf, "keuze"> | null, nu = Date.now()) {
  db.prepare("UPDATE kastjes SET rol = ?, schijf = ?, rol_op = ?, nu = NULL WHERE id = ?").run(rol, schijf && JSON.stringify({ ...schijf, keuze: crypto.randomBytes(12).toString("hex") }), nu, id);
}
export const hernoem = (id: string, naam: string) => { db.prepare("UPDATE kastjes SET naam = ? WHERE id = ?").run(naam, id); };
export const vraagNu = (id: string, nu = Date.now()) => { db.prepare("UPDATE kastjes SET nu = ? WHERE id = ?").run(String(nu), id); };
/** Alle kastjes weg: er is een andere eigenaar. */
export const allesWeg = (nu = Date.now()) => { for (const k of kastjes()) trekIn(k.id, nu); db.prepare("DELETE FROM kastje_codes").run(); };
/** De toegang stopt meteen. De regel blijft een jaar staan: het kastje kan uit staan, en moet later nog kunnen horen dat het weg is. */
export const trekIn = (id: string, nu = Date.now()) => { db.prepare("UPDATE kastjes SET ingetrokken = ?, rol = NULL, schijf = NULL, stand = '{}' WHERE id = ?").run(nu, id); vers.delete(id); };
