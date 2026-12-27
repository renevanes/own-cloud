/**
 * Pakketten volgen bij DHL, PostNL, DPD en GLS. De cloud vraagt de stand alleen bij de vervoerder zelf, met de volgcode en waar nodig
 * de postcode. Nieuwe pakketten haalt hij uit je eigen mail; daarvan bewaart hij alleen het onderwerp en de afzender, als naam.
 */
import type { FastifyInstance } from "fastify";
import { uid } from "../../auth.js";
import { integer, object, string } from "../../apiContract.js";
import { runtime } from "../../cluster/runtime.js";
import { isNotLeader } from "../../cluster/fence.js";
import { db } from "../../db.js";
import { registreerOnderdeel } from "../../gebruik/index.js";
import { lees as leesMeldingen } from "../../meldingen/instellingen.js";
import { meld, registreerSoort } from "../../meldingen/index.js";
import { vertaalOm } from "../../taal/berichten.js";
import { taalVoor } from "../../taal/gebruiker.js";
import { streek } from "../../taal/index.js";
import { haalOp } from "../../veiligophalen.js";
import { bak, beschermd, blocked, DAG, gebruikersMet, instellingen, MIN, mis, nietGevonden, UUR, type Ding } from "../bak.js";
import { code as netteCode, codesUit, land as netLand, postcode as nettePostcode, postcodeNodig, raad, VERVOERDERS, vanVervoerder, webadres, type Vervoerder } from "./code.js";
import { dagVan, leesStand, momenten, schoon, vraagAdres, type Stand } from "./stand.js";

export const DEEL = "pakketten", MAX = 100;
registreerOnderdeel({ id: DEEL, naam: "Pakketten", uitleg: "Volgt je pakketten van DHL, PostNL, DPD en GLS, en vindt ze vanzelf in je mail.", voor: [], label: "prive", pakket: "persoonlijk", icoon: "pakket", scherm: true,
  kan: ["Nieuwe pakketten komen vanzelf uit je mail", "Zien wanneer de bezorger komt"],
  gegevens: "Je cloud vraagt de stand op bij de bezorger, met de code van je pakket en als dat moet je postcode.",
});
registreerSoort({ id: "pakketten.moment", onderdeel: "persoonlijk", deel: DEEL, naam: "Nieuws over je pakket", uitleg: "Het bezorgmoment is bekend, de bezorger is onderweg, het ligt klaar of het is bezorgd.", direct: true });

export interface Zending { vervoerder: Vervoerder; code: string; postcode: string; land: string; naam: string; bron: "hand" | "mail"; gekeken: number; fouten: number; fout: string; klaar: number; stand: Stand | null }
export const zendingen = bak<Zending>(DEEL, "zending");
/** Zelf weggehaald of opgeruimd: komt niet terug uit de mail. */
const weg = bak<Record<string, never>>(DEEL, "weg");
export const keuzes = instellingen(DEEL, { postcode: "", mail: true, bewaar: 14, mailTot: 0 });
export const BEWAAR = [0, 3, 7, 14, 30];

/** Na zoveel dagen zonder bezorging kijken we niet meer vanzelf. Een retour is klaar als het een week stil is. */
const OPGEVEN = 45 * DAG, RETOUR_STIL = 7 * DAG;
const laatste = (s: Stand | null) => s?.gebeurtenissen[0]?.t ?? 0;
/** De eigen postcode gaat alleen naar een vervoerder die hem nodig heeft. */
export const postcodeVan = (z: Pick<Zending, "vervoerder" | "postcode">, eigen: string) => z.postcode || (postcodeNodig(z.vervoerder) ? eigen : "");
type Volgbaar = Pick<Zending, "vervoerder" | "postcode" | "gekeken" | "fouten" | "klaar" | "stand">;
/** Wanneer we weer bij de vervoerder kijken; Infinity = niet meer vanzelf. */
export function aanDeBeurt(z: Volgbaar, gemaakt: number, eigenPostcode: string, nu: number): number {
  const s = z.stand, fase = s?.fase;
  if (z.klaar || fase === "bezorgd" || fase === "retour" && nu - laatste(s) > RETOUR_STIL || nu - gemaakt > OPGEVEN) return Infinity;
  if (postcodeNodig(z.vervoerder) && !postcodeVan(z, eigenPostcode)) return Infinity;
  if (z.fouten) return z.gekeken + Math.min(6 * UUR, UUR * 2 ** Math.min(z.fouten - 1, 3));
  if (fase === "bezorger" || s?.van && dagVan(s.van) === dagVan(nu)) return z.gekeken + 20 * MIN;
  return z.gekeken + (fase === "voorgemeld" || fase === "afhaalpunt" ? 3 * UUR : UUR);
}
/** Sinds wanneer een zending klaar is; 0 = nog onderweg. */
export function klaarSinds(z: Volgbaar, gemaakt: number, nu: number): number {
  if (z.stand?.bezorgd) return z.stand.bezorgd;
  if (z.klaar) return z.klaar;
  const l = laatste(z.stand);
  return z.stand?.fase === "retour" && l && nu - l > RETOUR_STIL ? l : nu - gemaakt > OPGEVEN ? gemaakt + OPGEVEN : 0;
}

