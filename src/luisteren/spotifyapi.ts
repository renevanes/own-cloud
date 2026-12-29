import crypto from "node:crypto";
import { config } from "../config.js";
import { open, seal } from "../cluster/crypto.js";
import { db } from "../db.js";
import { fail } from "./basis.js";
import { regel } from "./tekst.js";
import { alsBytes, alsTekst } from "../bytes.js";

/**
 * Praten met Spotify volgens developer.spotify.com (stand december 2026): inloggen met PKCE en een eigen Client ID, dus zonder geheim
 * van een app. De sleutel om opnieuw binnen te komen staat versleuteld in de database; de sleutel voor een uur alleen in het geheugen.
 */
export const spotifyAdres = { api: "https://api.spotify.com/v1", inlog: "https://accounts.spotify.com", wacht: (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref()) };
export const RECHTEN = "playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public user-library-read user-library-modify user-follow-read user-follow-modify user-top-read user-read-recently-played user-read-playback-position";
export interface Koppeling { user_id: number; client_id: string; sleutel: string | Buffer | null; rechten: string; spotify_id: string; naam: string; gekoppeld: number; volgende: number; gelukt: number | null; fout: string | null }
export const koppelingVan = (me: number) => db.prepare("SELECT * FROM spotify_koppeling WHERE user_id = ?").get(me) as Koppeling | undefined;

const key = () => crypto.createHash("sha256").update(`spotify:${config.sessionSecret}`).digest(), aad = (me: number) => `spotify:${me}`;
const uur = new Map<number, { sleutel: string; tot: number }>();
export const vergeet = (me: number) => { uur.delete(me); };
export const OPNIEUW = "Spotify vraagt om opnieuw te koppelen";
class Weg extends Error { constructor(public code: number) { super(code === 404 ? "Dit staat niet meer in Spotify" : "Spotify geeft hier geen toegang toe"); } }
export const isWeg = (e: unknown): e is Weg => e instanceof Weg;
const STIL = "Spotify antwoordt nu niet. Probeer het later opnieuw.";

