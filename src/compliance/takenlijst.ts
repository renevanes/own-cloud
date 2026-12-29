/**
 * Alles wat er voor de AVG en ISO 27001 nog moet, als één lijst met taken. Bij elke taak staat of je cloud hem al klaarzette (`klaar`: jij zegt alleen nog ja)
 * of dat alleen jij hem kunt doen. Hoeveel je cloud klaarzet, kiest de eigenaar per soort werk (zelf.ts).
 *
 * De volgorde: eerst waar een termijn op zit, dan wat nu beter kan, dan de rest van de AVG, en daarna ISO 27001 (keuze van Rene, 28-12-2026).
 * Een taak wordt nergens bewaard: is het geregeld, dan is hij weg.
 */
import type { Bedrijf } from "../facturen/rekenen.js";
import { db } from "../db.js";
import type { T } from "./basis.js";
import { kenmerk } from "./documenten.js";
import type { Lijst } from "./onderwerpen.js";
import { AFSPRAKEN } from "./akkoord.js";
import { openLekken } from "./lekken.js";
import { nogWeg } from "./nalopen.js";
import { REGISTERS, type Rij, zwaarte } from "./registers.js";
import { signalen } from "./signalen.js";
import type { Alles, OnderwerpNu, Verklaring } from "./stand.js";
import { datumIn } from "./voorstellen.js";
import { niveau } from "./zelf.js";

export type Doe = { hoe: "rij"; lijst: Lijst; id: string } | { hoe: "akkoord" | "bijwerken" | "lijst"; lijst: Lijst } | { hoe: "onderwerp" | "stuk"; id: string } | { hoe: "toestellen" | "samen" | "toegang" | "lekken" } | { hoe: "signaal"; id: string } | { hoe: "regel"; onderwerp: string; id: string; waarde: boolean | number | string } | { hoe: "scherm"; naar: string };
/** `rang` bepaalt de volgorde: 0 en 1 kunnen niet wachten. */
export interface Taak { id: string; wie: "klaar" | "jij"; titel: string; uitleg: string; knop: string; rang: number; tot: number | null; doe: Doe }

/** Gaat dit onderwerp echt over de privacywet, of alleen over beveiliging in het algemeen (artikel 24, 25 en 32)? */
const vanAvg = (o: OnderwerpNu) => (o.avg ?? "").split(" ").some((x) => x && !["24", "25", "32"].includes(x));

/** Is er iets veranderd sinds dit stuk is vastgelegd? */
export const onthoudStuk = (id: string, som: string) => void db.prepare("INSERT INTO compliance_basis (soort, id, voorstel) VALUES ('doc', ?, ?) ON CONFLICT(soort, id) DO UPDATE SET voorstel = excluded.voorstel").run(id, som);
export const stukVan = (id: string) => db.prepare("SELECT voorstel FROM compliance_basis WHERE soort = 'doc' AND id = ?").pluck().get(id) as string | undefined;