export function voegToe(userId: number, b: { vervoerder?: string; code: string; postcode?: string; land?: string; naam?: string }, bron: Zending["bron"]): { id: string; al: boolean } | null {
  const c = netteCode(b.code), v = (b.vervoerder || raad(c)) as Vervoerder, pc = nettePostcode(b.postcode);
  if (!c) throw mis("Dit is geen volgcode. Een volgcode heeft alleen letters en cijfers, 6 tot 40 tekens.");
  if (!Object.hasOwn(VERVOERDERS, v)) throw mis("Kies de vervoerder");
  if (b.postcode?.trim() && !pc) throw mis("Dit is geen postcode");
  const sleutel = `${v}:${c}`, al = zendingen.opSleutel(userId, sleutel), weggehaald = weg.opSleutel(userId, sleutel);
  if (al) {
    // Zelf opnieuw toevoegen zet hem weer bij Onderweg; een mail doet dat niet.
    if (bron === "hand" && al.kort.klaar) zendingen.zet(userId, al.id, { ...al.kort, klaar: 0 });
    return { id: al.id, al: true };
  }
  if (weggehaald) { if (bron === "mail") return null; weg.wis(userId, weggehaald.id); }
  if (zendingen.aantal(userId) >= MAX) throw mis("Er staan al 100 pakketten in de lijst. Haal er eerst een paar weg.");
  return { id: zendingen.maak(userId, { vervoerder: v, code: c, postcode: pc, land: netLand(b.land) || "NL", naam: schoon(b.naam, 80), bron, gekeken: 0, fouten: 0, fout: "", klaar: 0, stand: null }, { sleutel }), al: false };
}

// ───────── Bij de vervoerder kijken ─────────

/** Aan te passen door tests. */
export const bron = { adres: vraagAdres };
/** Een vervoerder mag alleen binnen zijn eigen site doorverwijzen: er staat een code en soms een postcode in het adres. */
const domein = (host: string) => host.toLowerCase().split(".").slice(-2).join(".");

const TEKST: Record<string, string> = { bezorger: "De bezorger is onderweg naar je toe", afhaalpunt: "Je pakket ligt klaar bij een afhaalpunt", bezorgd: "Je pakket is bezorgd", probleem: "Er is een probleem met de bezorging", retour: "Je pakket gaat terug naar de afzender" };
function vertel(userId: number, z: Zending, id: string, moment: string, nu: number) {
  const soort = moment.split(":")[0], taal = taalVoor(userId), tz = leesMeldingen(userId).tz, titel = z.naam || `${VERVOERDERS[z.vervoerder]} ${z.code}`;
  const uur = (t: number) => new Date(t).toLocaleTimeString(streek(taal), { hour: "2-digit", minute: "2-digit", timeZone: tz });
  const dag = (t: number) => new Date(t).toLocaleDateString(streek(taal), { weekday: "long", day: "numeric", month: "long", timeZone: tz });
  const s = z.stand!, tekst = vertaalOm(taal, (vast) => soort !== "eta" ? TEKST[soort] : s.tot ? `Komt ${vast(dag(s.van))} tussen ${vast(uur(s.van))} en ${vast(uur(s.tot))}` : `Komt ${vast(dag(s.van))}`);
  meld(userId, "pakketten.moment", { titel, tekst, link: `deel/${DEEL}/${id}`, sleutel: `pakket:${id}:${moment}`, vertaald: true }, nu);
}

