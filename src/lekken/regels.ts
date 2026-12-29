/** Wat er bij Regels te kiezen is om te voorkomen dat gegevens per ongeluk naar buiten gaan. Los van het nakijken zelf, zodat elk onderdeel het kan vragen. */
import { registreerInstelling } from "../beleid/lijst.js";

const STRENG = ["niet", "vragen", "tegenhouden"];
/** Tegenhouden wint van vragen, vragen van niets doen. */
export const strengste = (a: string, b: string) => (STRENG.indexOf(b) > STRENG.indexOf(a) ? b : a);
const KEUZE = [["niet", "Niet op letten"], ["vragen", "Eerst vragen"], ["tegenhouden", "Tegenhouden"]] as const;

registreerInstelling({ id: "lek-gevoelig", naam: "Gevoelige gegevens naar buiten", icoon: "let-op", uitleg: "Een burgerservicenummer, bankpas, pincode, wachtwoord, geheime sleutel of paspoortnummer in een mail of bijlage, of in een bestand dat je deelt met een link zonder wachtwoord. Je cloud kijkt dit zelf na, op je eigen server. Bij twijfel vraagt hij het eerst, ook als je Tegenhouden kiest.",
  soort: "keuze", vak: "lekken", standaard: "vragen", strengst: strengste, keuzes: KEUZE });
registreerInstelling({ id: "lek-verborgen", naam: "Verborgen gegevens in een bijlage", icoon: "oog", uitleg: "Een verborgen werkblad of rij in Excel, opmerkingen of oude tekst in Word, een notitie in PowerPoint. De ontvanger kan ze gewoon openen.",
  soort: "keuze", vak: "lekken", standaard: "vragen", strengst: strengste, keuzes: KEUZE });
registreerInstelling({ id: "lek-adressen", naam: "Veel zichtbare adressen", icoon: "personen", uitleg: "Een mail naar veel mensen in Aan of Cc: iedereen ziet dan alle adressen. In Bcc ziet niemand die van een ander.",
  soort: "keuze", vak: "lekken", standaard: "vragen", strengst: strengste, keuzes: KEUZE });
registreerInstelling({ id: "lek-adressen-vanaf", naam: "Vanaf hoeveel zichtbare adressen", icoon: "meter", uitleg: "Zoveel adressen in Aan en Cc samen tellen als veel. Collega's van hetzelfde bedrijf tellen niet mee.",
  soort: "getal", vak: "lekken", standaard: 10, strengst: (a, b) => Math.min(a, b), keuzes: [[5, "5"], [10, "10"], [15, "15"], [25, "25"], [50, "50"]] });
registreerInstelling({ id: "lek-nieuw", naam: "Nieuwe en verkeerde adressen", icoon: "persoon-erbij", uitleg: "Vragen of een adres klopt. Dat gebeurt als het erg op een ander adres lijkt, zoals gmial.com, of als je iemand voor het eerst mailt en er een bijlage bij zit.",
  soort: "keuze", vak: "lekken", standaard: "slim", strengst: (a: string, b: string) => { const s = ["niet", "slim", "altijd"]; return s.indexOf(b) > s.indexOf(a) ? b : a; }, keuzes: [["niet", "Niet op letten"], ["slim", "Bij twijfel vragen"], ["altijd", "Bij elk nieuw adres vragen"]] });

// Het label Vertrouwelijk (label.ts).
registreerInstelling({ id: "label-link", naam: "Vertrouwelijke bestanden met een link", icoon: "link", uitleg: "Op een bestand of map in Bestanden kun je het label Vertrouwelijk zetten. Een link ernaartoe werkt dan alleen met een wachtwoord, of helemaal niet. Dat geldt ook bij Geheim versturen.",
  soort: "keuze", vak: "lekken", standaard: "slot", strengst: (a: string, b: string) => (a === "niet" || b === "niet" ? "niet" : "slot"), keuzes: [["slot", "Alleen met een wachtwoord"], ["niet", "Niet met een link"]] });
registreerInstelling({ id: "label-dagen", naam: "Hoe lang zo'n link werkt", icoon: "klok", uitleg: "Een link naar iets vertrouwelijks werkt hooguit zoveel dagen. Voor andere links kies je dat bij Delen.",
  soort: "getal", vak: "lekken", standaard: 7, strengst: (a, b) => Math.min(a, b), keuzes: [[1, "1 dag"], [3, "3 dagen"], [7, "7 dagen"], [14, "14 dagen"], [30, "30 dagen"]] });
registreerInstelling({ id: "label-mail", naam: "Vertrouwelijke bestanden mailen", icoon: "mail", uitleg: "Een bestand met het label Vertrouwelijk als bijlage naar buiten. Je cloud herkent het ook onder een andere naam, zolang de inhoud hetzelfde is.",
  soort: "keuze", vak: "lekken", standaard: "vragen", strengst: strengste, keuzes: KEUZE });
