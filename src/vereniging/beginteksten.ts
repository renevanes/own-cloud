// taal: niet vertalen (de taal is die van wie het bericht schrijft)
/** Teksten om mee te beginnen, en de zinnen die je cloud onder een bericht aan leden zet. */
import type { Aan, SoortBericht } from "./post.js";

export interface Begin { id: string; naam: string; onderwerp: string; tekst: string; wie: Aan["wie"]; soort: SoortBericht }
const talen = (t: string) => (t === "en" ? "en" : "nl") as "nl" | "en";
/** `{...}` vult je cloud per lid in (post.ts). Tussen [ ] staat wat iemand zelf nog invult. */
export function beginteksten(taal: string, vereniging: string, ik: string): Begin[] {
  const groet = { nl: `Met vriendelijke groet,\n${ik}\n${vereniging}`, en: `Kind regards,\n${ik}\n${vereniging}` };
  return {
    nl: [
      { id: "nieuws", naam: "Nieuws", onderwerp: `Nieuws van ${vereniging}`, tekst: `Beste {voornaam},\n\n[Schrijf hier je nieuws.]\n\n${groet.nl}`, wie: "leden", soort: "nieuws" },
      { id: "vergadering", naam: "Uitnodiging voor de ledenvergadering", onderwerp: `Uitnodiging voor de ledenvergadering van ${vereniging}`, tekst: `Beste {voornaam},\n\nWe nodigen je uit voor de algemene ledenvergadering op [datum] om [tijd] in [plaats].\n\nOp de agenda:\n1. Opening\n2. Verslag van de vorige vergadering\n3. Jaarverslag\n4. Jaarrekening en verslag van de kascommissie\n5. Begroting en contributie\n6. Bestuursverkiezing\n7. Rondvraag\n\nKun je niet? Laat het ons weten door op dit bericht te antwoorden.\n\n${groet.nl}`, wie: "leden", soort: "nodig" },
      { id: "betalen", naam: "Herinnering voor de contributie", onderwerp: "Herinnering: je contributie", tekst: `Beste {voornaam},\n\nVolgens onze administratie is dit nog niet betaald. Wil je het alsnog overmaken? Kruisten onze berichten elkaar, dan hoef je niets te doen.\n\n{betalen}\n\n${groet.nl}`, wie: "laat", soort: "nodig" },
      { id: "welkom", naam: "Welkom voor nieuwe leden", onderwerp: `Welkom bij ${vereniging}`, tekst: `Beste {voornaam},\n\nWelkom bij ${vereniging}! Je lidnummer is {lidnummer}.\n\n[Schrijf hier wat een nieuw lid moet weten.]\n\n${groet.nl}`, wie: "nieuw", soort: "nodig" },
      { id: "leeg", naam: "Een leeg bericht", onderwerp: "", tekst: `Beste {voornaam},\n\n\n\n${groet.nl}`, wie: "leden", soort: "nieuws" },
    ] satisfies Begin[],
    en: [
      { id: "nieuws", naam: "News", onderwerp: `News from ${vereniging}`, tekst: `Dear {firstname},\n\n[Write your news here.]\n\n${groet.en}`, wie: "leden", soort: "nieuws" },
      { id: "vergadering", naam: "Invitation to the general meeting", onderwerp: `Invitation to the general meeting of ${vereniging}`, tekst: `Dear {firstname},\n\nWe invite you to the general meeting on [date] at [time] in [place].\n\nOn the agenda:\n1. Opening\n2. Minutes of the previous meeting\n3. Annual report\n4. Annual accounts and report of the audit committee\n5. Budget and membership fees\n6. Election of the board\n7. Any other business\n\nCan't make it? Let us know by replying to this message.\n\n${groet.en}`, wie: "leden", soort: "nodig" },
      { id: "betalen", naam: "Reminder for the membership fee", onderwerp: "Reminder: your membership fee", tekst: `Dear {firstname},\n\nAccording to our records this has not been paid yet. Could you still transfer it? If our messages crossed, there is nothing you need to do.\n\n{payment}\n\n${groet.en}`, wie: "laat", soort: "nodig" },
      { id: "welkom", naam: "Welcome for new members", onderwerp: `Welcome to ${vereniging}`, tekst: `Dear {firstname},\n\nWelcome to ${vereniging}! Your member number is {number}.\n\n[Write here what a new member needs to know.]\n\n${groet.en}`, wie: "nieuw", soort: "nodig" },
      { id: "leeg", naam: "An empty message", onderwerp: "", tekst: `Dear {firstname},\n\n\n\n${groet.en}`, wie: "leden", soort: "nieuws" },
    ] satisfies Begin[],
  }[talen(taal)];
}
/** Onder elk bericht: waarom je het krijgt, en hoe je het nieuws uitzet. */
export function onderaan(taal: string, vereniging: string, soort: SoortBericht, afmelden: string): { waarom: string; af: string; link: string } {
  const en = talen(taal) === "en";
  return { waarom: en ? `You receive this message because you are a member of ${vereniging}.` : `Je krijgt dit bericht omdat je lid bent van ${vereniging}.`, link: soort === "nieuws" ? afmelden : "",
    af: soort !== "nieuws" ? "" : afmelden ? (en ? "No more news? Unsubscribe here:" : "Geen nieuws meer? Meld je hier af:") : en ? "No more news? Reply to this message." : "Geen nieuws meer? Antwoord op dit bericht." };
}
export const en_ = (taal: string, l: string[]) => (l.length < 2 ? l[0] ?? "" : `${l.slice(0, -1).join(", ")} ${talen(taal) === "en" ? "and" : "en"} ${l.at(-1)}`);
export const PROEF = (taal: string) => (talen(taal) === "en" ? "Test: " : "Proef: ");