export function taken(a: Alles, verklaard: Map<string, Verklaring>, o: { t: T; taal: string; nu: number; bedrijf: Bedrijf; avg: boolean; iso: boolean }): Taak[] {
  const { t, taal, nu } = o, uit: Taak[] = [], telt = a.onderwerpen.filter((x) => x.telt), van = new Map(telt.map((x) => [x.id, x]));
  const zet = (id: string, wie: Taak["wie"], rang: number, titel: string, uitleg: string, knop: string, doe: Doe, tot: number | null = null) => void uit.push({ id, wie, rang, titel: t(titel), uitleg: t(uitleg), knop: t(knop), doe, tot });
  const naam = (r: Rij) => String(r.waarden.naam ?? ""), rang = (x: OnderwerpNu) => (o.avg && vanAvg(x) ? 3 : 4);

  // Hier loopt een termijn, dus deze staan er altijd.
  for (const r of a.lijsten.voorvallen.filter((x) => x.open)) {
    if (r.let) zet(`voorval:${r.id}`, "klaar", 0, `Meld het datalek: ${naam(r)}`, r.let, "Melding voorbereiden", { hoe: "rij", lijst: "voorvallen", id: r.id }, r.tot);
    else zet(`voorval:${r.id}`, "jij", 2, `Rond dit voorval af: ${naam(r)}`, r.nieuw && r.waarden.melder ? `Gemeld door ${String(r.waarden.melder)}. Lees wat er is en wat jullie eraan doen.` : "Schrijf op wat jullie voortaan anders doen.", "Openen", { hoe: "rij", lijst: "voorvallen", id: r.id });
  }
  for (const r of a.lijsten.verzoeken.filter((x) => x.open))
    zet(`verzoek:${r.id}`, "klaar", r.let ? 0 : 1, r.waarden.beantwoord ? `Rond de vraag van ${naam(r)} af` : `Beantwoord de vraag van ${naam(r)}`, r.let ?? (r.tot ? `Antwoord uiterlijk op ${datumIn(taal, r.tot)}. Je cloud zoekt op wat je hebt.` : "Het antwoord is verstuurd. Zet hem op afgerond."), "Openen", { hoe: "rij", lijst: "verzoeken", id: r.id }, r.tot);

  for (const s of signalen(t, nu)) uit.push({ id: `signaal:${s.id}`, wie: "jij", rang: s.erg ? 1 : 2, titel: s.titel, uitleg: s.uitleg, knop: t("Bekijken"), doe: { hoe: "signaal", id: s.id }, tot: null });
  if (o.iso && van.has("risico")) {
    const l = openLekken(nu), wat = [...new Set(l.flatMap((x) => x.raakt))].join(", ");
    if (l.length) zet("lekken", "jij", 2, l.length === 1 ? `Kijk een lek na: ${l[0].titel}` : `Kijk ${l.length} berichten over lekken na`, `Het gaat over ${wat}. Zet de laatste updates erop.`, "Bekijken", { hoe: "lekken" });
  }

  for (const x of telt) {
    // Bewust zo gelaten: dan is er niets te doen tot het weer tijd is.
    if (x.stand === "aanvaard" || x.stand === "nvt") continue;
    const per = new Map<string, string[]>();
    for (const f of x.feiten.filter((y) => y.stand === "let" && !y.lijst)) {
      if (x.id === "toestellen") { toestellen(); continue; }
      if (f.regel && niveau("instellingen") === "zelf") continue;
      if (f.regel && niveau("instellingen") === "klaar") { zet(`regel:${f.regel.id}`, "klaar", 2, f.tekst, "Je cloud kan dit voor je goed zetten. Terugdraaien kan bij Regels.", f.regel.knop, { hoe: "regel", onderwerp: x.id, id: f.regel.id, waarde: f.regel.waarde }); continue; }
      const naar = f.regel ? "afspraken" : f.naar ?? ""; per.set(naar, [...(per.get(naar) ?? []), f.tekst]);
    }
    for (const [naar, l] of per) zet(`feit:${x.id}:${naar}`, "jij", 2, l[0], l.length > 1 ? l.slice(1).join(" ") : x.wat, naar ? "Bekijken" : "Openen", naar ? { hoe: "scherm", naar } : { hoe: "onderwerp", id: x.id });
    if (!x.vraag) continue;
    if (x.id === "rechten") {
      const d = datumIn(taal, x.verklaring?.at ?? nu); for (const w of nogWeg(t, taal, nu)) uit.push({ id: `weg:${w.id}`, wie: "jij", rang: 2, titel: t(`Trek nog in: ${w.naam}`), uitleg: w.detail, knop: t("Bekijken"), doe: { hoe: "scherm", naar: w.naar }, tot: null });
      if (!x.verklaring || x.verklaring.oud) zet("toegang", "klaar", rang(x), "Loop na wie erbij kan", x.verklaring ? `De vorige keer was op ${d}. Je cloud zette de lijst van nu klaar.` : "Je cloud zette iedereen, elke link en elke koppeling op een rij. Jij zegt wat nog klopt.", "Nalopen", { hoe: "toegang" });
      continue;
    }
    if (x.id === "mensen") mensen(rang(x));
    if (!x.verklaring) {
      const klaar = niveau("teksten") === "klaar" && x.id !== "nakijken";
      // Een heel jaarverslag heeft pas zin als er iets ligt om na te kijken.
      if (x.id === "nakijken" && telt.some((y) => y.id !== "nakijken" && y.vraag && !y.verklaring)) continue;
      zet(`onderwerp:${x.id}`, klaar || x.id === "nakijken" ? "klaar" : "jij", rang(x), `Leg vast: ${x.naam}`, klaar ? "Er staat een tekst klaar. Lees hem na en pas aan wat niet klopt." : x.vraag, "Nalezen", { hoe: "onderwerp", id: x.id });
    } else if (x.verklaring.oud) zet(`onderwerp:${x.id}`, "klaar", rang(x), `Kijk opnieuw na: ${x.naam}`, `Dit is vastgelegd op ${datumIn(taal, x.verklaring.at)}. Klopt het nog?`, "Nalezen", { hoe: "onderwerp", id: x.id });
  }

  const LIJSTEN: [Lijst, string][] = [["verwerkingen", "privacy"], ["leveranciers", "leveranciers"], ["risicos", "risico"], ...(o.iso ? [["bezittingen", "toestellen"], ["doelen", "kader"]] as [Lijst, string][] : [])];
  for (const [soort, bij] of LIJSTEN) {
    const x = van.get(bij); if (!x || x.stand === "aanvaard" || x.stand === "nvt") continue;
    const l = a.lijsten[soort], open = l.filter((r) => r.open), anders = l.filter((r) => r.anders.length && (niveau("lijsten") !== "zelf" || r.anders.some((v) => !v.veilig))), zelf = niveau("lijsten") === "uit", heet = t(REGISTERS[soort].naam);
    if (open.length) zet(`lijst:${soort}`, zelf ? "jij" : "klaar", rang(x), open.length === 1 ? `Kijk één regel na bij ${heet}` : `Kijk ${open.length} regels na bij ${heet}`, open.every((r) => r.nagekeken) ? "Dat is een jaar geleden. Klopt het nog?" : zelf ? "Loop ze na en sla ze op." : "Je cloud vulde ze al in. Klopt het, dan zeg je in één keer akkoord.", "Nalopen", { hoe: zelf ? "lijst" : "akkoord", lijst: soort });
    if (anders.length && !zelf) zet(`anders:${soort}`, "klaar", 2, anders.length === 1 ? `Werk één regel bij in ${heet}` : `Werk ${anders.length} regels bij in ${heet}`, "Er veranderde iets in je cloud, en dat staat nog niet in de lijst.", "Bekijken", { hoe: "bijwerken", lijst: soort });
  }
  if (van.has("leveranciers")) for (const r of a.lijsten.leveranciers.filter((x) => !x.open && ["zoek", "nee"].includes(String(x.waarden.contract))))
    zet(`contract:${r.id}`, "jij", o.avg ? 3 : 4, `Regel een verwerkersovereenkomst met ${naam(r)}`, "Dat is een contract over wat dit bedrijf met je gegevens mag. Vaak staat het klaar bij je account daar.", "Openen", { hoe: "rij", lijst: "leveranciers", id: r.id });
  if (van.has("privacy")) for (const r of a.lijsten.verwerkingen.filter((x) => !x.open)) {
    if (r.waarden.hoog === "zoek") { const v = verklaard.get(`doc:dpia:${r.id}`); zet(`dpia:${r.id}`, "klaar", 3, `Onderzoek de risico's van ${naam(r)}`, v ? "Het onderzoek ligt er. Kies bij deze verwerking dat het gedaan is." : "Bij gevoelige gegevens vraagt de AVG om een onderzoek vooraf. Je cloud maakte een begin.", "Openen", v ? { hoe: "rij", lijst: "verwerkingen", id: r.id } : { hoe: "stuk", id: `dpia:${r.id}` }); }
    if (r.waarden.grondslag === "zoek" || r.waarden.buiten === "zoek") zet(`uitzoeken:${r.id}`, "jij", 3, `Zoek nog iets uit bij ${naam(r)}`, r.waarden.grondslag === "zoek" ? "Waarom mag je deze gegevens gebruiken?" : "Gaan deze gegevens naar een land buiten Europa?", "Openen", { hoe: "rij", lijst: "verwerkingen", id: r.id });
  }
  // Een verklaring heeft pas zin als de lijst erachter klopt.
  if (o.avg && !a.lijsten.verwerkingen.some((r) => r.open)) {
    const v = verklaard.get("doc:privacyverklaring"), som = stukVan("privacyverklaring"), doe: Doe = { hoe: "stuk", id: "privacyverklaring" };
    if (!v) zet("stuk:privacyverklaring", "klaar", 3, "Lees je privacyverklaring na", "Daarin staat voor je klanten wat je met hun gegevens doet. Je cloud maakte hem uit je lijsten.", "Nalezen", doe);
    else if (v.oud || (som && som !== kenmerk(a, o.bedrijf))) zet("stuk:privacyverklaring", "klaar", 3, "Je privacyverklaring loopt achter", v.oud ? `Hij is van ${datumIn(taal, v.at)}. Klopt hij nog?` : "Er veranderde iets in je lijsten. Er staat een nieuwe tekst klaar.", "Nalezen", doe);
  }
  if (van.has("nakijken")) for (const r of a.lijsten.verbeteringen.filter((x) => x.open)) {
    const voor = typeof r.waarden.voor === "string" ? Date.parse(r.waarden.voor) : null;
    zet(`verbetering:${r.id}`, "jij", r.let || r.waarden.gewicht === "groot" ? 2 : 5, `Maak dit beter: ${naam(r)}`, r.let ?? (voor ? `Dat zou klaar zijn op ${datumIn(taal, voor)}.` : String(r.waarden.doen ?? "") || "Schrijf op wat jullie gaan doen, wie dat doet en wanneer."), "Openen", { hoe: "rij", lijst: "verbeteringen", id: r.id }, r.let ? voor : null);
  }
  if (o.iso && van.has("toestellen")) for (const r of a.lijsten.bezittingen.filter((x) => !x.open && (x.waarden.beveiligd === "nee" || x.waarden.bij === "nee")))
    zet(`bezit:${r.id}`, "jij", 2, `Beveilig of vervang: ${naam(r)}`, r.waarden.bij === "nee" ? "Het krijgt geen updates meer. Dan blijven nieuwe lekken open." : "Het is nog niet beveiligd.", "Openen", { hoe: "rij", lijst: "bezittingen", id: r.id });
  if (van.has("risico")) for (const r of a.lijsten.risicos.filter((x) => !x.open && zwaarte(x.waarden) === "hoog" && x.waarden.doen !== "aanvaard"))
    zet(`risico:${r.id}`, "jij", 5, `Maak dit risico kleiner: ${naam(r)}`, String(r.waarden.gevolg ?? ""), "Openen", { hoe: "rij", lijst: "risicos", id: r.id });

  return uit.sort((p, q) => p.rang - q.rang || (p.tot ?? Infinity) - (q.tot ?? Infinity) || Number(p.wie === "jij") - Number(q.wie === "jij"));

  /** Pas als er meer mensen zijn, of als de eigenaar het zelf aanzette. */
  function mensen(r: number) {
    const s = a.meting.samen, v = verklaard.get(AFSPRAKEN); if (s.mensen < 2 && !s.aan) return;
    if (!v) return zet("stuk:afspraken", "klaar", r, "Lees de afspraken voor iedereen na", "Je cloud zette op een rij wat je van je mensen vraagt. Klopt het, dan kunnen zij het lezen en ja zeggen.", "Nalezen", { hoe: "stuk", id: "afspraken" });
    if (v.oud) zet("stuk:afspraken", "klaar", r, "Kijk de afspraken voor iedereen opnieuw na", `Ze zijn van ${datumIn(taal, v.at)}. Kloppen ze nog?`, "Nalezen", { hoe: "stuk", id: "afspraken" });
    if (!s.aan) return zet("samen", "klaar", r, "Zet Veilig werken aan voor iedereen", "Dan leest iedereen de afspraken, doet zes korte lessen en kan met één knop iets melden.", "Bekijken", { hoe: "samen" });
    const open = s.mensen - s.klaar; if (open) zet("samen:open", "jij", r + 1, open === 1 ? "Eén persoon is nog niet klaar met Veilig werken" : `${open} mensen zijn nog niet klaar met Veilig werken`, niveau("herinneren") === "zelf" ? "Je cloud herinnert ze elke maand." : "Je kunt ze met één knop herinneren.", "Bekijken", { hoe: "samen" });
  }
  function toestellen() {
    const { toestellenMag: mag, toestellenAnderen: anderen } = a.meting, stand = niveau("toegang");
    if (mag && stand === "klaar") zet("toestellen", "klaar", 2, mag === 1 ? "Sluit één vergeten toestel af" : `Sluit ${mag} vergeten toestellen af`, "Ze zijn al twee maanden niet gebruikt, maar nog wel ingelogd.", "Bekijken", { hoe: "toestellen" });
    else if (mag && stand === "uit") zet("toestellen", "jij", 2, mag === 1 ? "Er is één vergeten toestel" : `Er zijn ${mag} vergeten toestellen`, "Ze zijn al twee maanden niet gebruikt, maar nog wel ingelogd.", "Bekijken", { hoe: "scherm", naar: "ieders" });
    if (anderen.length) zet("toestellen:anderen", "jij", 2, `Vraag ${anderen.join(", ")} om een oud toestel af te sluiten`, "Zij regelen hun toestellen zelf, dus jij kunt dat niet voor ze doen.", "Bekijken", { hoe: "scherm", naar: "ieders" });
  }
}
