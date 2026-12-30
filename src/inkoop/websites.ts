/**
 * Facturen ophalen bij websites waar je moet inloggen. Het ophalen zelf doet de Android-app (FactuurRun.java): die logt in, loopt de
 * lijst met facturen langs en stuurt de pdf's hierheen. Hier staat alleen welke websites het zijn, wanneer ze aan de beurt zijn en hoe
 * het de vorige keer ging. Je gebruikersnaam en wachtwoord staan versleuteld op je telefoon en komen nooit bij de server.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { cleanName, freeName } from "../bestanden/store.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { postvakkenVan } from "../postvakken/toegang.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { parseDay } from "../taken/store.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "../werk/basis.js";
import { hier, zaakVan, zetZaak } from "../omgevingen/zaken.js";
import { adminMap, drainInkoop, legNeer } from "./index.js";
import { VOORBEELDEN } from "./websiteVoorbeelden.js";

export const WEBSITES_FEATURE = "inkoop-websites-v1";
registreerVertrek({ id: "inkoop-websites", naam: "Websites van leveranciers", eigen: true, tabellen: ["inkoop_websites", "inkoop_opgehaald"] });
registreerSoort({ id: "werk.website", onderdeel: "werk", naam: "Facturen ophalen lukt niet", uitleg: "Als je zelf moet inloggen bij de website van een leverancier.", standaard: { belang: "stil" },
  doen: ["Open de app op je telefoon en ga naar de websites van je leveranciers.", "Kijk daar wat er mis is, log zo nodig opnieuw in en haal de facturen nog een keer op."], knop: "Naar de websites",
  nu: ({ sleutel }) => { const r = db.prepare("SELECT reden FROM inkoop_websites WHERE id = ?").get(sleutel?.split(":")[1] ?? "") as { reden: string } | undefined; return !r?.reden ? { klaar: true, tekst: "Het ophalen lukt weer, of je haalde deze website weg." } : { klaar: false, tekst: "Het ophalen lukt nog niet." }; } });

/** Waarom het ophalen stopte, in vaste woorden van de app. Zo komt er nooit tekst van een website in je cloud. */
export const REDENEN = ["", "gegevens", "geweigerd", "code", "domein", "menu", "lijst", "maximum", "geen-pdf", "deels", "tijd", "website", "gestopt"] as const;
type Reden = (typeof REDENEN)[number];
/** Hier kom je alleen verder als je zelf meekijkt. */
const ZELF = new Set<Reden>(["gegevens", "geweigerd", "code", "domein"]);

interface Opzet { adres: string; facturen: string; domeinen: string[]; menu: string; knoppen: string; meer: string; max: number; code: "zelf" | "mail" }
interface Rij { id: string; user_id: number; naam: string; opzet: string; schema: "week" | "maand" | "uit"; dag: number; vanaf: string; gehad: string; geprobeerd: number | null; gelukt: number | null; reden: Reden; nieuw: number; volledig: number; gemaakt: number; gewijzigd: number }
const STANDAARD: Opzet = { adres: "", facturen: "", domeinen: [], menu: "facturen|factuur|invoices", knoppen: "download|\\bpdf\\b|\\.pdf|invoice\\.stripe|pay\\.stripe",
  meer: "toon meer|meer tonen|meer facturen|meer laden|laad meer|oudere facturen|alle facturen|bekijk meer|show more|load more", max: 50, code: "zelf" };

// ───────── Adressen ─────────

/** Hier kan iedereen een website op zetten: daar vullen we nooit iets in voor alle namen tegelijk. */
const GEDEELD = ["github.io", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "herokuapp.com", "blogspot.com", "wordpress.com", "wixsite.com", "web.app", "firebaseapp.com", "appspot.com",
  "azurewebsites.net", "cloudfront.net", "amazonaws.com", "googleusercontent.com", "ngrok.io", "ngrok.app", "glitch.me", "repl.co", "onrender.com", "fly.dev"];
