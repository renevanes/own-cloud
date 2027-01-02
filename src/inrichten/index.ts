/**
 * Je werkomgeving instellen: een korte lijst met de keuzes die ertoe doen, na het eerste inloggen. Alles is al ingevuld; wie niets
 * doet, heeft een werkende cloud. Iedereen ziet alleen wat hij zelf mag kiezen (`mij`), de eigenaar ook wat voor de hele cloud geldt
 * (`cloud`), en wie een groep beheert de regels daarvan (`groep`). Wat een laag hierboven vastzette staat er ook bij, met wie dat deed.
 *
 * Een keuze erbij: een regel in stappen(). Bestaat er een instelling met lagen voor (src/beleid), gebruik dan `metLagen`; dan kan
 * een aanbieder, eigenaar of groep hem vooraf invullen of vastzetten.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { geldt, zetEigen, type Laag, type Waarde } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { PROFIELEN, profielId } from "../cluster/afweging.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { alleOnderdelen, gebruik, uitbreidbaar } from "../gebruik/index.js";
import { beheertGroep, gast, groepBeslist, groepenVan } from "../groepen/index.js";
import { indelingNu, indelingVan, zetIndeling } from "../indeling.js";
import { regels } from "../inlogregels.js";
import { kostenGrens } from "../kostengrens.js";
import { bewaar, lees } from "../meldingen/instellingen.js";
import { heeftTweedeStap } from "../security/eisen.js";
import { eigenThema, kiesThema, THEMAS, themaVan } from "../thema.js";
import { hasExtraUsers, OWNER_ID } from "../users.js";
import { lagen, RUST, type Rust } from "./lagen.js";

const RUSTKEUZES = [["altijd", "Altijd een seintje"], ["nacht", "Stil in de nacht, van 22 tot 7 uur"], ["avond", "Stil in de avond en nacht, van 19 tot 8 uur"]] as const;
const STARTKEUZES = [["vandaag", "Vandaag"], ["mail", "Mail"], ["agenda", "Agenda"], ["fotos", "Foto's"], ["bestanden", "Bestanden"], ["taken", "Taken"], ["notities", "Notities"]] as const;
registreerInstelling({ id: "rust", naam: "Balans tussen rust en bereikbaar", icoon: "bel", uitleg: "Wanneer meldingen stil zijn op telefoon en computer. Herinneringen gaan gewoon door.", soort: "keuze", standaard: "altijd", keuzes: RUSTKEUZES, elders: true });
registreerInstelling({ id: "startscherm", naam: "Openen met", icoon: "overzicht", uitleg: "Het scherm dat je als eerste ziet.", soort: "keuze", standaard: "vandaag", keuzes: STARTKEUZES, elders: true });
// De eigen keuze staat bij Meldingen, bij Indeling en bij Thema zelf; hier komt alleen wat de lagen erboven zeggen.
const vooraf = (id: string, userId: number) => { const g = geldt(id, userId); return g.stand === "vrij" ? null : { waarde: g.waarde as never, vast: g.stand === "verplicht" }; };
lagen.rust = (id) => vooraf("rust", id);
lagen.start = (id) => vooraf("startscherm", id);

export interface Stap {
  id: string; waar: "mij" | "cloud" | "groep"; titel: string; uitleg: string; icoon: string;
  stand: "open" | "klaar" | "vast"; /** Welke laag het vastzette. */ door?: Laag;
  /** Wat er nu geldt, in woorden. */ nu?: string;
  keuzes?: { id: Waarde; naam: string }[]; gekozen?: Waarde;
  /** Scherm onder Instellingen waar je dit of meer regelt. */ naar?: string;
  groep?: string;
  /** Bekeken, maar het staat uit: geen vinkje. */ uit?: boolean;
}
const sleutel = (userId: number) => `inrichten:${userId}`;
const gezien = (userId: number): string[] => { try { return JSON.parse(getSetting(sleutel(userId)) || "[]"); } catch { return []; } };

