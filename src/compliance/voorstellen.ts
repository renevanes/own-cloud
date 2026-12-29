/**
 * Een voorstel voor wat iemand bij een onderwerp vastlegt, met wat je cloud zelf al weet: wie de cloud beheert, wie het overneemt, hoe lang iets blijft, en
 * wat er het afgelopen jaar gebeurde. Weet hij niets extra's, dan is het de vaste tekst uit onderwerpen.ts.
 *
 * Er staat nooit in dat iets gedaan is wat je cloud niet zeker weet. Wat iemand zelf moet aanvullen staat tussen blokhaken.
 */
import { bedrijfVan } from "../facturen/index.js";
import { noodhulp } from "../noodhulp/stand.js";
import { overzicht } from "../rollen/toegang.js";
import { streek } from "../taal/index.js";
import { getUser, OWNER_ID } from "../users.js";
import { JAAR, type T } from "./basis.js";
import type { Meting } from "./meten.js";
import type { Alles } from "./stand.js";

export interface Bij { t: T; taal: string; nu: number; meting: Meting; /** Wanneer dit onderwerp voor het laatst is vastgelegd. */ vorige: number | null }
export const datumIn = (taal: string, at: number) => new Date(at).toLocaleDateString(streek(taal), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });
const KLAAR = ["goed", "aanvaard", "nvt"];

const EIGEN: Record<string, (a: Alles, b: Bij) => string[]> = {
  kader: (_a, { t, meting: m }) => {
    const wie = getUser(OWNER_ID)?.name ?? "", n = noodhulp(), hulp = n && getUser(n.user_id)?.name;
    return [t(m.mensen > 1 ? "Wij beschermen de gegevens van onze klanten en medewerkers." : "Wij beschermen de gegevens van onze klanten."), t("Dit geldt voor alles wat in deze cloud staat en voor de apparaten waarmee we werken."),
      t(`${wie} is verantwoordelijk en beheert de cloud.`), ...(hulp ? [t(`Kan dat een tijd niet, dan neemt ${hulp} het over.`)] : []), t("Elk jaar kijken we of deze afspraken nog kloppen.")];
  },
  mensen: (_a, { t, meting: m }) => (m.mensen > 1 ? [] : [t("Er werken nog geen andere mensen in deze cloud. Komt er iemand bij, dan tekent die voor geheimhouding, vergrendelt het scherm en meldt iets verdachts meteen. Wie vertrekt, levert alles in en het account gaat dezelfde dag dicht.")]),
  rechten: (_a, { t, taal, nu }) => {
    const o = overzicht(nu), mensen = o.mensen.filter((x) => x.status === "active").length, gasten = o.gasten.filter((g) => !g.verlopen).length;
    return [t(`Op ${datumIn(taal, nu)} hebben we nagelopen wie erbij kan.`), t(mensen === 1 ? "Er is één account." : `Er zijn ${mensen} accounts.`), t(gasten === 1 ? "Eén gast van buiten kan bij wat met die persoon gedeeld is." : gasten ? `${gasten} gasten van buiten kunnen bij wat met ze gedeeld is.` : "Er zijn geen gasten van buiten."), t("Wat niet meer nodig was, is ingetrokken.")];
  },
  nakijken: (a, { t, taal, nu, vorige }) => {
    const l = a.onderwerpen.filter((o) => o.telt && o.id !== "nakijken"), beter = l.filter((o) => o.stand === "let").map((o) => o.naam), open = l.filter((o) => o.stand === "jij").map((o) => o.naam), sinds = vorige ?? nu - JAAR;
    const voorval = a.lijsten.voorvallen.filter((r) => typeof r.waarden.ontdekt === "number" && r.waarden.ontdekt >= sinds && r.waarden.soort !== "oefening"), lek = voorval.filter((r) => r.waarden.soort === "datalek").length, vragen = a.lijsten.verzoeken.filter((r) => Date.parse(String(r.waarden.ontvangen)) >= sinds).length;
    const geleerd = voorval.map((r) => String(r.waarden.geleerd ?? "").trim()).filter(Boolean);
    return [t(`Op ${datumIn(taal, nu)} hebben we alle onderwerpen nagelopen.`), t(`${l.filter((o) => KLAAR.includes(o.stand)).length} van de ${l.length} zijn geregeld.`), ...(beter.length ? [t(`Dit kan nog beter: ${beter.join(", ")}.`)] : []), ...(open.length ? [t(`Dit moeten we nog invullen: ${open.join(", ")}.`)] : []),
      `\n\n${t(`Sinds ${datumIn(taal, sinds)}:`)}`, t(voorval.length === 1 ? "er was één voorval." : `er waren ${voorval.length} voorvallen.`), t(lek === 1 ? "Eén daarvan was een datalek." : lek ? `${lek} daarvan waren een datalek.` : "Er was geen datalek."), t(vragen === 1 ? "Eén persoon vroeg naar eigen gegevens." : `${vragen} mensen vroegen naar hun eigen gegevens.`),
      ...(geleerd.length ? [`\n\n${t("Wat we ervan leerden:")}`, geleerd.join(" ")] : []), `\n\n${t("Wat we dit jaar gaan doen: [vul hier in wat jullie afspreken, met wie het doet en wanneer]")}`];
  },
  bewaren: (_a, { t, meting: m }) => [t("Onze administratie bewaren we zeven jaar, dat vraagt de Belastingdienst."), ...(m.mensen > 1 ? [t("Gegevens van sollicitanten gaan vier weken na de procedure weg. Een personeelsdossier bewaren we twee jaar na het vertrek.")] : []),
    t("Gegevens van klanten gaan weg twee jaar na de laatste opdracht, behalve wat bij de administratie hoort."), t(`Wat we weggooien, blijft nog ${m.prullenbak} dagen in de prullenbak.`), ...(m.chat ? [t(`Berichten in Chat verdwijnen na ${m.chat} dagen.`)] : []), t(`Het logboek van de cloud blijft ${m.logDagen} dagen.`), t("Elk jaar ruimen we op.")],
  verzoeken: (_a, { t }) => { const mail = bedrijfVan(OWNER_ID).mail; return mail ? [t(`Vragen over persoonsgegevens komen binnen op ${mail}.`), t("Wie de cloud beheert, zoekt alles op, kijkt of het echt de persoon zelf is en antwoordt binnen een maand."), t("Elke vraag staat in de lijst Vragen van mensen, met wat we deden.")] : []; },
  uitval: (_a, { t, meting: m }) => {
    const n = noodhulp(), hulp = n && getUser(n.user_id)?.name;
    return [t(m.cluster && m.cluster.werkt !== "zwak" ? "Valt een server uit, dan neemt een andere server het vanzelf over." : "Valt de server uit, dan zetten we de cloud terug vanuit de back-up."), t("Is de cloud weg, dan bellen we elkaar en werken we verder met wat de app offline bewaart."),
      t(hulp ? `Is de beheerder er niet, dan neemt ${hulp} het over.` : "Is de beheerder er niet, dan [vul hier in wie het overneemt]."), t("De herstelsleutel ligt op papier op twee plekken: [vul hier in waar]. Eén keer per jaar oefenen we dit.")];
  },
};

/** Al vertaald. Leeg als er niets te bedenken valt. */
export function voorstelVoor(o: { id: string; voorstel?: string }, a: Alles, b: Bij): string {
  const zinnen = EIGEN[o.id]?.(a, b) ?? [];
  return zinnen.length ? zinnen.join(" ").replace(/ *\n\n */g, "\n\n") : o.voorstel ? b.t(o.voorstel) : "";
}
