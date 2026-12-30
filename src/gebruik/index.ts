/**
 * Waarvoor iemand zijn cloud gebruikt. Dat zet onderdelen aan of uit, zodat een gezin geen klanten ziet en een zelfstandige geen
 * zakgeld. De eigenaar kan elk onderdeel daarna zelf aan- of uitzetten. Uitzetten verbergt een onderdeel; er gaat niets weg.
 *
 * Een nieuw onderdeel meldt zich in zijn eigen bestand aan met registreerOnderdeel({ … }) en beschermt zijn routes met
 * requireOnderdeel("…"). In het menu: als: ["deel-<id>"]; in de webapp: me().onderdelen.includes("<id>").
 *
 * Er kiezen er drie: de aanbieder (pakket), de eigenaar (bestaat het in deze cloud, en ook voor de anderen) en jijzelf. Kiezen gaat
 * bij Meer (./uitbreidingen.ts), waar elk onderdeel een app is. Een `pakket` is de soort waar hij daar bij staat.
 */
import { huurt } from "../cluster/huurt.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { object } from "../apiContract.js";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { db, getSetting, setSetting } from "../db.js";
import { inEenKeer } from "../momentopname.js";
import { magApp, rechtVoor } from "../rechten/stand.js";
import { vertaalBericht } from "../taal/berichten.js";
import { BASIS } from "../taal/index.js";
import { OWNER_ID } from "../users.js";
import { runtime } from "../cluster/runtime.js";
import { GEBRUIK, VERENIGING_FEATURE, type Gebruik } from "./soorten.js";

export { GEBRUIK, type Gebruik };
export const PAKKETTEN = [["documenten", "Documenten"], ["luisteren", "Luisteren en lezen"], ["persoonlijk", "Persoonlijk"]] as const;
/** proef = werkt, maar kan nog veranderen. prive = gemaakt voor één cloud: nooit bij klanten van een aanbieder, en alleen voor de eigenaar tot die het openzet. */
export type Label = "stabiel" | "proef" | "prive";
export interface Onderdeel {
  id: string; naam: string; uitleg: string;
  /** Bij welk gebruik het vanzelf aan staat. */
  voor: readonly Gebruik[];
  /** Zonder label is het stabiel. */
  label?: Label;
  pakket?: (typeof PAKKETTEN)[number][0];
  /** Een naam uit web/shared/iconen.js. */
  icoon?: string;
  /** Heeft een eigen scherm in web/uitbreidingen/<id>.js, dat pas laadt als het nodig is. */
  scherm?: boolean;
  /** Werkt alleen met deze app erbij ("bestanden", "kluis"): mag iemand die niet gebruiken (src/rechten), dan deze ook niet. */
  nodig?: string;
  /** Op zijn eigen pagina bij Meer: wat je ermee kunt, in hooguit drie korte regels. */
  kan?: readonly string[];
  /** Ook daar: waar je gegevens staan, en wie er van buiten iets te zien krijgt. Klopt dit niet meer, pas het dan aan. */
  gegevens?: string;
}

const onderdelen = new Map<string, Onderdeel>();
export function registreerOnderdeel(o: Onderdeel) {
  if (!/^[a-z][a-z-]{1,24}$/.test(o.id) || onderdelen.has(o.id)) throw new Error(`Onderdeel ${o.id} kan niet of bestaat al`);
  onderdelen.set(o.id, o);
}

/** Wat de aanbieder niet in het pakket heeft, kan de eigenaar niet aanzetten: {"klanten": false}. Gezet door de Dienst. */
const PAKKET = "onderdelen_dienst";

