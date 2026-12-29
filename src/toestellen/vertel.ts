/** Het bericht dat iemand krijgt als een ander een toestel van diegene afsluit. */
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { inPostvak } from "../security/logboek.js";
import { getUser } from "../users.js";

registreerSoort({ id: "veilig.toestel", onderdeel: "cloud", naam: "Een ander sloot je toestel af", uitleg: "De eigenaar van de cloud of een ouder sloot een van je toestellen af. Het staat ook in je postvak.", standaard: { telefoon: false, computer: false },
  doen: ["Klopt het? Dan hoef je niets te doen.", "Klopt het niet? Vraag het aan wie het deed. Opnieuw inloggen kan met je wachtwoord."], knop: "Naar Toestellen" });

/** Wat iemand leest als een ander zijn toestel afsloot. */
export function vertel(wie: number, door: number, namen: string[]) {
  const naam = getUser(door)?.name ?? "", wat = namen.join(", "), titel = `${naam} sloot een toestel van je af`;
  const tekst = `Afgesloten: ${wat}. Je bent daar uitgelogd. De app wist er wat hij bewaarde; in je cloud staat alles er nog.`;
  void (async () => {
    await inPostvak(wie, titel, `${tekst}\n\nWil je dat toestel weer gebruiken? Log er dan opnieuw in met je wachtwoord.`);
    meld(wie, "veilig.toestel", { titel, tekst, link: "instellingen/toestellen" });
  })().catch((e) => console.error("toestel afgesloten:", (e as Error).message));
}
