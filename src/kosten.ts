/**
 * Kosten en budgetten in de app: wat de cloud per maand kost, wat elke gebruiker daarvan veroorzaakt, en een waarschuwing
 * vóór een budget op is. De cijfers komen van het cluster (kostenBron, gevuld door src/cluster/service.ts); hier komen de
 * vaste kosten van de eigenaar erbij (bijvoorbeeld het domein) en de verdeling over de gebruikers.
 *
 * Alles staat in settings, zodat er geen nieuwe tabel nodig is en oudere servers het gewoon doorgeven:
 *   cost_budget        grens per maand uit de app ("" = geen); ontbreekt het, dan geldt budget_month van de beheerconsole
 *   cost_grens         de grens waar de eigenaar ja op zei (kostengrens.ts). Pas dan geeft je cloud daarbinnen zelf geld uit
 *   cost_budget:<id>   budget per maand van één gebruiker
 *   cost_btw           btw in procenten die bij de bedragen van aanbieders komt ("" = zonder). Opslaan gebeurt altijd zonder
 *   cost_items         vaste kosten [{ naam, bedrag, per: "maand" | "jaar" }]
 *   cost_show_users    "1": gebruikers zien hun eigen deel en krijgen er een bericht over
 *   cost_history       per maand { total, spent, users } (KEEP_MONTHS maanden)
 *   cost_notified      welke waarschuwingen deze maand al verstuurd zijn
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "./auth.js";
import { heeftRecht, metRecht, requireRecht } from "./rollen/index.js";
import { integer, list, object, string } from "./apiContract.js";
import { euro, parseBudget, r2, type ProviderCost } from "./cluster/costs.js";
import { runtime } from "./cluster/runtime.js";
import { db, getSetting, setSetting } from "./db.js";
import type { Tijdelijk } from "./cluster/tijdelijk.js";
import type { Verkeersregel } from "./cluster/verkeerstand.js";
import type { Check } from "./health.js";
import { kiesGrens, kostenGrens, stelVoor, type Lees } from "./kostengrens.js";
import { facturenBeeld } from "./kostenfacturen.js";
import { blocked, meld } from "./meldingen/index.js";
import { OWNER_ID, getUser, listUsers, storageUsage } from "./users.js";

/** Een aanbieder met wat het account daar echt verbruikte en het tegoed (null = laat de aanbieder niet zien). */
export type Aanbieder = ProviderCost & { spent: number | null; balance: number | null;
  /** Deze maand tot nu toe: `spent`, of anders wat je cloud zelf uitrekende. */ totNu?: number | null; /** Waarom de aanbieder het verbruik niet laat zien. */ uitleg?: string | null };
/** Eén maand bij één aanbieder. `geschat`: zelf uitgerekend, omdat de aanbieder het niet laat zien. */
export interface Maandverbruik { maand: string; naam: string; bedrag: number; geschat: boolean }
export interface AanbiederRekening { naam: string; tegoed: number | null; gelezen: number | null; uitleg: string | null; url: string | null; /** Wat de aanbieder zelf verwacht voor het einde van deze maand. */ verwacht?: number | null; maanden: { maand: string; bedrag: number; geschat: boolean; posten: { naam: string; bedrag: number }[]; delen?: { naam: string; bedrag: number }[] }[] }
/** Waar het totaal uit bestaat, voor de lijst "Wat er meetelt". Bedragen zonder btw. */
export interface Delen { servers: number; opslagen: number; verkeer: Verkeersregel[]; tijdelijk: Tijdelijk[]; oud: { bytes: number; bedrag: number; /** Ergens mag de sleutel het niet zien. */ onbekend: boolean }; /** Een GB uit het archief halen, als daar iets staat. */ ophalen: number | null; /** Van je cloud geweest en niet meer gebruikt. null = nog nooit gekeken. */ los?: { aantal: number; onbekend: number } | null; /** Van een schijf is de maat of de prijs per GB niet bekend. Ontbreekt het, dan wist een oudere server het niet. */ schijfOnbekend?: boolean }
/** Eén server of opslagplek, zonder btw. `hoe` zegt waar het bedrag vandaan komt. */
export interface Kostenregel { soort: "server" | "opslag"; id: string; naam: string; aanbieder: string; maand: number | null; hoe: "prijslijst" | "eigen" | "gemeten" | "onbekend"; bytes?: number | null }
export interface Stand { delen?: Delen; providers: Aanbieder[]; total: number; complete: boolean; sleeping: boolean; at: number; /** Ontbreekt bij een oudere server. */ regels?: Kostenregel[] }

