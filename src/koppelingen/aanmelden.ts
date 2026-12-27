/**
 * Diensten waar je zelf inlogt in plaats van een sleutel over te typen (OAuth 2, met een toegang die kort geldt en een die hem vernieuwt).
 *
 * Aanmelden gaat in een gewone browser, want de app opent andere sites daar. Die browser hoeft hier niet ingelogd te zijn. Daarom laat de
 * pagina waarop je terugkomt een korte code zien, en die vul je in de app in. Zo kan niemand een ander laten aanmelden en er zelf mee verder.
 *
 * Bij het vernieuwen vervalt de vorige toegang meteen. Alleen de leider doet het, een voor een, en bewaart de nieuwe direct.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { esc, html, linkPaginas, zegIn } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { stuur } from "../veiligophalen.js";
import { beginViaDienst, toegangViaDienst, viaDienst } from "./viadienst.js";
import { afgewezen, alleDiensten, dicht, dienst, fout, veldenVan, type Dienst, type Rij, type Velden } from "./basis.js";

export const TERUG = "/api/koppelingen/terug";
const VERS = 25_000, GELDIG = 10 * 60_000, DAG = 864e5;
export const nogAanmelden = (d: Dienst) => `Meld je nog aan bij ${d.naam}.`;
export const aangemeld = (v: Velden) => !!(v._vernieuw || (v._via && v.wachtwoord));
/** Andere gegevens van de app betekent opnieuw aanmelden; anders blijft de aanmelding staan. */
export function neemAanmeldingMee(nieuw: Velden, oud: Velden): Velden {
  if (nieuw.id !== oud.id || nieuw.geheim !== oud.geheim) return nieuw;
  return { ...nieuw, ...Object.fromEntries(Object.entries(oud).filter(([n]) => n.startsWith("_"))) };
}

const vraagToegang = async (d: Dienst, v: Velden, wat: Record<string, string>) => { const t = await haalToegang(d, v, wat); return typeof t === "string" ? null : t; };
/** Een app die Eigen Cloud zelf aanmeldde heeft geen geheim (apps.ts), en dat van je aanbieder voegt hij zelf toe (viadienst.ts). Lukt het niet, dan komt terug wat de dienst als reden gaf. */
export async function haalToegang(d: Dienst, v: Velden, wat: Record<string, string>): Promise<Velden | string> {
  const begin = Date.now(), r = viaDienst(v) ? await toegangViaDienst(wat) : await stuur(d.oauth!().token, { methode: "POST", kop: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, inhoud: new URLSearchParams({ ...wat, client_id: v.id, ...(v.geheim ? { client_secret: v.geheim } : {}) }).toString() }).then((x) => ({ status: x.status, tekst: x.data.toString("utf8") }));
  let t: { error?: string; access_token?: string; refresh_token?: string; expires_in?: string | number; scope?: string; id_token?: string } = {}; try { t = JSON.parse(r.tekst) as typeof t; } catch { /* hieronder */ }
  if ([400, 401, 403].includes(r.status)) return String(t.error || "geweigerd");
  // Niet elke dienst geeft bij het vernieuwen een nieuwe; dan blijft de oude gelden.
  const vernieuw = t.refresh_token || wat.refresh_token;
  if (r.status !== 200 || !t.access_token || !vernieuw) throw fout(`${d.naam} is nu niet te bereiken. Probeer het later opnieuw.`, 502);
  return { ...d.oauth!().onthoud?.(t), _toegang: t.access_token, _vernieuw: vernieuw, _tot: String(begin + (Number(t.expires_in) || 600) * 1000) };
}

const rij = (id: string) => db.prepare("SELECT * FROM koppelingen WHERE id = ?").get(id) as Rij | undefined;
const bezig = new Map<string, Promise<void>>();
/** Zorgt dat `v` een toegang heeft die nog geldt. */
export async function zorgToegang(id: string, d: Dienst, v: Velden): Promise<void> {
  for (let b = bezig.get(id); b; b = bezig.get(id)) await b.catch(() => undefined);
  const r = rij(id), nu = r && veldenVan(r); if (nu && nu.id === v.id && Number(nu._tot ?? 0) > Number(v._tot ?? 0)) Object.assign(v, neemAanmeldingMee({ ...v, geheim: nu.geheim }, nu));
  if (!v._vernieuw) throw fout(nogAanmelden(d));
  if (Date.now() < Number(v._tot) - VERS) return;
  const werk = vernieuw(id, d, v); bezig.set(id, werk);
  try { await werk; } finally { bezig.delete(id); }
}
async function vernieuw(id: string, d: Dienst, v: Velden) {
  if (!runtime.isLeader()) throw fout("Even geduld: het cluster wisselt van leider. Probeer het zo opnieuw.", 503);
  const t = await vraagToegang(d, v, { grant_type: "refresh_token", refresh_token: v._vernieuw });
  if (!t) { const r = rij(id); if (r) afgewezen(r, d); throw Object.assign(fout("De aanmelding geldt niet meer. Meld je opnieuw aan."), { pakket: 401 }); }
  Object.assign(v, t); const r = rij(id); if (!r) return;
  const nu = veldenVan(r); if (nu.id === v.id) db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(id, { ...nu, ...t }), id);
}