type Json = Record<string, any>;
async function vraag(url: string, o: RequestInit): Promise<{ status: number; body: Json; wacht: number }> {
  let r: Response; try { r = await fetch(url, { ...o, redirect: "error", signal: AbortSignal.timeout(30_000) }); } catch { throw fail(502, STIL); }
  const t = await r.text().catch(() => { throw fail(502, STIL); }); let body: Json = {}; try { body = t.trim() ? JSON.parse(t) : {}; } catch { if (r.ok) throw fail(502, STIL); }
  return { status: r.status, body, wacht: Number(r.headers.get("retry-after")) || 0 };
}
const formulier = (velden: Record<string, string>) => vraag(`${spotifyAdres.inlog}/api/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(velden).toString() });
function neem(me: number, b: Json) {
  uur.set(me, { sleutel: String(b.access_token), tot: Date.now() + Math.max(60, (Number(b.expires_in) || 3600) - 60) * 1000 });
  if (b.refresh_token) db.prepare("UPDATE spotify_koppeling SET sleutel = ? WHERE user_id = ?").run(alsTekst(seal(key(), String(b.refresh_token), aad(me))), me); // geen nieuwe: de oude blijft geldig
}

// ───────── Koppelen ─────────

const TIJD = 10 * 60_000, wachtend = new Map<string, { me: number; clientId: string; geheim: string; terug: string; tot: number }>();
export function beginKoppelen(me: number, clientId: string, terug: string, nu = Date.now()): string {
  for (const [s, w] of wachtend) if (w.tot < nu || w.me === me) wachtend.delete(s);
  const staat = crypto.randomBytes(32).toString("base64url"), geheim = crypto.randomBytes(48).toString("base64url"); wachtend.set(staat, { me, clientId, geheim, terug, tot: nu + TIJD });
  return `${spotifyAdres.inlog}/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, scope: RECHTEN, redirect_uri: terug, state: staat, code_challenge_method: "S256", code_challenge: crypto.createHash("sha256").update(geheim).digest("base64url") })}`;
}
/** Spotify stuurt de browser terug met een code. `staat` hoort bij wie begon en werkt één keer. */
export async function maakKoppeling(staat: string, code: string, ingelogd: number | null, nu = Date.now()): Promise<number> {
  const w = wachtend.get(staat); wachtend.delete(staat); if (!w || w.tot < nu || (ingelogd !== null && ingelogd !== w.me)) throw fail(400, "Deze koppeling is verlopen. Begin opnieuw in Eigen Cloud.");
  if (!code) throw fail(400, "Je hebt bij Spotify geen toestemming gegeven.");
  const r = await formulier({ grant_type: "authorization_code", code, redirect_uri: w.terug, client_id: w.clientId, code_verifier: w.geheim }); if (r.status !== 200 || !r.body.access_token || !r.body.refresh_token) throw fail(400, "Spotify gaf geen toegang. Kijk of het adres in je Spotify-app precies klopt.");
  const ik = await vraag(`${spotifyAdres.api}/me`, { headers: { Authorization: `Bearer ${r.body.access_token}` } });
  if (ik.status !== 200 || !ik.body.id) throw fail(400, "Spotify weigert de toegang. De maker van de Spotify-app heeft Premium nodig, en jouw account moet in die app bij User Management staan.");
  db.prepare("INSERT INTO spotify_koppeling (user_id, client_id, rechten, spotify_id, naam, gekoppeld, volgende) VALUES (?, ?, ?, ?, ?, ?, 0) ON CONFLICT DO UPDATE SET client_id = excluded.client_id, rechten = excluded.rechten, spotify_id = excluded.spotify_id, naam = excluded.naam, gekoppeld = excluded.gekoppeld, volgende = 0, fout = NULL")
    .run(w.me, w.clientId, String(r.body.scope ?? RECHTEN).slice(0, 1000), String(ik.body.id).slice(0, 200), regel(String(ik.body.display_name || ik.body.id), 120), nu);
  neem(w.me, r.body); return w.me;
}

// ───────── Vragen ─────────

const bezig = new Map<number, Promise<string>>();
async function sleutel(me: number): Promise<string> {
  const u = uur.get(me); if (u && u.tot > Date.now()) return u.sleutel;
  // Eén tegelijk: Spotify kan bij het verversen een nieuwe sleutel geven die de oude vervangt.
  const loopt = bezig.get(me); if (loopt) return loopt;
  const p = (async () => {
    const k = koppelingVan(me); let ververs = ""; try { ververs = k?.sleutel ? open(key(), alsBytes(k.sleutel), aad(me)).toString() : ""; } catch { /* op een andere cloud teruggezet: dan opnieuw */ }
    if (!k || !ververs) throw fail(409, OPNIEUW);
    const r = await formulier({ grant_type: "refresh_token", refresh_token: ververs, client_id: k.client_id });
    if (r.body.error === "invalid_grant" || r.body.error === "invalid_client") { db.prepare("UPDATE spotify_koppeling SET sleutel = NULL WHERE user_id = ?").run(me); throw fail(409, OPNIEUW); }
    if (r.status !== 200 || !r.body.access_token) throw fail(502, STIL);
    neem(me, r.body); return String(r.body.access_token);
  })().finally(() => bezig.delete(me));
  bezig.set(me, p); return p;
}
/** Eén aanroep. `pad` is een pad, of het volledige adres van een volgende bladzijde; de sleutel gaat nooit naar een andere site. */
export async function spotify(me: number, pad: string, methode = "GET", body?: unknown): Promise<Json> {
  const url = pad.startsWith("/") ? spotifyAdres.api + pad : pad; if (!url.startsWith(`${spotifyAdres.api}/`)) throw fail(502, STIL);
  let ververst = false;
  for (let keer = 0; keer < 6; keer++) {
    const r = await vraag(url, { method: methode, headers: { Authorization: `Bearer ${await sleutel(me)}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status < 300) return r.body;
    if (r.status === 401 && !ververst) { ververst = true; uur.delete(me); continue; }
    if (r.status === 429 || (r.status >= 500 && methode !== "POST")) { // een POST nog een keer zou dubbele nummers geven
      if (r.wacht > 60) throw fail(503, "Spotify vraagt om even te wachten. Het gaat later vanzelf verder.");
      await spotifyAdres.wacht(Math.max(1, r.wacht) * 1000 + keer * 500); continue;
    }
    if (r.status === 403 && /scope/i.test(String(r.body.error?.message ?? ""))) throw fail(409, OPNIEUW);
    if (r.status === 403 || r.status === 404) throw new Weg(r.status);
    throw fail(502, STIL);
  }
  throw fail(502, STIL);
}
/** Alle bladzijden van een lijst. */
export async function alles(me: number, pad: string, max = 50_000, bij?: (n: number) => void): Promise<Json[]> {
  const uit: Json[] = [], gezien = new Set<string>();
  for (let volgende: string | null = pad; volgende && uit.length < max && !gezien.has(volgende);) {
    gezien.add(volgende); const b: Json = await spotify(me, volgende), blad: Json = Array.isArray(b.items) ? b : b.artists ?? b; // artiesten zitten een laag dieper
    if (!Array.isArray(blad.items)) throw fail(502, STIL); // liever geen backup dan een halve die alles "weg" noemt
    uit.push(...blad.items.filter(Boolean)); bij?.(uit.length); volgende = typeof blad.next === "string" && blad.next ? blad.next : null;
  }
  return uit;
}
