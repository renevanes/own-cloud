/**
 * Alles van een kwartaal bij elkaar voor je boekhouder. De facturen staan al in Bestanden, in Administratie/<jaar>/Kwartaal <n>; hier
 * komen er twee lijsten bij. Downloaden en delen met een link gaat daarna zoals bij elke andere map. Vanaf de tiende na elk kwartaal (of
 * elke maand) zetten we dat vanzelf klaar en krijg je een melding. Er gaat niets vanzelf de deur uit: de mail verstuur je zelf.
 */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object } from "../apiContract.js";
import { INKOOP_FEATURE } from "../bestanden/bewaard.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { hier, inZaak, meerZaken, moetZaak, openZaak, zaakSleutel } from "../omgevingen/zaken.js";
import { adminMap, eigenFacturen, legNeer } from "../inkoop/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { taalVan } from "../taal/index.js";
import { listUsers } from "../users.js";
import { csv, fail, werkSetup } from "../werk/basis.js";
import { periode } from "./btw.js";
import { linksOn } from "../bestanden/linksaan.js";
import { getFile } from "../bestanden/basis.js";

type Kwartaal = { jaar: number; kwartaal: number };
interface Inkoop { datum: string; leverancier: string; nummer: string; incl: number | null; btw: number | null; valuta: string; betaald: string | null; categorie: string; file_id: number | null; naam: string }
interface Verkoop { id: string; datum: string; nummer: string; soort: string; excl: number; btw: number; incl: number; kop: string; vervalt: string }
const inkoop = (me: number, van: string, tot: string) => db.prepare(`SELECT datum, leverancier, nummer, incl, btw, valuta, betaald, categorie, file_id, naam FROM inkoop WHERE user_id = ? AND status = 'goed' AND datum BETWEEN ? AND ?${hier(me, "inkoop", "inkoop.id")} ORDER BY datum, gemaakt`).all(me, van, tot) as Inkoop[];
const verkoop = (me: number, van: string, tot: string) => db.prepare(`SELECT id, datum, nummer, soort, excl, btw, incl, kop, vervalt FROM facturen WHERE user_id = ? AND definitief IS NOT NULL AND datum BETWEEN ? AND ?${hier(me, "maker", "maker")} ORDER BY datum, definitief`).all(me, van, tot) as Verkoop[];

registreerSoort({ id: "werk.aanleveren", onderdeel: "werk", naam: "Facturen voor je boekhouder", uitleg: "Vanaf de tiende na elk kwartaal of elke maand, als alles bij elkaar staat.", direct: true });

/** `per`: hoe vaak we het vanzelf klaarzetten. `mail`: het adres van je boekhouder. `gedaan`: de laatste periode die klaarstond. */
interface Keuze { per: "kwartaal" | "maand" | "nooit"; mail: string; gedaan?: string }
const sleutel = (me: number) => zaakSleutel(me, "aanleveren");
function keuze(me: number): Keuze {
  let k: Partial<Keuze> = {}; try { k = JSON.parse(getSetting(sleutel(me)) ?? "{}") as Partial<Keuze>; } catch { /* dan de gewone */ }
  return { per: "kwartaal", mail: "", ...k };
}
const dicht = () => runtime.featuresBlocked() || runtime.featureMissing(INKOOP_FEATURE);

/** De map van het kwartaal met alle facturen en twee lijsten; nog een keer vervangt de lijsten. */
async function zetKlaar(me: number, { jaar, kwartaal }: Kwartaal, taal: string): Promise<number> {
  const { van, tot } = periode(jaar, kwartaal), zeg = (s: string) => vertaalBericht(taal, s, { los: true }), geld = (n: number | null) => (n === null ? "" : n / 100);
  const i = inkoop(me, van, tot), v = verkoop(me, van, tot); if (!i.length && !v.length) throw fail(409, "In dit kwartaal staan geen facturen.");
  // Een factuur uit een ander programma heeft alleen een pdf als je die meebracht.
  const los = (f: Verkoop) => !db.prepare("SELECT 1 FROM bewaard WHERE wat = ? UNION ALL SELECT 1 FROM factuur_oud WHERE factuur_id = ?").get(`factuur:${f.id}`, f.id);
  // Een factuur van zonet staat misschien nog niet in de map.
  for (let ronde = 0; ronde < 20 && v.some(los); ronde++) await eigenFacturen(me, Date.now() + 20_000);
  if (v.some(los)) throw fail(503, "Je laatste facturen worden nog opgeborgen. Probeer het over een minuut opnieuw.");
  const map = adminMap(me, [String(jaar), `Kwartaal ${kwartaal}`]), min = (f: Verkoop, n: number) => (f.soort === "credit" ? -n : n) / 100;
  const lijst = (naam: string, koppen: string[], rijen: (string | number)[][]) => legNeer(me, Buffer.from(csv([koppen.map(zeg), ...rijen])), map, `${zeg(naam)}.csv`, true);
  if (v.length) await lijst("Lijst aan klanten", ["Datum", "Factuurnummer", "Klant", "Zonder btw", "Btw", "Met btw", "Vervaldatum"], v.map((f) => [f.datum, f.nummer, (JSON.parse(f.kop) as { aan: { naam: string } }).aan.naam, min(f, f.excl), min(f, f.btw), min(f, f.incl), f.vervalt ?? ""]));
  if (i.length) await lijst("Lijst van leveranciers", ["Datum", "Leverancier", "Factuurnummer", "Met btw", "Btw", "Munt", "Betaald op", "Soort", "Bestand"], i.map((f) => [f.datum, f.leverancier, f.nummer, geld(f.incl), geld(f.btw), f.valuta, f.betaald ?? "", f.categorie, (f.file_id && getFile(f.file_id)?.name) || f.naam]));
  return map;
}

