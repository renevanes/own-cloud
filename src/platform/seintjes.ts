/**
 * Seintjes: een ander programma hoort het meteen als er iets verandert (webhooks). Ondertekend volgens Standard Webhooks
 * (standardwebhooks.com), dus een bouwer kan een kant-en-klare controle gebruiken.
 *
 * Er staat alleen in wát er veranderde ({"type":"task.created","data":{"id":12}}), niet wat erin staat. Het programma haalt dat met zijn
 * sleutel op, zodat je gegevens nooit bij een verkeerd adres terechtkomen en een ingetrokken sleutel ook echt niets meer ziet.
 *
 * Wat er veranderde staat klaar in seintjes_rij (veranderd.ts); de leider verstuurt het (seintjesRonde).
 */
import crypto from "node:crypto";
import { config } from "../config.js";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { openJson, sealJson } from "../cluster/crypto.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { stuur, veiligAdres } from "../veiligophalen.js";
import { magKoppelen } from "../rechten/doen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { blocked as platformDicht, magDit, sleutelsVan } from "./sleutels.js";
import { SOORTEN } from "./veranderd.js";

export const SEINTJES_FEATURE = "seintjes-v1";
export const MAX_SEINTJES = 10;
export const dicht = () => platformDicht() ?? (runtime.featureMissing(SEINTJES_FEATURE) ? "Je servers worden nog bijgewerkt. Seintjes instellen kan zodra alle dataservers de nieuwste versie draaien." : null);
const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });

registreerVertrek({ id: "seintjes", naam: "Seintjes", tabellen: ["seintjes", "seintjes_rij"], eigen: true });
registreerSoort({ id: "cloud.seintje", onderdeel: "cloud", naam: "Seintjes komen niet meer aan", uitleg: "Een ander programma antwoordt al dagen niet, en krijgt daarom geen seintjes meer.",
  doen: ["Kijk of het andere programma nog werkt en of het adres klopt.", "Zet het seintje daarna weer aan."], knop: "Naar Seintjes",
  nu: ({ sleutel }) => {
    const r = db.prepare("SELECT aan, fout FROM seintjes WHERE id = ?").get(sleutel?.split(":")[1] ?? "") as { aan: number; fout: string | null } | undefined;
    return !r ? { klaar: true, tekst: "Dit seintje is er niet meer." } : !r.aan ? { klaar: false, tekst: "Dit seintje staat uit." } : r.fout ? { klaar: false, tekst: "Het staat weer aan, maar er komt nog geen goed antwoord." } : { klaar: true, tekst: "Dit seintje staat weer aan." };
  } });

// ───────── Bewaren ─────────

export interface Rij { id: string; user_id: number; naam: string; adres: string; soorten: string; geheim: string; sleutel_id: string | null; aan: number; gemaakt: number; gelukt: number | null; mis_sinds: number | null; fout: string | null }
const kluis = () => crypto.createHash("sha256").update(`seintjes:${config.sessionSecret}`).digest();
const verzegel = (id: string, geheim: string) => sealJson(kluis(), geheim, `seintje:${id}`).toString("base64");
const geheimVan = (r: Rij) => openJson<string>(kluis(), Buffer.from(r.geheim, "base64"), `seintje:${r.id}`);

/** Zonder het geheim; dat zie je alleen bij het maken. */
export const toon = (r: Rij) => ({ id: r.id, naam: r.naam, adres: r.adres, soorten: JSON.parse(r.soorten) as string[], programma: !!r.sleutel_id, aan: !!r.aan, gemaakt: r.gemaakt, gelukt: r.gelukt, fout: r.fout,
  wacht: db.prepare("SELECT COUNT(*) FROM seintjes_rij WHERE seintje_id = ?").pluck().get(r.id) as number });
export const seintjesVan = (userId: number, sleutelId?: string) => (db.prepare(`SELECT * FROM seintjes WHERE user_id = ?${sleutelId ? " AND sleutel_id = ?" : ""} ORDER BY gemaakt, id`).all(...[userId, sleutelId].filter((x) => x !== undefined)) as Rij[]);
export const een = (userId: number, id: string, sleutelId?: string) => {
  const r = seintjesVan(userId, sleutelId).find((x) => x.id === id);
  if (!r) throw fout("Dit seintje bestaat niet meer", 404);
  return r;
};

