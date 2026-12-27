/**
 * Signalen: webpagina's en nieuwsfeeds die de cloud regelmatig nakijkt op iets nieuws, zo nodig alleen met bepaalde woorden erin.
 * De cloud haalt de pagina zelf op; er zit geen andere dienst tussen. Wat er de eerste keer al staat is oud nieuws.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../../auth.js";
import { integer, list, object, string } from "../../apiContract.js";
import { runtime } from "../../cluster/runtime.js";
import { isNotLeader } from "../../cluster/fence.js";
import { registreerOnderdeel } from "../../gebruik/index.js";
import { lees as leesMeldingen } from "../../meldingen/instellingen.js";
import { meld, registreerSoort } from "../../meldingen/index.js";
import { vertaalOm } from "../../taal/berichten.js";
import { taalVoor } from "../../taal/gebruiker.js";
import { haalOp, veiligAdres } from "../../veiligophalen.js";
import { bak, beschermd, blocked, gebruikersMet, mis, nietGevonden, UUR, type Ding } from "../bak.js";
import { datumUit, leesFeed, leesHtml, past, slak, stukje, type Link } from "./pagina.js";

const DEEL = "signalen", MAX_BRONNEN = 40, MAX_BERICHTEN = 500, MAX_GEZIEN = 3000, PER_KEER = 6;
export const ELKE = [1, 3, 6, 12, 24, 168];
registreerOnderdeel({ id: DEEL, naam: "Signalen", uitleg: "Houdt websites voor je in de gaten en meldt wat nieuw is, bijvoorbeeld alleen met bepaalde woorden.", voor: [], label: "prive", pakket: "persoonlijk", icoon: "bel", scherm: true,
  kan: ["Alleen berichten met woorden die jij kiest", "Zelf kiezen hoe vaak er gekeken wordt"],
  gegevens: "Je cloud bezoekt zelf de websites die je volgt.",
});
registreerSoort({ id: "signalen.nieuw", onderdeel: "persoonlijk", deel: DEEL, naam: "Iets nieuws op een website", uitleg: "Voor de websites die je bij Signalen volgt.", direct: true });
registreerSoort({ id: "signalen.stuk", onderdeel: "persoonlijk", deel: DEEL, naam: "Een website is niet meer te lezen", uitleg: "Als het drie keer achter elkaar niet lukt.", standaard: { telefoon: false, computer: false, belang: "stil" },
  doen: ["Open de website zelf. Is het adres veranderd? Vul dan het nieuwe in bij Signalen.", "Doet de website het even niet? Dan gaat het later vanzelf weer verder."], knop: "Naar Signalen" });

export interface Bron { naam: string; adres: string; woorden: string[]; alleen: string; elke: number; melden: boolean; aan: boolean; gelukt: number; gekeken: number; fouten: number; fout: string; links: number }
export interface Bericht { bron: string; bronNaam: string; titel: string; tekst: string; adres: string; dag: string; tijd: string; open: boolean }
export const bronnen = bak<Bron>(DEEL, "bron"), berichten = bak<Bericht>(DEEL, "bericht");

const hash = (s: string) => crypto.createHash("sha256").update(s).digest("base64url").slice(0, 16);
export const aanDeBeurt = (b: Bron) => (!b.aan ? Infinity : b.fouten ? b.gekeken + Math.min(b.elke, Math.min(6, b.fouten)) * UUR : b.gekeken + b.elke * UUR);

/** Welke links zijn nieuw? Wat niet bij de woorden past geldt meteen als gezien; van wat wel past hooguit `max` per keer. */
export function watIsNieuw(b: Pick<Bron, "woorden" | "alleen">, links: Link[], gezien: Set<string>, max = PER_KEER): Link[] {
  const uit: Link[] = [];
  for (const l of links) {
    const h = hash(l.adres);
    if (b.alleen && !l.adres.startsWith(b.alleen) || gezien.has(h)) continue;
    if (past(`${l.titel} ${slak(l.adres)}`, b.woorden)) { if (uit.length >= max) continue; uit.push(l); }
    gezien.add(h);
  }
  return uit;
}