/** Koppeling naar het cluster (alleen gezet in clustermodus). */
export const kostenBron: {
  /** De laatste stand; `vers`: nu opnieuw ophalen. null = nog niet bekend. */
  stand?: (vers: boolean) => Promise<Stand | null>;
  /** Wat er in een afgelopen maand echt verbruikt is, of null. */
  verbruik?: (maand: string) => Promise<number | null>;
  /** Alle maanden die bewaard zijn, per aanbieder. */
  maanden?: () => Maandverbruik[];
  /** Verbruik, tegoed en uitleg bij één aanbieder. */
  rekening?: (id: string) => AanbiederRekening | null;
  /** Wat er nodig is om vooruit te kijken. Bedragen zonder btw. */
  vooruit?: () => VooruitFeiten;
  /** De dagen van één server of opslagplek, zonder btw. */
  dagen?: (soort: string, id: string) => { dag: string; bedrag: number | null; maand: number | null }[];
  /** Wat er goedkoper kan. Bedragen zonder btw. */
  goedkoper?: () => Promise<GoedkoperFeit[]>;
} = {};

export interface GoedkoperFeit {
  id: string; naam: string; uitleg: string; scheelt: number | null;
  eenmalig?: number | null; groep?: "servers" | "opslag"; telt: boolean; naar: string; dag?: true;
}

export interface VooruitFeiten { dagen: number; dagNu: number | null; groeiMaand: number | null; stijgt: number }

export const BIJNA = 0.8, KEEP_MONTHS = 24, MAX_ITEMS = 30;
const DAGEN_LET_OP = 14, DAGEN_BIJNA_OP = 4;

export interface Post { naam: string; bedrag: number; per: "maand" | "jaar" }
interface Maand { total: number; spent: number | null; users: Record<string, number>; /** Vaste kosten: die kent geen aanbieder. */ vast?: number; klaar?: boolean }

function json<T>(key: string, leeg: T): T {
  try { return (JSON.parse(getSetting(key) ?? "null") as T) ?? leeg; } catch { return leeg; }
}
export const maandVan = (ts: number) => new Date(ts).toISOString().slice(0, 7);
export const posten = () => json<Post[]>("cost_items", []);
const perMaand = (p: Post) => (p.per === "jaar" ? p.bedrag / 12 : p.bedrag);
export const totaalBudget = () => kostenGrens(getSetting).bedrag;
/** Eén zin op Kosten, tot de eigenaar hem wegklikt. Oudere servers kennen de instelling niet. */
export function schijfMeer(): { meer: number } | null {
  try {
    const v = JSON.parse(getSetting("cost_schijf_meer") || "null") as { meer?: number; gezien?: boolean } | null;
    return v && !v.gezien && typeof v.meer === "number" && v.meer > 0 ? { meer: v.meer } : null;
  } catch { return null; }
}
export const zagSchijfMeer = () => {
  try {
    const v = JSON.parse(getSetting("cost_schijf_meer") || "null") as { meer?: number; gezien?: boolean } | null;
    if (v) setSetting("cost_schijf_meer", JSON.stringify({ ...v, gezien: true }));
  } catch { /* niets te zien */ }
};
/** Een andere grens bewaren. `ja`: de eigenaar bevestigt hem zelf. */
export const zetGrens = (bedrag: number | null, ja: boolean) => { for (const [k, v] of Object.entries(kiesGrens(getSetting, bedrag, ja))) setSetting(k, v); };
export const btwProcent = () => parseBudget(getSetting("cost_btw") ?? "");
export const eigenBudget = (id: number) => parseBudget(getSetting(`cost_budget:${id}`) ?? "");
export const gebruikersZien = () => getSetting("cost_show_users") === "1";

export type Niveau = "geen" | "ok" | "bijna" | "over";
export function niveau(bedrag: number, budget: number | null): Niveau {
  if (budget === null) return "geen";
  return bedrag > budget ? "over" : bedrag >= budget * BIJNA ? "bijna" : "ok";
}

/**
 * De kosten verdelen. Servers en vaste kosten gelijk over iedereen die de cloud gebruikt, opslag naar wat ieder bewaart
 * (bewaart nog niemand iets, dan ook gelijk). De som is altijd het totaal, op afronden na.
 */
export function verdeel(vast: number, opslag: number, users: { id: number; bytes: number }[]): Map<number, { vast: number; opslag: number; totaal: number }> {
  const bytes = users.reduce((a, u) => a + u.bytes, 0);
  return new Map(users.map((u) => {
    const v = vast / users.length, o = opslag * (bytes ? u.bytes / bytes : 1 / users.length);
    return [u.id, { vast: r2(v), opslag: r2(o), totaal: r2(v + o) }];
  }));
}

