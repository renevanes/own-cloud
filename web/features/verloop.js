/**
 * Hoe een update en een storing bij deze cloud verlopen, stap voor stap en met de echte servers en keuzes. De volgorde hoort bij
 * src/cluster/updates.ts, proef.ts en extraserver.ts, en bij src/cluster/stil.ts en jobs.ts. Verandert daar iets, dan ook hier.
 * Hoe ver een update echt is, staat in voortgang.js.
 */
import { duur } from "./herkomst.js";

const stappen = (l) => `<ol class="verloop">${l.filter(Boolean).map(([kop, tekst]) => `<li><b>${kop}</b><small>${tekst}</small></li>`).join("")}</ol>`;

/** `servers`: { naam, soort, hoofd }. `k`: de keuzes zoals ze nu in het venster staan. `terug`: de hoofdserver krijgt daarna de leiding weer. */
export function bijUpdate(esc, servers, k, terug) {
  const naam = (s) => esc(s.naam), hoofd = servers.find((s) => s.hoofd), data = servers.filter((s) => s.soort !== "witness" && s !== hoofd), beslist = servers.filter((s) => s.soort === "witness");
  if (!hoofd) return "";
  const proef = k.proef && [`${duur(k.proef)} proefdraaien`, `${naam(hoofd)} staat klaar met de vorige versie en neemt het over als het misgaat.`];
  const mee = [...beslist.map((s) => [`${naam(s)} wordt bijgewerkt`, "Dit is de scheidsrechter. Je merkt er niets van."]), ...data.map((s) => [`${naam(s)} wordt bijgewerkt`, data.length > 1 ? "Dit is een reserve. Je cloud werkt gewoon door." : "Dit is de reserve. Je cloud werkt gewoon door."])];
  const weer = [`${naam(hoofd)} neemt de leiding weer over`, "Je cloud is een paar tellen weg."];
  const l = k.extra ? [
    ["Er komt een extra server bij", beslist.length || data.length ? "Hij draait meteen de nieuwe versie en krijgt al je gegevens." : "Hij draait meteen de nieuwe versie en krijgt al je gegevens. Er komt ook een tijdelijke scheidsrechter."],
    ["De extra server neemt het over", "Je cloud is een paar tellen weg."], proef, [`${naam(hoofd)} wordt bijgewerkt`, "De extra server doet zolang het werk."], ...mee, weer, ["De extra server gaat weer weg", "Pas als een eigen server al je gegevens heeft."],
  ] : data.length ? [...mee, [`${naam(data[0])} neemt het over`, "Je cloud is een paar tellen weg."], proef, [`${naam(hoofd)} wordt bijgewerkt`, `${naam(data[0])} doet zolang het werk.`], terug && weer]
    : [...mee, [`${naam(hoofd)} wordt bijgewerkt`, "Je hebt geen reserve, dus je cloud is een paar minuten weg."]];
  return `${stappen(l)}<p class="muted">Na elke server kijkt je cloud ${duur(k.rust)} of alles weer goed meedoet. Lukt het op een server niet, dan zet die zelf de vorige versie terug en stopt de update.</p>`;
}

/** Als een server niet meer antwoordt. `g`: de wachttijden, `acties`: per handeling hoe het gaat, `reserve`: is er een tweede dataserver? `overname`: kan die het vanzelf overnemen? */
export function bijStoring(g, acties, reserve, overname = reserve) {
  const vraagt = (a) => acties.find((x) => x.id === a)?.wijze === "vraag";
  return stappen([
    overname ? ["Binnen een halve minuut", "Was het je hoofdserver, dan neemt je reserve het over."]
      : reserve ? ["Meteen", "Was het je hoofdserver, dan ligt je cloud stil tot hij terug is. Zonder scheidsrechter neemt je reserve het niet vanzelf over."] : ["Meteen", "Je hebt geen reserve. Valt je hoofdserver weg, dan is je cloud weg tot hij terug is."],
    [`Na ${duur(Math.min(g.meld, g.herstart))}`, "Je krijgt bericht welke server niet antwoordt."],
    [`Na ${duur(g.herstart)}`, vraagt("herstarten") ? "Je cloud vraagt of hij de server opnieuw mag starten. Er wordt niets gewist." : "Je cloud start de server opnieuw. Er wordt niets gewist."],
    [`Na ${duur(g.vervang)}`, vraagt("vervangen") ? "Je cloud vraagt of er een nieuwe server mag komen, met al je gegevens." : "Er komt een nieuwe server met al je gegevens. Eerst maakt je cloud een verse back-up."],
    ["Daarna", "Je krijgt bericht als alles weer meedoet."],
  ]);
}