const ACCEPT = "text/html, application/rss+xml, application/atom+xml, application/xml;q=0.8, */*;q=0.1";
async function haalLinks(adres: string): Promise<{ titel: string; links: Link[] }> {
  const r = await haalOp(adres, { accept: ACCEPT, max: 5 * 1024 ** 2, tijd: 20_000 });
  if (r.status === 404 || r.status === 410) throw mis("Deze pagina bestaat niet (meer)");
  if (r.status !== 200) throw mis("Deze website laat zich nu niet lezen");
  const feed = leesFeed(r.tekst), pagina = feed ?? leesHtml(r.tekst, adres);
  if (!pagina.links.length) throw mis("Op deze pagina staan geen berichten om te volgen. Kies de pagina met het overzicht van het nieuws.");
  return pagina;
}
/** De tekst van het bericht zelf, voor een stukje en de datum. Lukt dat niet, dan is de titel genoeg. */
async function verdiep(b: Bron, l: Link, nu: number, tz: string): Promise<Pick<Bericht, "titel" | "tekst" | "dag" | "tijd">> {
  const vandaag = new Date(nu).toLocaleDateString("sv-SE", { timeZone: tz }), titel = l.titel || slak(l.adres) || l.adres;
  try {
    const r = await haalOp(l.adres, { accept: "text/html", max: 3 * 1024 ** 2, tijd: 10_000 });
    if (r.status === 200 && /html/i.test(r.type)) {
      const { tekst } = leesHtml(r.tekst, l.adres), vanaf = Math.max(0, tekst.indexOf(titel.slice(0, 40)));
      return { titel, tekst: stukje(tekst.slice(vanaf), b.woorden), ...datumUit(`${titel}. ${tekst.slice(vanaf)}`, vandaag) };
    }
  } catch { /* alleen de titel */ }
  return { titel, tekst: "", ...datumUit(titel, vandaag) };
}

export async function kijkNa(d: Ding<Bron>, nu = Date.now()): Promise<void> {
  const taal = taalVoor(d.user);
  const bewaar = (wat: Partial<Bron>, data?: string) => { const vers = bronnen.haal(d.user, d.id); return !!vers && bronnen.zet(d.user, d.id, { ...vers.kort, gekeken: nu, ...wat }, { data }); };
  try {
    const { links } = await haalLinks(d.kort.adres), eerste = !d.kort.gelukt;
    const gezien = new Set<string>(JSON.parse(bronnen.data(d.user, d.id) || "[]"));
    const nieuw = watIsNieuw(d.kort, links, gezien, eerste ? Infinity : PER_KEER), tz = leesMeldingen(d.user).tz;
    const vol = [];
    if (!eerste) for (const l of nieuw) vol.push({ l, b: await verdiep(d.kort, l, nu, tz) });
    if (!bewaar({ gelukt: nu, fouten: 0, fout: "", links: links.filter((l) => l.adres.startsWith(d.kort.alleen)).length }, JSON.stringify([...gezien].slice(-MAX_GEZIEN)))) return;
    for (const { l, b } of vol) {
      const sleutel = hash(l.adres);
      if (berichten.opSleutel(d.user, sleutel)) continue; // al gevonden via een andere bron
      const id = berichten.maak(d.user, { bron: d.id, bronNaam: d.kort.naam, adres: l.adres, open: true, ...b }, { sleutel, moment: nu });
      if (d.kort.melden) meld(d.user, "signalen.nieuw", { titel: b.titel, tekst: d.kort.naam, link: `deel/${DEEL}/${id}`, sleutel: `signaal:${id}`, vertaald: true }, nu);
    }
    for (const oud of berichten.lijst(d.user, 10_000).slice(MAX_BERICHTEN)) berichten.wis(d.user, oud.id);
  } catch (e) {
    if (isNotLeader(e)) return;
    const bekend = (e as { statusCode?: number }).statusCode, fout = bekend ? (e as Error).message : "Deze website is niet te lezen", fouten = d.kort.fouten + 1;
    if (!bekend) console.error("signalen:", (e as Error).message);
    if (bewaar({ fouten, fout }) && fouten === 3) meld(d.user, "signalen.stuk", { titel: vertaalOm(taal, (vast) => `Signalen kan ${vast(d.kort.naam)} niet meer lezen`), tekst: vertaalOm(taal, () => fout), link: `deel/${DEEL}`, sleutel: `signaalstuk:${d.id}:${nu}`, vertaald: true }, nu);
  }
}

let bezig = false;
export async function signaalRonde(nu = Date.now()) {
  if (bezig || !runtime.isLeader() || blocked()) return;
  bezig = true;
  try {
    const wie = gebruikersMet(DEEL);
    if (wie.size) for (const d of bronnen.alles().filter((x) => wie.has(x.user) && aanDeBeurt(x.kort) <= nu).slice(0, 10)) await kijkNa(d, nu);
  } finally { bezig = false; }
}

