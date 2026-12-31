/**
 * De afweging: waar horen de servers van je cloud te staan, gegeven wat je belangrijk vindt en wat er te kiezen is? Zuivere
 * functies zonder netwerk of database; src/cluster/profiel.ts haalt de prijzen op en voert het uit.
 *
 * Een profiel is niets anders dan een ingevulde set voorkeuren. Elke voorkeur heeft een paar treden:
 *   uitval     hard: zoveel servers, op zoveel verschillende plekken. Lukt dat niet, dan de hoogste trede die wel lukt.
 *   beslist    hard: wie er meebeslist als een van twee servers uitvalt: een kleine derde server, de telefoon van de eigenaar (telefoon/) of zijn
 *              eigen opslag (opslagstem/). Een scheidsrechter die er al staat gaat pas weg als de ander bewezen heeft dat hij het kan. Staat geen
 *              opslag ver genoeg van de servers voor wat de eigenaar bij uitval wil, dan blijft het een derde server.
 *   eigendom   hard: van welke aanbieders het mag zijn (het oordeel uit web/shared/soevereiniteit.js).
 *              Een aanbieder die de eigenaar uitsloot heeft het oordeel UITGESLOTEN; dat mag bij geen enkele trede (aanbiederkeuze.ts).
 *   max        hard: hooguit zoveel euro per maand voor je hele cloud, dus met verkeer, vaste kosten en btw erbij (kostengrens.ts).
 *   prijs      hoeveel een betere plek extra mag kosten, in euro per maand (WAARDE).
 *   rust       hoeveel voordeel een verhuizing moet geven, in euro per maand per server (DREMPEL). Wat er al staat heeft die
 *              drempel niet, dus na een verhuizing is de nieuwe plek de rustige keuze en gaat hij niet heen en weer.
 *   backup     hoe vaak er een volledige back-up en een hersteltest is; heeft geen invloed op de plek.
 *   kracht     hard: hoeveel processors en geheugen een server met je gegevens minstens heeft (KRACHT).
 *   ruimte     hard: hoe groot de schijf van zo'n server minstens is (RUIMTE).
 *   kleiner    hard: mag een server kleiner worden dan hij nu is? Wat er dan nog in moet passen, meet profiel.ts.
 *   kopie      hoeveel back-ups buiten je servers je cloud bijhoudt (kiesOpslag). Er komt er nooit vanzelf een bij of af; wat je eerder
 *              loskoppelde doet weer mee als je er meer wilt (kiesWeer).
 *   opslag     hoe snel bestanden die je niet gebruikt goedkoper bewaard worden (lagen.ts); heeft geen invloed op de plek.
 *   eisen      hoe zwaar de andere criteria voor aanbieders tellen, zoals beveiliging en privacy (toets/eisen.ts). Hier komt daar alleen de
 *              uitkomst van binnen: `mist` (hard: mist een harde eis) en `achter` (hoeveel trappen slechter, WAARDE maakt er euro's van).
 */
import { UITGESLOTEN } from "./aanbiederkeuze.js";
import { euro, r2 } from "./costs.js";
import { magTraag } from "./schijfsnelheid.js";
import { opslagTrede, staatBij, type Stemplek } from "./opslagstem/plaats.js";

export interface Voorkeur { profiel: string; uitval: number; beslist: number; kopie: number; eigendom: number; prijs: number; rust: number; backup: number; opslag: number; kracht: number; ruimte: number; kleiner: number; max: number | null; zelf: boolean; /** Alleen wat anders is dan het profiel. */ eisen?: Record<string, number> }
export type Trede = "uitval" | "beslist" | "kopie" | "eigendom" | "prijs" | "rust" | "backup" | "opslag" | "kracht" | "ruimte" | "kleiner";