/** Dagen dat het tegoed nog genoeg is bij de geschatte kosten van die aanbieder, of null. */
export function dagenTegoed(p: { balance: number | null; total: number }): number | null {
  if (p.balance === null || !(p.total > 0)) return null;
  return Math.max(0, Math.floor(p.balance / (p.total / 30)));
}

/** Alles bij elkaar; zonder cluster alleen de vaste kosten. Vaste kosten zijn wat iemand echt betaalt, dus daar komt geen btw bij. */
export function overzicht(stand: Stand | null, btw = btwProcent()) {
  const items = posten(), vast = r2(items.reduce((a, p) => a + perMaand(p), 0));
  const keer = 1 + (btw ?? 0) / 100, met = <T extends number | null | undefined>(n: T) => (typeof n === "number" ? r2(n * keer) : n) as T;
  const providers = (stand?.providers ?? []).map((p) => ({ ...p, servers: met(p.servers), storage: met(p.storage), verkeer: met(p.verkeer), tijdelijk: met(p.tijdelijk), los: met(p.los), total: met(p.total), spent: met(p.spent), totNu: met(p.totNu), dagen: dagenTegoed(p) }));
  const geschat = r2(met(stand?.total ?? 0) + vast);
  const bekend = providers.filter((p) => p.spent !== null);
  const verbruikt = bekend.length ? r2(bekend.reduce((a, p) => a + p.spent!, 0)) : null;
  const nu = providers.map((p) => p.totNu ?? p.spent), totNu = nu.some((x) => x !== null) ? r2(nu.reduce<number>((a, x) => a + (x ?? 0), 0)) : null;
  // Is er deze maand al meer verbruikt dan een hele maand hoort te kosten, dan telt dat.
  const bedrag = Math.max(geschat, r2((verbruikt ?? 0) + vast));
  const budget = totaalBudget();
  const usage = storageUsage();
  const users = listUsers().filter((u) => u.owner || u.status === "active").map((u) => ({ id: u.id, name: u.name, owner: u.owner, bytes: usage.get(u.id)?.total ?? 0 }));
  const opslag = providers.reduce((a, p) => a + (p.storage ?? 0), 0);
  const deel = verdeel(bedrag - opslag, opslag, users);
  return {
    maand: maandVan(Date.now()), bedrag, geschat, verbruikt, totNu, totNuGeschat: totNu !== null && providers.some((p) => p.spent === null && !!p.totNu), vast, compleet: stand?.complete ?? true, slaapt: stand?.sleeping ?? false, gemeten: stand?.at ?? null,
    budget, niveau: niveau(bedrag, budget), btw, delen: stand?.delen ?? null, schijfMeer: schijfMeer(),
    aanbieders: providers.map((p) => ({ id: p.id, naam: p.name, servers: p.servers, opslag: p.storage, verkeer: p.verkeer, tijdelijk: p.tijdelijk ?? 0, los: p.los ?? 0, bytes: p.bytes, bedrag: p.total, verbruikt: p.spent, totNu: p.totNu ?? p.spent, tegoed: p.balance, dagen: p.dagen, uitleg: p.uitleg ?? null })),
    posten: items,
    gebruikers: users.map((u) => { const d = deel.get(u.id)!, b = eigenBudget(u.id); return { ...u, ...d, budget: b, niveau: niveau(d.totaal, b) }; }),
  };
}
export type Overzicht = ReturnType<typeof overzicht>;

const HOE = { prijslijst: "Uit de prijslijst", eigen: "Je eigen prijs", gemeten: "Gemeten", onbekend: "Nog niet bekend", aanbieder: "Volgens de aanbieder", cloud: "Uitgerekend door je cloud" } as const;