/** Vraagt de stand op en bewaart hem. Lukt het niet, dan blijft de vorige stand staan. */
export async function kijkNa(d: Ding<Zending>, nu = Date.now()): Promise<void> {
  const eigen = keuzes.lees(d.user).postcode, adres = bron.adres(d.kort.vervoerder, d.kort.code, postcodeVan(d.kort, eigen), d.kort.land);
  if (!adres) return;
  const bewaar = (wat: Partial<Zending>) => {
    const vers = zendingen.haal(d.user, d.id); if (!vers) return null; // intussen weggehaald
    const z = { ...vers.kort, gekeken: nu, ...wat };
    return zendingen.zet(d.user, d.id, z) ? { oud: vers.kort, z } : null;
  };
  try {
    const thuis = domein(new URL(adres).hostname);
    const r = await haalOp(adres, { accept: "application/json", max: 2 * 1024 ** 2, tijd: 20_000, stap: (u) => { if (domein(u.hostname) !== thuis) throw mis("De vervoerder stuurt door naar een andere site"); } });
    if (r.status === 404) throw mis("De vervoerder kent deze code (nog) niet");
    if (r.status !== 200) throw mis("De vervoerder is nu niet te bereiken");
    const stand = leesStand(d.kort.vervoerder, r.tekst, d.kort.code), b = bewaar({ stand, fouten: 0, fout: "" });
    if (b) for (const m of momenten(b.oud.stand, stand)) vertel(d.user, b.z, d.id, m, nu);
  } catch (e) {
    if (isNotLeader(e)) return;
    if (!(e as { statusCode?: number }).statusCode) console.error("pakketten:", (e as Error).message);
    bewaar({ fouten: d.kort.fouten + 1, fout: (e as { statusCode?: number }).statusCode ? (e as Error).message : "De vervoerder is nu niet te bereiken" });
  }
}

// ───────── Uit je mail ─────────

/** Een ruwe eerste zeef; codesUit kijkt daarna echt. */
const WOORDEN = ["dhl", "postnl", "dpd", "gls"];
export function zoekInMail(userId: number, nu = Date.now()): number {
  const k = keuzes.lees(userId); if (!k.mail) return 0;
  const treffers = WOORDEN.map(() => "(subject LIKE ? OR body_text LIKE ? OR body_html LIKE ? OR from_addr LIKE ?)").join(" OR ");
  const tot = (db.prepare("SELECT MAX(id) FROM messages WHERE user_id = ?").pluck().get(userId) as number | null) ?? 0;
  if (tot <= k.mailTot) return 0;
  const rijen = db.prepare(`SELECT id, from_addr, from_name, subject, body_text, body_html FROM messages WHERE user_id = ? AND id > ? AND id <= ? AND date > ? AND folder IN ('inbox', 'archive') AND (${treffers}) ORDER BY id LIMIT 200`)
    .all(userId, k.mailTot, tot, nu - 14 * DAG, ...WOORDEN.flatMap((w) => Array(4).fill(`%${w}%`))) as { id: number; from_addr: string | null; from_name: string | null; subject: string | null; body_text: string | null; body_html: string | null }[];
  let nieuw = 0;
  for (const m of rijen) {
    const tekst = [m.subject, m.body_text?.slice(0, 60_000), m.body_html?.slice(0, 130_000)].join("\n"), van = schoon(m.from_name || m.from_addr), onderwerp = schoon(m.subject);
    for (const g of codesUit(tekst, vanVervoerder(m.from_addr ?? ""))) {
      if (zendingen.aantal(userId) >= MAX) return nieuw; // vol: later verder, zonder iets over te slaan
      if (voegToe(userId, { ...g, naam: [van, onderwerp].filter(Boolean).join(": ") }, "mail")?.al === false) nieuw++;
    }
  }
  keuzes.zet(userId, { mailTot: rijen.length === 200 ? rijen.at(-1)!.id : tot });
  return nieuw;
}

function ruimOp(userId: number, nu: number) {
  const { bewaar } = keuzes.lees(userId);
  if (bewaar) for (const d of zendingen.lijst(userId)) {
    const sinds = klaarSinds(d.kort, d.gemaakt, nu);
    if (sinds && nu - sinds > bewaar * DAG) haalWeg(d);
  }
}
function haalWeg(d: Ding<Zending>) {
  db.transaction(() => { zendingen.wis(d.user, d.id); if (!weg.opSleutel(d.user, d.sleutel)) weg.maak(d.user, {}, { sleutel: d.sleutel }); })();
}

let bezig = false;
/** Elke paar minuten, alleen op de leidende server. */
export async function pakketRonde(nu = Date.now()) {
  if (bezig || !runtime.isLeader() || blocked()) return;
  bezig = true;
  try {
    const wie = gebruikersMet(DEEL); if (!wie.size) return;
    for (const u of wie) { zoekInMail(u, nu); ruimOp(u, nu); }
    weg.ruim(nu - 60 * DAG); // de mail kijkt twee weken terug
    const pc = new Map([...wie].map((u) => [u, keuzes.lees(u).postcode]));
    const beurt = zendingen.alles().filter((d) => wie.has(d.user) && aanDeBeurt(d.kort, d.gemaakt, pc.get(d.user)!, nu) <= nu).slice(0, 25);
    for (const d of beurt) await kijkNa(d, nu);
  } finally { bezig = false; }
}

// ───────── Routes ─────────