export const TREDEN: { id: Trede; naam: string; opties: string[] }[] = [
  { id: "uitval", naam: "Als er iets uitvalt", opties: [
    "Eén server, terug uit de back-up", "Een reserve die het overneemt", "Een reserve in een andere stad", "Een reserve in een andere cloud", "Drie clouds in drie steden"] },
  { id: "beslist", naam: "Wie beslist mee bij een storing", opties: ["Een kleine derde server", "Je telefoon, zonder derde server", "Je eigen opslag, zonder derde server"] },
  { id: "kopie", naam: "Aantal back-ups", opties: ["Eén back-up", "Twee back-ups", "Alle back-ups die je hebt gekoppeld"] },
  { id: "eigendom", naam: "Wie de baas is over je servers", opties: ["Elke aanbieder mag", "Geen eigenaar uit de VS of China", "Alleen helemaal Europees"] },
  { id: "prijs", naam: "Kosten", opties: ["Zo goedkoop mogelijk", "Een betere plek mag iets kosten", "De beste plek gaat voor"] },
  { id: "rust", naam: "Verhuizen", opties: ["Ook voor een klein voordeel", "Alleen als het echt scheelt", "Zo min mogelijk"] },
  { id: "backup", naam: "Back-up testen", opties: ["Rustig: elke twee maanden helemaal", "Elke maand helemaal", "Elke twee weken helemaal, en vaker een volledige back-up"] },
  { id: "opslag", naam: "Bestanden die je lang niet opent", opties: ["Alles direct bij de hand", "Na een jaar goedkoper bewaren", "Na drie maanden goedkoper bewaren", "Na een maand, en één back-up in het archief"] },
  { id: "kracht", naam: "Snelheid", opties: ["Gewoon", "Vlot: minstens 2 processors en 4 GB geheugen", "Snel: minstens 4 processors en 8 GB geheugen", "Heel snel: minstens 8 processors en 16 GB geheugen"] },
  { id: "ruimte", naam: "Ruimte op je servers", opties: ["Zo groot als je cloud nodig heeft", "Minstens 80 GB", "Minstens 160 GB", "Minstens 320 GB"] },
  { id: "kleiner", naam: "Kleinere servers", opties: ["Nooit kleiner dan nu", "Mag, als alles er goed op past"] },
];

export const PROFIELEN: { id: string; naam: string; uitleg: string; aanrader?: boolean; v: Pick<Voorkeur, Trede> }[] = [
  { id: "goedkoopst", naam: "Allergoedkoopst", uitleg: "Van alles één: één server en één back-up. Dit is het goedkoopst, maar je loopt het meeste risico. Gaan die twee tegelijk stuk, dan ben je alles kwijt.", v: { uitval: 0, beslist: 0, kopie: 0, eigendom: 0, prijs: 0, rust: 0, backup: 0, opslag: 0, kracht: 0, ruimte: 0, kleiner: 1 } },
  { id: "zuinig", naam: "Zuinig", uitleg: "Eén server op de goedkoopste plek, en twee back-ups. Valt je server uit, dan ben je even offline en komt alles terug uit je back-up.", v: { uitval: 0, beslist: 0, kopie: 1, eigendom: 0, prijs: 0, rust: 0, backup: 0, opslag: 3, kracht: 0, ruimte: 0, kleiner: 1 } },
  { id: "telefoon", naam: "Reserve met je telefoon", uitleg: "Twee servers, en je telefoon beslist mee in plaats van een derde server. Dat is de goedkoopste reserve. Valt je hoofdserver uit terwijl je telefoon uit staat, dan ligt je cloud stil tot een van de twee terug is.", v: { uitval: 1, beslist: 1, kopie: 1, eigendom: 1, prijs: 0, rust: 1, backup: 1, opslag: 3, kracht: 0, ruimte: 0, kleiner: 1 } },
  { id: "opslag", naam: "Reserve met je opslag", uitleg: "Twee servers, en je eigen opslag beslist mee in plaats van een derde server. Daar hoeft geen telefoon voor aan te staan. Je cloud test eerst of je opslag dit goed kan.", v: { uitval: 1, beslist: 2, kopie: 1, eigendom: 1, prijs: 0, rust: 1, backup: 1, opslag: 3, kracht: 0, ruimte: 0, kleiner: 1 } },
  { id: "voordelig", naam: "Voordelig met reserve", uitleg: "Een reserve die het overneemt, voor de laagste prijs.", v: { uitval: 1, beslist: 0, kopie: 1, eigendom: 1, prijs: 0, rust: 1, backup: 1, opslag: 3, kracht: 0, ruimte: 0, kleiner: 1 } },
  { id: "gewoon", naam: "Goede balans", uitleg: "Een reserve in een andere stad, en geen eigenaar uit de VS of China. Een betere plek mag iets kosten.", aanrader: true, v: { uitval: 2, beslist: 0, kopie: 2, eigendom: 1, prijs: 1, rust: 1, backup: 1, opslag: 2, kracht: 0, ruimte: 0, kleiner: 0 } },
  { id: "veilig", naam: "Extra veilig", uitleg: "Alleen aanbieders die helemaal Europees zijn. Je back-up wordt vaker gemaakt en getest.", v: { uitval: 2, beslist: 0, kopie: 2, eigendom: 2, prijs: 2, rust: 1, backup: 2, opslag: 1, kracht: 0, ruimte: 0, kleiner: 0 } },
  { id: "altijd", naam: "Altijd bereikbaar", uitleg: "Verdeeld over drie clouds van verschillende aanbieders. Valt er een helemaal uit, dan draait de jouwe door.", v: { uitval: 4, beslist: 0, kopie: 2, eigendom: 1, prijs: 2, rust: 1, backup: 2, opslag: 0, kracht: 0, ruimte: 0, kleiner: 0 } },
  { id: "snel", naam: "Snel", uitleg: "Servers met meer processors en geheugen, voor veel gebruikers, gezichten herkennen en de assistent. Met een reserve in een andere stad.", v: { uitval: 2, beslist: 0, kopie: 2, eigendom: 1, prijs: 1, rust: 1, backup: 1, opslag: 1, kracht: 2, ruimte: 0, kleiner: 0 } },
  { id: "ruim", naam: "Veel ruimte", uitleg: "Servers met een grote schijf, zodat veel foto's en bestanden direct openen. Met een reserve in een andere stad.", v: { uitval: 2, beslist: 0, kopie: 2, eigendom: 1, prijs: 1, rust: 1, backup: 1, opslag: 1, kracht: 0, ruimte: 2, kleiner: 0 } },
];