/** De laatste periode die minstens tien dagen voorbij is; facturen van leveranciers komen vaak wat later. */
function laatste(per: "kwartaal" | "maand", nu: number) {
  const d = new Date(nu - 9 * 864e5), stap = per === "maand" ? 1 : 3, eind = new Date(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / stap) * stap, 0)), begin = new Date(Date.UTC(eind.getUTCFullYear(), eind.getUTCMonth() - stap + 1, 1));
  return { van: begin.toISOString().slice(0, 10), tot: eind.toISOString().slice(0, 10), jaar: eind.getUTCFullYear(), kwartaal: Math.floor(eind.getUTCMonth() / 3) + 1 };
}

/** Voor één persoon, of voor één van zijn bedrijven. */
async function vanzelf(me: number, nu: number) {
  const k = keuze(me); if (k.per === "nooit") return;
  // Een periode van lang geleden laten we met rust: die is al bij de boekhouder.
  const p = laatste(k.per, nu), z = openZaak(me); if ((k.gedaan ?? "") >= p.tot || nu - Date.parse(p.tot) > 45 * 864e5) return;
  if (!inkoop(me, p.van, p.tot).length && !verkoop(me, p.van, p.tot).length) return;
  try {
    const taal = taalVoor(me), zeg = (s: string) => vertaalBericht(taal, s, { los: true }); await zetKlaar(me, p, taal);
    setSetting(sleutel(me), JSON.stringify({ ...keuze(me), gedaan: p.tot }));
    meld(me, "werk.aanleveren", { titel: zeg("Je facturen staan bij elkaar"), tekst: `${z ? `${z.naam}: ` : ""}${zeg("Tik om ze naar je boekhouder te sturen.")}`, vertaald: true, link: `werk/aanleveren/${p.jaar}-${p.kwartaal}`, sleutel: `aanleveren:${p.tot}${z && z.maker !== me ? `:${z.id}` : ""}` }, nu);
  } catch (e) { console.error("aanleveren:", (e as Error).message); }
}

let bezig = false;
/** Elk uur: staat er een periode klaar om bij elkaar te zetten? Lukt het niet, dan proberen we het een uur later weer. */
export async function aanleverRonde(nu = Date.now()): Promise<void> {
  if (bezig || !runtime.isLeader() || dicht() || !onderdeelAan("werk")) return; bezig = true;
  try {
    for (const { id: me } of listUsers().filter((u) => u.status === "active" && onderdeelAan("werk", u.id))) {
      const l = meerZaken(me); if (l.length) for (const z of l) await inZaak(me, z.id, () => vanzelf(me, nu)); else await vanzelf(me, nu);
    }
  } finally { bezig = false; }
}

export function aanleverRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req) => { moetZaak(uid(req)); });
  const vraag = object({ jaar: integer(2000, 2100), kwartaal: integer(1, 4) }, ["jaar", "kwartaal"]);
  app.get<{ Querystring: Kwartaal }>("/api/aanleveren", { schema: { querystring: vraag } }, async (req) => {
    const me = uid(req), { van, tot } = periode(req.query.jaar, req.query.kwartaal), tel = (sql: string) => db.prepare(sql).pluck().get(me, van, tot) as number;
    return { inkoop: inkoop(me, van, tot).length, verkoop: verkoop(me, van, tot).length, linksAan: linksOn(), per: keuze(me).per, mail: keuze(me).mail,
      nakijken: tel(`SELECT COUNT(*) FROM inkoop WHERE user_id = ? AND status = 'nieuw' AND (datum IS NULL OR datum BETWEEN ? AND ?)${hier(me, "inkoop", "inkoop.id")}`), concepten: tel(`SELECT COUNT(*) FROM facturen WHERE user_id = ? AND definitief IS NULL AND COALESCE(datum, tot) BETWEEN ? AND ?${hier(me, "maker", "maker")}`) };
  });
  app.post<{ Body: Kwartaal }>("/api/aanleveren", { schema: { body: vraag } }, async (req) => {
    if (dicht()) throw fail(503, "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien.");
    return { map: await zetKlaar(uid(req), req.body, taalVan(req)) };
  });
  app.put<{ Body: { per?: Keuze["per"]; mail?: string } }>("/api/aanleveren/keuze", { schema: { body: object({ per: { type: "string", enum: ["kwartaal", "maand", "nooit"] }, mail: { type: "string", maxLength: 200 } }) } }, async (req) => {
    const me = uid(req), k = keuze(me), mail = (req.body.mail ?? k.mail).trim();
    const [naam, domein, ...meer] = mail.split("@");
    if (mail && (!naam || meer.length || /[\s<>",;]/.test(mail) || !domein?.includes(".") || domein.split(".").some((d) => !d))) throw fail(400, "Dit is geen mailadres.");
    const nieuw = { ...k, per: req.body.per ?? k.per, mail }; setSetting(sleutel(me), JSON.stringify(nieuw)); return { per: nieuw.per, mail };
  });
}
