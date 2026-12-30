/**
 * Alles wat iemand mag of niet mag, op één lijst voor het scherm Rechten: de apps, wat je kunt doen, en meekijken of meebeheren. En per persoon,
 * groep of rol hoe het nu staat en waardoor. Een nieuwe app of een instelling met `recht: true` komt er vanzelf bij.
 */
import { alleInstellingen, instellingen } from "../beleid/lijst.js";
import { beleidVan, geldt, zetBeleid } from "../beleid/index.js";
import { db } from "../db.js";
import { alleOnderdelen, begrensd, instellingVan, kiesOnderdeel, onderdeel, onderdeelAan, voorAnderen } from "../gebruik/index.js";
import { groepenVan } from "../groepen/index.js";
import { inEenKeer } from "../momentopname.js";
import { OWNER_ID, getUser } from "../users.js";
import { IEDEREEN, isApp, keuzesVan, magApp, OVERIG, rechtVoor, rolMet, rolVan, zetKeuzes } from "./stand.js";
import type { Keuzes, Rol } from "./rollen.js";

export type Soort = "app" | "doen" | "beheer";
export interface Punt { id: string; soort: Soort; naam: string; uitleg: string; icoon: string }

const KERN: Punt[] = ([
  ["mail", "Mail", "mail", "Staat dit uit, dan komt mail nog wel binnen en blijft alles bewaard."], ["agenda", "Agenda", "agenda", "Ook boekingspagina's en ruimtes."], ["contacten", "Contacten", "contacten", ""],
  ["fotos", "Foto's", "foto", "Ook het bewaren van foto's van de telefoon."], ["bestanden", "Bestanden", "map", "Ook Pdf bewerken, Papieren en de E-reader werken hiermee."], ["taken", "Taken", "taken", ""], ["notities", "Notities", "notitie", ""],
  ["kluis", "Kluis", "slot", "Ook de Wachtwoordkluis en de andere apps in de Kluis."], ["assistent", "Assistent", "assistent", ""],
] as const).map(([id, naam, icoon, uitleg]) => ({ id: `app-${id}`, soort: "app", naam, icoon, uitleg }));
const REST: Punt = { id: OVERIG, soort: "app", naam: "Alle andere apps", icoon: "pakket", uitleg: "Wat je hierboven niet apart koos, en apps die er later bij komen." };
/** Meekijken en meebeheren. Nooit iets waarmee je kunt openen wat een ander bewaart. */
const BEHEER: Punt[] = [
  { id: "recht-kosten", soort: "beheer", naam: "Kosten bekijken en regelen", icoon: "euro", uitleg: "Alle kosten van de cloud, het budget en de vaste kosten." },
  { id: "recht-logboek", soort: "beheer", naam: "Toegang en logboek bekijken", icoon: "oog", uitleg: "Wie waarbij kan en wat er gebeurde, zonder iets te wijzigen." },
  { id: "recht-onkosten", soort: "beheer", naam: "Onkosten uitbetalen", icoon: "bon", uitleg: "Goedgekeurde onkosten zien en bijhouden wat er is uitbetaald." },
  { id: "recht-tickets", soort: "beheer", naam: "Tickets oplossen", icoon: "hulp", uitleg: "Tickets zien en oplossen van elk loket zonder eigen groep." },
  { id: "recht-apparaten", soort: "beheer", naam: "Apparaten beheren", icoon: "computer", uitleg: "Bijhouden wie welk apparaat heeft, wat het kostte en tot wanneer er garantie op zit." },
  { id: "recht-techniek", soort: "beheer", naam: "Technisch beheer", icoon: "server", uitleg: "Updates, back-ups en servers regelen. Nooit bij mail, bestanden of sleutels." },
];
/** Een app uit src/gebruik alleen als hij in deze cloud aan staat; `ook`: of als hij hier in staat. */
export const punten = (ook: Keuzes = {}): Punt[] => [
  ...KERN,
  ...alleOnderdelen().filter((o) => onderdeelAan(o.id) || instellingVan(o.id) in ook).map((o): Punt => ({ id: instellingVan(o.id), soort: "app", naam: o.naam, uitleg: o.uitleg, icoon: o.icoon ?? "pakket" })),
  REST,
  ...alleInstellingen().filter((i) => i.recht && !i.elders).map((i): Punt => ({ id: i.id, soort: "doen", naam: i.naam, uitleg: i.uitleg, icoon: i.icoon ?? "" })),
  ...BEHEER,
];
export const bestaat = (punt: string) => punt === OVERIG || [...KERN, ...BEHEER].some((p) => p.id === punt) || (punt.startsWith("deel-") ? !!onderdeel(punt.slice(5)) : !!instellingen.get(punt)?.recht);