/** Wie een tijd niets doet, raakt zijn aanmelding anders kwijt (bij Exact Online na dertig dagen). */
export async function houdAangemeld(): Promise<void> {
  const soorten = alleDiensten().filter((d) => d.oauth).map((d) => d.id); if (!soorten.length || !runtime.isLeader()) return;
  for (const r of db.prepare(`SELECT * FROM koppelingen WHERE fout IS NULL AND dienst IN (${soorten.map(() => "?").join(",")})`).all(...soorten) as Rij[]) {
    try { const v = veldenVan(r); if (aangemeld(v) && Number(v._tot) < Date.now() - DAG) await zorgToegang(r.id, dienst(r.dienst)!, v); } catch (e) { console.error("aanmelding vernieuwen:", (e as Error).message); }
  }
}

// ───────── Aanmelden ─────────

/** `bewijs`: alleen bij het inloggen via je aanbieder, die het adres om op terug te komen zelf kent. */
interface Wacht { id: string; terug: string; bewijs?: string; tot: number; velden: Velden; toegang?: Velden; code?: string; mis: number }
/** Alleen op de leider en in het geheugen: wisselt die, dan begint iemand opnieuw. */
const wacht = new Map<string, Wacht>();
const ruimOp = () => { for (const [s, w] of wacht) if (w.tot < Date.now()) wacht.delete(s); };
export function terugAdres(req: FastifyRequest): string {
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0].trim().toLowerCase();
  return `https://${/^[a-z0-9.:[\]-]{1,255}$/.test(host) ? host : "localhost"}${TERUG}`;
}
export async function beginAanmelden(req: FastifyRequest, r: Rij, d: Dienst): Promise<string> {
  // Eerdere pogingen blijven even staan: wie de app opnieuw opent, heeft misschien al een code.
  ruimOp(); for (const [s] of [...wacht].filter(([, w]) => w.id === r.id).slice(0, -4)) wacht.delete(s);
  const staat = crypto.randomBytes(24).toString("base64url"), velden = veldenVan(r), terug = terugAdres(req), nieuw: Wacht = { id: r.id, terug, velden, tot: Date.now() + GELDIG, mis: 0 };
  if (viaDienst(velden)) { const { adres, bewijs } = await beginViaDienst(staat); wacht.set(staat, { ...nieuw, bewijs }); return adres; }
  wacht.set(staat, nieuw);
  const { aanmelden, extra } = d.oauth!(), u = new URL(aanmelden); for (const [n, w] of Object.entries({ ...extra, client_id: velden.id, redirect_uri: terug, response_type: "code", state: staat })) u.searchParams.set(n, w);
  return u.href;
}
/** De code van de pagina. Klopt hij, dan staat de aanmelding daarna bij de koppeling. */
export function rondAf(r: Rij, code: string): Velden {
  ruimOp(); const [staat, w] = [...wacht].filter(([, x]) => x.id === r.id && x.toegang).at(-1) ?? [];
  if (!w || !staat) throw fout("Meld je eerst aan. De code zie je daarna.");
  if (code.replace(/\s/g, "") !== w.code) { if (++w.mis >= 5) wacht.delete(staat); throw fout(w.mis >= 5 ? "Te vaak een verkeerde code. Meld je opnieuw aan." : "Deze code klopt niet"); }
  wacht.delete(staat); const v = veldenVan(r); if (v.id !== w.velden.id) throw fout("Meld je opnieuw aan.");
  return { ...v, ...w.toegang };
}

/** Hier komt de browser terug. Zonder inloggen: wat er op de pagina staat heb je alleen iets aan in je eigen app. */
export function terugRoute(app: FastifyInstance) {
  linkPaginas(app);
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(TERUG, { logLevel: "silent" }, async (req, reply) => {
    checkRateLimit(`koppel-terug:${visitorKey(req.ip)}`, 30); ruimOp();
    const z = zegIn(reply), w = wacht.get(String(req.query.state ?? "")), r = w && rij(w.id), d = r && dienst(r.dienst);
    if (!w || !d?.oauth) throw fout("Deze aanmelding is verlopen. Begin opnieuw in Eigen Cloud.");
    if (!w.toegang) {
      const code = String(req.query.code ?? ""); if (!code || req.query.error) throw fout("Er is geen toestemming gegeven. Begin opnieuw in Eigen Cloud.");
      const t = await vraagToegang(d, w.velden, { grant_type: "authorization_code", code, ...(w.bewijs ? { code_verifier: w.bewijs } : { redirect_uri: w.terug }) });
      if (!t) throw fout(w.bewijs ? "De aanmelding is niet aangenomen. Begin opnieuw in Eigen Cloud." : "De aanmelding is niet aangenomen. Kijk of de gegevens van de app en het adres kloppen.");
      w.toegang = t; w.code = String(crypto.randomInt(1e6)).padStart(6, "0");
    }
    return html(reply, d.naam, `<h1>${z("Bijna klaar")}</h1><p>${z("Ga terug naar Eigen Cloud en vul daar deze code in.")}</p><h2>${esc(w.code!.replace(/(...)/, "$1 "))}</h2><p>${z("Ben je hier niet zelf mee begonnen? Sluit dan deze pagina en geef de code aan niemand.")}</p>`);
  });
}
