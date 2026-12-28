/**
 * Brengt je naar een scherm of instelling en wijst daar aan wat je zocht: het blok klapt open, schuift in beeld en licht kort op.
 * `plek` zijn de teksten op het scherm, van buiten naar binnen (src/wegwijzer); per stap staan andere mogelijkheden op een nieuwe regel.
 */
import { melding } from "./melding.js";

const KOPPEN = ["summary", "h2", "h3", "h4", "legend"], DINGEN = [...KOPPEN, "label", "button", "a", "b"];
const tekst = (el) => el.textContent.replace(/\s+/g, " ").trim();
/** Te zien, of in een blok dat dicht is maar zelf wel te zien. Dus niet in een venster dat nog niet open is. */
function inBeeld(el) {
  let vak = el; for (let d = el.closest("details"); d; d = d.parentElement?.closest("details")) if (!d.open && !(el.closest("summary")?.parentElement === d)) vak = d;
  return vak.getClientRects().length > 0;
}

/** Het kleinste element dat zo heet; een regel met een stand of uitleg erachter telt ook. */
function zoek(root, stap, soorten, na) {
  const namen = stap.split("\n").map((n) => n.replace(/\s+/g, " ").trim());
  const raak = [...root.querySelectorAll(soorten.join())].filter((el) => inBeeld(el) && namen.some((n) => tekst(el).startsWith(n)) && (!na || na.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
  return raak.find((el) => namen.includes(tekst(el))) ?? raak.sort((a, b) => tekst(a).length - tekst(b).length)[0] ?? null;
}
/** Staat het achter een ander knopje bovenaan het scherm (role=tab)? Dan eerst daarheen. */
function open(root, plek) {
  const namen = plek[0].split("\n");
  const vak = [...root.querySelectorAll("[role=tabpanel][hidden][aria-labelledby]")].find((v) => [...v.querySelectorAll(DINGEN.join())].some((el) => namen.some((n) => tekst(el).startsWith(n))));
  if (vak) document.getElementById(vak.getAttribute("aria-labelledby"))?.click();
}
function vind(plek) {
  const root = document.querySelector("#tab-instellingen:not([hidden]) .settings-sec:not([hidden])") ?? document.querySelector("main.tab:not([hidden])");
  if (!root) return null;
  open(root, plek);
  const kop = plek.length > 1 ? zoek(root, plek[0], KOPPEN) : null;
  return zoek(root, plek.at(-1), plek.length > 1 ? DINGEN : DINGEN.slice(0, -1), kop) ?? kop;
}
function toon(el) {
  for (let d = el.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  const vak = el.closest("label, summary, button, a") ?? el;
  vak.scrollIntoView({ block: "center" });
  vak.classList.remove("aangewezen"); void vak.offsetWidth; vak.classList.add("aangewezen");
  setTimeout(() => vak.classList.remove("aangewezen"), 2600);
}

/** Zit het in een blok dat dicht is? Ging er vlak ervoor een ander blok open, dan sluit dat dit alsnog: er staat er één tegelijk open. */
const inDicht = (el) => { for (let d = el.closest("details"); d; d = d.parentElement?.closest("details")) if (!d.open) return true; return false; };

let beurt = 0;
export async function wijsAan({ naar, plek = [], alleen }) {
  const mijn = ++beurt;
  if (!naar.startsWith("#")) { location.href = naar; return; }
  if (location.hash !== naar) location.hash = naar;
  if (alleen === "app") return melding("Dit stel je in de Eigen Cloud-app op je telefoon in.");
  if (!plek.length) return;
  // Een scherm haalt vaak eerst iets op en tekent zich dan opnieuw: wachten tot wat we aanwijzen blijft staan.
  let nu = null, sinds = 0, los = false;
  const stop = () => { los = true; };
  await new Promise((r) => { setTimeout(r, 60); });
  for (const s of ["pointerdown", "wheel", "keydown"]) window.addEventListener(s, stop, { once: true, passive: true });
  for (const eind = Date.now() + 8000; Date.now() < eind && !los && mijn === beurt && location.hash === naar;) {
    if (!nu?.isConnected || inDicht(nu)) { nu = vind(plek); if (nu) { toon(nu); sinds = Date.now(); } } else if (Date.now() - sinds > 1500) break;
    await new Promise((r) => { setTimeout(r, 100); });
  }
  for (const s of ["pointerdown", "wheel", "keydown"]) window.removeEventListener(s, stop);
}
