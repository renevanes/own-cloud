/** Niet alles met de hand invullen: wat de cloud al kent overnemen, of een lijst uit Excel inlezen. */
import { vanToestel } from "../compliance/bezittingen.js";
import { leesCsv } from "../csv.js";
import { db } from "../db.js";
import { leesBedrag } from "../inkoop/herkennen.js";
import { dagUit } from "../papieren/herkennen.js";
import { plat } from "../plat.js";
import { fout, mensen } from "../team/mensen.js";
import { beheert as magToestellen, toestellenVan } from "../toestellen/index.js";
import { listUsers, OWNER_ID } from "../users.js";
import { maak, schoon, type Invoer, type Soort, type Stand } from "./basis.js";

export interface Voorstel { id: string; naam: string; soort: Soort; wie: number | null; bij: string; model: string; beveiligd?: "zoek" | "ja" | "nee" | "nvt"; updates?: "zoek" | "ja" | "nee" | "nvt"; notitie?: string; bezit: string; toestel?: string }
/** Toestellen waarmee iemand is ingelogd en waar de eigenaar over gaat, en wat iemand bij Compliance zelf op de lijst zette. Wat er al staat komt niet nog eens. */
export function voorstellen(ik: number): Voorstel[] {
  const al = new Set((db.prepare("SELECT bezit, toestel FROM apparaten").all() as { bezit: string | null; toestel: string | null }[]).flatMap((r) => [r.bezit, r.toestel]).filter(Boolean)), uit = new Map<string, Voorstel>();
  const bewaard = new Map((db.prepare("SELECT id, waarden, weg FROM compliance_register WHERE soort = 'bezittingen'").all() as { id: string; waarden: string; weg: number }[]).map((r) => [r.id, { weg: !!r.weg, w: JSON.parse(r.waarden) as Record<string, string | null> }]));
  const keus = (x?: string | null) => (["ja", "nee", "nvt"].includes(x ?? "") ? x as "ja" : "zoek");
  for (const u of listUsers().filter((x) => x.status === "active" && magToestellen(ik, x.id))) for (const t of toestellenVan(u.id).filter((x) => x.ingelogd && !al.has(x.id))) {
    const { id, naam } = vanToestel(u.id, t), b = bewaard.get(id); if (al.has(id) || uit.has(id) || b?.weg) continue;
    uit.set(id, { id, naam, soort: /iphone|android|pixel|samsung|galaxy/i.test(t.model) || t.soort === "app" ? "telefoon" : "computer", wie: u.id, bij: "", model: naam === t.model ? "" : t.model, beveiligd: keus(b?.w.beveiligd), updates: keus(b?.w.bij), notitie: b?.w.notitie ?? "", bezit: id, toestel: t.id });
  }
  // De lijst van Compliance is van de eigenaar en wie het logboek mag zien. Alleen de eigenaar neemt er iets uit over.
  if (ik === OWNER_ID) for (const [id, { weg, w }] of bewaard) if (!weg && !al.has(id) && !/^(server|toestel|van|apparaat)-/.test(id) && w.naam && w.soort !== "programma" && w.soort !== "papier") {
    const m = mensen().find((x) => plat(x.naam) === plat(w.wie ?? "")); uit.set(id, { id, naam: w.naam, soort: w.soort === "server" ? "server" : soortUit(w.naam), wie: m?.id ?? null, bij: "", model: "", beveiligd: keus(w.beveiligd), updates: keus(w.bij), notitie: w.notitie ?? "", bezit: id });
  }
  return [...uit.values()];
}
export function neemOver(ik: number, ids: string[]): number {
  const kan = new Map(voorstellen(ik).map((v) => [v.id, v])); let n = 0;
  db.transaction(() => { for (const id of new Set(ids)) { const v = kan.get(id); if (!v) continue; const { id: _id, wie, ...rest } = v; maak(ik, { ...rest, naam: schoon(v.naam, 100), ...(wie ? { user_id: wie } : {}), stand: wie ? "gebruik" : "voorraad" }, { stil: true }); n++; } })();
  return n;
}