function stappen(me: number): Stap[] {
  if (gast(me)) return [];
  const uit: Stap[] = [], klaar = new Set(gezien(me)), eigenaar = me === OWNER_ID;
  /** `zelf`: er is al echt iets gekozen. Anders telt het als klaar zodra iemand het bekeek of goed vond. */
  const erbij = (s: Omit<Stap, "stand">, zelf = false, vast = false, moet = false) => { uit.push({ ...s, stand: vast ? "vast" : zelf || (!moet && klaar.has(s.id)) ? "klaar" : "open" }); };
  const metLagen = (id: string, s: Pick<Stap, "titel" | "uitleg" | "icoon" | "naar">, keuzes: readonly (readonly [Waarde, string])[], eigen?: Waarde) => {
    const g = geldt(id, me), vast = g.stand === "verplicht", waarde = vast ? g.waarde : eigen ?? g.waarde;
    erbij({ id, waar: "mij", ...s, keuzes: keuzes.map(([k, naam]) => ({ id: k, naam })), gekozen: waarde, nu: keuzes.find(([k]) => k === waarde)?.[1] ?? "Zelf ingesteld", ...(vast ? { door: g.laag } : {}) }, eigen !== undefined || g.laag === "persoon", vast);
  };

  const s = lees(me).stil, rust = (Object.keys(RUST) as Rust[]).find((k) => (k === "altijd" ? !s.aan : s.aan && s.van === RUST[k].van && s.tot === RUST[k].tot && s.dagen.length === 7));
  metLagen("rust", { titel: "Balans tussen rust en bereikbaar", uitleg: "Wanneer wil je geen seintje? Wat dan binnenkomt, zie je daarna. Herinneringen gaan door.", icoon: "bel", naar: "meldingen" }, RUSTKEUZES, s.eigen ? rust ?? "eigen" : undefined);
  metLagen("startscherm", { titel: "Openen met", uitleg: "Dit scherm zie je als eerste.", icoon: "overzicht", naar: "indeling" }, STARTKEUZES, indelingVan(me).start);
  metLagen("thema", { titel: "Thema", uitleg: "Kleuren, hoeken en letters, op al je apparaten.", icoon: "palet", naar: "thema" }, THEMAS, eigenThema(me).thema);
  erbij({ id: "uiterlijk", waar: "mij", titel: "Taal en weergave", uitleg: "Licht of donker, tekstgrootte en taal.", icoon: "weergave", naar: "weergave" });
  if (hasExtraUsers()) metLagen("vrij-bezet", { titel: "Laten zien wanneer je bezet bent", uitleg: "Anderen in deze cloud zien dan de tijden, nooit wat er in je agenda staat.", icoon: "agenda", naar: "samenplannen" }, [[true, "Ja, alleen de tijden"], [false, "Nee"]]);
  const stap = heeftTweedeStap(me), moet = !stap && regels.eisen.nodig(me);
  erbij({ id: "tweede-stap", waar: "mij", titel: "Veilig inloggen", uitleg: "Met een tweede stap is alleen je wachtwoord niet genoeg.", icoon: "beveiligd", naar: "beveiliging", nu: stap ? "De tweede stap staat aan" : moet ? "De tweede stap is hier verplicht" : "De tweede stap staat uit", ...(stap ? {} : { uit: true }) }, stap, false, moet);
  if (uitbreidbaar(me)) erbij({ id: "uitbreidingen", waar: "mij", titel: "Je apps", uitleg: "Voeg bij Meer toe wat je gebruikt; de rest blijft uit beeld.", icoon: "tegels", naar: "meer" });

  if (eigenaar) {
    const SOORT = { alleen: "Alleen", gezin: "Gezin", vereniging: "Vereniging", zelfstandige: "Zelfstandige", bedrijf: "Bedrijf" }, g = gebruik();
    if (alleOnderdelen().some((o) => !o.pakket)) erbij({ id: "gebruik", waar: "cloud", titel: "Waarvoor je je cloud gebruikt", uitleg: "Dan staan de apps aan die bij je passen.", icoon: "aanuit", naar: "gebruik", ...(g ? { nu: SOORT[g] } : {}) }, !!g);
    if (runtime.enabled) {
      let gekozen: string | undefined; try { gekozen = JSON.parse(getSetting("plaats_voorkeur") || "null")?.profiel; } catch { /* nog niets gekozen */ }
      const aanrader = PROFIELEN.find((p) => p.aanrader)!, p = PROFIELEN.find((x) => x.id === (gekozen && profielId(gekozen))) ?? aanrader, beheerd = !!getSetting("dienst_report"), grens = kostenGrens(getSetting);
      erbij({ id: "profiel", waar: "cloud", titel: "Profiel van je cloud", uitleg: "Zuinig, snel of extra veilig: waar je cloud draait en met hoeveel reserve.", icoon: "server", naar: "profiel", ...(beheerd ? { door: "dienst" as const, nu: "Je aanbieder regelt waar je cloud draait." } : { nu: gekozen ? p.naam : `Nog niet gekozen, aanrader is ${aanrader.naam}` }) }, !!gekozen, beheerd);
      erbij({ id: "budget", waar: "cloud", titel: "Grens per maand", uitleg: "Je krijgt een melding als je cloud meer gaat kosten. Zelf geld uitgeven doet hij alleen onder een grens die jij bevestigde.", icoon: "kosten", naar: "kosten", nu: grens.bedrag === null ? "Geen grens" : grens.bevestigd ? `€ ${grens.bedrag.toFixed(2).replace(".", ",")}` : `€ ${grens.bedrag.toFixed(2).replace(".", ",")}, nog niet bevestigd` }, grens.bevestigd);
    }
    if (hasExtraUsers()) erbij({ id: "afspraken", waar: "cloud", titel: "Regels voor iedereen", uitleg: "Wat anderen zelf kiezen, wat je vooraf invult en wat vaststaat.", icoon: "personen", naar: "afspraken" });
  }
  for (const g of groepenVan(me).filter((x) => beheertGroep(x.id, me) && groepBeslist(x.id)).slice(0, 5)) erbij({ id: `groep-${g.id}`, waar: "groep", titel: "Regels van je groep", groep: g.naam, uitleg: "Wat er voor iedereen in deze groep geldt.", icoon: "personen", naar: "groepen" });
  return uit;
}
/** Dezelfde keuzes voor een ander scherm dat laat zien hoe het nu staat (src/verband.ts). */
export const keuzesNu = (userId: number): Pick<Stap, "id" | "nu">[] => stappen(userId);
export const nogOpen = (userId: number) => stappen(userId).filter((s) => s.stand === "open").length;