export async function maakSeintje(userId: number, o: { naam: string; adres: string; soorten: string[]; sleutelId?: string }) {
  const why = dicht(); if (why) throw fout(why, 409);
  if (seintjesVan(userId).length >= MAX_SEINTJES) throw fout(`Je kunt hooguit ${MAX_SEINTJES} seintjes instellen`);
  const adres = veiligAdres(o.adres).href, id = crypto.randomUUID(), geheim = `whsec_${crypto.randomBytes(32).toString("base64")}`, nu = Date.now();
  if (adres.length > 2000) throw fout("Dit adres is te lang");
  const r: Rij = { id, user_id: userId, naam: o.naam, adres, soorten: JSON.stringify([...new Set(o.soorten)]), geheim: verzegel(id, geheim), sleutel_id: o.sleutelId ?? null, aan: 1, gemaakt: nu, gelukt: nu, mis_sinds: null, fout: null };
  // Eerst proberen: een adres dat niets van ons wil weten, krijgt ook niets.
  const mis = await proef(r);
  if (mis) throw fout(mis);
  db.prepare("INSERT INTO seintjes (id, user_id, naam, adres, soorten, geheim, sleutel_id, aan, gemaakt, gelukt) VALUES (@id, @user_id, @naam, @adres, @soorten, @geheim, @sleutel_id, @aan, @gemaakt, @gelukt)").run(r);
  return { rij: r, geheim };
}
export function verwijder(r: Rij) { db.transaction(() => { db.prepare("DELETE FROM seintjes_rij WHERE seintje_id = ?").run(r.id); db.prepare("DELETE FROM seintjes WHERE id = ?").run(r.id); })(); }

// ───────── Versturen ─────────

export function onderteken(geheim: string, id: string, tijd: number, inhoud: string) {
  return `v1,${crypto.createHmac("sha256", Buffer.from(geheim.replace(/^whsec_/, ""), "base64")).update(`${id}.${tijd}.${inhoud}`).digest("base64")}`;
}
async function verstuur(r: Rij, id: string, type: string, tijd: number, data: Record<string, unknown>) {
  const inhoud = JSON.stringify({ type, timestamp: new Date(tijd).toISOString(), data }), nu = Math.floor(Date.now() / 1000);
  return stuur(r.adres, { methode: "POST", inhoud, max: 256 * 1024, tijd: 15_000, kop: { "Content-Type": "application/json", "webhook-id": id, "webhook-timestamp": String(nu), "webhook-signature": onderteken(geheimVan(r), id, nu, inhoud) } });
}
const goed = (status: number) => status >= 200 && status < 300;
/** Een proefseintje. Geeft terug wat er misging, of null. */
export async function proef(r: Rij): Promise<string | null> {
  try { const a = await verstuur(r, `msg_${crypto.randomUUID().replaceAll("-", "")}`, "ping", Date.now(), {}); return goed(a.status) ? null : `Dit adres nam het proefseintje niet aan (antwoord ${a.status})`; } catch (e) { return (e as Error).message; }
}

const MIN = 60_000, UUR = 60 * MIN;
const WACHT = [5_000, 5 * MIN, 30 * MIN, 2 * UUR, 5 * UUR, 10 * UUR, 14 * UUR, 20 * UUR, 24 * UUR];
const STOP_NA = 60 * UUR, PER_MINUUT = 60, MAX_WACHT = 5000;
const teller = new Map<string, { n: number; tot: number }>();
let bezig = false;