/** null = nog niet gekozen; dan staan alleen de onderdelen aan die iemand zelf aanzette. */
export function gebruik(): Gebruik | null {
  const s = getSetting("soort_gebruik") as Gebruik;
  return GEBRUIK.includes(s) ? s : null;
}
function keuzes(sleutel = "onderdelen"): Record<string, boolean> {
  try { return JSON.parse(getSetting(sleutel) || "{}"); } catch { return {}; }
}
export const inPakket = (id: string) => keuzes(PAKKET)[id] !== false;
export const alleOnderdelen = () => [...onderdelen.values()];
export const onderdeel = (id: string) => onderdelen.get(id);
/** Wat de aanbieder uit het pakket haalde (beleid/dienst.ts). */
export const zetPakket = (p: Record<string, unknown>) => setSetting(PAKKET, JSON.stringify(Object.fromEntries(Object.entries(p).filter(([id, aan]) => /^[a-z][a-z-]{1,39}$/.test(id) && aan === false).slice(0, 100))));

/** Huurt de eigenaar deze cloud bij een aanbieder? */
const klant = () => huurt(getSetting("dienst_report"));
export const toontProef = () => { const s = getSetting("onderdelen_proef"); return s ? s === "1" : !klant(); };
/** Is dit onderdeel er in deze cloud te kiezen? */
export const teKiezen = (o: Onderdeel) => inPakket(o.id) && !(o.label === "prive" && klant()) && !(o.label === "proef" && !toontProef());
const ANDEREN = "onderdelen_anderen";
export const voorAnderen = (o: Onderdeel) => keuzes(ANDEREN)[o.id] ?? o.label !== "prive";

/** Wie anders dan de persoon zelf beslist, zoals een ouder voor een kind (src/gezin/kinderen.ts): waar = dit onderdeel mag niet. */
const grenzen: ((id: string, userId: number) => boolean)[] = [];
export const registreerGrens = (g: (id: string, userId: number) => boolean) => { grenzen.push(g); };
export const begrensd = (id: string, userId: number) => grenzen.some((g) => g(id, userId));

/** Zonder gebruiker: staat het aan in deze cloud? Met gebruiker: ook voor diegene? */
export function onderdeelAan(id: string, userId?: number): boolean {
  const o = onderdelen.get(id), soort = gebruik();
  if (!o || !teKiezen(o) || !(keuzes()[id] ?? (!!soort && o.voor.includes(soort)))) return false;
  return userId === undefined || (aangeboden(o, userId) && zelfAan(id, userId) && !begrensd(id, userId));
}
/** Voor iemand anders dan de eigenaar: wat voor iedereen is, of wat de eigenaar juist deze persoon gaf (src/rechten). Zelf aan- of uitzetten telt hier nog niet mee. */
const aangeboden = (o: Onderdeel, userId: number) => userId === OWNER_ID || ((rechtVoor(userId, instellingVan(o.id))?.mag ?? voorAnderen(o)) && (!o.nodig || magApp(userId, o.nodig)));
/** Wat iemand voor zichzelf koos staat bij de instellingen met lagen (src/beleid), zodat een groep of bedrijf het ook kan vastzetten. */
export const instellingVan = (id: string) => `deel-${id}`;
const aangemeld = new Set<string>();
const zelfAan = (id: string, userId: number) => { meldInstellingenAan(); return geldt(instellingVan(id), userId).waarde === true; };
/** Heeft een laag hierboven het voor iemand vastgezet? */
export const vastgezet = (id: string, userId: number) => { meldInstellingenAan(); return geldt(instellingVan(id), userId).stand === "verplicht" || begrensd(id, userId); };
/** Niet bij het aanmelden zelf: dan zijn de bestanden nog aan het laden en kan src/beleid er nog niet zijn. */
function meldInstellingenAan() {
  for (const o of onderdelen.values()) if (!aangemeld.has(o.id)) {
    aangemeld.add(o.id);
    registreerInstelling({ id: instellingVan(o.id), naam: o.naam, icoon: o.icoon ?? "pakket", uitleg: o.uitleg, soort: "aan", standaard: true, elders: true, recht: true, pakket: PAKKETTEN.find(([id]) => id === o.pakket)?.[1], strengst: (a, b) => a && b });
  }
}
export function kiesOnderdeel(id: string, keuze: { aan?: boolean; anderen?: boolean }) {
  db.transaction(() => {
    if (keuze.aan !== undefined) setSetting("onderdelen", JSON.stringify({ ...keuzes(), [id]: keuze.aan }));
    if (keuze.anderen !== undefined) setSetting(ANDEREN, JSON.stringify({ ...keuzes(ANDEREN), [id]: keuze.anderen }));
  })();
}

