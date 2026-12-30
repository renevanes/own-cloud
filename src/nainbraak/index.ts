/**
 * Na een inbraak begon je cloud opnieuw met nieuwe sleutels. Hier staat wat hij toen zelf al deed (start.ts), en wat de eigenaar nog doet: alles wat ook
 * buiten deze cloud geldt, zoals de sleutel van je domein of het wachtwoord van een ander postvak. Dat kan de cloud niet voor je vervangen.
 *
 * Alleen wat er echt is staat op de lijst. Kan de cloud zien dat iets gedaan is, dan verdwijnt het vanzelf; de rest vinkt de eigenaar af.
 */
import type { FastifyInstance } from "fastify";
import { domain } from "../adres.js";
import { object, string } from "../apiContract.js";
import { requireOwner } from "../auth.js";
import { dienst } from "../koppelingen/basis.js";
import { db, getSetting, setSetting } from "../db.js";
import { overzicht } from "../rollen/toegang.js";
import { hasMfa } from "../security/account.js";
import { OWNER_ID, userRow } from "../users.js";
import { thuisGeldt } from "../zekerheid/kopiestand.js";
import { INBRAAK, type NaInbraak } from "./start.js";

export interface Punt { id: string; titel: string; uitleg: string; /** Het adres van het scherm waar je het regelt. */ naar: string | null; gedaan: boolean; /** De cloud ziet zelf wanneer het klaar is. */ vanzelf: boolean }

export const stand = (): NaInbraak | null => { try { return JSON.parse(getSetting(INBRAAK) || "null") as NaInbraak | null; } catch { return null; } };
const bewaar = (s: NaInbraak) => setSetting(INBRAAK, JSON.stringify(s));
const tel = (sql: string) => (db.prepare(sql).pluck().get() as number);
/** Hooguit vier namen, dan "en nog 3". */
const opsomming = (l: string[]) => { const u = [...new Set(l)]; return u.length > 4 ? `${u.slice(0, 4).join(", ")} en nog ${u.length - 4}` : u.join(", "); };
const dnsBij = (): { type?: string; alleenAdressen?: boolean }[] => { try { return (JSON.parse(getSetting("admin_config") || "{}") as { dns?: { type?: string }[] }).dns ?? []; } catch { return []; } };

