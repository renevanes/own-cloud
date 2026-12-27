/**
 * Inloggen bij een andere dienst zonder dat iemand daar iets hoeft aan te maken. Elke cloud heeft een eigen adres, en één app voor alle clouds kan die
 * niet allemaal opgeven. Dus stuurt de dienst niemand naar je cloud terug (dat doet aanmelden.ts), maar gaat het op een van deze manieren:
 *
 *   kijk  je opent de dienst en logt daar in. Wij vragen intussen of het gelukt is. Bij Microsoft tik je eerst een korte code in (RFC 8628), bij
 *         Nextcloud niet (nextcloud.ts).
 *   plak  na het inloggen laat de dienst een code zien, en die plak je hier (Dropbox, met PKCE: RFC 7636).
 *
 * Wat nog open staat, staat alleen in het geheugen van de leider. Wisselt die, dan begint iemand opnieuw.
 */
import crypto from "node:crypto";
import { stuur, veiligAdres } from "../veiligophalen.js";
import { haalToegang } from "./aanmelden.js";
import { appNummer } from "./apps.js";
import { fout, type Dienst, type Velden, type Wachtend } from "./basis.js";

export interface Begin { adres: string; manier: "terug" | "kijk" | "plak"; /** Wat iemand bij de dienst intikt. */ code?: string }
type Open = Begin & { velden: Velden; tot: number; mis: number } & ({ manier: "kijk"; elke: number; volgende: number; bezig: boolean; kijk: Wachtend["kijk"] } | { manier: "plak"; bewijs: string });
const open = new Map<string, Open>();
const VERLOPEN = "Dit duurde te lang. Begin opnieuw.", GEEN = "Je hebt geen toestemming gegeven. Begin opnieuw als je dat wel wilt.";

/** De korte code van Microsoft (device authorization grant). */
async function metCode(d: Dienst, v: Velden): Promise<Wachtend> {
  const o = d.oauth!(), r = await stuur(o.apparaat!, { methode: "POST", kop: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, inhoud: new URLSearchParams({ client_id: v.id, scope: o.extra?.scope ?? "" }).toString() });
  let b: { device_code?: string; user_code?: string; verification_uri?: string; interval?: number; expires_in?: number } = {}; try { b = JSON.parse(r.data.toString("utf8")) as typeof b; } catch { /* hieronder */ }
  if (r.status >= 500) throw fout(`${d.naam} is nu niet te bereiken. Probeer het later opnieuw.`, 502);
  if (!b.device_code || !b.user_code || !b.verification_uri) throw fout("De dienst kent dit nummer niet, of de app mag nog niet zonder geheim inloggen. Kijk het na bij de dienst.");
  const code = b.device_code;
  return { adres: veiligAdres(b.verification_uri).href, code: b.user_code, elke: Math.max(1, Number(b.interval) || 5), tot: Date.now() + (Number(b.expires_in) || 900) * 1000, kijk: async () => {
    const t = await haalToegang(d, v, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code });
    if (typeof t !== "string") return t;
    if (t === "authorization_pending") return null; if (t === "slow_down") return "langzamer";
    throw fout(/declined|denied/.test(t) ? GEEN : /expired|bad_verification/.test(t) ? VERLOPEN : "De dienst kent dit nummer niet, of de app mag nog niet zonder geheim inloggen. Kijk het na bij de dienst.");
  } };
}

/** Begint met inloggen, of gaat verder met wat nog open stond: wie de app opnieuw opent, heeft de code misschien al ingetikt. */
export async function begin(id: string, d: Dienst, velden: Velden): Promise<Begin> {
  for (const [k, o] of open) if (o.tot < Date.now()) open.delete(k);
  const v = d.app ? { ...velden, id: appNummer(d.app) || velden.id } : velden, er = open.get(id); let o = er && er.tot > Date.now() + 3 * 60_000 && er.velden.id === v.id && er.velden.adres === v.adres ? er : undefined;
  if (!o) {
    if (d.oauth && !d.oauth().apparaat) {
      const bewijs = crypto.randomBytes(48).toString("base64url"), { aanmelden, extra } = d.oauth(), u = new URL(aanmelden);
      for (const [n, w] of Object.entries({ ...extra, client_id: v.id, response_type: "code", code_challenge: crypto.createHash("sha256").update(bewijs).digest("base64url"), code_challenge_method: "S256" })) u.searchParams.set(n, w);
      o = { manier: "plak", adres: u.href, bewijs, velden: v, tot: Date.now() + 30 * 60_000, mis: 0 };
    } else { const w = d.oauth ? await metCode(d, v) : await d.inloggen!.begin(v); o = { ...w, manier: "kijk", velden: v, volgende: Date.now() + w.elke * 1000, bezig: false, mis: 0 }; }
    open.set(id, o);
  }
  return { adres: o.adres, manier: o.manier, ...(o.code ? { code: o.code } : {}) };
}
/** Is er al ingelogd? null = nog niet. Anders alles wat bij de koppeling bewaard moet worden. */
export async function kijk(id: string): Promise<Velden | null> {
  const o = open.get(id); if (!o || o.manier !== "kijk" || o.tot < Date.now()) { open.delete(id); throw fout(VERLOPEN, 410); }
  if (o.bezig || Date.now() < o.volgende) return null;
  o.bezig = true;
  try {
    const r = await o.kijk(); if (r === "langzamer") o.elke += 5;
    if (r === null || r === "langzamer") return null;
    open.delete(id); return { ...o.velden, ...r };
  } catch (e) { if (((e as { statusCode?: number }).statusCode ?? 500) !== 502 && ++o.mis >= 3) open.delete(id); throw e; }
  finally { o.bezig = false; o.volgende = Date.now() + o.elke * 1000; }
}
/** De code die iemand bij de dienst zag. */
export async function plak(id: string, d: Dienst, code: string): Promise<Velden> {
  const o = open.get(id); if (!o || o.manier !== "plak" || o.tot < Date.now()) throw fout(VERLOPEN, 410);
  const t = await haalToegang(d, o.velden, { grant_type: "authorization_code", code: code.trim(), code_verifier: o.bewijs });
  if (typeof t === "string") { if (++o.mis >= 5) open.delete(id); throw fout("Deze code klopt niet of is verlopen. Open de dienst opnieuw voor een nieuwe code."); }
  open.delete(id); return { ...o.velden, ...t };
}
export const vergeet = (id: string) => open.delete(id);