/** Wat het scherm Kosten laat zien: het bedrag van deze maand, wat al gebruikt is, de soorten, en wat nog niet bekend is. */
export function kostenBeeld(o: Overzicht, stand: Stand | null) {
  const keer = 1 + (o.btw ?? 0) / 100, met = (n: number | null | undefined) => (typeof n === "number" ? r2(n * keer) : null);
  const regels = (stand?.regels ?? []).map((r) => ({ ...r, maand: met(r.maand), hoeTekst: HOE[r.hoe] }));
  const som = (soort: Kostenregel["soort"]) => { const l = regels.filter((r) => r.soort === soort); return l.length && l.every((r) => r.maand !== null) ? r2(l.reduce((a, r) => a + r.maand!, 0)) : l.some((r) => r.maand === null) ? null : o.aanbieders.reduce((a, p) => a + ((soort === "server" ? p.servers : p.opslag) ?? 0), 0); };
  const soorten = [
    { id: "servers", naam: "Servers", bedrag: som("server"), hoe: regels.some((r) => r.soort === "server" && r.hoe === "onbekend") ? HOE.onbekend : HOE.prijslijst, regels: regels.filter((r) => r.soort === "server") },
    { id: "opslag", naam: "Opslag", bedrag: som("opslag"), hoe: regels.some((r) => r.soort === "opslag" && r.hoe === "onbekend") ? HOE.onbekend : HOE.gemeten, regels: regels.filter((r) => r.soort === "opslag") },
    { id: "verkeer", naam: "Verkeer naar buiten", bedrag: o.aanbieders.some((a) => a.verkeer === null) ? null : r2(o.aanbieders.reduce((a, p) => a + (p.verkeer ?? 0), 0)), hoe: o.delen?.verkeer.length ? HOE.gemeten : HOE.onbekend, regels: [] },
    { id: "vast", naam: "Vaste kosten", bedrag: o.vast, hoe: "Zelf ingevuld", regels: [] },
  ];
  const onbekend: { wat: string; doen: string }[] = [];
  if (!o.compleet) onbekend.push({ wat: "Van een deel is de prijs niet bekend.", doen: "Vul de prijs in bij Aanbieders, of wacht tot je cloud de prijslijst heeft gelezen." });
  if (o.delen?.schijfOnbekend) onbekend.push({ wat: "Van een schijf is de grootte of de prijs niet bekend.", doen: "Die telt niet als 25 GB mee." });
  if (o.aanbieders.some((a) => a.verkeer === null)) onbekend.push({ wat: "Van verkeer naar buiten is bij een aanbieder de prijs niet bekend.", doen: "Het aantal GB staat er wel." });
  if (o.aanbieders.some((a) => a.verbruikt !== null)) onbekend.push({ wat: "Wat je echt betaalde staat op de factuur.", doen: "Die facturen komen vanzelf uit je mail. Tot die tijd telt het bedrag van de aanbieder, als dat hoger is." });
  else onbekend.push({ wat: "Wat je echt betaalde is nog niet bekend.", doen: "Die facturen komen vanzelf uit je mail." });
  const leidt = o.verbruikt !== null && r2(o.verbruikt + o.vast) > o.geschat;
  return { gaatKosten: o.bedrag, alGebruikt: o.totNu === null ? null : r2(o.totNu + o.vast), alGebruiktGeschat: o.totNuGeschat, leidt, soorten, onbekend };
}

/** Dag van de maand in Nederland, en hoeveel dagen die maand heeft. */
export function maandDagen(nu = Date.now()) {
  const dag = new Date(nu).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
  const [jaar, maand, d] = dag.split("-").map(Number);
  return { dag: d, inMaand: new Date(Date.UTC(jaar, maand, 0)).getUTCDate() };
}

/**
 * Einde van deze maand, en volgende maand als van en tot. Het bedrag bovenaan blijft wat deze maand gaat kosten.
 * Minder dan 3 dagen: nog te kort, zonder groei. Tot 2 weken: alleen het einde van deze maand. Daarna volgende maand.
 * Groei uit de laatste twee weken telt als twee weken gegevens.
 */
export function vooruitBeeld(o: Overzicht, feiten: VooruitFeiten | null, nu = Date.now()) {
  const keer = 1 + (o.btw ?? 0) / 100, { dag, inMaand } = maandDagen(nu), rest = inMaand - dag;
  const dagNu = feiten?.dagNu != null ? feiten.dagNu * keer : (o.geschat - o.vast) / inMaand;
  const al = o.totNu === null ? null : r2(o.totNu + o.vast);
  const eindeMaand = al === null ? o.bedrag : r2(Math.max(al, al + rest * dagNu));
  const dagen = feiten?.dagen ?? 0, groeiBekend = feiten?.groeiMaand != null;
  const kort = dagen < 3 && !groeiBekend;
  const volgende = !kort && (dagen >= 14 || groeiBekend);
  const tijdelijk = o.aanbieders.reduce((a, p) => a + (p.tijdelijk ?? 0), 0);
  const van = r2(Math.max(0, o.geschat - tijdelijk + (kort ? 0 : feiten?.stijgt ?? 0) * keer));
  const tot = r2(van + (volgende && feiten?.groeiMaand != null ? feiten.groeiMaand * keer : 0));
  const vooruitTekst = kort ? "Nog te kort bezig. Alleen wat het nu kost." : volgende ? null : "Volgende maand zie je als er twee weken gegevens zijn.";
  return { eindeMaand, volgendeVan: volgende ? van : null, volgendeTot: volgende ? tot : null, vooruitTekst };
}

