/** Webtaken in gewone woorden: wat een stap doet, wanneer een taak loopt en waarom hij stopte. */
export const ELKE = [["", "Alleen als ik het vraag"], ["dag", "Elke dag"], ["werkdag", "Elke werkdag"], ["week", "Elke week"], ["maand", "Elke maand"]];
export const WEEK = [["1", "Maandag"], ["2", "Dinsdag"], ["3", "Woensdag"], ["4", "Donderdag"], ["5", "Vrijdag"], ["6", "Zaterdag"], ["0", "Zondag"]];
export const DATUMS = [["", "Steeds deze tekst"], ["vandaag", "De datum van die dag"], ["gisteren", "De datum van de dag ervoor"], ["maand-begin", "Eerste dag van die maand"], ["maand-eind", "Laatste dag van die maand"], ["vorige-begin", "Eerste dag van de maand ervoor"], ["vorige-eind", "Laatste dag van de maand ervoor"], ["jaar-begin", "Eerste dag van dat jaar"]];
export const WELKE = [["deze", "Alleen deze"], ["eerste", "Steeds de bovenste uit de lijst"], ["alle", "Alles uit de lijst wat nieuw is"]];
const zoek = (lijst, w) => lijst.find(([k]) => k === String(w ?? ""))?.[1] ?? "";

const WAAROM = {
  inloggen: "De website vraagt je om opnieuw in te loggen.", mens: "De website wil weten of je een mens bent. Log zelf even in, dan kan hij verder.",
  knop: "De knop of link staat er niet meer. Doe de taak opnieuw voor.", veld: "Het veld om in te vullen staat er niet meer. Doe de taak opnieuw voor.", tekst: "De tekst staat er niet meer. Doe de taak opnieuw voor.",
  twijfel: "Er staan meer knoppen die erop lijken. Hij gokt niet. Doe de taak opnieuw voor.", domein: "De website ging naar een adres waar je bij het voordoen niet was.", verboden: "Dit is een bank, een betaalpagina of DigiD. Daar doet hij niets.",
  akkoord: "Deze stap verstuurt of wijzigt iets. Dat doet hij alleen als jij erbij bent.", nee: "Je zei nee, dus hij deed het niet.", bestand: "Er kwam geen bestand. Kijk mee om te zien wat er gebeurt.", deels: "Niet alles kwam binnen. Hij probeert de rest later nog eens.",
  groot: "Een bestand is te groot. Hij haalt op tot 50 MB.", tijd: "Het duurde te lang.", website: "De website reageerde niet.", geheugen: "Je server had te weinig geheugen vrij.", server: "Je server kan de browser niet draaien.", ruimte: "Je opslag is vol.", gestopt: "De taak is gestopt.",
};
export const waarom = (reden) => WAAROM[reden] ?? "";
/** Waarom deze server het niet kan. */
export const NEE = {
  ontbreekt: "Je server heeft de browser voor webtaken nog niet. Die komt mee met de volgende versie.", slot: "Je server kan de browser niet veilig afschermen. Daarom doet hij het niet.", geheugen: "Je server is te klein voor webtaken. Hij heeft minstens 2 GB geheugen nodig.",
};
export const TIP = {
  vreemd: "Dit herkent hij de volgende keer niet. Kies liever een knop, een link of een veld.", geheim: "Een wachtwoord onthoudt hij nooit. Log in voordat je begint met voordoen.", vol: "Meer dan 60 stappen past niet. Maak er twee taken van.",
};

/** Een stap als zin. `esc` maakt tekst van de website onschadelijk. */
export function zin(s, esc) {
  const w = s.wat ?? {}, naam = esc(w.label || w.tekst || w.naam || "");
  if (s.doe === "open") { let host = s.adres; try { const u = new URL(s.adres); host = u.hostname + (u.pathname === "/" ? "" : u.pathname); } catch { /* dan het hele adres */ } return `Opent ${esc(host)}`; }
  if (s.doe === "klik") return naam ? `Tikt op “${naam}”` : "Tikt op een knop zonder naam";
  if (s.doe === "vul") { const wat = s.dag ? zoek(DATUMS, s.dag).toLowerCase() : `“${esc(s.tekst ?? "")}”`; return naam ? `Vult in bij “${naam}”: ${wat}` : `Vult in: ${wat}`; }
  if (s.doe === "kies") return naam ? `Kiest bij “${naam}”: “${esc(s.tekst)}”` : `Kiest “${esc(s.tekst)}”`;
  if (s.doe === "wacht") return `Wacht op “${esc(s.tekst)}”`;
  if (s.doe === "lees") return `Houdt “${esc(s.naam)}” bij`;
  return `Haalt op: ${{ deze: naam ? `“${naam}”` : "een bestand", eerste: "het bovenste uit de lijst", alle: "alles uit de lijst wat nieuw is" }[s.welke]}`;
}
export const TEKEN = { open: "wereld", klik: "hand", vul: "schrijf", kies: "lijst", wacht: "klok", lees: "oog", download: "download" };

const kort = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
export const moment = (ms) => new Date(ms).toLocaleString("nl-NL", kort);
export function wanneer(s) {
  if (!s) return "Alleen als ik het vraag";
  if (s.elke === "week") return `Elke week op ${new Date(2023, 0, 1 + s.dag).toLocaleDateString("nl-NL", { weekday: "long" })} om ${s.om}`;
  if (s.elke === "maand") return `Elke maand op dag ${s.dag} om ${s.om}`;
  return s.elke === "werkdag" ? `Elke werkdag om ${s.om}` : `Elke dag om ${s.om}`;
}
/** Wat eruit kwam. */
export const uitkomst = (k) => (k.reden ? waarom(k.reden) : k.nieuw ? (k.nieuw === 1 ? "Gelukt, 1 nieuw bestand" : `Gelukt, ${k.nieuw} nieuwe bestanden`) : "Gelukt");