export function signaalRoutes(app: FastifyInstance) {
  beschermd(app, DEEL);
  const velden = { naam: string(80), adres: { ...string(2000), minLength: 1 }, woorden: list(string(60), 20), alleen: string(2000), elke: { ...integer(1, 168), enum: ELKE }, melden: { type: "boolean" }, aan: { type: "boolean" } };
  type Invoer = Partial<Pick<Bron, "naam" | "woorden" | "alleen" | "elke" | "melden" | "aan">> & { adres: string };
  function controleer(b: Invoer) {
    const u = veiligAdres(/^[a-z]+:/i.test(b.adres.trim()) ? b.adres : `https://${b.adres.trim()}`); let alleen = "";
    if (b.alleen?.trim()) { const a = veiligAdres(b.alleen); if (a.hostname.replace(/^www\./, "") !== u.hostname.replace(/^www\./, "")) throw mis("Het begin van de links moet op dezelfde website staan"); alleen = a.href; }
    const woorden = [...new Map((b.woorden ?? []).map((w) => w.trim()).filter((w) => w.length > 1).map((w) => [w.toLowerCase(), w])).values()];
    return { adres: u.href, alleen, woorden, naam: b.naam?.trim() || u.hostname.replace(/^www\./, ""), elke: b.elke ?? 6, melden: b.melden ?? true, aan: b.aan ?? true };
  }
  app.get("/api/signalen", async (req) => ({ berichten: berichten.lijst(uid(req), MAX_BERICHTEN).map((d) => ({ id: d.id, gevonden: d.moment, ...d.kort })), bronnen: bronnen.lijst(uid(req)).map((d) => ({ id: d.id, ...d.kort })).sort((a, b) => a.naam.localeCompare(b.naam)) }));
  app.post<{ Body: Invoer }>("/api/signalen/bronnen", { schema: { body: object(velden, ["adres"]) } }, async (req) => {
    const ik = uid(req), b = controleer(req.body);
    if (bronnen.aantal(ik) >= MAX_BRONNEN) throw mis("Je kunt hooguit 40 websites volgen");
    const id = bronnen.maak(ik, { ...b, gelukt: 0, gekeken: 0, fouten: 0, fout: "", links: 0 });
    await kijkNa(bronnen.haal(ik, id)!);
    // Lukt het de eerste keer niet, dan is het adres waarschijnlijk fout: niets bewaren, wel zeggen wat er is.
    const na = bronnen.haal(ik, id)!;
    if (na.kort.fout) { bronnen.wis(ik, id); throw mis(na.kort.fout); }
    return { id, links: na.kort.links };
  });
  app.put<{ Params: { id: string }; Body: Invoer }>("/api/signalen/bronnen/:id", { schema: { body: object(velden, ["adres"]) } }, async (req) => {
    const ik = uid(req), d = bronnen.haal(ik, req.params.id); if (!d) throw nietGevonden();
    const b = controleer(req.body), opnieuw = b.adres !== d.kort.adres || b.alleen !== d.kort.alleen || JSON.stringify(b.woorden) !== JSON.stringify(d.kort.woorden);
    bronnen.zet(ik, d.id, { ...d.kort, ...b, ...(opnieuw ? { gelukt: 0, fouten: 0, fout: "" } : {}) }, opnieuw ? { data: "" } : {});
    if (opnieuw) await kijkNa(bronnen.haal(ik, d.id)!);
    return { id: d.id, ...bronnen.haal(ik, d.id)?.kort };
  });
  app.delete<{ Params: { id: string } }>("/api/signalen/bronnen/:id", async (req) => { if (!bronnen.wis(uid(req), req.params.id)) throw nietGevonden(); return { ok: true }; });
  app.post<{ Params: { id: string } }>("/api/signalen/bronnen/:id/nu", async (req) => {
    const ik = uid(req), d = bronnen.haal(ik, req.params.id); if (!d) throw nietGevonden();
    if (Date.now() - d.kort.gekeken > 30_000) await kijkNa(d);
    return { id: d.id, ...bronnen.haal(ik, d.id)?.kort };
  });
  app.patch<{ Params: { id: string }; Body: { open: boolean } }>("/api/signalen/:id", { schema: { body: object({ open: { type: "boolean" } }, ["open"]) } }, async (req) => {
    const ik = uid(req), d = berichten.haal(ik, req.params.id); if (!d) throw nietGevonden();
    berichten.zet(ik, d.id, { ...d.kort, open: req.body.open }); return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/signalen/:id", async (req) => { if (!berichten.wis(uid(req), req.params.id)) throw nietGevonden(); return { ok: true }; });
}
