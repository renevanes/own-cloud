/**
 * Waaraan je spam herkent zonder iets geleerd te hebben. Elk signaal geeft punten en een zin die iedereen begrijpt; die zin staat straks bij het
 * bericht. Eén signaal is nooit genoeg om iets naar Spam te sturen, op de proefmail na: ook gewone mail heeft weleens een vreemd trekje.
 */
import { domeinVan, hoofddomein, linksUit, type Bericht } from "./kenmerken.js";
import { andersDan, isNummer } from "./links.js";

export interface Omstandigheden {
  /** Uit de afzendercontrole; null = niet te controleren (opgehaald uit een ander postvak). */
  echt: boolean | null;
  antwoordNaar: string | null; heeftNummer: boolean; heeftDatum: boolean; heeftOntvanger: boolean;
  /** Een lijst waar je je voor kunt afmelden: die telt eerlijk welke links je volgt. */
  lijst: boolean;
}
export interface Signaal { punten: number; zin: string }

/** Hier kan iedereen gratis een adres maken. */
const GRATIS = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.nl", "live.com", "live.nl", "yahoo.com", "yahoo.co.uk", "aol.com", "gmx.com", "gmx.net", "proton.me", "protonmail.com", "mail.com", "mail.ru", "yandex.com", "yandex.ru", "icloud.com", "zohomail.com", "tutanota.com"]);
/** Zinnen die in gewone mail bijna nooit staan. Hele zinsdelen, geen losse woorden: "gratis" en "winnaar" zeggen niets. */
const ZINNEN = [
  /\b(?:uw|je|jouw) (?:account|rekening|bankpas|betaalpas|pas|pakket|mailbox|postvak) (?:is|wordt|werd) (?:tijdelijk )?(?:geblokkeerd|beperkt|opgeschort|afgesloten|vastgehouden)/i,
  /\b(?:verifieer|bevestig|update|vernieuw|valideer) (?:nu |direct |meteen |hier )?(?:uw|je|jouw) (?:account|gegevens|identiteit|betaalgegevens|bankgegevens|bankpas|wachtwoord)/i,
  /\b(?:binnen|voor) (?:24|48|72) uur\b.{0,80}\b(?:geblokkeerd|beslag|deurwaarder|afgesloten|verwijderd|boete)/i,
  /\b(?:openstaand(?:e)?|onbetaalde) (?:belastingschuld|schuld|boete|verzendkosten|invoerkosten|douanekosten)/i,
  /\b(?:u|je|jij) (?:bent|hebt|heeft) (?:een |de )?(?:geselecteerd|uitgekozen|gewonnen|prijswinnaar|gelukkige winnaar)/i,
  /\b(?:gegarandeerd(?:e)?|garantie op) (?:winst|rendement|inkomen)|\bverdien (?:tot )?€ ?[\d.]+ (?:per|elke) (?:dag|week)/i,
  /\b(?:erotisch|sexdate|sex ?contact|geile)\b|\b(?:viagra|cialis|levitra)\b/i,
  /\byour (?:account|mailbox|card|parcel|package) (?:has been|is|was|will be) (?:temporarily )?(?:suspended|limited|locked|blocked|disabled|on hold|deactivated)/i,
  /\b(?:verify|confirm|update|validate) your (?:account|identity|billing|payment|bank|password|information|details)\b/i,
  /\b(?:next of kin|beneficiary|inheritance|unclaimed funds?|transfer of (?:the )?(?:sum|funds)|million (?:us )?dollars|(?:us)?\$ ?\d+(?:\.\d+)? ?million)\b/i,
  /\b(?:you(?:'ve| have) (?:been (?:selected|chosen)|won)|claim your (?:prize|reward|gift)|act now|risk[- ]free|100% free|no obligation|double your (?:money|income|bitcoin))\b/i,
  /\b(?:make|earn) (?:up to )?\$ ?[\d,]+ ?(?:per|a|each|every) (?:day|week|month)|\bwork from home\b.{0,60}\b(?:\$|income|earn)/i,
  /\b(?:i (?:have )?(?:recorded|hacked)|ik heb (?:je|uw) (?:computer|apparaat|webcam|camera|telefoon) (?:gehackt|overgenomen)).{0,400}\b(?:bitcoin|btc|wallet)/is,
];
const PROEF = "XJS*C4JDBQADN1.NSBN3*2IDNEN*GTUBE-STANDARD-ANTI-UBE-TEST-EMAIL*C.34X";

export function signalen(b: Bericht, o: Omstandigheden): Signaal[] {
  const uit: Signaal[] = [], bij = (punten: number, zin: string) => { uit.push({ punten, zin }); };
  const links = linksUit(b), eigen = hoofddomein(domeinVan(b.adres)), tekst = `${b.onderwerp}\n${b.tekst.slice(0, 20_000)}`;
  if (b.tekst.includes(PROEF)) bij(100, "Dit is de proefmail waarmee je een spamfilter test");

  if (o.echt === false) bij(1, "De afzender is niet te controleren");
  const naam = /@([a-z0-9.-]+\.[a-z]{2,})/i.exec(b.naam)?.[1];
  if (naam && hoofddomein(naam) !== eigen) bij(2.5, "In de naam van de afzender staat een ander mailadres dan het echte");
  const terug = o.antwoordNaar && hoofddomein(domeinVan(o.antwoordNaar));
  if (terug && terug !== eigen && GRATIS.has(terug)) bij(1.5, "Een antwoord zou naar een heel ander adres gaan");
  if (!o.heeftNummer) bij(1, "Het bericht mist gegevens die elk gewoon mailprogramma meestuurt");
  else if (!o.heeftDatum) bij(0.7, "Er staat geen datum in het bericht");
  if (!o.heeftOntvanger) bij(0.7, "Er staat niet aan wie het bericht gericht is");

  if (links.some((l) => isNummer(l.host))) bij(2.5, "Een link gaat naar een server zonder naam");
  if (links.some((l) => /(?:^|\.)xn--/.test(l.host))) bij(1.5, "Een link gebruikt vreemde letters in het adres");
  if (links.some((l) => andersDan(l))) bij(o.lijst ? 0.3 : 1.5, "Een link laat een ander adres zien dan waar hij heen gaat");
  if (/<input\b[^>]{0,300}type\s*=\s*["']?password/i.test(b.html)) bij(3, "Het bericht vraagt om een wachtwoord in te vullen");

  const letters = b.onderwerp.replace(/[^\p{L}]/gu, "");
  if (letters.length >= 12 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) bij(1, "Het onderwerp staat helemaal in hoofdletters");
  // Een Cyrillische "а" tussen gewone letters: zo ontloopt iemand een filter op woorden.
  if (/[a-z][\u0400-\u04ff\u0370-\u03ff][a-z]/i.test(`${b.naam} ${b.onderwerp}`) || (tekst.match(/[a-z][\u0400-\u04ff\u0370-\u03ff][a-z]/gi)?.length ?? 0) > 2) bij(2.5, "Er zijn letters vervangen door letters die erop lijken");
  if ((tekst.match(/[a-z][\u200b-\u200d\u2060\ufeff\u00ad][a-z]/gi)?.length ?? 0) > 5 && !o.lijst) bij(1.5, "Er zitten onzichtbare tekens tussen de letters");
  if (b.html && b.tekst.replace(/https?:\S+/g, "").trim().length < 20 && /<img\b/i.test(b.html) && links.length) bij(1.2, "Het bericht is alleen een plaatje met een link");
  const zinnen = ZINNEN.filter((r) => r.test(tekst)).length;
  if (zinnen) bij(Math.min(3.6, 1.4 * zinnen), zinnen === 1 ? "Er staat een zin in die vaak in spam voorkomt" : "Er staan zinnen in die vaak in spam voorkomen");
  return uit;
}