export function inrichtenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const antwoord = (me: number) => ({ stappen: stappen(me) });
  app.get("/api/inrichten", async (req) => antwoord(uid(req)));
  /** Iets kiezen, of (zonder waarde) zeggen dat het zo goed is. Zonder id geldt dat voor alles wat nog open staat. */
  app.put<{ Body: { id?: string; waarde?: Waarde } }>("/api/inrichten", { schema: { body: object({ id: string(40), waarde: {} }) } }, async (req, reply) => {
    const me = uid(req), { id, waarde } = req.body, alle = stappen(me), stap = alle.find((s) => s.id === id);
    if (id ? !stap : waarde !== undefined) return reply.code(404).send({ error: "Deze keuze is er niet meer" });
    if (waarde !== undefined) {
      if (stap!.stand === "vast") return reply.code(403).send({ error: "Dit is voor je vastgezet. Vraag het aan de eigenaar." });
      if (!stap!.keuzes?.some((k) => k.id === waarde)) return reply.code(400).send({ error: "Dit kun je hier niet kiezen" });
    }
    db.transaction(() => {
      if (waarde !== undefined) {
        if (id === "rust") { const i = lees(me); bewaar(me, { ...i, stil: { ...RUST[waarde as Rust], eigen: true } }); }
        else if (id === "startscherm") zetIndeling(me, { start: waarde });
        else if (id === "thema") kiesThema(me, String(waarde));
        else zetEigen(me, id!, waarde);
      }
      const nu = id ? [id] : alle.filter((s) => s.stand === "open").map((s) => s.id);
      setSetting(sleutel(me), JSON.stringify([...new Set([...gezien(me).filter((x) => alle.some((s) => s.id === x)), ...nu])]));
    })();
    return { ...antwoord(me), indeling: indelingNu(me), thema: themaVan(me) };
  });
}
