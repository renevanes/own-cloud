import type { FastifyInstance } from "fastify";
import { object } from "./apiContract.js";
import { requireAuth, uid } from "./auth.js";
import { getSetting, setSetting } from "./db.js";
import { previousHealth } from "./health.js";
import { bedrijfOpen } from "./bedrijfinrichten.js";
import { nogVoor } from "./compliance/akkoord.js";
import { teDoen } from "./compliance/stand.js";
import { nogOpen } from "./inrichten/index.js";
import { nogNaInbraak } from "./nainbraak/index.js";
import { openRem } from "./ineens/index.js";
import { noodhulpVraagt } from "./noodhulp/index.js";
import { openPunten } from "./overzetten.js";
import { punten } from "./security/veiligheid.js";
import { aanvraagLoopt } from "./nabestaanden/index.js";
import { OWNER_ID } from "./users.js";
import { eigenaarGevraagd } from "./eigenaar/index.js";
import { wachtOpJa } from "./bewaartermijn/stand.js";
import { ligtKlaar } from "./opslag/archief/regels.js";
import { wachtOpJou } from "./tickets/tel.js";
import { size } from "./bestanden/linkslot.js";
import { wachtOpBestuur } from "./vereniging/overdracht.js";
import { vertrekOpen } from "./vertrek/overdracht.js";

/**
 * Wat moet er nog: één lijst met wat er openstaat bij Gezondheid, de Veiligheidscheck en het overstappen. Die schermen blijven de
 * plek waar je het oplost; hier staat alleen wat er is en waar je heen moet. Wat je niet wilt doen, haal je van de lijst. Een
 * probleem met je cloud kan er niet af: dat gaat vanzelf weg als het is opgelost.
 */
export interface Ding { id: string; soort: "cloud" | "veilig" | "over" | "mij"; titel: string; uitleg: string; /** Een scherm bij Instellingen, of met een schuine streep ergens anders in de app. */ naar: string; /** Van de lijst te halen. */ weg: boolean }

const sleutel = (userId: number) => `doen_weg:${userId}`;
const weggehaald = (userId: number): string[] => { try { return JSON.parse(getSetting(sleutel(userId)) ?? "[]"); } catch { return []; } };