// ───────── Een lijst uit Excel ─────────
const WOORD: [RegExp, Soort][] = [[/laptop|notebook|macbook|thinkpad|chromebook/, "laptop"], [/telefoon|phone|gsm|mobiel|smartphone/, "telefoon"], [/tablet|ipad/, "tablet"], [/scherm|monitor|beamer|display/, "scherm"], [/print|scanner|kopieer/, "printer"], [/router|switch|wifi|access ?point|firewall|netwerk|modem/, "netwerk"], [/server|nas\b/, "server"], [/computer|desktop|\bpc\b|werkstation|imac|kassa/, "computer"], [/sleutel|pasje|toegangspas|badge|\bkey\b/, "sleutel"], [/\bauto\b|\bbus\b|voertuig|fiets|vehicle/, "auto"], [/gereedschap|machine|boor|tool/, "gereedschap"]];
export const soortUit = (s: string): Soort => { const t = plat(s); return WOORD.find(([r]) => r.test(t))?.[1] ?? "anders"; };
const standUit = (s: string): Stand | undefined => { const t = plat(s); return !t ? undefined : /voorraad|magazijn|stock|spare|reserve/.test(t) ? "voorraad" : /repara|repair|defect|kapot/.test(t) ? "reparatie" : /\bweg\b|afgevoerd|verkocht|retired|disposed|gestolen|kwijt/.test(t) ? "weg" : "gebruik"; };
const KOP: [keyof Rijen, RegExp][] = [["serie", /serie|serial|\bsn\b|imei/], ["garantie", /garantie|warranty/], ["gekocht", /gekocht|aankoop(datum)?$|aanschaf(datum)?$|datum|purchase date|bought/], ["prijs", /prijs|bedrag|waarde|price|cost|kosten/], ["model", /model|type(nummer)?$/], ["merk", /merk|brand|fabrikant|manufacturer|make$/], ["soort", /soort|categorie|category|kind/], ["wie", /\bwie\b|gebruiker|medewerker|eigenaar|persoon|\buser\b|assigned|owner|employee/], ["plek", /plek|locatie|location|ruimte|kamer|afdeling|room|vestiging/], ["winkel", /leverancier|winkel|supplier|vendor/], ["stand", /status|stand|state/], ["nummer", /nummer|code|\btag\b|asset|label|\bid\b/], ["notitie", /notitie|opmerking|notes?$|comment/], ["naam", /naam|apparaat|omschrijving|name|device|description|item/]];
interface Rijen { naam: string; soort: string; merk: string; model: string; serie: string; wie: string; plek: string; gekocht: string; garantie: string; prijs: string; winkel: string; stand: string; nummer: string; notitie: string }
const MAX_RIJEN = 2000;
export interface Gelezen { goed: (Invoer & { naam: string })[]; dubbel: number; mis: { rij: number; tekst: string }[]; velden: string[] }
/** De eerste regel zegt wat waar staat. Wat we niet begrijpen slaan we niet stil over: dat staat bij `mis`. */
export function leesLijst(tekst: string): Gelezen {
  const eerste = tekst.replace(/^\ufeff/, "").split(/\r?\n/, 1)[0] ?? "", scheiding = [";", "\t", ","].map((c) => [c, eerste.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0], rijen = leesCsv(tekst, scheiding); if (rijen.length < 2) throw fout(400, "In dit bestand staan geen rijen. De eerste regel hoort te zeggen wat er in elke kolom staat."); if (rijen.length > MAX_RIJEN + 1) throw fout(400, `Lees hooguit ${MAX_RIJEN} apparaten tegelijk in`);
  const op = new Map<keyof Rijen, number>(); rijen[0].forEach((k, i) => { const t = plat(k).trim(), v = KOP.find(([w, r]) => !op.has(w) && r.test(t))?.[0]; if (v) op.set(v, i); });
  if (!op.has("naam") && !op.has("model") && !op.has("merk") && !op.has("soort")) throw fout(400, "We vinden geen kolom met de naam van het apparaat. Zet boven die kolom het woord Naam.");
  const uit: Gelezen = { goed: [], dubbel: 0, mis: [], velden: [...op.keys()] }, wie = new Map(listUsers().filter((u) => u.status === "active").flatMap((u) => [[plat(u.name), u.id], [plat(u.address), u.id]] as [string, number][])), al = new Set((db.prepare("SELECT serie FROM apparaten WHERE serie <> ''").pluck().all() as string[]).map(plat));
  rijen.slice(1).forEach((r, i) => {
    const c = (k: keyof Rijen) => { const n = op.get(k); return n === undefined ? "" : (r[n] ?? "").trim().replace(/^'(?=[=+\-@])/, ""); }, model = [c("merk"), c("model")].filter(Boolean).join(" "), naam = c("naam") || model || c("soort"); if (!r.some((x) => x.trim())) return;
    if (!naam) return void uit.mis.push({ rij: i + 2, tekst: "Hier staat geen naam" }); if (c("serie") && al.has(plat(c("serie")))) return void uit.dubbel++; if (c("serie")) al.add(plat(c("serie")));
    const dag = (k: "gekocht" | "garantie") => { if (!c(k)) return null; const d = dagUit(c(k)); if (!d) uit.mis.push({ rij: i + 2, tekst: k === "gekocht" ? "De datum van aankoop begrijpen we niet" : "De datum van de garantie begrijpen we niet" }); return d; };
    const p = c("prijs").replace(/[€\s]|eur/gi, ""), prijs = p ? leesBedrag(/[.,]\d{2}$/.test(p) ? p : `${p.replace(/[.,-]+$/, "")},00`) : null; if (p && prijs === null) uit.mis.push({ rij: i + 2, tekst: "De prijs begrijpen we niet" });
    const id = wie.get(plat(c("wie"))), stand = standUit(c("stand")) ?? (c("wie") || c("plek") ? "gebruik" : "voorraad"), bekend = plat(c("soort"));
    uit.goed.push({ naam: schoon(naam, 100), soort: bekend ? soortUit(bekend) === "anders" ? soortUit(`${naam} ${model}`) : soortUit(bekend) : soortUit(`${naam} ${model}`), model: schoon(model, 100), serie: c("serie"), nummer: c("nummer"), plek: c("plek"), winkel: c("winkel"), notitie: c("notitie"), gekocht: dag("gekocht"), garantie: dag("garantie"), prijs: prijs !== null && prijs >= 0 ? prijs : null, stand, ...(stand === "weg" || stand === "voorraad" ? {} : id ? { user_id: id } : { bij: c("wie") }) });
  });
  return uit;
}
export const leesIn = (ik: number, tekst: string) => { const g = leesLijst(tekst); db.transaction(() => { for (const v of g.goed) maak(ik, v, { stil: true }); })(); return g; };