/**
 * Hoe het staat, en waardoor. "vast": hier niet te veranderen. "aanbieder" gaat boven alles, "ouder" is een afspraak met een kind, "nodig" een app
 * die niet werkt zonder een andere, "groepsregel" een regel van een beheerder van een groep, en "gewoon" als niemand er iets over zei.
 */
export interface Uitkomst { mag: boolean; door: "eigenaar" | "aanbieder" | "ouder" | "nodig" | "persoon" | "rol" | "groep" | "groepsregel" | "iedereen" | "gewoon"; wie?: string; vast?: boolean }

function vanIedereen(punt: string): Uitkomst {
  if (punt.startsWith("deel-")) { const o = onderdeel(punt.slice(5))!, mag = voorAnderen(o); return { mag, door: mag === (o.label !== "prive") ? "gewoon" : "iedereen" }; }
  const i = instellingen.get(punt);
  if (i) {
    const dienst = beleidVan("dienst")[punt], cloud = beleidVan("cloud")[punt];
    return dienst?.stand === "verplicht" ? { mag: dienst.waarde === true, door: "aanbieder", vast: true } : cloud ? { mag: cloud.waarde === true, door: "iedereen" } : { mag: (dienst?.waarde ?? i.standaard) === true, door: "gewoon" };
  }
  const zelf = isApp(punt) ? keuzesVan(IEDEREEN)[punt] : undefined;
  return zelf === undefined ? { mag: isApp(punt), door: "gewoon" } : { mag: zelf, door: "iedereen" };
}
/** Voor een persoon, een groep, of (met IEDEREEN) voor wie niets anders is afgesproken. */
export function uitkomst(id: number, punt: string): Uitkomst {
  if (id === OWNER_ID) return { mag: true, door: "eigenaar", vast: true };
  if (id === IEDEREEN) return vanIedereen(punt);
  const o = punt.startsWith("deel-") ? onderdeel(punt.slice(5)) : undefined, regel = o || instellingen.has(punt) ? geldt(punt, id) : undefined;
  if (regel?.laag === "dienst" && regel.stand === "verplicht") return { mag: regel.waarde === true, door: "aanbieder", vast: true };
  if (o && begrensd(o.id, id)) return { mag: false, door: "ouder", vast: true };
  if (o?.nodig && !magApp(id, o.nodig)) return { mag: false, door: "nodig", wie: KERN.find((p) => p.id === `app-${o.nodig}`)!.naam, vast: true };
  // Een regel van een beheerder van een groep kan strenger zijn dan wat de eigenaar aan die groep gaf.
  if (regel?.laag === "groep" && regel.stand === "verplicht") return { mag: regel.waarde === true, door: "groepsregel" };
  const r = rechtVoor(id, punt);
  if (r) return r;
  if (regel?.laag === "cloud" && regel.stand === "verplicht") return { mag: regel.waarde === true, door: "iedereen" };
  if (!o && regel?.laag === "groep") return { mag: regel.waarde === true, door: "groepsregel" };
  return vanIedereen(punt);
}

/**
 * Voor een lijst van wie wat mag, zoals bij Compliance: de rol, en waar iemand daarnaast bij kan meekijken of meebeheren. `t` vertaalt wat van ons is;
 * een eigen rol heet zoals de eigenaar hem noemde.
 */
export function rolEnMeer(id: number, t: (s: string) => string, nu = Date.now()): { rol: string; ook: string[] } {
  if (id === OWNER_ID) return { rol: t("Eigenaar"), ook: [] };
  const r = rolMet(rolVan(id, nu).rol)!;
  return { rol: r.eigen ? r.naam : t(r.naam), ook: inEenKeer(() => BEHEER.filter((p) => !r.keuzes[p.id] && uitkomst(id, p.id).mag).map((p) => t(p.naam))) };
}

