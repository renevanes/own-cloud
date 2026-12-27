/**
 * Je klant een factuur online laten betalen, via de betaaldienst die je zelf koppelt (src/koppelingen/betalen.ts). Het geld gaat van je
 * klant naar jouw betaaldienst; hier staat alleen de link en of er betaald is.
 *
 * Wij vragen het zelf na, elk uur en als je de factuur opent. Er is dus geen adres van buiten dat een factuur op betaald kan zetten.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { naamVan } from "../facturen/opmaak.js";
import { openFacturen, stukBij } from "../facturen/index.js";
import { onderdeelAan } from "../gebruik/index.js";
import { koppeling, koppelingenVan } from "../koppelingen/index.js";
import { koppelingBij } from "../omgevingen/zaken.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "../werk/basis.js";
import { dienst } from "../koppelingen/basis.js";

export const BETAALLINK_FEATURE = "betaallink-v1";
registreerVertrek({ id: "betaallinks", naam: "Betaallinks bij facturen", tabellen: ["betaallinks"] });
registreerSoort({ id: "werk.betaald", onderdeel: "werk", naam: "Een klant heeft online betaald", uitleg: "Met de betaallink bij je factuur.",
  doen: ["Je hoeft de betaling niet zelf te noteren, dat is al gebeurd.", "Is er te veel betaald? Spreek dan met je klant af of je het terugbetaalt."], knop: "Naar de factuur" });

interface Rij { id: string; user_id: number; factuur_id: string; koppeling: string; extern: string | null; adres: string; bedrag: number; status: "open" | "gestopt" | "betaald"; door_jou: number; gemaakt: number; gestopt: number | null; gekeken: number }
const UUR = 36e5, DAG = 864e5, NOG = 2 * DAG;
const dicht = () => runtime.featuresBlocked() || runtime.featureMissing(BETAALLINK_FEATURE);
const openVan = (me: number, id: string) => openFacturen(me, true).find((f) => f.id === id);
const laatste = (me: number, id: string) => db.prepare("SELECT * FROM betaallinks WHERE factuur_id = ? AND user_id = ? ORDER BY gemaakt DESC, rowid DESC LIMIT 1").get(id, me) as Rij | undefined;
const diensten = (me: number, factuur: string) => { const maker = db.prepare("SELECT maker FROM facturen WHERE id = ?").pluck().get(factuur) as number | undefined; return koppelingenVan(me, "betalen").filter((k) => koppelingBij(me, k, maker ?? me)); };
/** De eigen dienst gaat voor die van de eigenaar, en een die werkt voor een die het niet meer doet. */
const dienstVan = (me: number, factuur: string) => { const l = diensten(me, factuur).filter((k) => dienst(k.dienst)?.betalen); return l.find((k) => !k.fout) ?? l[0]; };

function toon(me: number, id: string) {
  const k = dienstVan(me, id), l = laatste(me, id), f = openVan(me, id), geldt = l?.status === "open" && f?.open === l.bedrag;
  return { kan: !!k && !!f, dienst: k?.naam ?? null, fout: k?.fout ?? null, link: geldt ? l.adres : null, volgt: !!l?.extern, zelfGestopt: l?.status === "gestopt" && !!l.door_jou };
}

/** De dienst waarmee de link gemaakt is. Is die koppeling opnieuw gemaakt, dan de nieuwe; is er geen meer, dan kunnen we niets navragen. */
function dienstBij(r: Rij) {
  const kan = (k: { dienst: string }) => !!dienst(k.dienst)?.betalen?.stand, k = koppelingenVan(r.user_id, "betalen").find((x) => x.id === r.koppeling && kan(x)) ?? diensten(r.user_id, r.factuur_id).find(kan);
  return k ? koppeling(r.user_id, k.id) : null;
}

/** Er is betaald: één keer in de boeken, wat er in de tussentijd ook gebeurde. */
function boek(r: Rij, b: { dag: string; bedrag: number }) {
  const uit = db.transaction(() => {
    if (!db.prepare("UPDATE betaallinks SET status = 'betaald' WHERE id = ? AND status != 'betaald'").run(r.id).changes) return null;
    const f = openVan(r.user_id, r.factuur_id), deel = Math.min(b.bedrag, f?.open ?? 0), betaling = deel > 0 ? crypto.randomUUID() : null;
    if (betaling) {
      db.prepare("INSERT INTO factuur_betalingen (id,user_id,factuur_id,dag,bedrag,gemaakt) VALUES (?,?,?,?,?,?)").run(betaling, r.user_id, r.factuur_id, b.dag, deel, Date.now());
      db.prepare("UPDATE betaallinks SET betaling = ? WHERE id = ?").run(betaling, r.id);
    }
    return { over: b.bedrag - deel };
  })();
  if (!uit) return;
  const taal = taalVoor(r.user_id), zeg = (s: string) => vertaalBericht(taal, s, { los: true }), geld = (c: number) => (c / 100).toLocaleString(taal === "en" ? "en-GB" : "nl-NL", { style: "currency", currency: "EUR" });
  const s = stukBij(r.user_id, r.factuur_id), wie = `${s.aan.naam}, ${s.nummer}, ${geld(b.bedrag)}`;
  meld(r.user_id, "werk.betaald", { titel: zeg(uit.over > 0 ? "Er is te veel betaald" : "Je factuur is betaald"), tekst: uit.over > 0 ? `${wie}. ${zeg("Kijk of je iets moet terugbetalen.")}` : wie, vertaald: true, link: `werk/factuur/${r.factuur_id}`, sleutel: `betaald:${r.id}` });
}

