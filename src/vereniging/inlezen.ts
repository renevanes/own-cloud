/**
 * De ledenlijst uit een ander programma (csv): een rij per lid met een kop erboven. We herkennen de kolommen aan hun naam. Wie er al is, vindt hij terug op lidnummer, of anders op
 * naam en geboortedatum, en krijgt alleen wat in de lijst is ingevuld. Wie niet in de lijst staat, blijft zoals hij is.
 */
import { leesCsv } from "../csv.js";
import { adem } from "../druk.js";
import { db } from "../db.js";
import { plat } from "../plat.js";
import { dagHier } from "../dag.js";
import { fout, noteer, type Vereniging } from "./basis.js";
import { heet, leesLid, maakLid, soorten, wijzigLid, zetSoort, type Lid, type LidIn, type LidRij } from "./leden.js";

type Vak = "nummer" | "naam" | "voor" | "tussen" | "achter" | "geboren" | "mail" | "telefoon" | "mobiel" | "ouder" | "oudermail" | "oudertelefoon" | "straat" | "huisnummer" | "erbij" | "postcode" | "plaats" | "land" | "soort" | "teams" | "sinds" | "tot" | "iban" | "tenaam" | "mandaat" | "mandaat_op" | "wijze" | "notitie";
/** Op volgorde: de eerste die past telt. Koppen zijn dan al kleine letters zonder spaties, accenten en streepjes. */
const KOLOM: [Vak, RegExp][] = [
  ["nummer", /^(?:lid(?:maatschaps?)?(?:nummer|nr)|relatie(?:code|nummer|nr)|bondsnummer|member(?:id|number|no)|nummer|nr|id)$/], ["oudermail", /^(?:(?:e?mail(?:adres)?)?(?:ouders?|verzorgers?|parent)\d?(?:e?mail(?:adres)?)?1?)$|(?:ouder|verzorger|parent).*mail|mail.*(?:ouder|verzorger|parent)/],
  ["oudertelefoon", /(?:ouder|verzorger|parent).*(?:tel|mobiel|phone|gsm)|(?:tel|mobiel|phone|gsm).*(?:ouder|verzorger|parent)/], ["ouder", /ouder|verzorger|parent|guardian/], ["mandaat_op", /(?:mandaat|machtiging|mandate).*(?:dat|getekend|sign)|dat.*(?:mandaat|machtiging|mandate)/], ["mandaat", /mandaat|machtiging|mandate/],
  ["wijze", /^(?:betaal(?:wijze|methode)|(?:automatische)?incasso|paymentmethod|directdebit)$/], ["tenaam", /tenaamstelling|tennamevan|rekeninghouder|naamrekening|accountholder|accountname/], ["iban", /iban|rekeningn|bankrekening|accountnumber/],
  ["geboren", /geboorte(?:datum|dag)|^geb(?:oren)?(?:datum)?$|birth(?:day|date)|dateofbirth/], ["tot", /^(?:lidtot|einddatum|datum(?:uit(?:schrijving|gang)?|einde|afmelding|opzegging)|uitschrijf?datum|afmelddatum|enddate|leftdate)$|lidmaatschap(?:tot|einde)/], ["sinds", /^(?:lid(?:sinds|vanaf)|(?:inschrijf|aanmeld|begin|start|ingangs)datum|datum(?:in(?:schrijving|gang)?|aanmelding|lid(?:maatschap)?)|sinds|joindate|membersince|startdate)$|lidmaatschapvanaf/],
  ["voor", /^(?:voornaam|roepnaam|firstname|givenname|voornamen)$/], ["tussen", /^(?:tussenvoegsels?|voorvoegsels?|tussen|infix|prefix)$/], ["achter", /^(?:achternaam|familienaam|lastname|surname|geslachtsnaam)$/], ["naam", /^(?:naam|volledigenaam|name|fullname|lid|naamlid)$/],
  ["soort", /^(?:(?:soort|type|vorm)?(?:lid(?:maatschap)?)(?:soort|type|vorm)?|lidsoort|soort|categorie|category|membershiptype|contributie(?:groep|soort|categorie))$/], ["teams", /^(?:teams?|groep(?:en)?|afdeling(?:en)?|commissies?|elftal|lesgroep|onderdeel|sectie|groups?)$/],
  ["mail", /e?mail/], ["mobiel", /mobiel|mobile|gsm|cell/], ["telefoon", /^(?:tel|phone)|telefoon/], ["huisnummer", /^(?:huis)?(?:nummer|nr)$|huisnummer|huisnr|housenumber/], ["erbij", /toevoeging|addition/], ["straat", /straat|^adres|street|^address/], ["postcode", /postcode|postalcode|zip/], ["plaats", /plaats|^stad$|city|town/], ["land", /^(?:land|country)$/],
  ["notitie", /notitie|opmerking|memo|notes?|comments?/],
];
const NIET = /geboorteplaats|birthplace|foto|photo|geslacht|gender|initialen|voorletters|initials|fax/;
const kaal = (s: string) => plat(s).replace(/[^a-z0-9]/g, "");
const vakVan = (kop: string): Vak | null => { const n = kaal(kop); return !n || NIET.test(n) ? null : KOLOM.find(([, r]) => r.test(n))?.[0] ?? null; };
/** 4-12-1985, 04/12/1985, 1985-12-04 en 4 december 1985. Een jaar van twee cijfers telt als verleden. */
const MAANDEN = ["jan", "feb", "maart|mrt|mar", "apr", "mei|may", "jun", "jul", "aug", "sep", "okt|oct", "nov", "dec"].map((m) => new RegExp(`^(?:${m})`));
export function leesDag(s: string): string | null {
  const t = plat(s.trim()), heel = (j: string, m: string | number, d: string) => { const jaar = j.length === 2 ? (Number(j) > Number(dagHier().slice(2, 4)) ? `19${j}` : `20${j}`) : j; return `${jaar}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`; };
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t); if (iso) return heel(iso[1], iso[2], iso[3]); const nl = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/.exec(t); if (nl) return heel(nl[3], nl[2], nl[1]);
  const w = /^(\d{1,2})[ -]([a-z]{3,9})\.?[ -](\d{4}|\d{2})$/.exec(t), m = w ? MAANDEN.findIndex((r) => r.test(w[2])) : -1; return w && m >= 0 ? heel(w[3], m + 1, w[1]) : null;
}
/** "Jan van der Berg" en "Berg, Jan van der" in stukken. */
export function splitsNaam(naam: string): Pick<Lid, "voor" | "tussen" | "achter"> {
  const s = naam.replace(/\s+/g, " ").trim(), T = /^(?:van|de|der|den|het|'t|ter|ten|te|von|la|le|du|des|el|al|bin|op|in|aan|uit|over)$/i, [links, rechts] = s.split(/\s*,\s*/, 2);
  if (rechts !== undefined) { const w = rechts.split(" "), i = w.findIndex((x, n) => n > 0 && T.test(x)); return i < 0 ? { voor: rechts, tussen: "", achter: links } : { voor: w.slice(0, i).join(" "), tussen: w.slice(i).join(" "), achter: links }; }
  const w = s.split(" "), i = w.findIndex((x, n) => n > 0 && T.test(x)); if (i > 0) { let j = i; while (j < w.length - 1 && T.test(w[j])) j++; return { voor: w.slice(0, i).join(" "), tussen: w.slice(i, j).join(" "), achter: w.slice(j).join(" ") }; }
  return w.length === 1 ? { voor: "", tussen: "", achter: s } : { voor: w[0], tussen: "", achter: w.slice(1).join(" ") };
}

type Rij = { lid: LidIn & Pick<Lid, "voor" | "tussen" | "achter"> & { tot?: string }; soort: string; naam: string };
interface Gelezen { rijen: Rij[]; leeg: number; over: string[]; /** Datums, adressen of rekeningen die niet te lezen waren. */ mis: number }
export function leesLedenlijst(tekst: string): Gelezen {
  const t = tekst.replace(/^\ufeff/, "").replace(/^sep=.\r?\n/i, ""), eerste = t.split("\n", 1)[0], tel = (c: string) => eerste.split(c).length, scheiding = [";", ",", "\t"].sort((a, b) => tel(b) - tel(a))[0], [kop = [], ...rest] = leesCsv(t, scheiding);
  const kol = kop.map(vakVan); if (!kol.some((k) => k === "naam" || k === "achter" || k === "voor")) throw fout(400, "In dit bestand vinden we geen namen. Bovenaan moet een rij met koppen staan, zoals Voornaam, Achternaam en E-mailadres.");
  if (rest.length > 20_000) throw fout(400, "Dit bestand heeft meer dan 20.000 regels"); const uit: Gelezen = { rijen: [], leeg: 0, over: kop.filter((k, i) => k.trim() && !kol[i] && rest.some((r) => r[i]?.trim())).map((k) => k.trim().slice(0, 60)), mis: 0 };
  for (const r of rest) {
    const w: Partial<Record<Vak, string>> = {}; kol.forEach((k, i) => { const x = (r[i] ?? "").replace(/^'(?=[=+\-@])/, "").replace(/\0/g, "").trim(); if (k && x) w[k] = w[k] ? (k === "straat" || k === "notitie" || k === "teams" ? `${w[k]}, ${x}` : w[k]) : x; });
    const dag = (k: Vak) => { if (!w[k]) return undefined; const d = leesDag(w[k]!); if (!d) uit.mis++; return d ?? undefined; }, n = w.voor || w.achter ? { voor: w.voor ?? "", tussen: w.tussen ?? "", achter: w.achter ?? "" } : w.naam ? splitsNaam(w.naam) : null;
    if (!n || !heet(n)) { if (r.some((x) => x.trim())) uit.leeg++; continue; }
    const nummer = w.nummer && /^\d{1,9}$/.test(w.nummer) && Number(w.nummer) > 0 ? Number(w.nummer) : undefined, huis = [w.huisnummer, w.erbij].filter(Boolean).join(" "), incasso = w.wijze ? /incasso|machtig|^ja$|^j$|^yes$|^y$|^1$|^x$|direct debit|sepa/i.test(w.wijze) : undefined;
    const l: Rij["lid"] = { ...n, ...(nummer ? { nummer } : {}) }; for (const k of ["mail", "ouder", "oudermail", "oudertelefoon", "postcode", "plaats", "land", "iban", "tenaam", "mandaat", "notitie"] as const) if (w[k]) l[k] = w[k]!.slice(0, k === "notitie" ? 4000 : 200);
    if (w.straat) l.straat = [w.straat, huis].filter(Boolean).join(" ").slice(0, 200); const bel = w.mobiel ?? w.telefoon; if (bel) l.telefoon = bel.slice(0, 40);
    const g = dag("geboren"), s = dag("sinds"), e = dag("tot"), m = dag("mandaat_op"); if (g) l.geboren = g; if (s) l.sinds = s; if (e) l.tot = e; if (m) l.mandaat_op = m;
    if (incasso !== undefined || w.mandaat) l.wijze = incasso ?? !!w.mandaat ? "incasso" : "zelf"; if (w.teams) l.teams = w.teams.split(/[,;/|]/).map((x) => x.trim()).filter(Boolean);
    uit.rijen.push({ lid: l, soort: (w.soort ?? "").slice(0, 60), naam: heet(n) });
  }
  if (!uit.rijen.length) throw fout(400, "In deze lijst staat niemand"); return uit;
}

const naamSleutel = (l: Pick<Lid, "voor" | "tussen" | "achter"> & { geboren?: string | null }) => `${plat(heet(l))}|${l.geboren ?? ""}`;
/** Legt de lijst naast wat er al is. */
function vergelijk(v: Vereniging, g: Gelezen) {
  const er = (db.prepare("SELECT * FROM vereniging_leden WHERE groep_id = ? AND gewist IS NULL").all(v.id) as LidRij[]).map(leesLid), opNummer = new Map(er.map((l) => [l.nummer, l])), opNaam = new Map(er.map((l) => [naamSleutel(l), l])), geraakt = new Set<number>(), dubbel = new Set<string>();
  const stappen = g.rijen.flatMap((r): { r: Rij; l: Lid | null }[] => {
    const s = `${r.lid.nummer ?? ""}|${naamSleutel(r.lid)}`; if (dubbel.has(s)) return []; dubbel.add(s);
    // Zelfde nummer maar een heel andere naam: dan telt het nummer van dat andere programma hier niet.
    const op = r.lid.nummer !== undefined ? opNummer.get(r.lid.nummer) : undefined, zelfde = op && (plat(op.achter) === plat(r.lid.achter ?? "") || plat(op.voor) === plat(r.lid.voor ?? "")) ? op : undefined, l = zelfde ?? opNaam.get(naamSleutel(r.lid)) ?? null;
    if (l && geraakt.has(l.id)) return []; if (l) geraakt.add(l.id); return [{ r, l }];
  });
  return { stappen, er, geraakt };
}
/** Zonder `bewaar` alleen kijken wat erin staat: er verandert dan niets. */
export async function leesIn(ik: number, v: Vereniging, tekst: string, bewaar: boolean) {
  const g = leesLedenlijst(tekst), { stappen, er, geraakt } = vergelijk(v, g), nu = dagHier(), kent = new Map(soorten(v.id).map((s) => [plat(s.naam), s.id])), nieuweSoorten = [...new Map(g.rijen.filter((r) => r.soort && !kent.has(plat(r.soort))).map((r) => [plat(r.soort), r.soort])).values()];
  const nieuw = stappen.filter((s) => !s.l).length, plek = 40 - soorten(v.id).length, rest = { over: g.over, leeg: g.leeg, mis: g.mis, soorten: nieuweSoorten.slice(0, Math.max(0, plek)), nietErin: er.filter((l) => !geraakt.has(l.id) && (!l.tot || l.tot >= nu)).length };
  if (!bewaar) return { ...rest, nieuw, bekend: stappen.length - nieuw, voorbeeld: g.rijen.slice(0, 4).map((r) => ({ naam: r.naam, sub: [r.lid.mail, r.soort, r.lid.plaats].filter(Boolean).slice(0, 2).join(" · ") })) };
  db.transaction(() => { for (const s of rest.soorten) kent.set(plat(s), zetSoort(v.id, { naam: s, bedrag: 0, vanaf: null, tot: null })); })();
  let bij = 0; const vol = { bij: 0, gewijzigd: 0 };
  for (let i = 0; i < stappen.length; i += 200) {
    db.transaction(() => {
      for (const { r, l } of stappen.slice(i, i + 200)) {
        const { tot, ...w } = r.lid, soort = r.soort ? kent.get(plat(r.soort)) : undefined, wil: LidIn = { ...w, ...(soort ? { soort_id: soort } : {}) }; let id = l?.id;
        if (l) { if (wijzigLid(v, l, wil, false).length) bij++; } else { id = maakLid(v, wil, false); vol.bij++; }
        if (tot && (!l || l.tot !== tot)) db.prepare("UPDATE vereniging_leden SET tot = ?, opgezegd = COALESCE(opgezegd, ?) WHERE id = ? AND sinds <= ?").run(tot, tot < nu ? tot : nu, id, tot);
      }
    })(); await adem();
  }
  vol.gewijzigd = bij; noteer(v.id, ik, "ingelezen", { nieuw: vol.bij, bij: vol.gewijzigd }); return { ...rest, nieuw: vol.bij, bekend: vol.gewijzigd, voorbeeld: [] };
}