/** Voor een scherm dat zo heet als zijn onderdeel: bestaat het onderdeel, en staat het voor diegene uit? */
export const staatUit = (id: string, userId?: number) => onderdelen.has(id) && !onderdeelAan(id, userId);
export const onderdelenAan = (userId?: number) => inEenKeer(() => [...onderdelen.keys()].filter((id) => onderdeelAan(id, userId)));
/** De onderdelen met een eigen scherm die voor iemand aan staan: de webapp maakt er een knop van en laadt ze als je ze opent. */
export const schermenVan = (userId: number, taal: string = BASIS) => inEenKeer(() => alleOnderdelen().filter((o) => o.scherm && onderdeelAan(o.id, userId))).map(({ id, naam, icoon }) => ({ id, naam: vertaalBericht(taal, naam, { los: true }), icoon: icoon ?? "pakket" }));

/** Wat er bij Meer te kiezen is: de eigenaar ziet alles, een ander alleen wat de eigenaar aanbiedt en wat hij mag. */
export const keuzeVoor = (userId: number) => inEenKeer(() => alleOnderdelen().filter((o) => (userId === OWNER_ID ? teKiezen(o) : onderdeelAan(o.id) && aangeboden(o, userId))));
export const uitbreidbaar = (userId: number) => keuzeVoor(userId).length > 0 || (userId === OWNER_ID && alleOnderdelen().some((o) => o.pakket && inPakket(o.id) && !(o.label === "prive" && klant())));

/** Na requireAuth. Kijkt ook naar wat iemand voor zichzelf koos. */
export const requireOnderdeel = (id: string) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (!onderdeelAan(id)) return reply.code(404).send({ error: "Dit onderdeel staat uit in deze cloud. De eigenaar kan het aanzetten." });
  if (!onderdeelAan(id, uid(req))) return reply.code(404).send({ error: "Dit onderdeel staat voor jou uit. Zet het aan bij Meer." });
};

export function gebruikRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  meldInstellingenAan();
  const stand = () => ({ soort: gebruik(), delen: alleOnderdelen().filter((o) => !o.pakket && (teKiezen(o) || !inPakket(o.id))).map((o) => ({ ...o, aan: onderdeelAan(o.id), inPakket: inPakket(o.id) })), onderdelen: onderdelenAan(OWNER_ID), proef: toontProef() });
  app.get("/api/gebruik", { preHandler: requireOwner }, async () => stand());
  /** Alleen wat je meestuurt verandert. Een ander soort gebruik laat staan wat je zelf aan- of uitzette. */
  app.put<{ Body: { soort?: Gebruik; onderdelen?: Record<string, boolean> } }>("/api/gebruik", {
    preHandler: requireOwner, schema: { body: object({ soort: { type: "string", enum: GEBRUIK }, onderdelen: { type: "object", maxProperties: 60, additionalProperties: { type: "boolean" } } }) },
  }, async (req, reply) => {
    const { soort, onderdelen: nieuw } = req.body;
    if (nieuw && Object.keys(nieuw).some((k) => !onderdelen.has(k))) return reply.code(400).send({ error: "Dit onderdeel bestaat niet" });
    if (soort === "vereniging" && runtime.featureMissing(VERENIGING_FEATURE)) return reply.code(503).send({ error: "Je servers worden nog bijgewerkt. Vereniging kiezen kan zodra alle dataservers de nieuwste versie draaien." });
    db.transaction(() => {
      if (soort) setSetting("soort_gebruik", soort);
      if (nieuw) setSetting("onderdelen", JSON.stringify({ ...keuzes(), ...nieuw }));
    })();
    return stand();
  });
}