/** Wat een server met je gegevens minstens heeft, per trede van `kracht` en `ruimte` (GB). */
export const KRACHT = [{ cpus: 0, ram: 0 }, { cpus: 2, ram: 4 }, { cpus: 4, ram: 8 }, { cpus: 8, ram: 16 }];
export const RUIMTE = [0, 80, 160, 320];

/** Wat de trede voor de back-up in het beleid van het cluster betekent. De bewaartijd blijft altijd zoals hij is. */
export const BACKUP = [{ snapshotEveryHours: 24, drillEveryDays: 14 }, { snapshotEveryHours: 24, drillEveryDays: 7 }, { snapshotEveryHours: 12, drillEveryDays: 3 }];

/** Welk oordeel per trede van `eigendom` mag. */
const MAG: string[][] = [["eigen", "europees", "kanttekening", "deels", "niet", "onbekend"], ["eigen", "europees", "kanttekening", "deels"], ["eigen", "europees"]];
/** Euro per maand die iets beters waard is, per trede van `prijs`: nog een ander bedrijf, nog een ander land, per trap soevereiniteit, en dichtbij. */
const WAARDE = [{ bedrijf: 0.02, land: 0.01, oordeel: 0.01, dichtbij: 0.01 }, { bedrijf: 3, land: 1.5, oordeel: 1, dichtbij: 1 }, { bedrijf: 10, land: 5, oordeel: 4, dichtbij: 2 }];
const TRAP: Record<string, number> = { eigen: 0, europees: 0, kanttekening: 1, deels: 2, onbekend: 3, niet: 3, [UITGESLOTEN]: 3 };
const DREMPEL = [1, 4, 12];
/** Dagen tussen twee verhuizingen die niet nodig maar alleen voordelig zijn. */
export const RUSTDAGEN = [7, 30, 90];

export type Soort = "data" | "witness";
/** Een plek waar een server kan komen. Alleen met een bekende prijs. */
export interface Kandidaat { kind: Soort; provider: string; naam: string; region: string; stad: string; country: string; size: string; bedrag: number; oordeel: string; cpus?: number; ram?: number; schijf?: number; /** Minder geheugen dan de server van nu; alleen bij de keuze `kleiner`. */ minder?: boolean; /** Met een langzamere schijf; alleen bij het profiel Zuinig (schijfsnelheid.ts). */ traag?: boolean; mist?: boolean; achter?: number }
/** Een server die er al staat. `vast`: je cloud kan hem niet weghalen (geen sleutel, of met de hand gemaakt). */
export interface Staat extends Omit<Kandidaat, "bedrag"> { nodeId: string; bedrag: number | null; vast: boolean }