export function pakketRoutes(app: FastifyInstance) {
  beschermd(app, DEEL);
  const toon = (d: Ding<Zending>, eigen: string, nu = Date.now()) => ({ id: d.id, ...d.kort, naam: d.kort.naam || VERVOERDERS[d.kort.vervoerder], bijgewerkt: d.kort.gekeken, gemaakt: d.gemaakt,
    klaar: !!klaarSinds(d.kort, d.gemaakt, nu), wacht: postcodeNodig(d.kort.vervoerder) && !postcodeVan(d.kort, eigen), adres: webadres(d.kort.vervoerder, d.kort.code, postcodeVan(d.kort, eigen), d.kort.land) });
  const alles = (ik: number) => {
    const { mailTot: _, ...k } = keuzes.lees(ik);
    return { items: zendingen.lijst(ik).map((d) => toon(d, k.postcode)), instellingen: k, vervoerders: VERVOERDERS };
  };
  const een = (ik: number, id: string) => { const d = zendingen.haal(ik, id); if (!d) throw nietGevonden(); return d; };

  app.get("/api/pakketten", async (req) => alles(uid(req)));
  /** Een code, een link van de vervoerder of een stuk tekst uit een bericht. */
  app.post<{ Body: { tekst: string; vervoerder?: string; postcode?: string; naam?: string } }>("/api/pakketten", {
    schema: { body: object({ tekst: { ...string(20_000), minLength: 1 }, vervoerder: { enum: Object.keys(VERVOERDERS) }, postcode: string(20), naam: string(80) }, ["tekst"]) },
  }, async (req) => {
    const ik = uid(req), { tekst, vervoerder, postcode, naam } = req.body, g = vervoerder ? [] : codesUit(tekst);
    // Een kale code herkennen we niet altijd: dan kiest iemand zelf de vervoerder.
    const uit = g.length ? g.map((x) => voegToe(ik, { ...x, postcode: x.postcode || postcode, naam }, "hand")!) : [voegToe(ik, { vervoerder, code: codesUit(tekst)[0]?.code ?? tekst, postcode, naam }, "hand")!];
    await Promise.all(uit.slice(0, 5).map((x) => kijkNa(een(ik, x.id))));
    return { ids: uit.map((x) => x.id), al: uit.every((x) => x.al) };
  });
  app.patch<{ Params: { id: string }; Body: { naam?: string; postcode?: string; klaar?: boolean } }>("/api/pakketten/:id", { schema: { body: object({ naam: string(80), postcode: string(20), klaar: { type: "boolean" } }) } }, async (req) => {
    const ik = uid(req), d = een(ik, req.params.id), b = req.body, pc = nettePostcode(b.postcode);
    if (b.postcode?.trim() && !pc) throw mis("Dit is geen postcode");
    const anders = b.postcode !== undefined && pc !== d.kort.postcode;
    zendingen.zet(ik, d.id, { ...d.kort, ...(b.naam === undefined ? {} : { naam: schoon(b.naam, 80) }), ...(b.klaar === undefined ? {} : { klaar: b.klaar ? Date.now() : 0 }), ...(anders ? { postcode: pc, stand: null, fouten: 0, fout: "" } : {}) });
    if (anders) await kijkNa(een(ik, d.id));
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/pakketten/:id", async (req) => { haalWeg(een(uid(req), req.params.id)); return { ok: true }; });
  let laatst = new Map<number, number>();
  /** Nu kijken: in je mail en bij de vervoerders. Hooguit eens per minuut, om hun volgdienst niet te belasten. */
  app.post("/api/pakketten/nu", async (req) => {
    const ik = uid(req), nu = Date.now(), nieuw = zoekInMail(ik);
    if (nu - (laatst.get(ik) ?? 0) > MIN) {
      laatst = new Map([...laatst].filter(([, t]) => nu - t < MIN)).set(ik, nu);
      for (const d of zendingen.lijst(ik).filter((x) => !klaarSinds(x.kort, x.gemaakt, nu)).slice(0, 25)) await kijkNa(d);
    }
    return { nieuw };
  });
  app.put<{ Body: { postcode?: string; mail?: boolean; bewaar?: number } }>("/api/pakketten/instellingen", { schema: { body: object({ postcode: string(20), mail: { type: "boolean" }, bewaar: { ...integer(0, 30), enum: BEWAAR } }) } }, async (req) => {
    const ik = uid(req), pc = nettePostcode(req.body.postcode);
    if (req.body.postcode?.trim() && !pc) throw mis("Dit is geen postcode");
    keuzes.zet(ik, { ...req.body, ...(req.body.postcode === undefined ? {} : { postcode: pc }) });
    if (pc) for (const d of zendingen.lijst(ik)) if (postcodeNodig(d.kort.vervoerder) && !d.kort.postcode && !d.kort.stand) await kijkNa(d);
    return alles(ik);
  });
}