const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
/** null = weer zoals het zonder deze keuze is. Bewaard wordt alleen wat afwijkt, zodat een andere rol of regel later gewoon meetelt. */
export function zetPunt(id: number, punt: string, mag: boolean | null) {
  if (id === OWNER_ID) throw fout("De eigenaar van de cloud mag altijd alles");
  if (!bestaat(punt)) throw fout("Dit recht bestaat niet");
  if (id === IEDEREEN) return zetIedereen(punt, mag);
  const nu = uitkomst(id, punt);
  if (nu.vast && mag !== null && mag !== nu.mag) throw fout(nu.door === "aanbieder" ? "Dit heeft je aanbieder vastgezet" : nu.door === "ouder" ? "Dit hebben de ouders zo afgesproken. Dat verandert bij Gezin." : `Zet eerst ${nu.wie} aan`, 409);
  db.transaction(() => {
    zetKeuzes(id, { [punt]: null });
    if (mag !== null && uitkomst(id, punt).mag !== mag) zetKeuzes(id, { [punt]: mag });
    // Gaat het om alle andere apps, dan is een app die je apart aan- of uitzette misschien niet anders meer dan de rest.
    if (punt === OVERIG) for (const [p, was] of Object.entries(keuzesVan(id))) if (p !== OVERIG && isApp(p)) { zetKeuzes(id, { [p]: null }); if (uitkomst(id, p).mag !== was) zetKeuzes(id, { [p]: was }); }
  })();
}
function zetIedereen(punt: string, mag: boolean | null) {
  if (punt === OVERIG || punt.startsWith("recht-")) throw fout("Dit geef je aan een persoon, een groep of een rol");
  if (punt.startsWith("deel-")) { const o = onderdeel(punt.slice(5))!; return kiesOnderdeel(o.id, { anderen: mag ?? o.label !== "prive" }); }
  const i = instellingen.get(punt);
  if (!i) return zetKeuzes(IEDEREEN, { [punt]: mag === false ? false : null });
  const dienst = beleidVan("dienst")[punt], gewoon = dienst?.waarde ?? i.standaard;
  if (dienst?.stand === "verplicht") throw fout("Dit heeft je aanbieder vastgezet", 409);
  zetBeleid("cloud", { [punt]: mag === null || mag === gewoon ? null : { stand: mag ? "voor" : "verplicht", waarde: mag } });
}
/** Hoe een rol erover denkt; wat hij openlaat, is zoals voor iedereen. */
export function inRol(k: Keuzes, punt: string): Uitkomst & { eigen: boolean } {
  const zelf = k[punt], rest = isApp(punt) && punt !== OVERIG ? k[OVERIG] : undefined;
  return zelf !== undefined ? { mag: zelf, door: "rol", eigen: true } : rest !== undefined ? { mag: rest, door: "rol", eigen: false } : { ...vanIedereen(punt), vast: undefined, eigen: false };
}
export function zetInRol(k: Keuzes, punt: string, mag: boolean | null): Keuzes {
  if (!bestaat(punt)) throw fout("Dit recht bestaat niet");
  const { [punt]: _, ...rest } = k;
  return mag === null || inRol(rest, punt).mag === mag ? rest : { ...rest, [punt]: mag };
}

export interface Rechten {
  id: number; naam: string; eigenaar: boolean;
  rol: Pick<Rol, "id" | "naam">; /** Tot wanneer de rol geldt. */ tot: number | null;
  groepen: string[];
  punten: (Punt & Uitkomst)[];
}
/** Alles wat iemand mag, en waardoor: door de rol, een groep, een regel voor iedereen of omdat de eigenaar het koos. */
export const rechtenVan = (id: number): Rechten => inEenKeer(() => {
  const u = getUser(id), r = rolVan(id), rol = rolMet(r.rol)!;
  return { id, naam: u?.name ?? "", eigenaar: id === OWNER_ID, rol: { id: rol.id, naam: rol.naam }, tot: r.tot, groepen: groepenVan(id).map((g) => g.naam), punten: punten().map((p) => ({ ...p, ...uitkomst(id, p.id) })) };
});
