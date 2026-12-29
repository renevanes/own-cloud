/**
 * Wat een profiel betekent, in gewone woorden: hoeveel servers, plekken, clouds en back-ups, hoe vaak getest, en wat er gebeurt als er
 * iets uitvalt. Zuivere functies; profiel.ts geeft de servers en de regels mee. Verandert een regel met de keuze, dan staat erbij hoe het nu is.
 */
import { TREDEN, trede, type PlanServer, type Trede, type Voorkeur } from "./afweging.js";
import type { Stemplek } from "./opslagstem/plaats.js";
import { eisenVan, namen } from "./toets/eisen.js";

export interface Regels { snapshotEveryHours: number; /** Elke hoeveel dagen een volledige proef (backupdoelen.ts). */ proefDagen: number; retentionDays: number; /** Trede van oude bestanden. */ opslag: number; /** Per opslagplaats het bedrijf. */ kopieen: string[]; /** Beslist er een telefoon mee in plaats van een derde server? */ telefoon?: boolean; /** Beslist je eigen opslag mee in plaats van een derde server? Dan waar die staat. */ opslagstem?: Stemplek[]; /** Staat er een verse kopie op je telefoon (telefoonkopie.ts)? */ opTelefoon?: boolean; /** Haalt een NAS ook zelf een kopie op (thuiskopie.ts)? */ thuis?: boolean }
export interface Gevolg { naam: string; waarde: string; /** Hoe het nu is, als dat anders is. */ nu?: string }

const uniek = (l: string[]) => [...new Set(l.filter(Boolean))];
const optie = (id: Trede, n: number) => TREDEN.find((t) => t.id === id)!.opties[n];

const aantal = {
  servers: (n: number) => (n === 1 ? "1 server" : `${n} servers`),
  steden: (n: number) => (n === 1 ? "1 stad" : `${n} steden`),
  kopieen: (n: number) => (n === 1 ? "1 back-up" : `${n} back-ups`),
  bedrijven: (n: number) => (n === 1 ? "1 cloud" : `${n} clouds`),
};
const steden = (s: PlanServer[]) => uniek(s.map((x) => x.stad));
const bedrijven = (s: PlanServer[]) => uniek(s.map((x) => x.naam));

/** De aantallen in één regel, voor in de lijst met profielen. */
export const inHetKort = (s: PlanServer[], kopieen?: number, telefoon = false, opslag = false) => [aantal.servers(s.length), ...((telefoon || opslag) && s.length === 2 ? [opslag ? "je opslag beslist mee" : "je telefoon beslist mee"] : []), aantal.steden(Math.max(1, steden(s).length)), aantal.bedrijven(bedrijven(s).length), ...(kopieen ? [aantal.kopieen(kopieen)] : [])];

const UITVAL = ["Even offline, dan terug uit je back-up", "De reserve neemt het over", "Werkt door, ook als een stad uitvalt", "Werkt door, ook als de cloud onder je hoofdserver uitvalt", "Werkt door, ook als een hele cloud uitvalt"];
const UITVAL_TELEFOON = [UITVAL[0], "De reserve neemt het over, als je telefoon aan staat", "Werkt door als een stad uitvalt, als je telefoon aan staat", "Werkt door als de cloud onder je hoofdserver uitvalt, als je telefoon aan staat"];
const HELEMAAL: Record<number, string> = { 14: "Elke dag een deel, en elke twee weken helemaal", 30: "Elke dag een deel, en elke maand helemaal", 60: "Elke dag een deel, en elke twee maanden helemaal", 90: "Elke dag een deel, en elk kwartaal helemaal", 180: "Elke dag een deel, en elk half jaar helemaal" };

function maten(s: PlanServer[]) {
  const data = s.filter((x) => x.kind === "data"), laagste = (k: "cpus" | "ram" | "schijf") => (data.length && data.every((x) => x[k] !== undefined) ? Math.min(...data.map((x) => x[k]!)) : null);
  return { cpus: laagste("cpus"), ram: laagste("ram"), schijf: laagste("schijf") };
}

function regel(s: PlanServer[], r: Regels): [string, string][] {
  const data = s.filter((x) => x.kind === "data").length, m = maten(s), plek = steden(s), bij = bedrijven(s), kopie = uniek(r.kopieen), zonder = data === 2 && s.length === 2, telefoon = !!r.telefoon && zonder, opslag = zonder ? r.opslagstem : undefined;
  return [
    ["Servers", telefoon ? `${aantal.servers(data)}, en je telefoon beslist mee` : opslag ? `${aantal.servers(data)}, en je opslag beslist mee` : data === s.length ? aantal.servers(data) : `${data} met al je gegevens, en een scheidsrechter`],
    ["Plekken", plek.length === 1 ? `1 stad: ${plek[0]}` : plek.length ? `${plek.length} steden: ${plek.join(", ")}` : "Eigen server"],
    ["Clouds", bij.length === 1 ? bij[0] : `${bij.length}: ${bij.join(", ")}`],
    ["Als er iets uitvalt", (telefoon ? UITVAL_TELEFOON : UITVAL)[trede(s.map((x) => ({ ...x, oordeel: "", vast: false })), telefoon, opslag)]],
    ["Snelheid", m.cpus === null || m.ram === null ? "Nog niet bekend" : m.cpus === 1 ? `1 processor en ${Math.round(m.ram)} GB geheugen` : `${m.cpus} processors en ${Math.round(m.ram)} GB geheugen`],
    ["Schijf per server", m.schijf === null ? "Nog niet bekend" : `${m.schijf} GB`],
    ["Back-ups", (r.kopieen.length ? (r.kopieen.length === 1 ? `1 kopie buiten je servers, bij ${kopie[0]}` : `${r.kopieen.length} kopieën buiten je servers, bij ${kopie.join(", ")}`) : "Geen")],
    ["Eigen kopie", r.thuis && r.opTelefoon ? "Thuis en op je telefoon" : r.thuis ? "Thuis, op je NAS" : r.opTelefoon ? "Op je telefoon" : "Nog geen"],
    ["Volledige back-up", r.snapshotEveryHours === 24 ? "Elke dag, en wijzigingen steeds tussendoor" : `Elke ${r.snapshotEveryHours} uur, en wijzigingen steeds tussendoor`],
    ["Back-up getest", HELEMAAL[r.proefDagen]],
    ["Terug in de tijd", `Tot ${r.retentionDays} dagen`],
    ["Oude bestanden", optie("opslag", r.opslag)],
  ];
}

export function gevolgen(v: Voorkeur, servers: PlanServer[], regels: Regels, nu: { servers: PlanServer[]; regels: Regels }): Gevolg[] {
  const oud = new Map(regel(nu.servers, nu.regels)), eisen = Object.entries(eisenVan(v)), hard = eisen.filter(([, n]) => n >= 3).map(([id]) => id), licht = eisen.filter(([, n]) => n === 1 || n === 2).map(([id]) => id);
  return [...regel(servers, regels).map(([naam, waarde]) => (oud.get(naam) === waarde ? { naam, waarde } : { naam, waarde, nu: oud.get(naam) })),
    { naam: "Wie de baas mag zijn", waarde: optie("eigendom", v.eigendom) }, { naam: "Verhuizen", waarde: optie("rust", v.rust) },
    { naam: "Harde eisen", waarde: hard.length ? `Aanbieders moeten in orde zijn op: ${namen(hard)}` : "Geen" }, { naam: "Telt ook mee", waarde: licht.length ? `Bij het kiezen van een aanbieder: ${namen(licht)}` : "Alleen de prijs" }];
}