/** Verstuurt wat klaarstaat: per adres op volgorde, en hooguit zestig per minuut. */
export async function seintjesRonde(nu = Date.now()) {
  if (bezig || (runtime.enabled && !runtime.isLeader()) || platformDicht()) return;
  bezig = true;
  try {
    const ids = db.prepare("SELECT DISTINCT seintje_id FROM seintjes_rij WHERE volgende <= ?").pluck().all(nu) as string[];
    while (ids.length) await Promise.all(ids.splice(0, 5).map((id) => eenAdres(id, nu)));
  } finally { bezig = false; }
}
async function eenAdres(id: string, nu: number) {
  const r = db.prepare("SELECT * FROM seintjes WHERE id = ?").get(id) as Rij | undefined;
  if (!r) { db.prepare("DELETE FROM seintjes_rij WHERE seintje_id = ?").run(id); return; }
  if (!magKoppelen(r.user_id)) { db.prepare("DELETE FROM seintjes_rij WHERE seintje_id = ?").run(id); return; }
  // Gemaakt door een programma: zijn sleutel moet nog werken, en nog bij dit onderdeel mogen.
  const sleutel = r.sleutel_id ? sleutelsVan(r.user_id, nu).find((s) => s.id === r.sleutel_id) : null;
  if (r.sleutel_id && !sleutel?.werkt) return verwijder(r);
  // Bij duizenden tegelijk (een grote import) vervallen de oudste; het programma haalt dan beter alles opnieuw op.
  db.prepare("DELETE FROM seintjes_rij WHERE id IN (SELECT id FROM seintjes_rij WHERE seintje_id = ? ORDER BY tijd DESC, rowid DESC LIMIT -1 OFFSET ?)").run(id, MAX_WACHT);
  let t = teller.get(id);
  if (!t || t.tot <= nu) teller.set(id, (t = { n: 0, tot: nu + MIN }));
  for (const b of db.prepare("SELECT * FROM seintjes_rij WHERE seintje_id = ? AND volgende <= ? ORDER BY tijd, rowid LIMIT ?").all(id, nu, PER_MINUUT - t.n) as { id: string; soort: string; over: string; tijd: number; poging: number }[]) {
    if (sleutel && !magDit(sleutel.rechten, SOORTEN[b.soort])) { db.prepare("DELETE FROM seintjes_rij WHERE id = ?").run(b.id); continue; }
    t.n++;
    // Verandert er onderweg nog iets, dan moet daar een nieuw seintje voor komen; dit telt dus niet meer als klaarstaand.
    db.prepare("UPDATE seintjes_rij SET poging = poging + 1, volgende = ? WHERE id = ?").run(nu + MIN, b.id);
    let status = 0, tekst = "", later = 0;
    try { const a = await verstuur(r, b.id, b.soort, b.tijd, { id: b.soort.startsWith("contact.") || !/^\d+$/.test(b.over) ? b.over : Number(b.over) }); status = a.status; tekst = `Antwoord ${status}`; later = Math.min(Number(a.kop["retry-after"]) || 0, 86_400) * 1000; }
    catch (e) { tekst = (e as Error).message; }
    if (runtime.enabled && !runtime.isLeader()) return;
    if (goed(status)) {
      db.transaction(() => { db.prepare("DELETE FROM seintjes_rij WHERE id = ?").run(b.id); db.prepare("UPDATE seintjes SET gelukt = ?, mis_sinds = NULL, fout = NULL WHERE id = ?").run(nu, id); })();
      continue;
    }
    const sinds = r.mis_sinds ?? nu, op = b.poging >= WACHT.length;
    db.prepare("UPDATE seintjes SET mis_sinds = ?, fout = ? WHERE id = ?").run(sinds, tekst, id);
    if (status === 410 || nu - sinds > STOP_NA) {
      // 410 = "ik wil dit niet meer". Anders: al dagen geen goed antwoord.
      db.transaction(() => { db.prepare("UPDATE seintjes SET aan = 0 WHERE id = ?").run(id); db.prepare("DELETE FROM seintjes_rij WHERE seintje_id = ?").run(id); })();
      meld(r.user_id, "cloud.seintje", { titel: "Seintjes komen niet meer aan", tekst: r.naam, link: "instellingen/seintjes", sleutel: `seintje:${id}:${sinds}` });
      return;
    }
    if (op) db.prepare("DELETE FROM seintjes_rij WHERE id = ?").run(b.id);
    else db.prepare("UPDATE seintjes_rij SET volgende = ? WHERE id = ?").run(nu + Math.max(later, WACHT[b.poging] * (0.9 + Math.random() * 0.2)), b.id);
    return; // de rest wacht: eerst moet dit adres weer antwoorden
  }
}
/** Weer aanzetten nadat het vanzelf stopte. */
export async function zetAan(r: Rij, aan: boolean) {
  if (aan) { const mis = await proef(r); if (mis) throw fout(mis); }
  db.prepare("UPDATE seintjes SET aan = ?, mis_sinds = NULL, fout = NULL, gelukt = CASE WHEN ? THEN ? ELSE gelukt END WHERE id = ?").run(aan ? 1 : 0, aan ? 1 : 0, Date.now(), r.id);
  if (!aan) db.prepare("DELETE FROM seintjes_rij WHERE seintje_id = ?").run(r.id);
}