function alles(userId: number): Ding[] {
  const uit: Ding[] = [], vraagt = aanvraagLoopt(userId);
  if (vraagt) uit.push({ id: "veilig:nabestaande", soort: "veilig", titel: `${vraagt} vraagt toegang als nabestaande`, uitleg: "Ben je er nog? Zeg dat dan, anders gaat de toegang vanzelf open.", naar: "nabestaanden", weg: false });
  if (userId === OWNER_ID) {
    const standen = Object.values(previousHealth()), fout = standen.filter((s) => s === "fail").length, let_op = standen.filter((s) => s === "warn").length;
    if (fout) uit.push({ id: "cloud:fout", soort: "cloud", titel: fout === 1 ? "Er is één probleem met je cloud" : `Er zijn ${fout} problemen met je cloud`, uitleg: "Bij Gezondheid staat wat er is en wat je eraan doet.", naar: "gezondheid", weg: false });
    if (let_op) uit.push({ id: "cloud:letop", soort: "cloud", titel: let_op === 1 ? "Eén punt van je cloud vraagt aandacht" : `${let_op} punten van je cloud vragen aandacht`, uitleg: "Je cloud werkt gewoon. Bij Gezondheid staat wat beter kan.", naar: "gezondheid", weg: true });
  }
  const kiezen = nogOpen(userId);
  if (kiezen) uit.push({ id: "mij:inrichten", soort: "mij", titel: "Stel je werkomgeving in", uitleg: kiezen === 1 ? "Nog één keuze, al ingevuld." : `Nog ${kiezen} keuzes, al ingevuld.`, naar: "inrichten", weg: true });
  const stappen = userId === OWNER_ID ? bedrijfOpen() : 0;
  if (stappen) uit.push({ id: "cloud:bedrijf", soort: "cloud", titel: "Je bedrijf inrichten", uitleg: stappen === 1 ? "Nog één stap, zoals mensen toevoegen of teams maken." : `Nog ${stappen} stappen, zoals mensen toevoegen en teams maken.`, naar: "bedrijfinrichten", weg: true });
  const naloop = userId === OWNER_ID ? teDoen() : null;
  if (naloop?.lek) uit.unshift({ id: "cloud:datalek", soort: "cloud", titel: "Er staat een datalek open", uitleg: "Meld het binnen 72 uur, of leg uit waarom dat niet hoeft.", naar: "compliance", weg: false });
  if (naloop?.gemeld && !naloop.lek) uit.unshift({ id: "cloud:gemeld", soort: "cloud", titel: "Iemand meldde iets verdachts", uitleg: "Lees bij Compliance wat er is en wat je eraan doet.", naar: "compliance", weg: false });
  if (naloop?.vraag) uit.push({ id: "cloud:gegevensvraag", soort: "cloud", titel: "Iemand wacht op antwoord over eigen gegevens", uitleg: "Je antwoordt binnen een maand. Je cloud zoekt op wat je hebt en zet een antwoord klaar.", naar: "compliance", weg: false });
  if (naloop?.opnieuw) uit.push({ id: "cloud:compliance", soort: "cloud", titel: "Tijd om je afspraken na te lopen", uitleg: naloop.opnieuw === 1 ? "Eén afspraak bij Compliance is langer geleden nagekeken dan je wilde." : `${naloop.opnieuw} afspraken bij Compliance zijn langer geleden nagekeken dan je wilde.`, naar: "compliance", weg: true });
  const veilig = nogVoor(userId);
  if (veilig) uit.push({ id: "mij:veiligwerken", soort: "mij", titel: veilig.afspraken ? "Lees de afspraken over veilig werken" : "Doe de lessen over veilig werken", uitleg: veilig.afspraken ? "Zeg daarna of je akkoord gaat. Het kost een paar minuten." : veilig.lessen === 1 ? "Nog één korte les van een minuut." : `Nog ${veilig.lessen} korte lessen van een minuut.`, naar: "veiligwerken", weg: !veilig.afspraken });
  const inbraak = userId === OWNER_ID ? nogNaInbraak() : null;
  if (inbraak !== null) uit.unshift({ id: "veilig:inbraak", soort: "veilig", titel: "Maak je nieuwe start af", uitleg: inbraak === 0 ? "Alles na de inbraak is gedaan. Sluit de lijst af." : inbraak === 1 ? "Na de inbraak staat er nog één ding open." : `Na de inbraak staan er nog ${inbraak} dingen open.`, naar: "inbraak", weg: false });
  if (openRem(userId)) uit.unshift({ id: "veilig:ineens", soort: "veilig", titel: "Je bestanden worden onleesbaar gemaakt", uitleg: "Je cloud houdt je computers even tegen. Kijk wat er gebeurde en zet alles terug.", naar: "ineens", weg: false });
  const helper = userId === OWNER_ID && noodhulpVraagt();
  if (helper) uit.unshift({ id: "veilig:noodhulp", soort: "veilig", titel: `${helper} wil je helpen met het beheer`, uitleg: "Zeg ja of nee. Reageer je niet, dan gaat het beheer na 7 dagen vanzelf open.", naar: "noodhulp", weg: false });
  uit.push(...wachtOpJou(userId), ...wachtOpBestuur(userId));
  if (vertrekOpen(userId)) uit.push({ id: "cloud:vertrek", soort: "cloud", titel: "Je account wordt gesloten en overgedragen", uitleg: "Bekijk wat er overgaat en zeg of het goed is.", naar: "vertrek", weg: false });
  if (eigenaarGevraagd(userId)) uit.push({ id: "cloud:eigenaar", soort: "cloud", titel: "Je bent gevraagd de cloud over te nemen", uitleg: "Bekijk wat dat betekent en zeg ja of nee.", naar: "eigenaar", weg: false });
  const lijsten = wachtOpJa(userId);
  if (lijsten) uit.push({ id: "mij:bewaren", soort: "mij", titel: lijsten === 1 ? "Er ligt een lijst klaar met wat weg mag" : `Er liggen ${lijsten} lijsten klaar met wat weg mag`, uitleg: "De bewaartermijn is voorbij. Bekijk wat het is en zeg wat weg mag.", naar: "bewaartermijnen", weg: true });
  const klaar = ligtKlaar(userId);
  if (klaar) uit.push({ id: "mij:archief", soort: "mij", titel: "Er kan iets naar je archief", uitleg: `Samen ${size(klaar.bytes)} heb je lang niet geopend. Bekijk het voorstel en keur het in één keer goed.`, naar: "archief", weg: true });
  // Wat bij Gezondheid hoort staat hierboven al.
  for (const p of punten(userId)) if (p.status !== "ok" && p.naar !== "gezondheid") uit.push({ id: `veilig:${p.id}`, soort: "veilig", titel: p.titel, uitleg: p.uitleg, naar: p.naar ?? "veiligheid", weg: !p.moet });
  const over = openPunten(userId);
  if (over) uit.push({ id: "over", soort: "over", titel: "Overstappen afmaken", uitleg: over === 1 ? "Er staat nog één ding open, zoals oude mail of foto's ophalen." : `Er staan nog ${over} dingen open, zoals oude mail of foto's ophalen.`, naar: "overzetten", weg: true });
  return uit;
}
function lijst(userId: number) {
  const weg = new Set(weggehaald(userId)), alle = alles(userId), eraf = (d: Ding) => d.weg && weg.has(d.id);
  return { items: alle.filter((d) => !eraf(d)), eraf: alle.filter(eraf).length };
}
/** Hoeveel er nog openstaat, voor wie alleen het aantal nodig heeft (src/verband.ts). */
export const nogTeDoen = (userId: number) => lijst(userId).items.length;

export function doenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/doen", async (req) => lijst(uid(req)));
  /** Iets van de lijst halen, of (zonder id) alles wat je eraf haalde weer terugzetten. */
  app.put<{ Body: { id?: string } }>("/api/doen/weg", { schema: { body: object({ id: { type: "string", pattern: "^[a-z]+(:[a-z]{1,20})?$" } }) } }, async (req, reply) => {
    const me = uid(req), { id } = req.body, kan = alles(me).filter((d) => d.weg).map((d) => d.id);
    if (id && !kan.includes(id)) return reply.code(404).send({ error: "Dit staat niet meer op je lijst" });
    // Wat intussen is opgelost, vergeten we: komt het later terug, dan hoor je het weer.
    setSetting(sleutel(me), JSON.stringify(id ? [...new Set([...weggehaald(me).filter((x) => kan.includes(x)), id])] : []));
    return lijst(me);
  });
}