export interface PlanServer { kind: Soort; provider: string; naam: string; region: string; stad: string; country: string; size: string; bedrag: number | null; nodeId: string | null; cpus?: number; ram?: number; /** GB */ schijf?: number }
export interface Plan {
  /** De trede van `uitval` die dit haalt, en of dat is wat je wilde. */
  niveau: number; gehaald: boolean;
  servers: PlanServer[]; erbij: PlanServer[]; weg: PlanServer[];
  /** Per maand, servers en opslag samen: straks en nu. */
  bedrag: number; nu: number;
  /** Straks met alles erbij wat onder je grens valt: ook verkeer, vaste kosten en btw. */
  alles: number;
  /** Wat het hooguit kost dat oude en nieuwe servers even naast elkaar draaien (profiel.ts). null = van een server is de prijs onbekend. */
  eenmalig?: number | null;
  /** Gaat het over je grens per maand als je het zelf doorvoert: een zin met de bedragen (profiel.ts). */
  over?: string | null;
  /** Van een server die blijft of weggaat is de prijs onbekend. */
  onbekend: boolean;
  waarom: string[]; letOp: string[];
  /** Back-ups die je cloud niet meer bijwerkt. Bij de aanbieder wordt niets gewist. */
  los: Opslagplek[];
  /** Back-ups die je eerder loskoppelde en die weer meedoen. */
  weer: Opslagplek[];
  /** Voldoet wat er nu staat al aan de harde wensen? Zo niet, dan hoeft er niet gewacht te worden op een beter moment. */
  nodig: boolean;
  /** Mag de cloud dit zelf doen als de eigenaar dat aanzette? Anders: waarom niet. */
  vanzelf: string | null;
}

/** Is er een telefoon gekoppeld die mee kan beslissen, en was die lang genoeg bijna altijd bereikbaar om een server te vervangen? */
export interface Telefoonstand { gekoppeld: boolean; klaar: boolean }
/** Mag je eigen opslag meebeslissen, is er nu een die dat kan, en waar staat alles wat ervoor in aanmerking komt? */
export interface Opslagstand { aan: boolean; klaar: boolean; plekken: Stemplek[] }

type Plek = PlanServer & { oordeel: string; vast: boolean; achter?: number; traag?: boolean };
const plekken = (s: Plek[]) => new Set(s.map((x) => x.stad || x.nodeId || x.region)).size;
const bedrijven = (s: Plek[]) => new Set(s.map((x) => x.provider)).size;

/** Een back-up buiten je servers. `heel`: gemeten, en alles is er meteen uit te lezen (niets in het archief). */
export interface Opslagplek { naam: string; provider: string; bedrijf: string; plek: string; oordeel: string; heel: boolean; bekend: boolean; werk: boolean }

/** Welke back-ups weg kunnen bij deze keuze: wat het minst kost blijft, bij gelijke prijs liefst bij een ander bedrijf dan je server. */
export function kiesOpslag(v: Pick<Voorkeur, "kopie" | "eigendom" | "prijs">, alle: Opslagplek[], serversBij: string[], kost: (namen: string[]) => number): { los: Opslagplek[]; letOp: string[] } {
  const r = kies(v, alle, serversBij, kost), blijft = alle.filter((x) => x.oordeel === UITGESLOTEN && !r.los.includes(x));
  if (blijft.length) r.letOp.push(`Bij ${[...new Set(blijft.map((x) => x.bedrijf))].join(" en ")} staat nog een back-up, terwijl je die aanbieder niet wilt. Hij blijft in gebruik tot je genoeg andere back-ups hebt. Koppel er een bij in Beheer, of op een eigen machine bij Eigen servers.`);
  return r;
}
function kies(v: Pick<Voorkeur, "kopie" | "eigendom" | "prijs">, alle: Opslagplek[], serversBij: string[], kost: (namen: string[]) => number): { los: Opslagplek[]; letOp: string[] } {
  const n = v.kopie + 1, over = alle.filter((x) => x.oordeel !== UITGESLOTEN);
  // Alle back-ups houden, behalve die bij een uitgesloten aanbieder. Er blijven er altijd minstens twee over, waarvan er een meteen helemaal te lezen is.
  if (v.kopie >= 2 && over.length < alle.length && over.length >= 2 && over.some((x) => x.heel)) return { los: alle.filter((x) => !over.includes(x)), letOp: [] };
  if (v.kopie >= 2 || alle.length === n) return { los: [], letOp: [] };
  if (alle.length < n) return { los: [], letOp: [alle.length ? "Je hebt één back-up gekoppeld. Wil je er twee, koppel er dan een bij in Beheer, of op een eigen machine bij Eigen servers." : "Je hebt nog geen back-up gekoppeld. Doe dat in Beheer, of op een eigen machine bij Eigen servers."] };
  const w = WAARDE[v.prijs], score = (s: Opslagplek[]) => kost(s.map((x) => x.naam)) + 5 * s.filter((x) => !x.bekend).length
    + 1000 * s.filter((x) => !MAG[v.eigendom].includes(x.oordeel)).length + w.oordeel * s.reduce((a, x) => a + TRAP[x.oordeel], 0)
    - w.bedrijf * (new Set(s.map((x) => x.provider)).size - 1) - (s.some((x) => !serversBij.includes(x.provider)) ? w.bedrijf : 0) - (s.some((x) => x.werk) ? 0.005 : 0);
  const sets = n === 1 ? alle.map((x) => [x]) : alle.flatMap((x, i) => alle.slice(i + 1).map((y) => [x, y]));
  // Een back-up die nu niet te lezen is, of deels in het archief staat, mag nooit de enige zijn die alles meteen kan teruggeven.
  const goed = sets.filter((s) => s.some((x) => x.heel)).map((s) => ({ s, x: score(s) })).sort((a, b) => a.x - b.x)[0];
  if (!goed) return { los: [], letOp: ["Minder back-ups kan nu nog niet: geen enkele back-up is nagekeken en meteen helemaal te lezen."] };
  return { los: alle.filter((x) => !goed.s.includes(x)), letOp: [] };
}