/** Vraagt na of er betaald is. Een link waarvan het bedrag niet meer klopt gaat eerst dicht, zodat niemand het verkeerde bedrag betaalt. */
async function kijk(r: Rij) {
  db.prepare("UPDATE betaallinks SET gekeken = ? WHERE id = ?").run(Date.now(), r.id);
  if (r.status === "open" && openVan(r.user_id, r.factuur_id)?.open !== r.bedrag) return sluit(r, false);
  await vraagNa(r);
}
async function vraagNa(r: Rij) { const k = r.extern ? dienstBij(r) : null, b = k && await k.dienst.betalen!.stand!(k, r.extern!); if (b) boek(r, b); }
/** Dicht bij de dienst, en pas daarna kijken: wie net op dat moment betaalde, telt zo toch mee. */
async function sluit(r: Rij, doorJou: boolean) {
  const k = r.extern ? dienstBij(r) : null; if (k) await k.dienst.betalen!.stop?.(k, r.extern!);
  db.prepare("UPDATE betaallinks SET status = 'gestopt', door_jou = ?, gestopt = ? WHERE id = ? AND status = 'open'").run(doorJou ? 1 : 0, Date.now(), r.id);
  await vraagNa(r);
}

/** Wat de betaaldienst zegt, komt op het scherm. Een 502 zou daar "iets mis aan onze kant" worden. */
const uitleg = <T>(werk: Promise<T>) => werk.catch((e) => { throw [502, 503].includes(e?.statusCode) && !isNotLeader(e) ? fail(409, e.message) : e; });

let bezig = false;
/** Elk uur. Een link van meer dan drie maanden oud één keer per dag, en een gestopte nog twee dagen: een betaling kan dan nog onderweg zijn. */
export async function betaalRonde(nu = Date.now()) {
  if (bezig || !runtime.isLeader() || dicht() || !onderdeelAan("werk")) return; bezig = true;
  try {
    const rijen = db.prepare("SELECT * FROM betaallinks WHERE (status = 'open' AND gekeken < CASE WHEN gemaakt < ? THEN ? ELSE ? END) OR (status = 'gestopt' AND extern IS NOT NULL AND gestopt > ? AND gekeken < ?) ORDER BY gekeken LIMIT 500").all(nu - 90 * DAG, nu - DAG, nu - UUR / 2, nu - NOG, nu - UUR / 2) as Rij[];
    const stuk = new Set<string>(); // één dienst die niet antwoordt, houdt de rest niet op
    for (const r of rijen) {
      if (!runtime.isLeader()) return; if (stuk.has(r.koppeling)) continue;
      try { await kijk(r); } catch (e) { if (isNotLeader(e)) return; if ((e as { dienst?: number }).dienst !== 404) stuk.add(r.koppeling); }
    }
  } finally { bezig = false; }
}

export function betaallinkRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => {
    if (req.method === "GET") return;
    if (dicht()) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Een betaallink maken kan zodra alle dataservers de nieuwste versie draaien." });
    checkRateLimit(`betaallink:${uid(req)}`, 60);
  });
  type Id = { Params: { id: string } }; const pad = "/api/facturen/:id/betaallink", bezigMet = new Set<string>();
  app.get<Id>(pad, async (req) => { stukBij(uid(req), req.params.id); return toon(uid(req), req.params.id); });
  app.post<Id>(pad, async (req) => {
    const me = uid(req), id = req.params.id, s = stukBij(me, id), f = openVan(me, id), k = dienstVan(me, id);
    if (!f) throw fail(409, "Voor deze factuur hoeft niets meer betaald te worden"); if (!k) throw fail(404, "Koppel eerst een betaaldienst bij Koppelingen");
    if (toon(me, id).link) return toon(me, id);
    if (bezigMet.has(id)) throw fail(409, "De betaallink wordt al gemaakt"); bezigMet.add(id);
    try {
      const oud = laatste(me, id); if (oud?.status === "open") { await uitleg(sluit(oud, false)); if (openVan(me, id)?.open !== f.open) return toon(me, id); }
      const hoeveel = db.prepare("SELECT COUNT(*) FROM betaallinks WHERE factuur_id = ?").pluck().get(id) as number, kop = koppeling(me, k.id);
      // Kwam het antwoord de vorige keer niet aan, dan geeft de dienst bij dezelfde sleutel dezelfde link terug.
      const eens = crypto.createHash("sha256").update(`${id}|${k.id}|${f.open}|${hoeveel}`).digest("hex").slice(0, 40);
      const l = await uitleg(kop.dienst.betalen!.maak(kop, { bedrag: f.open, nummer: f.nummer, tekst: `${naamVan(s)}, ${s.bedrijf.naam}`, eens })), nu = Date.now();
      db.prepare("INSERT INTO betaallinks (id,user_id,factuur_id,koppeling,extern,adres,bedrag,gemaakt,gekeken) VALUES (?,?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), me, id, k.id, l.extern, l.adres, f.open, nu, nu);
      return toon(me, id);
    } finally { bezigMet.delete(id); }
  });
  /** Is er al betaald? Het scherm vraagt dit als je de factuur opent. */
  app.post<Id>(`${pad}/kijk`, async (req) => {
    const me = uid(req), id = req.params.id, l = laatste(me, id); stukBij(me, id);
    if (l?.status === "open" && l.extern && l.gekeken < Date.now() - 20_000) await kijk(l);
    return { ...toon(me, id), open: openVan(me, id)?.open ?? 0 };
  });
  app.delete<Id>(pad, async (req) => { const me = uid(req), l = laatste(me, req.params.id); if (l?.status !== "open") throw fail(404, "Er is geen betaallink meer"); await uitleg(sluit(l, true)); return toon(me, req.params.id); });
}
