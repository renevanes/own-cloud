/**
 * Het dossier voor een auditor: alles wat het scherm Compliance weet, als gewone bestanden in één zip. Een overzicht om te lezen, en lijsten voor een
 * spreadsheet. Er zit nooit mail in, geen bestand en geen naam van een bestand. Namen van mensen alleen als de eigenaar daarom vraagt (`mensen`), op die
 * van wie iets nakeek na.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUITEN } from "../cluster/buitentest.js";
import { clusterService } from "../cluster/routes.js";
import { config } from "../config.js";
import { lees as huisstijl } from "../huisstijl/stand.js";
import { esc } from "../ondertekening/opmaak.js";
import { HEET, lees, MAX_REGELS } from "../rollen/logboek.js";
import { overzicht } from "../rollen/toegang.js";
import { VERSION } from "../version.js";
import { csv } from "../werk/basis.js";
import { leesUitslag } from "../zekerheid/backuptests.js";
import { plekNaam } from "../zekerheid/opslagplek.js";
import { leden, samenAan, samenKeuze } from "./akkoord.js";
import { maanden } from "./bewijs.js";
import { inhoudVan, vastgezet } from "./vastzetten.js";
import { gedaan, WIE } from "./gedaan.js";
import { lekken } from "./lekken.js";
import { LESSEN } from "./lessen.js";
import { rondes } from "./nalopen.js";
import { NORMEN } from "./normen.js";
import { GROEPEN, type Lijst, verwijst } from "./onderwerpen.js";
import { REGISTERS, type Rij, type Veld, zwaarte } from "./registers.js";
import { beslist } from "./signalen.js";
import { type Alles, maatregelen, normen, type Stand, verloop, type Verklaring, verklaringen } from "./stand.js";

export const HEET_STAND: Record<Stand, string> = { goed: "Geregeld", let: "Let op", jij: "Nog invullen", aanvaard: "Aanvaard", nvt: "Niet van toepassing" };
const KEUZE: Record<string, string> = { gedaan: "Zo doen we het", aanvaard: "Bewust zo gelaten", nvt: "Niet van toepassing" };
const ZWAARTE: Record<string, string> = { laag: "Laag", middel: "Middel", hoog: "Hoog" };
const FEIT: Record<string, string> = { goed: "In orde", let: "Let op", jij: "Zelf nakijken", info: "Goed om te weten" };
type Tabel = (string | number)[][];
export interface Stuk { naam: string; inhoud: string | Buffer }
export type Zeg = (s: string) => string;

const dag = (t: number) => new Date(t).toISOString().slice(0, 10), moment = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");

/** De lijst van onderdelen van anderen (scripts/softwarelijst.mjs); alleen in een echte uitgave aanwezig. */
export function softwarelijst(): Buffer | null {
  const f = path.join(process.env.APP_DIST_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../app-dist"), "softwarelijst.cdx.json");
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}

const waarde = (v: Veld, r: Rij, t: Zeg): string | number => {
  const w = r.waarden[v.id];
  if (w === null || w === undefined) return "";
  return v.soort === "keuze" ? t(v.keuzes!.find(([k]) => k === w)?.[1] ?? "") : v.soort === "moment" ? moment(w as number) : w;
};
/** Velden waar de naam van iemand in je cloud in staat. */
const VAN_WIE: Partial<Record<Lijst, string[]>> = { voorvallen: ["melder", "bij"], bezittingen: ["naam", "wie"], doelen: ["wie"], verbeteringen: ["wie"], risicos: ["wie"] };
function register(soort: Lijst, rijen: Rij[], t: Zeg, namen: boolean): Tabel {
  const velden = REGISTERS[soort].velden.filter((v) => namen || !VAN_WIE[soort]?.includes(v.id)), r = soort === "risicos";
  return [[...velden.map((v) => (v.soort === "moment" ? `${t(v.naam)} (UTC)` : t(v.naam))), ...(r ? [t("Hoe groot is het risico?")] : []), t("Nagekeken op"), t("Nagekeken door"), t("Goed om te weten")],
    ...rijen.map((x) => [...velden.map((v) => waarde(v, x, t)), ...(r ? [t(ZWAARTE[zwaarte(x.waarden)])] : []), x.nagekeken ? dag(x.nagekeken) : t("Nog niet"), namen || !x.nieuw ? x.door ?? "" : "", (namen || soort !== "bezittingen" ? x.weetjes : []).map((w) => t(w.tekst) + (w.bron ? ` (${w.bron})` : "")).join(" ")])];
}

/** Vragen van mensen: wie het was staat er alleen in als er om namen gevraagd is. */
const NAAMLOOS = ["naam", "adres", "bericht", "gevonden", "uitkomst"];
function verzoeken(rijen: Rij[], t: Zeg, namen: boolean): Tabel {
  const velden = REGISTERS.verzoeken.velden.filter((v) => namen || !NAAMLOOS.includes(v.id));
  return [velden.map((v) => t(v.naam)), ...rijen.map((r) => velden.map((v) => waarde(v, r, t)))];
}
/** Met erachter hoe het er volgens je cloud nu voor staat. */
function doelen(rijen: Rij[], t: Zeg, namen: boolean): Tabel {
  const [kop, ...rest] = register("doelen", rijen, t, namen);
  return [[...kop, t("Volgens je cloud")], ...rest.map((r, i) => [...r, rijen[i].gemeten?.tekst ?? ""])];
}
/** Wie akkoord ging met de afspraken en de lessen deed; zonder namen alleen hoeveel mensen. */
function samen(t: Zeg, namen: boolean, nu: number): Tabel {
  if (!samenAan()) return [[t("Veilig werken staat nog niet aan.")]];
  const l = leden(nu), { lessen } = samenKeuze(), alle = (x: (typeof l)[number]) => x.lessen.length === LESSEN.length;
  return namen ? [["Naam", "Akkoord met de afspraken op", "Lessen gedaan"].map(t), ...l.map((x) => [x.naam, x.afspraken ? dag(x.afspraken) : t("Nog niet"), lessen ? `${x.lessen.length} / ${LESSEN.length}` : ""])]
    : [["Hoeveel mensen", "Akkoord met de afspraken", "Alle lessen gedaan"].map(t), [l.length, l.filter((x) => x.afspraken).length, lessen ? l.filter(alle).length : ""]];
}
/** Elke keer dat iemand naliep wie erbij kan. Zonder namen alleen de aantallen. */
const nagelopen = (t: Zeg, namen: boolean): Tabel => (namen ? [["Wanneer (UTC)", "Door wie", "Wat", "Bijzonderheid", "Klopt het nog?", "Klopt het controlegetal?"].map(t), ...rondes().flatMap((r) => [...r.weg.map((x) => [x, "Nee"] as const), ...r.goed.map((x) => [x, "Ja"] as const)].map(([x, ja]) => [moment(r.at), r.naam, x.naam, x.detail, t(ja), t(r.klopt ? "Ja" : "Nee")]))]
  : [["Wanneer (UTC)", "Klopte nog", "Moest weg", "Klopt het controlegetal?"].map(t), ...rondes().map((r) => [moment(r.at), r.goed.length, r.weg.length, t(r.klopt ? "Ja" : "Nee")])]);
/** Wat je cloud elke maand zag. Het controlegetal telt de maand ervoor mee, dus een regel die later is aangepast valt op. */
const bewijs = (naamVan: Map<string, string>, t: Zeg): Tabel => [["Maand", "Onderwerp", "Stand", "Wat je cloud zag", "Versie", "Klopt het controlegetal?", "Controlegetal"].map(t),
  ...maanden().flatMap((m) => m.inhoud.onderwerpen.map((o) => [m.maand, naamVan.get(o.id) ?? o.id, t(HEET_STAND[o.stand]), o.feiten.map((f) => `${t(FEIT[f.stand])}: ${t(f.tekst)}`).join(" "), m.inhoud.versie, t(m.klopt ? "Ja" : "Nee"), m.som]))];

/** Nieuws over lekken in wat hier gebruikt wordt, en wat ermee is gedaan. */
const lekkenlijst = (t: Zeg, namen: boolean): Tabel => [["Wanneer (UTC)", "Bericht", "Gaat over", "Wat er is gedaan", "Door wie", "Op", "Bron"].map(t), ...lekken(1000).map((l) => [dag(l.at), l.titel, l.raakt.join(", "), t(l.besluit === "gedaan" ? "Bijgewerkt" : l.besluit === "niet" ? "Raakt ons niet" : "Nog niet nagekeken"), namen ? l.naam : "", l.besloten ? dag(l.besloten) : "", l.link])];
/** Wat er opviel in het logboek en wat iemand daarvan zei. Om wie het ging staat er niet bij. */
const opgevallen = (t: Zeg, namen: boolean): Tabel => [["Van welke dag", "Wat viel op", "Uitkomst", "Door wie", "Op"].map(t), ...beslist().map((s) => [s.id.split(":").at(-1) ?? "", t("Veel mislukte pogingen om in te loggen"), t(s.besluit === "klopt" ? "Nagekeken, het klopte" : "Opgeschreven als voorval"), namen ? s.naam : "", dag(s.at)])];
/** Bij welk voorval er logboeken zijn bewaard. De logboeken zelf staan er niet in, want daar staan namen in. */
const bewaard = (a: Alles, t: Zeg, namen: boolean): Tabel => [["Voorval", "Bewaard op (UTC)", "Vanaf (UTC)", "Regels", "Door wie", "Klopt het controlegetal?", "Controlegetal"].map(t), ...vastgezet().map((v) => [String(a.lijsten.voorvallen.find((r) => r.id === v.voorval)?.waarden.naam ?? ""), moment(v.at), moment(v.van), v.aantal, namen ? v.naam || t("Je cloud") : "", t(inhoudVan(v.id)?.klopt ? "Ja" : "Nee"), v.som])];

function backuptests(t: Zeg): Tabel | null {
  const svc = clusterService(); if (!svc?.db) return null;
  const rijen = svc.db.prepare(`SELECT id, ts, kind, level, data FROM cluster_events WHERE kind IN ('drill', '${BUITEN}') ORDER BY ts DESC, id DESC LIMIT 1000`).all() as Parameters<typeof leesUitslag>[0][], plek = plekNaam(svc);
  const HOE = { goed: "Gelukt", leeg: "Er stond nog niets in", mis: "Mislukt" };
  return [["Wanneer (UTC)", "Uitslag", "Opslag", "Bestanden nagekeken", "Ontbreekt", "Beschadigd"].map(t),
    ...rijen.map((r) => leesUitslag(r, plek)).flatMap((u) => (u.plekken.length ? u.plekken : [null]).map((p) => [moment(u.at), t(HOE[p ? (p.ok ? (p.leeg ? "leeg" : "goed") : "mis") : u.uit]), p?.naam ?? "", p?.goed ?? "", p?.mist ?? "", p?.stuk ?? ""]))];
}

function mensen(t: Zeg, nu: number): [string, Tabel][] {
  const o = overzicht(nu), ja = (b: unknown) => (b ? t("Ja") : ""), ROL: Record<string, string> = { lid: "Lid", betaler: "Betaler", controleur: "Controleur", administratie: "Administratie" };
  const { regels } = lees({ aantal: MAX_REGELS });
  return [
    ["Mensen", [["Naam", "Adres", "Rol", "Eigenaar", "Staat aan"].map(t), ...o.mensen.map((m) => [m.naam, m.adres ?? "", t(ROL[m.rol] ?? m.rol), ja(m.eigenaar), ja(m.status === "active")]), ...o.gasten.map((g) => [g.naam, g.email ?? "", t("Gast"), "", ja(!g.verlopen)])]],
    ["Logboek", [["Wanneer (UTC)", "Wie", "Wat", "Over wie", "Bijzonderheid", "Aantal"].map(t), ...regels.map((r) => [moment(r.at), r.wie, t(HEET[r.soort] ?? r.soort), r.over ?? "", r.detail, r.aantal])]],
  ];
}

/** De verklaring in gewone woorden, zoals hij in de lijst en in het overzicht staat. */
const eigen = (v: Verklaring | null, t: Zeg) => (v ? [t(KEUZE[v.stand]), v.tekst, v.naam, dag(v.at), v.oud ? `${dag(v.tot)} (${t("verlopen")})` : dag(v.tot)] : ["", "", "", "", ""]);

/** `t` vertaalt wat van ons is; wat iemand zelf schreef blijft zoals het is. `a` is al vertaald (index.ts). */
export function dossier(a: Alles, o: { t: Zeg; taal: string; mensen: boolean }, nu = Date.now()): Stuk[] {
  const { t } = o, gekozen = normen(), van = NORMEN.filter((n) => gekozen.includes(n.id)), m = maatregelen(a.onderwerpen, nu), software = softwarelijst(), tests = backuptests(t);
  const naamVan = new Map(a.onderwerpen.map((x) => [x.id, x.naam]));
  const tabellen: [string, Tabel][] = [
    ["Onderwerpen", [["Onderwerp", "Stand", "Wat je cloud ziet", "Wat er altijd geldt", "Eigen keuze", "Toelichting", "Vastgelegd door", "Vastgelegd op", "Opnieuw nakijken"].map(t).concat(van.map((n) => t(n.naam))),
      ...a.onderwerpen.map((x) => [x.naam, t(HEET_STAND[x.stand]), x.feiten.map((f) => `${t(FEIT[f.stand])}: ${f.tekst}`).join(" "), (x.vast ?? []).join(" "), ...eigen(x.verklaring, t), ...van.map((n) => verwijst(x, n.id).map(t).join(", "))])]],
    ["ISO 27001, maatregelen", [["Nummer", "Maatregel", "Van toepassing", "Stand", "Waarom", "Vastgelegd door", "Vastgelegd op", "Staat bij"].map(t),
      ...m.map((x) => [x.nr, t(x.naam), t(x.stand === "nvt" ? "Nee" : "Ja"), t(HEET_STAND[x.stand]), x.verklaring?.tekst ?? "", x.verklaring?.naam ?? "", x.verklaring ? dag(x.verklaring.at) : "", x.onderwerpen.map((id) => naamVan.get(id)).join(", ")])]],
    ...(["verwerkingen", "risicos", "voorvallen", "leveranciers", "bezittingen", "verbeteringen"] as const).map((l): [string, Tabel] => [REGISTERS[l].naam, register(l, a.lijsten[l], t, o.mensen)]),
    ["Doelen", doelen(a.lijsten.doelen, t, o.mensen)], ["Veilig werken", samen(t, o.mensen, nu)], ["Nagelopen wie erbij kan", nagelopen(t, o.mensen)],
    ["Bewijs bij voorvallen", bewaard(a, t, o.mensen)], ["Opgevallen in het logboek", opgevallen(t, o.mensen)], ["Nieuws over lekken", lekkenlijst(t, o.mensen)],
    ["Vragen van mensen", verzoeken(a.lijsten.verzoeken, t, o.mensen)],
    ["Verloop", [["Wanneer (UTC)", "Onderwerp", "Stand"].map(t), ...verloop().map((v) => [dag(v.at), naamVan.get(v.onderwerp) ?? v.onderwerp, t(HEET_STAND[v.stand])])]],
    ["Bewijs per maand", bewijs(naamVan, t)], ["Wat er vanzelf gebeurde", [["Wanneer (UTC)", "Wie", "Wat", "Bijzonderheid"].map(t), ...gedaan(5000).map((g) => [moment(g.at), g.wie === "jij" ? g.naam : t(WIE[g.wie]), t(g.wat), o.mensen ? t(g.detail) : ""])]],
    ...(tests ? [["Back-uptests", tests] as [string, Tabel]] : []), ...(o.mensen ? mensen(t, nu) : []),
  ];
  const stukken: Stuk[] = tabellen.map(([naam, tabel], i) => ({ naam: `${String(i + 1).padStart(2, "0")} ${t(naam)}.csv`, inhoud: csv(tabel) }));
  for (const [id, v] of verklaringen(nu)) if (id.startsWith("doc:")) { const r = a.lijsten.verwerkingen.find((x) => `doc:dpia:${x.id}` === id); if (id === "doc:privacyverklaring" || id === "doc:afspraken" || r) stukken.push({ naam: `${String(stukken.length + 1).padStart(2, "0")} ${t(r ? "Onderzoek naar de risico's" : id === "doc:afspraken" ? "Afspraken voor iedereen" : "Privacyverklaring")}${r ? `, ${String(r.waarden.naam).replace(/[\\/:*?"<>|\p{C}]/gu, " ").slice(0, 60)}` : ""}.txt`, inhoud: `${v.tekst}\n\n${t("Vastgelegd door")} ${v.naam}, ${dag(v.at)}. ${t("Opnieuw nakijken")}: ${dag(v.tot)}.\n` }); }
  if (software) stukken.push({ naam: `${String(stukken.length + 1).padStart(2, "0")} ${t("Onderdelen van anderen")}.cdx.json`, inhoud: software });
  stukken.unshift({ naam: `00 ${t("Overzicht")}.html`, inhoud: overzichtHtml(a, stukken.map((s) => s.naam), van, o, nu) });
  // Hiermee is later na te gaan dat er niets aan de bestanden is veranderd (sha256sum -c).
  return [...stukken, { naam: "SHA256SUMS.txt", inhoud: stukken.map((s) => `${crypto.createHash("sha256").update(s.inhoud).digest("hex")}  ${s.naam}\n`).join("") }];
}

const STIJL = `body{font:16px/1.5 system-ui,sans-serif;color:#1c2421;max-width:52rem;margin:2rem auto;padding:0 1rem}h1{font-size:1.7rem;margin:0}h2{margin:2.2rem 0 .4rem;font-size:1.25rem;border-bottom:1px solid #ccd5d1}h3{margin:1.4rem 0 .2rem;font-size:1.05rem}
p{margin:.3rem 0}ul{margin:.3rem 0;padding-left:1.2rem}.stand{font-weight:600;font-size:.85rem;border:1px solid;border-radius:6px;padding:.05rem .45rem;margin-left:.4rem;white-space:nowrap}.goed{color:#17653f}.let{color:#9a3412}.jij{color:#7a4d00}.aanvaard,.nvt{color:#4b5a55}
.eigen{border-left:3px solid #ccd5d1;padding-left:.8rem;margin:.5rem 0;white-space:pre-line}.klein{color:#4b5a55;font-size:.9rem}table{border-collapse:collapse;width:100%}td,th{text-align:left;vertical-align:top;padding:.35rem .6rem .35rem 0;border-bottom:1px solid #e3e9e6}@media print{h3{break-after:avoid}}`;

function overzichtHtml(a: Alles, bestanden: string[], van: typeof NORMEN, { t, taal }: { t: Zeg; taal: string }, nu: number) {
  const tel = (s: Stand) => a.onderwerpen.filter((x) => x.stand === s).length, naam = huisstijl().naam ?? config.hostname;
  const p = (s: string, klas = "") => `<p${klas ? ` class="${klas}"` : ""}>${esc(s)}</p>`, ul = (l: string[]) => (l.length ? `<ul>${l.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : "");
  const onderwerp = (x: Alles["onderwerpen"][number]) => {
    const v = x.verklaring, bij = van.map((n) => [n.naam, verwijst(x, n.id)] as const).filter(([, l]) => l.length);
    return `<h3>${esc(x.naam)} <span class="stand ${x.stand}">${esc(t(HEET_STAND[x.stand]))}</span></h3>${p(x.wat)}${ul([...x.feiten.map((f) => `${t(FEIT[f.stand])}: ${f.tekst}`), ...x.vast ?? []])}${
      v ? `<div class="eigen">${esc(v.tekst)}</div>${p(`${t(KEUZE[v.stand])}. ${t("Vastgelegd door")} ${v.naam}, ${dag(v.at)}. ${t("Opnieuw nakijken")}: ${dag(v.tot)}.`, "klein")}` : x.vraag ? p(t("Hier is nog niets over vastgelegd."), "klein") : ""}${
      bij.length ? p(bij.map(([n, l]) => `${t(n)}: ${l.map(t).join(", ")}`).join(" · "), "klein") : ""}`;
  };
  return `<!doctype html><html lang="${taal}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t("Dossier voor een controle"))}</title><style>${STIJL}</style></head><body>
<h1>${esc(naam)}</h1>${p(`${t("Dossier voor een controle")}, ${moment(nu)} UTC. Eigen Cloud ${VERSION()}.`, "klein")}
${p(t("Dit is een voorbereiding op een controle. Het is geen certificaat en geen oordeel van een auditor. Een certificaat krijgt een organisatie, nooit een app."))}
<table><tr>${(["goed", "let", "jij", "aanvaard", "nvt"] as const).map((s) => `<th>${esc(t(HEET_STAND[s]))}</th>`).join("")}</tr><tr>${(["goed", "let", "jij", "aanvaard", "nvt"] as const).map((s) => `<td>${tel(s)}</td>`).join("")}</tr></table>
<h2>${esc(t("Normen en wetten"))}</h2><table>${van.map((n) => `<tr><td><b>${esc(t(n.naam))}</b></td><td>${esc(t(n.versie))}</td></tr>`).join("")}</table>
${GROEPEN.map(([g, heet]) => `<h2>${esc(t(heet))}</h2>${a.onderwerpen.filter((x) => x.groep === g).map(onderwerp).join("")}`).join("\n")}
<h2>${esc(t("Wat er in dit dossier zit"))}</h2>${ul(bestanden)}${p(t("In SHA256SUMS.txt staat van elk bestand een controlegetal. Daarmee is te zien of er later iets is veranderd."), "klein")}
</body></html>`;
}
/** Voor de naam van de download. */
export const datum = (nu = Date.now()) => dag(nu);