/** Welke losgekoppelde back-ups weer meedoen als je er meer wilt dan er nu zijn: allemaal, of de goedkoopste tot het er genoeg zijn. */
export function kiesWeer(v: Pick<Voorkeur, "kopie" | "eigendom">, alle: Opslagplek[], losse: (Opslagplek & { kost: number })[]) {
  const tekort = v.kopie >= 2 ? Infinity : Math.max(0, v.kopie + 1 - alle.filter((x) => x.oordeel !== UITGESLOTEN).length);
  return losse.filter((x) => MAG[v.eigendom].includes(x.oordeel)).sort((a, b) => a.kost - b.kost).slice(0, tekort);
}

/**
 * Hoogste trede van `uitval` die deze servers halen. `telefoon`: zonder scheidsrechter beslist een telefoon mee; die staat altijd ergens anders.
 * `opslag`: zonder scheidsrechter beslist opslag op een van deze plekken mee.
 */
export function trede(s: Plek[], telefoon = false, opslag?: Stemplek[]): number {
  const data = s.filter((x) => x.kind === "data");
  if (opslag && data.length === 2 && s.length === 2) return opslagTrede(data, opslag);
  if (telefoon && data.length === 2 && s.length === 2) return bedrijven(data) > 1 ? 3 : plekken(data) > 1 ? 2 : 1;
  if (data.length < 2 || s.length === data.length) return 0;
  if (plekken(s) < 3) return 1;
  return bedrijven(s) >= 3 ? 4 : bedrijven(data) >= 2 ? 3 : 2;
}

const som = (s: { bedrag: number | null }[]) => s.reduce((a, x) => a + (x.bedrag ?? 0), 0);

/**
 * Is een server groot genoeg? Van een nieuwe moet dat zeker zijn. Van een die er al staat telt onbekend als goed, en meet hij zelf iets
 * minder dan de aanbieder belooft: het systeem houdt een stukje geheugen en schijf voor zich.
 */
export function groot(v: Pick<Voorkeur, "kracht" | "ruimte">, s: { kind: Soort; cpus?: number; ram?: number; schijf?: number }, erIsAl: boolean): boolean {
  const k = KRACHT[v.kracht ?? 0], genoeg = (heeft: number | undefined, nodig: number) => !nodig || (heeft === undefined ? erIsAl : heeft >= nodig * (erIsAl ? 0.88 : 1));
  return s.kind !== "data" || (genoeg(s.cpus, k.cpus) && genoeg(s.ram, k.ram) && genoeg(s.schijf, RUIMTE[v.ruimte ?? 0]));
}

/** Krijgt een server met je gegevens minder geheugen dan de server die ervoor weggaat? */
function krimpt(erbij: Plek[], weg: { kind: Soort; ram?: number }[]) {
  const ram = (l: { kind: Soort; ram?: number }[]) => l.filter((s) => s.kind === "data" && s.ram).map((s) => s.ram!);
  return ram(erbij).length > 0 && ram(weg).length > 0 && Math.min(...ram(erbij)) < Math.min(...ram(weg)) * 0.88;
}