const TWEE = /^(co|com|org|net|gov|ac|edu|ltd|plc|me)\.[a-z]{2}$/;
/** mijn.zakelijk.kpn.com wordt kpn.com; bij .co.uk zijn het drie delen, en op een gedeeld domein telt de hele naam. */
export function hoofddomein(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, ""), d = h.split("."); if (d.length <= 2 || /^[\d.]+$/.test(h)) return h;
  const twee = d.slice(-2).join("."), gedeeld = GEDEELD.find((g) => h.endsWith(`.${g}`)); return gedeeld ? h : d.slice(TWEE.test(twee) ? -3 : -2).join(".");
}
/** Alleen in de proef op een nagebootste telefoon (test/toestel): dan staat de leverancier op localhost, zonder slot. */
export const proef = { localhost: false };
export function adresGoed(s: string): string {
  const t = s.trim(); let u: URL;
  try { u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`); } catch { throw fail(400, "Dit adres klopt niet. Vul het in zoals het in de browser staat."); }
  if (proef.localhost && u.hostname === "localhost") return u.href;
  if (u.protocol !== "https:" || u.username || u.password) throw fail(400, "Alleen een veilig adres kan, dat begint met https.");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(u.hostname)) throw fail(400, "Dit adres klopt niet. Vul het in zoals het in de browser staat.");
  return u.href;
}
export function domeinGoed(s: string): string {
  const h = new URL(adresGoed(s)).hostname, d = hoofddomein(h);
  if (GEDEELD.includes(d) || TWEE.test(d)) throw fail(400, "Op dit adres heeft iedereen een eigen website. Vul het volledige adres in."); return d;
}
/** Een patroon komt in de app terecht. Alleen woorden met een streepje ertussen (en \b en \. uit de voorbeelden): dat kan nooit kapot of traag zijn. */
const PATROON = /^(?:[\p{L}\p{N} '-]|\\[b.])+(?:\|(?:[\p{L}\p{N} '-]|\\[b.])+)*$/u;
const patroonGoed = (s: string) => { if (!PATROON.test(s)) throw fail(400, "De tekst op de knop klopt niet. Zet woorden naast elkaar met een streepje ertussen: factuur|download"); return s; };
function opzetGoed(o: Opzet): Opzet {
  const adres = adresGoed(o.adres), eigen = domeinGoed(adres);
  return { ...o, adres, facturen: o.facturen ? adresGoed(o.facturen) : "", domeinen: [...new Set(o.domeinen.map((d) => d.trim()).filter(Boolean).map(domeinGoed))].filter((d) => d !== eigen), menu: patroonGoed(o.menu), knoppen: patroonGoed(o.knoppen), meer: patroonGoed(o.meer) };
}

// ───────── Wanneer ─────────

const dagVan = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Het laatste vaste moment dat voorbij is: een dag van de maand of van de week (1 is maandag). In een korte maand telt de laatste dag. */
export function moment(schema: Rij["schema"], dag: number, nu: number): number {
  const d = new Date(nu), j = d.getUTCFullYear(), m = d.getUTCMonth(), op = (jaar: number, maand: number) => Date.UTC(jaar, maand, Math.min(dag, new Date(Date.UTC(jaar, maand + 1, 0)).getUTCDate()), 6);
  if (schema === "week") { const x = Date.UTC(j, m, d.getUTCDate() - ((d.getUTCDay() + 6 - (Math.min(dag, 7) - 1) + 7) % 7), 6); return x > nu ? x - 7 * 864e5 : x; }
  return op(j, m) > nu ? op(j, m - 1) : op(j, m);
}
/** Een gewone fout proberen we na drie uur nog eens; moet jij zelf iets doen, dan pas bij het volgende moment. */
function aanDeBeurt(r: Rij, nu: number): boolean {
  if (r.schema === "uit") return false; const m = moment(r.schema, r.dag, nu);
  if ((r.gelukt ?? 0) >= m) return false;
  return ZELF.has(r.reden) ? (r.geprobeerd ?? 0) < m : (r.geprobeerd ?? 0) < nu - 3 * 36e5;
}

// ───────── De app ─────────

const dicht = () => !!runtime.featuresBlocked() || !!runtime.featureMissing(WEBSITES_FEATURE);
const opzetVan = (r: Rij): Opzet => ({ ...STANDAARD, ...JSON.parse(r.opzet) });
const rijVan = (me: number, id: string): Rij => { const r = db.prepare("SELECT * FROM inkoop_websites WHERE id = ? AND user_id = ?").get(id, me) as Rij | undefined; if (!r) throw fail(404, "Deze website staat er niet meer"); return r; };
const alleDomeinen = (o: Opzet) => [domeinGoed(o.adres), ...o.domeinen];
const uit = (r: Rij, nu = Date.now()) => { const o = opzetVan(r); return { id: r.id, naam: r.naam, ...o, alleDomeinen: alleDomeinen(o), schema: r.schema, dag: r.dag, vanaf: r.vanaf, geprobeerd: r.geprobeerd, gelukt: r.gelukt, reden: r.reden, zelf: ZELF.has(r.reden), nieuw: r.nieuw, volledig: !!r.volledig, beurt: aanDeBeurt(r, nu),
  aantal: db.prepare("SELECT COUNT(*) FROM inkoop_opgehaald WHERE user_id = ? AND website_id = ?").pluck().get(r.user_id, r.id) as number }; };

/** De code die een website je mailt. Alleen uit een bericht dat van die website zelf komt. */
export function codeUit(tekst: string): string | null {
  const t = tekst.slice(0, 50_000), dichtbij = /(?:code|verificatie|toegangscode|wachtwoord)[^0-9]{0,40}(\d{4,8})\b/i.exec(t) ?? /\b(\d{6})\b/.exec(t); return dichtbij?.[1] ?? null;
}

const verplicht = (maxLength: number) => ({ type: "string", minLength: 1, maxLength }), patroon = verplicht(300), dagSchema = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const velden = { naam: verplicht(100), adres: verplicht(500), facturen: string(500), domeinen: { type: "array", maxItems: 5, items: string(100) }, menu: patroon, knoppen: patroon, meer: patroon, max: integer(1, 200), code: { enum: ["zelf", "mail"] }, schema: { enum: ["week", "maand", "uit"] }, dag: integer(1, 31), vanaf: dagSchema };
type Velden = Partial<Opzet & Pick<Rij, "naam" | "schema" | "dag" | "vanaf">>;
const MAX = 15 * 1024 * 1024;

export function websiteRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => {
    if (!["GET", "HEAD"].includes(req.method) && dicht()) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Facturen ophalen kan zodra alle dataservers de nieuwste versie draaien." });
  });
  type Id = { Params: { id: string } };

  app.get("/api/inkoop-websites", async (req) => ({ items: (db.prepare(`SELECT * FROM inkoop_websites WHERE user_id = ?${hier(uid(req), "inkoopsite", "inkoop_websites.id")} ORDER BY naam COLLATE NOCASE`).all(uid(req)) as Rij[]).map((r) => uit(r)), voorbeelden: VOORBEELDEN.map((v) => ({ ...STANDAARD, ...v })) }));
  const zet = (r: Rij, b: Velden): Rij => {
    const { naam, schema, dag, vanaf, ...rest } = b, o = opzetGoed({ ...opzetVan(r), ...rest }); if (vanaf) parseDay(vanaf);
    // Een ander adres of andere knoppen: de vorige lijst zegt dan niets meer.
    const anders = JSON.stringify([o.adres, o.facturen, o.knoppen]) !== JSON.stringify([opzetVan(r).adres, opzetVan(r).facturen, opzetVan(r).knoppen]) || (vanaf !== undefined && vanaf < r.vanaf);
    return { ...r, naam: naam?.trim() || r.naam, schema: schema ?? r.schema, dag: dag ?? r.dag, vanaf: vanaf ?? r.vanaf, opzet: JSON.stringify(o), gewijzigd: Date.now(), ...(anders ? { gehad: "[]", volledig: 0 } : {}) };
  };
  app.post<{ Body: Velden & { naam: string; adres: string } }>("/api/inkoop-websites", { schema: { body: object(velden, ["naam", "adres"]) } }, async (req) => {
    const me = uid(req), nu = Date.now(); if ((db.prepare("SELECT COUNT(*) FROM inkoop_websites WHERE user_id = ?").pluck().get(me) as number) >= 50) throw fail(400, "Je hebt al 50 websites. Haal er eerst een weg.");
    const r = zet({ id: crypto.randomUUID(), user_id: me, naam: "", opzet: JSON.stringify(STANDAARD), schema: "maand", dag: 5, vanaf: `${dagVan(nu).slice(0, 4)}-01-01`, gehad: "[]", geprobeerd: null, gelukt: null, reden: "", nieuw: 0, volledig: 0, gemaakt: nu, gewijzigd: nu }, req.body);
    if (!r.naam) throw fail(400, "Vul in van wie de website is.");
    db.prepare("INSERT INTO inkoop_websites (id,user_id,naam,opzet,schema,dag,vanaf,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?)").run(r.id, me, r.naam, r.opzet, r.schema, r.dag, r.vanaf, nu, nu); zetZaak(me, "inkoopsite", r.id); return uit(rijVan(me, r.id));
  });
  app.patch<Id & { Body: Velden }>("/api/inkoop-websites/:id", { schema: { body: object(velden) } }, async (req) => {
    const r = zet(rijVan(uid(req), req.params.id), req.body);
    db.prepare("UPDATE inkoop_websites SET naam=?, opzet=?, schema=?, dag=?, vanaf=?, gehad=?, volledig=?, gewijzigd=? WHERE id=?").run(r.naam, r.opzet, r.schema, r.dag, r.vanaf, r.gehad, r.volledig, r.gewijzigd, r.id); return uit(rijVan(r.user_id, r.id));
  });
  /** De facturen zelf blijven staan. */
  app.delete<Id>("/api/inkoop-websites/:id", async (req) => { const r = rijVan(uid(req), req.params.id); db.prepare("DELETE FROM inkoop_websites WHERE id = ?").run(r.id); return { ok: true }; });

  // ───────── Voor de telefoon ─────────
  app.get<Id>("/api/inkoop-websites/:id/werk", async (req) => { const r = rijVan(uid(req), req.params.id); return { ...uit(r), gehad: JSON.parse(r.gehad) as string[] }; });
  app.post<Id>("/api/inkoop-websites/:id/pdf", async (req) => {
    const me = uid(req), r = rijVan(me, req.params.id), deel = await req.file({ limits: { fileSize: MAX } }); if (!deel) throw fail(400, "Er kwam geen bestand mee.");
    const inhoud = await deel.toBuffer(); if (inhoud.subarray(0, 1024).indexOf("%PDF-") < 0) throw fail(400, "Dit is geen pdf.");
    const sha = crypto.createHash("sha256").update(inhoud).digest("hex");
    if (db.prepare("SELECT 1 FROM inkoop_opgehaald WHERE user_id = ? AND sha256 = ?").get(me, sha)) return [{ nieuw: false }];
    let naam = `${r.naam}.pdf`; try { const n = cleanName((deel.filename || "").replace(/\.pdf$/i, "").slice(0, 100)); if (/[\p{L}\d]/u.test(n)) naam = cleanName(`${n.toLowerCase().startsWith(r.naam.toLowerCase().split(" ")[0]) ? "" : `${r.naam} `}${n}.pdf`); } catch { /* dan de naam van de website */ }
    const map = adminMap(me, ["Binnen"], zaakVan(me, "inkoopsite", r.id)), f = await legNeer(me, inhoud, map, freeName(me, map, naam, false));
    db.prepare("INSERT OR IGNORE INTO inkoop_opgehaald (user_id, sha256, website_id, file_id, gemaakt) VALUES (?,?,?,?,?)").run(me, sha, r.id, f.id, Date.now());
    return [{ nieuw: true }];
  });
  app.post<Id & { Body: { reden: Reden; nieuw: number; gehad: string[]; volledig: boolean } }>("/api/inkoop-websites/:id/klaar", { schema: { body: object({ reden: { enum: [...REDENEN] }, nieuw: integer(0, 1000), gehad: { type: "array", maxItems: 1000, items: { type: "string", pattern: "^[0-9a-f]{1,16}$" } }, volledig: { type: "boolean" } }, ["reden", "nieuw", "gehad", "volledig"]) } }, async (req) => {
    const me = uid(req), r = rijVan(me, req.params.id), b = req.body, nu = Date.now(), gehad = [...new Set([...b.gehad, ...(JSON.parse(r.gehad) as string[])])].slice(0, 1000);
    db.prepare("UPDATE inkoop_websites SET geprobeerd=?, gelukt=CASE WHEN ? = '' THEN ? ELSE gelukt END, reden=?, nieuw=?, gehad=?, volledig=MAX(volledig, ?) WHERE id=?").run(nu, b.reden, nu, b.reden, b.nieuw, JSON.stringify(gehad), b.volledig ? 1 : 0, r.id);
    if (ZELF.has(b.reden) && r.reden !== b.reden) { const taal = taalVoor(me); meld(me, "werk.website", { titel: vertaalBericht(taal, "Facturen ophalen lukt niet"), tekst: r.naam, link: "werk/inkoop/websites", sleutel: `website:${r.id}:${dagVan(nu)}`, vertaald: true }); }
    if (b.nieuw) void drainInkoop().catch(() => {});
    return uit(rijVan(me, r.id));
  });
  /** De app wacht op een code. Alleen als je dat zelf zo koos, en alleen uit mail van de website zelf. */
  app.get<Id & { Querystring: { sinds: number } }>("/api/inkoop-websites/:id/code", { schema: { querystring: object({ sinds: integer(0) }, ["sinds"]) } }, async (req, reply) => {
    const me = uid(req), o = opzetVan(rijVan(me, req.params.id)), mag = alleDomeinen(o); reply.header("Cache-Control", "no-store"); if (o.code !== "mail") return { code: null };
    const vakken = [me, ...postvakkenVan(me).map((p) => p.id)], sinds = Math.max(req.query.sinds, Date.now() - 15 * 6e4);
    const rijen = db.prepare(`SELECT subject, body_text, from_addr FROM messages WHERE user_id IN (${vakken.map(() => "?").join(",")}) AND date >= ? AND folder = 'inbox' ORDER BY date DESC LIMIT 20`).all(...vakken, sinds) as { subject: string | null; body_text: string | null; from_addr: string | null }[];
    for (const m of rijen) { const d = hoofddomein((m.from_addr ?? "").split("@")[1] ?? ""), code = mag.includes(d) ? codeUit(`${m.subject ?? ""}\n${m.body_text ?? ""}`) : null; if (code) return { code }; }
    return { code: null };
  });
}