export function punten(s: NaInbraak): Punt[] {
  const uit: Punt[] = [], o = overzicht();
  const zelf = (id: string, titel: string, uitleg: string, naar: string | null = null) => void uit.push({ id, titel, uitleg, naar, gedaan: s.gedaan.includes(id), vanzelf: false });
  const mensen = s.mensen.filter((id) => userRow(id)?.status === "invited" && !userRow(id)?.password_hash).length;
  if (s.mensen.length) uit.push({ id: "mensen", titel: mensen === 1 ? "Eén persoon kan nog niet inloggen" : mensen ? `${mensen} mensen kunnen nog niet inloggen` : "Iedereen heeft een nieuw wachtwoord", uitleg: "Maak bij Gebruikers een nieuwe uitnodiging en geef die zelf door. Daarmee kiest iemand een nieuw wachtwoord.", naar: "#instellingen/gebruikers", gedaan: !mensen, vanzelf: true });
  if (s.tweestap.includes(OWNER_ID)) uit.push({ id: "tweestap", titel: "Zet je tweede inlogstap weer aan", uitleg: "De oude code kan bekend zijn, dus die geldt niet meer. Maak een nieuwe in je authenticator-app.", naar: "#instellingen/beveiliging", gedaan: hasMfa(OWNER_ID), vanzelf: true });
  zelf("aanbieder", "Trek de oude sleutels in bij je aanbieders", "Ook die van je oude opslag, zodra alles over is. Wil je de inbraak laten onderzoeken, laat de oude servers dan uit staan en gooi ze pas daarna weg.");
  const nas = thuisGeldt();
  if (nas.aan) uit.push({ id: "nas", titel: "Koppel je NAS opnieuw, met een nieuwe map", uitleg: "Maak bij Kopie thuis een nieuw wachtwoord en kies op je NAS een lege map. Laat de oude map staan: daar zit je cloud van voor de inbraak in. Die gaat alleen open met je oude herstelblad.", naar: "#instellingen/thuiskopie", gedaan: !nas.verlopen, vanzelf: true });
  if (s.kastje) zelf("kastje", "Meld je kastje thuis opnieuw aan", "Open de app als je thuis bent en zeg dat het kastje van jou is. Kies daarna dezelfde schijf. Wat er al op staat blijft staan, en gaat alleen open met je oude herstelblad.", "#instellingen/thuiskopie");
  const dns = dnsBij();
  if (dns.length) zelf("domein", "Vervang de sleutel van je domein", "Daarmee past je cloud je adressen aan. Maak een nieuwe, vul hem in bij Aanbieders en trek de oude in.", "#instellingen/clouds");
  if (domain() && (!dns.length || dns.every((d) => d.alleenAdressen))) zelf("handtekening", "Zet de nieuwe handtekening van je mail bij je domein", "Je cloud ondertekent je mail met een nieuwe sleutel. Welke regel je aanpast, staat bij Gezondheid.", "#instellingen/gezondheid");
  if (tel("SELECT COUNT(*) FROM settings WHERE value != '' AND (key IN ('gmail_password', 'mail_relay', 'mailkopie_bronnen') OR substr(key, 1, 16) = 'mailkopie_token_')"))
    zelf("postvakken", "Vervang de wachtwoorden van je andere postvakken", "Zoals het app-wachtwoord van Gmail. Trek het oude daar in, en vul hier het nieuwe in.", "#instellingen/mailover");
  const diensten = [...(db.prepare("SELECT dienst FROM koppelingen").pluck().all() as string[]).map((d) => dienst(d)?.naam ?? d), ...(tel("SELECT COUNT(*) FROM spotify_koppeling WHERE sleutel IS NOT NULL") ? ["Spotify"] : [])];
  if (diensten.length) zelf("koppelingen", "Vernieuw je koppelingen", `Trek de toegang in bij de dienst zelf, en koppel daarna opnieuw: ${opsomming(diensten)}.`, "#instellingen/koppelingen");
  if (o.apps.length) zelf("apps", "Vernieuw de sleutels van je apps", `Deze apps kunnen een eigen sleutel hebben: ${opsomming(o.apps.map((a) => a.naam))}.`, "#meer");
  if (tel("SELECT COUNT(*) FROM seintjes")) zelf("seintjes", "Vernieuw je seintjes", "Het andere programma herkent je cloud aan een geheim. Maak het seintje opnieuw, dan krijgt het een nieuw.", "#instellingen/seintjes");
  if (tel("SELECT COUNT(*) FROM webtaak_sessies")) zelf("webtaken", "Log bij websites opnieuw in", "Je cloud was daar voor je ingelogd. Log op die websites overal uit, en verander je wachtwoord.", "#deel/webtaken");
  if (tel("SELECT COUNT(*) FROM inlog_aanbieders")) zelf("inloggen", "Vervang het geheim van je bedrijfsaccount", "Maak bij Microsoft of Google een nieuw geheim voor deze cloud, en trek het oude in.", "#instellingen/inloggen");
  if (o.clouds.length) zelf("clouds", "Koppel opnieuw met andere clouds", `Zij herkennen je cloud aan een sleutel die bekend kan zijn: ${opsomming(o.clouds.map((c) => c.host))}.`, "#instellingen/verbonden");
  if (tel("SELECT COUNT(*) FROM kluis_items")) zelf("kluis", "Verander je kluiswachtwoord", "Je kluis zelf was niet te lezen. Maar wat je opende terwijl er iemand meekeek, kan die gezien hebben. Vervang die wachtwoorden ook.", "/kluis/");
  if (o.links.length) zelf("links", "Loop je links naar buiten na", o.links.length === 1 ? "Er werkt nu één link. Die kan de inbreker gezien hebben." : `Er werken nu ${o.links.length} links. Die kan de inbreker gezien hebben.`, "#instellingen/toegang");
  zelf("datalek", "Kijk of je een datalek moet melden", "Stonden er gegevens van anderen in je cloud, zoals van klanten? Dan moet je dat vaak binnen 72 uur melden. Bij Compliance staat hoe.", "#instellingen/compliance");
  return uit;
}
/** Hoeveel er nog openstaat; null als er niets is gebeurd, of als de eigenaar de lijst afsloot. */
export function nogNaInbraak(): number | null {
  const s = stand(); return !s || s.klaar ? null : punten(s).filter((p) => !p.gedaan).length;
}

export function inbraakRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  const lijst = () => { const s = stand(); return s && !s.klaar ? { at: s.at, punten: punten(s) } : { at: null, punten: [] }; };
  app.get("/api/inbraak", async () => lijst());
  app.put<{ Body: { id: string; gedaan: boolean } }>("/api/inbraak", { schema: { body: object({ id: string(20), gedaan: { type: "boolean" } }, ["id", "gedaan"]) } }, async (req, reply) => {
    const s = stand(), p = s && !s.klaar ? punten(s).find((x) => x.id === req.body.id && !x.vanzelf) : undefined;
    if (!s || !p) return reply.code(404).send({ error: "Dit staat niet meer op je lijst" });
    bewaar({ ...s, gedaan: [...s.gedaan.filter((x) => x !== p.id), ...(req.body.gedaan ? [p.id] : [])] });
    return lijst();
  });
  /** De lijst weg. Dat kan pas als alles gedaan is: wat openstaat is een sleutel die iemand anders nog heeft. */
  app.delete("/api/inbraak", async (_req, reply) => {
    const s = stand(); if (!s) return lijst();
    if (punten(s).some((p) => !p.gedaan)) return reply.code(409).send({ error: "Er staat nog iets open op je lijst" });
    bewaar({ ...s, klaar: Date.now() });
    return lijst();
  });
}