/**
 * De lijst "Kan het goedkoper?". Twee besparingen in dezelfde groep: alleen de beste telt.
 * Wat je cloud minder veilig maakt, staat apart. Een dure dag telt niet mee in het maandbedrag.
 */
export function goedkoperBeeld(feiten: GoedkoperFeit[], btw = btwProcent()) {
  const keer = 1 + (btw ?? 0) / 100, met = (n: number | null | undefined) => (typeof n === "number" ? r2(n * keer) : null);
  const beste = new Map<string, number>();
  for (const f of feiten) if (f.telt && f.groep && f.scheelt != null) beste.set(f.groep, Math.max(beste.get(f.groep) ?? 0, f.scheelt));
  const gezien = new Set<string>();
  const regels = feiten.map((f) => {
    const scheelt = f.dag ? (f.scheelt == null ? null : r2(f.scheelt)) : met(f.scheelt);
    const eenmalig = met(f.eenmalig ?? null);
    const maanden = scheelt && eenmalig ? Math.max(1, Math.ceil(eenmalig / scheelt)) : null;
    let telt = f.telt && !f.dag;
    if (telt && f.groep && f.scheelt != null) {
      if (gezien.has(f.groep) || Math.abs(f.scheelt - (beste.get(f.groep) ?? 0)) > 0.001) telt = false;
      else gezien.add(f.groep);
    }
    return { ...f, scheelt, eenmalig, telt, terug: maanden };
  });
  const samen = r2(regels.filter((r) => r.telt && r.scheelt != null).reduce((a, r) => a + r.scheelt!, 0));
  return { goedkoper: regels, goedkoperSamen: regels.some((r) => r.telt) ? samen : null };
}

/** Het bedrag van de hele cloud, zoals Kosten het toont. Opslag en kosten en Profiel lezen hetzelfde. */
export async function cloudBedrag() {
  const stand = (await kostenBron.stand?.(false)) ?? null, o = overzicht(stand);
  return { stand, bedrag: stand ? o.bedrag : null, btw: !!o.btw, compleet: o.compleet };
}

/** Wat er naast servers en opslag onder de grens valt. `keer`: de btw over wat aanbieders rekenen; `erbij`: vaste kosten, verkeer en wat achterbleef. */
export interface Rest { keer: number; erbij: number }
export function naastServers(stand: Stand | null, lees: Lees): Rest {
  let vast: Post[] = [];
  try { vast = JSON.parse(lees("cost_items") || "[]") as Post[]; } catch { /* geen vaste kosten */ }
  const keer = 1 + (parseBudget(lees("cost_btw") ?? "") ?? 0) / 100;
  return { keer, erbij: r2(vast.reduce((a, p) => a + perMaand(p), 0) + keer * (stand?.providers ?? []).reduce((a, p) => a + (p.verkeer ?? 0) + (p.los ?? 0), 0)) };
}
/** De grens voor het scherm, met een voorstel als er nog geen is. Zonder bekende prijzen geen voorstel: dan zou het te laag zijn. */
export function grensBeeld(o: Overzicht) {
  const g = kostenGrens(getSetting), nu = r2(o.bedrag - o.aanbieders.reduce((a, p) => a + p.tijdelijk, 0)), bekend = o.compleet && o.gemeten !== null && !o.slaapt;
  return { ...g, voorstel: g.bedrag === null && bekend && nu > 0 ? stelVoor(nu) : null, bekend };
}

