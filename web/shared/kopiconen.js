/**
 * Geeft elke regel die je openklapt (details.fold) vanzelf een icoon dat past bij het kopje, ook als die regel later komt. Een nieuw scherm hoeft dus niets
 * te doen. Zelf kiezen kan altijd: zet een icoon in de summary, of data-geen-icoon op de regel of iets eromheen. De kleur komt van het icoon zelf
 * (shared/icoonkleur.css). Past een kopje nergens bij, voeg het woord dan hieronder toe; test/kopiconen.test.ts let daarop.
 */
import { icoon } from "./iconen.js";
import { icoonBij } from "./knopiconen.js";

/** Van boven naar beneden: de eerste die past wint. Nederlands en Engels door elkaar, want een kopje is altijd in één taal. */
const REGELS = [
  ["hulp", /^(hoe|wat (dit|is|kan|heb)|zo |is dat|waarom|en google|heeft de ander|goed om te weten|how|what (this|is|can)|this is|is (that|this)|why|and google|does the other|good to know)|\?$/],
  ["let-op", /^(nog \d+ punt|wat er (nog )?misging|\d+ (more )?points?)|aandacht|attention/],
  ["goed", /^(klaar|alles goed|advies|al ingesteld|in gebruik|wat goed staat|done|advice|already set|in use)|in orde|in order/],
  ["taken", /^(taken|nog te doen|nog niet|werk dat nog|te doen|acties|tasks|still to do|not (yet|set)|actions)/],
  ["foto", /foto|album|photo/],
  ["agenda", /agenda|afspraak|afspraken|calendar|appointment/],
  ["bel", /melding|notif|herinner|remind/],
  ["maan", /stille uren|quiet hours/],
  ["mail", /mail|postvak|lezen|mailbox|reading/],
  ["antwoord", /beantwoord|antwoord|repl/],
  ["verzonden", /versturen|verzenden|naar buiten|uitgaand|sending|outgoing/],
  ["schrijf", /handtekening|zelf aanpassen|zelf kiezen|zelf aanmelden|hoe hij eruitziet|signature|adjust|choose yourself/],
  ["wereld", /\bdomein|\badres|\bdns\b|domain|address|website/],
  ["personen", /personen|mensen|gezin|groep|voor iedereen|wie |per persoon|people|family|group|for everyone|who |per person/],
  ["persoon-erbij", /gebruiker toevoegen|add (a )?user/],
  ["persoon", /voor jezelf|gebruiker|for yourself|\buser/],
  ["sleutel", /wachtwoord|passkey|sleutel|password|key/],
  ["vingerafdruk", /tweede (inlog)?stap|second/],
  ["inloggen", /inloggen|bedrijfsaccount|sign(ing)? in|company account/],
  ["slot", /op slot|kluis|versleutel|lock|vault|encrypt/],
  ["telefoon", /telefoon|iphone|android|toestel|phone|device|\bapp\b/],
  ["computer", /computer|raspberry|machine|programma|program/],
  ["delen", /delen|gedeeld|links|shar/],
  ["euro", /kosten|prij[sz]|budget|geld|cost|price|money/],
  ["archief", /oude bestanden|archief|old files|archive/],
  ["opslag", /opslag|ruimte|storage|space/],
  ["server", /server|poorten|port/],
  ["wolk", /cloud|aanbieder|provider/],
  ["klok", /hoe ?lang|bewaren|eerder|verloop|wat er gebeurde|back-?up|geschiedenis|later|how long|keep|earlier|history|what happened/],
  ["palet", /thema|skin|kleur|theme|colou?r/],
  ["weergave", /profiel|weergave|lijst|tegels|volgorde|letters|ziet|scherm|profile|view|list|tiles|order|see|screen/],
  ["regels", /regels|grenzen|spam|rules|limits/],
  ["gezond", /drukte|gebruik|geteld|bereikbaar|stand|herstel|busy|usage|counted|reachable|recovery/],
  ["bestand", /document|bestand|mappen|file|folder/],
  ["tegels", /onderdelen|blokken|knoppen|icoon|parts|blocks|buttons|icon/],
  ["wijs", /vegen|swip/],
  ["microfoon", /praten|talk/],
  ["assistent", /\bhij\b|assistent|assistant/],
  ["ververs", /bijwerken|software|achtergrond|onderhoud|update|background|maintenance/],
];
/** De naam van het icoon bij een kopje. Er is er altijd een. */
export function icoonBijKop(tekst) {
  const t = String(tekst).replace(/\s+/g, " ").trim().toLowerCase();
  const naam = REGELS.find(([, past]) => past.test(t))?.[0];
  return naam === "wijs" ? "wissel" : naam ?? icoonBij(t) ?? "info";
}
/** Of een kopje een eigen icoon heeft, of terugvalt op het algemene. */
export const kent = (tekst) => icoonBijKop(tekst) !== "info";

const KOP = "details.fold > summary";
function geef(kop) {
  if (kop.querySelector(":scope > .kop-ic, :scope > svg, :scope > .tegel, :scope > .ava") || kop.closest("[data-geen-icoon]")) return;
  const eigen = [...kop.childNodes].find((n) => n.nodeType === 3 && n.data.trim())?.data ?? kop.querySelector("b")?.textContent ?? kop.firstElementChild?.firstChild?.data ?? kop.textContent;
  kop.insertAdjacentHTML("afterbegin", `<span class="tegel kop-ic" aria-hidden="true">${icoon(icoonBijKop(eigen))}</span>`);
}
const zoek = (el) => { if (el.matches?.(KOP)) geef(el); el.querySelectorAll?.(KOP).forEach(geef); };

/** Eén keer per pagina aanroepen, net als volgKnoppen. */
export function volgKoppen(root = document.documentElement) {
  zoek(root);
  new MutationObserver((lijst) => { for (const m of lijst) { const kop = m.target.closest?.(KOP); if (kop) geef(kop); else m.addedNodes.forEach(zoek); } }).observe(root, { childList: true, subtree: true });
}