export function weeg(v: Voorkeur, kandidaten: Kandidaat[], staat: Staat[], opslag: number, back: { los: Opslagplek[]; weer?: Opslagplek[]; opslagNu: number } = { los: [], opslagNu: opslag }, telefoon: Telefoonstand = { gekoppeld: false, klaar: false }, opslagstem: Opslagstand = { aan: false, klaar: false, plekken: [] }, rest: { keer: number; erbij: number } = { keer: 1, erbij: 0 }): Plan | null {
  const alles = (bedrag: number) => r2(bedrag * rest.keer + rest.erbij);
  const { los, weer = [] } = back, heeftGetuige = staat.some((s) => s.kind === "witness");
  // De telefoon of de opslag komt in de plaats van een derde server. Staat die er al, dan blijft hij tot de ander bewezen heeft dat hij het kan.
  const metOpslag = v.beslist === 2, klaar = metOpslag ? opslagstem.klaar : telefoon.klaar;
  let zonder = v.beslist > 0 && v.uitval < 4 && (klaar || !heeftGetuige), wacht = v.beslist > 0 && v.uitval < 4 && !zonder;
  const haalt = (s: Plek[]) => trede(s, zonder && !metOpslag, zonder && metOpslag ? opslagstem.plekken : undefined);
  const mag = (x: { oordeel: string; mist?: boolean }) => !x.mist && MAG[v.eigendom].includes(x.oordeel), w = WAARDE[v.prijs];
  // Per bedrijf en stad is de goedkoopste genoeg: de rest kan nooit winnen, en zo blijft het rekenen kort.
  const beste = new Map<string, Kandidaat>();
  for (const k of kandidaten) {
    const id = `${k.kind}/${k.provider}/${k.stad}`, b = beste.get(id);
    if (mag(k) && groot(v, k, false) && (v.kleiner || !k.minder) && (!k.traag || magTraag(v)) && (!b || k.bedrag < b.bedrag)) beste.set(id, k);
  }
  const lijst = (kind: Soort): Plek[] => [
    ...staat.filter((s) => s.kind === kind && (s.vast || (mag(s) && groot(v, s, true)))),
    ...[...beste.values()].filter((k) => k.kind === kind).map((k) => ({ ...k, nodeId: null, vast: false })),
  ];
  const data = lijst("data");
  const vast = staat.filter((s) => s.vast);

  /** Lager is beter: euro's per maand, min wat de plek waard is, plus de drempel voor elke nieuwe server. */
  const score = (s: Plek[]) => {
    const d = s.filter((x) => x.kind === "data");
    return som(s) + DREMPEL[v.rust] * s.filter((x) => !x.nodeId).length
      + 1000 * vast.filter((x) => !s.some((y) => y.nodeId === x.nodeId)).length
      - w.bedrijf * (bedrijven(s) - 1) - w.land * (new Set(s.map((x) => x.country)).size - 1)
      + w.oordeel * s.reduce((a, x) => a + TRAP[x.oordeel] + (x.achter ?? 0), 0) + (d.some((x) => x.country === "NL") ? 0 : w.dichtbij);
  };
  function zoek(niveau: number, max: number | null): Plek[] | null {
    const getuigen: Plek[] = wacht ? staat.filter((s) => s.kind === "witness") : lijst("witness");
    let best: Plek[] | null = null, laagst = Infinity;
    const kijk = (s: Plek[]) => {
      if (haalt(s) < niveau) return;
      // Wat de cloud niet kan weghalen, blijft geld kosten, ook als het hier niet in past.
      if (max !== null && alles(som(s) + som(vast.filter((x) => !s.some((y) => y.nodeId === x.nodeId))) + opslag) > max + 0.005) return;
      const x = score(s);
      if (x < laagst - 1e-9) { laagst = x; best = s; }
    };
    if (niveau === 0) data.forEach((a) => kijk([a]));
    else for (let i = 0; i < data.length; i++) for (let j = i; j < data.length; j++) {
      if (i === j && data[i].nodeId) continue; // een nieuwe plek kan twee keer, een bestaande server niet
      if (zonder) kijk([data[i], data[j]]);
      else for (const g of getuigen) kijk([data[i], data[j], g]);
    }
    return best;
  }

  // Bij opslag gaat voor wat de eigenaar bij uitval wil: kan dat niet met de opslag die er is, dan met een derde server.
  let teDichtbij = false;
  if (metOpslag && (zonder || wacht) && v.uitval > 0) {
    const was = { zonder, wacht };
    zonder = true; wacht = false; teDichtbij = !zoek(v.uitval, null);
    if (teDichtbij) zonder = false; else ({ zonder, wacht } = was);
  }
  let niveau = v.uitval, gevonden: Plek[] | null = null;
  for (; niveau >= 0; niveau--) if ((gevonden = zoek(niveau, v.max))) break;
  if (!gevonden) return null;
  const extra = vast.filter((x) => !gevonden!.some((y) => y.nodeId === x.nodeId));
  const kaal = ({ kind, provider, naam, region, stad, country, size, bedrag, nodeId, cpus, ram, schijf }: Plek): PlanServer => ({ kind, provider, naam, region, stad, country, size, bedrag, nodeId, cpus, ram, schijf });
  const straks: Plek[] = [...gevonden, ...extra], blijft = new Set(straks.map((s) => s.nodeId));
  const erbij = straks.filter((s) => !s.nodeId), weg = staat.filter((s) => !blijft.has(s.nodeId));
  const bedrag = r2(som(straks) + opslag), nu = r2(som(staat) + back.opslagNu);
  const gehaald = haalt(straks) >= v.uitval, onbekend = staat.some((s) => s.bedrag === null);
  const verkeerd = staat.filter((s) => !mag(s)), klein = staat.filter((s) => !groot(v, s, true));

  const waarom: string[] = [], letOp: string[] = [];
  const nivNu = Math.max(trede(staat, telefoon.klaar), opslagstem.klaar ? trede(staat, false, opslagstem.plekken) : 0), nivStraks = haalt(straks);
  const vervangt = zonder && nivStraks > 0 && !straks.some((s) => s.kind === "witness");
  if (vervangt && metOpslag) {
    if (!opslagstem.aan) letOp.push("Zet daarna je opslag aan bij Meebeslissen. Tot die tijd neemt je reserve het niet vanzelf over.");
    if (opslagTrede(straks, opslagstem.plekken.filter((p) => !straks.some((s) => staatBij(p, s)))) === 0) letOp.push("Je opslag staat bij dezelfde aanbieder als een van je servers. Valt die aanbieder helemaal uit, dan kan je cloud stil komen te liggen. Je raakt niets kwijt.");
  } else if (vervangt && (!telefoon.gekoppeld || erbij.length || weg.length)) letOp.push(telefoon.gekoppeld ? "Valt je hoofdserver uit terwijl je telefoon uit staat, dan ligt je cloud stil tot een van de twee terug is." : "Koppel daarna je telefoon bij Meebeslissen. Zonder telefoon neemt je reserve het niet vanzelf over.");
  if (wacht && metOpslag) letOp.push(opslagstem.aan ? "Je scheidsrechter blijft staan tot je opslag klaarstaat om mee te beslissen." : "Zet je opslag aan bij Meebeslissen. Tot die klaarstaat, blijft je scheidsrechter staan.");
  else if (wacht) letOp.push(telefoon.gekoppeld ? "Je scheidsrechter blijft staan tot je telefoon een dag lang bijna altijd bereikbaar was." : "Koppel je telefoon bij Meebeslissen. Tot die een dag lang bijna altijd bereikbaar was, blijft je scheidsrechter staan.");
  if (teDichtbij) letOp.push(opslagstem.plekken.length ? "Je opslag staat te dicht bij je servers om mee te beslissen zoals je het bij uitval wilt. Daarom rekent je cloud met een kleine derde server." : "Geen van je opslagplaatsen kan meebeslissen. Daarom rekent je cloud met een kleine derde server.");
  if (v.beslist && v.uitval >= 4) letOp.push(metOpslag ? "Met drie clouds beslist altijd een server mee. Daar is je opslag niet voor nodig." : "Met drie clouds beslist altijd een server mee. Daar is je telefoon niet voor nodig.");
  if (!erbij.length && !weg.length && !los.length && !weer.length) waarom.push("Alles staat al op de beste plek voor jouw keuzes.");
  else {
    if (nivStraks > nivNu) waarom.push(["", "Valt je hoofdcloud uit, dan neemt de reserve het over.", "Valt een hele stad uit, dan draait je cloud door.", "Valt het bedrijf van je hoofdcloud uit, dan staat je reserve bij een ander.", "Valt een heel bedrijf uit, dan draait je cloud door."][nivStraks]);
    if (nivStraks < nivNu && straks.length >= staat.length) waarom.push("Je servers staan daarna minder verspreid. Valt een heel bedrijf of een hele stad uit, dan merk je dat eerder.");
    else if (nivStraks < nivNu) waarom.push("Je krijgt minder servers. Dat is goedkoper, maar een storing merk je eerder.");
    if (vervangt && heeftGetuige) waarom.push(metOpslag ? "Je opslag neemt het over van je scheidsrechter." : "Je telefoon neemt het over van je scheidsrechter.");
    if (los.length) waarom.push(v.kopie >= 2 ? `Je gebruikt geen back-up meer bij ${[...new Set(los.map((s) => s.bedrijf))].join(" en ")}.` : v.kopie ? "Je houdt twee back-ups." : "Je houdt één back-up. Dat is goedkoper, maar raakt die kwijt, dan staat alles alleen nog op je server.");
    if (weer.length) waarom.push(`Je back-up bij ${[...new Set(weer.map((s) => s.bedrijf))].join(" en ")} doet weer mee.`);
    if (verkeerd.some((s) => !blijft.has(s.nodeId))) waarom.push("Er gaat een server weg bij een bedrijf dat niet bij je keuze past.");
    if (klein.some((s) => !blijft.has(s.nodeId))) waarom.push("Er komt een grotere server in de plaats van een die te klein is voor je keuze.");
    if (krimpt(erbij, weg)) waarom.push("Er komt een kleinere server in de plaats. Zwaar werk, zoals foto's verwerken, duurt daar langer.");
    if (erbij.some((s) => s.traag)) waarom.push("Je nieuwe server heeft een langzamere schijf. Openen en zoeken duurt daar iets langer.");
    if (!onbekend && bedrag < nu - 0.005) waarom.push(`Het scheelt ${euro(r2(nu - bedrag))} per maand.`);
    if (!onbekend && bedrag > nu + 0.005) waarom.push(`Het kost ${euro(r2(bedrag - nu))} per maand meer.`);
    if (staat.some((s) => blijft.has(s.nodeId))) waarom.push("Wat al goed staat, blijft staan.");
  }
  if (!gehaald) {
    const zonder = v.max === null ? null : zoek(v.uitval, null);
    letOp.push(zonder ? `Wat je bij uitval wilt, kost ongeveer ${euro(alles(som(zonder) + opslag))} per maand. Dat is meer dan je grens van ${euro(v.max!)}.`
      : "Wat je bij uitval wilt, lukt niet met de aanbieders die je nu hebt. Stel er een in bij Aanbieders.");
  }
  if (verkeerd.some((s) => s.vast)) letOp.push("Eén server past niet bij je keuze, maar je cloud heeft geen sleutel om hem weg te halen.");
  if (klein.some((s) => s.vast)) letOp.push("Eén server is kleiner dan je wilt, maar je cloud heeft geen sleutel om hem te vervangen.");
  if (onbekend) letOp.push("Van een server die er al staat is de prijs onbekend. Die telt niet mee.");

  const gekozenWeg = verkeerd.some((s) => s.oordeel === UITGESLOTEN && !blijft.has(s.nodeId));
  // Zelf doen mag niet als het minder wordt dan er staat zonder dat je daarom vroeg, of als niet zeker is wat het kost.
  const vanzelf = nivStraks < nivNu && nivStraks < v.uitval ? "Hiermee krijg je minder zekerheid dan nu. Dat doet je cloud niet zonder dat jij het zegt."
    : zonder && weg.some((s) => s.kind === "witness") ? (metOpslag ? "Je opslag komt in de plaats van een server. Dat doet je cloud niet zonder dat jij het zegt." : "Je telefoon komt in de plaats van een server. Dat doet je cloud niet zonder dat jij het zegt.")
    : los.length ? "Je krijgt minder back-ups. Dat doet je cloud niet zonder dat jij het zegt."
    : weer.length ? "Er doet weer een back-up mee die je eerder loskoppelde. Dat doet je cloud niet zonder dat jij het zegt."
    : gekozenWeg ? "Er gaat een server weg bij een aanbieder die jij uitsloot. Dat doet je cloud niet zonder dat jij het zegt."
    : onbekend && erbij.length ? "Niet van alle servers is de prijs bekend. Daarom beslis jij." : null;
  return { niveau: nivStraks, gehaald, servers: straks.map(kaal), erbij: erbij.map(kaal), weg: weg.map((s) => kaal(s)), bedrag, nu, alles: alles(bedrag), onbekend, waarom, letOp, los, weer,
    nodig: (nivNu < v.uitval && nivStraks > nivNu) || [...verkeerd, ...klein].some((s) => !blijft.has(s.nodeId)), vanzelf };
}

/** Herkent hetzelfde advies terug, ook als de prijs een paar cent verandert. */
export const kenmerk = (p: Pick<Plan, "erbij" | "weg"> & Partial<Pick<Plan, "los" | "weer">>) => [...p.erbij.map((s) => `+${s.kind}/${s.provider}/${s.region}`), ...p.weg.map((s) => `-${s.nodeId}`), ...(p.los ?? []).map((s) => `-opslag/${s.naam}`), ...(p.weer ?? []).map((s) => `+opslag/${s.naam}`)].sort().join(" ");