/** De controles in Gezondheid. "Bijna" heeft een eigen naam, zodat over het budget gaan opnieuw een melding geeft. */
export function kostenControles(o: Overzicht): Check[] {
  const out: Check[] = [];
  const add = (id: string, title: string, status: Check["status"], detail: string) => out.push({ id, group: "Kosten", title, status, detail });
  const deels = o.compleet ? "" : " Van een deel is de prijs onbekend; dat telt niet mee.";
  if (o.budget !== null) {
    const stand = `${euro(o.bedrag)} per maand; je grens is ${euro(o.budget)}.`;
    add("costs", "Kosten binnen je grens", o.niveau === "over" ? "warn" : "ok", `${o.niveau === "over" ? "Boven je grens: " : ""}${stand}${deels}`);
    if (o.niveau === "bijna") add("costs.near", "Je bent bijna bij je grens", "warn", `${stand}${deels}`);
  }
  for (const a of o.aanbieders) {
    if (a.dagen === null) continue;
    add(`credit.${a.id}`, `Tegoed bij ${a.naam}`, a.dagen < DAGEN_BIJNA_OP ? "fail" : a.dagen < DAGEN_LET_OP ? "warn" : "ok",
      `Nog ${euro(a.tegoed!)}, genoeg voor ongeveer ${a.dagen} ${a.dagen === 1 ? "dag" : "dagen"}.${a.dagen < DAGEN_LET_OP ? ` Vul het op tijd aan: is het op, dan zet ${a.naam} je servers uit.` : ""}`);
  }
  const te = o.gebruikers.filter((u) => u.niveau === "over");
  if (o.gebruikers.some((u) => u.budget !== null)) {
    add("costs.users", "Gebruikers binnen hun budget", te.length ? "warn" : "ok", te.length ? te.map((u) => `${u.name}: ${euro(u.totaal)} per maand, budget ${euro(u.budget!)}`).join("; ") : "Iedereen blijft binnen het budget");
  }
  return out;
}

/** Wat ieders deel per maand kost, zonder er opnieuw om te vragen bij de aanbieders. */
export async function kostenPerPersoon() {
  const o = overzicht((await kostenBron.stand?.(false)) ?? null);
  return { compleet: o.compleet, bedrag: new Map(o.gebruikers.map((u) => [u.id, u.totaal])) };
}

let bewaard = 0;
/** Alleen voor tests: meteen weer bewaren. */
export function vergeetBewaard() { bewaard = 0; }

/** Op de leider, elk kwartier: de maand bijhouden en waarschuwen. Elke waarschuwing hooguit één keer per maand. */
export async function kostenRonde(stand: Stand | null, now = Date.now()) {
  const o = overzicht(stand), maand = maandVan(now);
  const hist = json<Record<string, Maand>>("cost_history", {});
  if (!hist[maand] || now - bewaard > 6 * 3600e3) {
    const kaal = o.btw ? overzicht(stand, null) : o;
    hist[maand] = { total: kaal.bedrag, spent: kaal.verbruikt, vast: kaal.vast, users: Object.fromEntries(kaal.gebruikers.map((u) => [u.id, u.totaal])) };
    // De vorige maand is voorbij: nu is bekend wat er echt verbruikt is.
    const vorige = Object.keys(hist).filter((m) => m < maand && !hist[m].klaar).sort().pop();
    if (vorige && kostenBron.verbruik) {
      const echt = await kostenBron.verbruik(vorige).catch(() => null);
      if (echt !== null) hist[vorige] = { ...hist[vorige], spent: echt, klaar: true };
    }
    for (const m of Object.keys(hist).sort().slice(0, -KEEP_MONTHS)) delete hist[m];
    setSetting("cost_history", JSON.stringify(hist));
    bewaard = now;
  }

  const oud = json<{ maand?: string; al?: string[] }>("cost_notified", {}), al = new Set(oud.maand === maand ? oud.al : []), nieuw: [string, number, string, string][] = [];
  // Wat de hele cloud aangaat, gaat ook naar wie betaalt.
  const wat = (key: string, id: number, onderwerp: string, tekst: string) => { if (!al.has(key)) for (const wie of id === OWNER_ID && key !== `eigenaar:${OWNER_ID}` ? metRecht("kosten") : [id]) nieuw.push([key, wie, onderwerp, tekst]); };
  if (o.niveau === "over") wat("totaal:over", OWNER_ID, "Je cloud komt boven je grens", `Je cloud kost deze maand ongeveer ${euro(o.bedrag)}. Je grens is ${euro(o.budget!)}.`);
  else if (o.niveau === "bijna") wat("totaal:bijna", OWNER_ID, "Je bent bijna bij je grens", `Je cloud kost deze maand ongeveer ${euro(o.bedrag)}. Je grens is ${euro(o.budget!)}.`);
  for (const a of o.aanbieders) {
    if (a.dagen === null || a.dagen >= DAGEN_LET_OP) continue;
    wat(`tegoed:${a.id}:${a.dagen < DAGEN_BIJNA_OP ? "op" : "laag"}`, OWNER_ID, `Vul je tegoed bij ${a.naam} aan`,
      `Je tegoed bij ${a.naam} is nog ${euro(a.tegoed!)}. Dat is genoeg voor ongeveer ${a.dagen} ${a.dagen === 1 ? "dag" : "dagen"}. Is het op, dan zet ${a.naam} je servers uit.`);
  }
  for (const u of o.gebruikers) {
    if (u.niveau !== "over" && u.niveau !== "bijna") continue;
    const over = u.niveau === "over", bedragen = `${euro(u.totaal)} per maand, en het budget is ${euro(u.budget!)}`;
    if (!u.owner && gebruikersZien()) wat(`${u.id}:${u.niveau}`, u.id, over ? "Je komt boven je budget" : "Je budget is bijna op", `Jouw deel van de cloud kost ongeveer ${bedragen}. Minder bewaren maakt het lager.`);
    if (over) wat(`eigenaar:${u.id}`, OWNER_ID, u.owner ? "Jouw eigen deel komt boven het budget" : `${u.name} komt boven het budget`, `${u.owner ? "Jouw deel" : `Het deel van ${u.name}`} kost ongeveer ${bedragen}.`);
  }
  if (!nieuw.length || blocked()) return; // kan het nu niet, dan de volgende ronde
  for (const [key, id, onderwerp, tekst] of nieuw) {
    meld(id, key.startsWith("tegoed:") ? "kosten.tegoed" : "kosten.budget", { eigen: true, titel: onderwerp, tekst, link: "instellingen/kosten", sleutel: `kosten:${maand}:${key}` }, now);
    al.add(key);
  }
  setSetting("cost_notified", JSON.stringify({ maand, al: [...al] }));
}

const nullableBedrag = { type: ["number", "null"], minimum: 0, maximum: 100_000 };

export function kostenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const stand = async (vers = false) => (await kostenBron.stand?.(vers)) ?? null;
  /**
   * Elke maand die we kennen. Wat aanbieders opgaven of je cloud per aanbieder bijhield gaat voor de schatting van toen; de vaste kosten
   * komen erbij, want die kent geen aanbieder. `van` en `geschat`: van wie het bedrag komt en van wie we het zelf uitrekenden.
   */
  const maanden = () => {
    const per = new Map<string, Maandverbruik[]>(), hist = json<Record<string, Maand>>("cost_history", {}), btw = keer();
    for (const m of kostenBron.maanden?.() ?? []) per.set(m.maand, [...(per.get(m.maand) ?? []), m]);
    return [...new Set([...Object.keys(hist), ...per.keys()])].sort().reverse().map((maand) => {
      const l = per.get(maand), h = hist[maand], som = l ? l.reduce((a, x) => a + x.bedrag, 0) : h?.spent ?? null;
      return { maand, bedrag: h ? metBtw(h) : null, verbruikt: som === null ? null : r2(som * btw + (l ? h?.vast ?? 0 : 0)), van: (l ?? []).filter((x) => !x.geschat).map((x) => x.naam), geschat: (l ?? []).filter((x) => x.geschat).map((x) => x.naam) };
    });
  };
  const keer = () => 1 + (btwProcent() ?? 0) / 100;
  /** Bewaard is zonder btw. */
  const metBtw = (h: Maand) => r2((h.total - (h.vast ?? 0)) * keer() + (h.vast ?? 0));
  const geschiedenis = () => Object.entries(json<Record<string, Maand>>("cost_history", {})).sort(([a], [b]) => b.localeCompare(a));

  /** De eigenaar en een betaler zien alles; een gebruiker alleen zijn eigen deel, en alleen als de eigenaar dat aanzet. */
  app.get<{ Querystring: { vers?: string } }>("/api/kosten", async (req) => {
    const id = uid(req), eigenaar = heeftRecht(id, "kosten");
    if (!eigenaar && !gebruikersZien()) return { eigenaar, zichtbaar: false };
    const standNu = await stand(eigenaar && req.query.vers === "1"), o = overzicht(standNu);
    if (eigenaar) {
      const facturen = facturenBeeld(o.aanbieders, o.posten, o.btw);
      const beeld = kostenBeeld(o, standNu);
      if (facturen.facturen.some((f) => f.factuur)) beeld.onbekend = beeld.onbekend.filter((x) => !x.wat.includes("echt betaalde"));
      else if (o.aanbieders.length) beeld.onbekend = beeld.onbekend.map((x) => x.wat.includes("echt betaalde") ? { wat: x.wat, doen: "Er is nog geen factuur van je aanbieders in je mail gevonden." } : x);
      return { eigenaar, zichtbaar: true, ...o, ...beeld, ...vooruitBeeld(o, kostenBron.vooruit?.() ?? null), ...goedkoperBeeld(await kostenBron.goedkoper?.() ?? [], o.btw), ...facturen, grens: { ...grensBeeld(o), jij: id === OWNER_ID }, gebruikersZien: gebruikersZien(), cluster: runtime.enabled, maanden: maanden() };
    }
    const u = o.gebruikers.find((x) => x.id === id);
    return { eigenaar, zichtbaar: !!u, maand: o.maand, compleet: o.compleet, ...(u ? { bedrag: u.totaal, vast: u.vast, opslag: u.opslag, bytes: u.bytes, budget: u.budget, niveau: u.niveau } : {}),
      maanden: geschiedenis().filter(([, m]) => m.users[id] !== undefined).map(([maand, m]) => ({ maand, bedrag: m.total ? r2((m.users[id] * metBtw(m)) / m.total) : m.users[id] })) };
  });

  /** Eén aanbieder: wat er per maand verbruikt is en waaraan, het tegoed, en waarom iets er niet bij staat. */
  app.get<{ Params: { id: string } }>("/api/kosten/aanbieders/:id", { preHandler: requireRecht("kosten"), schema: { params: object({ id: string(80) }, ["id"]) } }, async (req, reply) =>
    kostenBron.rekening?.(req.params.id) ?? reply.code(404).send({ error: "Van deze aanbieder is nog niets bekend." }));

  /** De dagen van één server of opslagplek. */
  app.get<{ Params: { soort: string; id: string } }>("/api/kosten/dagen/:soort/:id", { preHandler: requireRecht("kosten"), schema: { params: object({ soort: { type: "string", enum: ["server", "opslag"] }, id: string(80) }, ["soort", "id"]) } }, async (req, reply) => {
    const dagen = kostenBron.dagen?.(req.params.soort, req.params.id) ?? [];
    if (!dagen.length) return reply.code(404).send({ error: "Van deze plek zijn de dagen nog niet bekend." });
    const keer = 1 + (btwProcent() ?? 0) / 100, met = (n: number | null) => (n === null ? null : r2(n * keer));
    return { dagen: dagen.map((d) => ({ dag: d.dag, bedrag: met(d.bedrag), maand: met(d.maand) })) };
  });

  app.put<{ Body: { budget?: number | null; bevestig?: boolean; btw?: number | null; posten?: Post[]; gebruikersZien?: boolean; schijfGezien?: boolean } }>("/api/kosten", {
    preHandler: requireRecht("kosten"),
    schema: { body: object({ budget: nullableBedrag, bevestig: { type: "boolean" }, btw: { type: ["number", "null"], minimum: 0, maximum: 30 }, gebruikersZien: { type: "boolean" }, schijfGezien: { type: "boolean" },
      posten: list(object({ naam: { ...string(60), minLength: 1 }, bedrag: { type: "number", exclusiveMinimum: 0, maximum: 100_000 }, per: { type: "string", enum: ["maand", "jaar"] } }, ["naam", "bedrag", "per"]), MAX_ITEMS) }) },
  }, async (req) => {
    const b = req.body;
    db.transaction(() => {
      // Wie betaalt mag een bedrag invullen, maar alleen de eigenaar geeft je cloud toestemming om het uit te geven.
      if (b.budget !== undefined) zetGrens(b.budget, !!b.bevestig && uid(req) === OWNER_ID);
      if (b.btw !== undefined) setSetting("cost_btw", String(parseBudget(b.btw) ?? ""));
      if (b.posten) setSetting("cost_items", JSON.stringify(b.posten.map((p) => ({ naam: p.naam.trim() || "Vaste kosten", bedrag: r2(p.bedrag), per: p.per }))));
      if (b.gebruikersZien !== undefined) setSetting("cost_show_users", b.gebruikersZien ? "1" : "");
      if (b.schijfGezien) zagSchijfMeer();
    })();
    return { ok: true };
  });

  app.put<{ Params: { id: number }; Body: { budget: number | null } }>("/api/kosten/gebruikers/:id", {
    preHandler: requireRecht("kosten"), schema: { params: object({ id: integer(1) }, ["id"]), body: object({ budget: nullableBedrag }, ["budget"]) },
  }, async (req, reply) => {
    if (!getUser(req.params.id)) return reply.code(404).send({ error: "Deze gebruiker bestaat niet" });
    setSetting(`cost_budget:${req.params.id}`, String(parseBudget(req.body.budget) ?? ""));
    return { ok: true };
  });
}
