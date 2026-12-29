/** Het herstelblad: de code lezen van een foto, en een nieuw blad maken in plaats van het oude. */
import { drukAf } from "./afdrukken.js";
import { $, api, busy, DEVICE, formMsg, root } from "./basis.js";
import { enrollAfterCreate } from "./kluis.js";
import { state, zetConfig } from "./stand.js";
import { keyCheck, sleutelVakken } from "./stappen.js";
import { goHash } from "./terug.js";

const KOP = "EIGENCLOUD1.";
/** Een foto rechtop op een doek, hooguit `max` pixels lang. */
async function beeld(foto, max) {
  const b = await createImageBitmap(foto, { imageOrientation: "from-image" }), f = Math.min(1, max / Math.max(b.width, b.height));
  const c = document.createElement("canvas"), x = c.getContext("2d", { willReadFrequently: true });
  c.width = Math.round(b.width * f); c.height = Math.round(b.height * f);
  x.drawImage(b, 0, 0, c.width, c.height); b.close();
  return x.getImageData(0, 0, c.width, c.height);
}
/** De code op het blad. Een paar keer op verschillende groottes: van dichtbij en van veraf vraagt iets anders. */
export async function leesBlad(foto) {
  const { default: jsQR } = await import("/kluis/hulp/qrlezer.mjs");
  let anders = false;
  for (const max of [1600, 2400, 1100, 3600, 750]) {
    let d;
    try { d = await beeld(foto, max); } catch { throw new Error("Deze foto kan hier niet worden geopend. Kies een jpg of png."); }
    const r = jsQR(d.data, d.width, d.height, { inversionAttempts: "dontInvert" });
    if (r?.data?.startsWith(KOP)) return r.data;
    anders ||= !!r?.data;
    await new Promise((klaar) => setTimeout(klaar, 0));
  }
  throw new Error(anders ? "Dit is een andere code. Neem de code op je herstelblad van Eigen Cloud." : "De code is niet te lezen. Houd de camera recht boven het blad, dichtbij de code, met genoeg licht.");
}
/** Alleen de sleutel uit de code, om de rest over te typen als de opslag niet antwoordt. */
export const sleutelUit = (code) => { try { return JSON.parse(code.slice(KOP.length))[0]; } catch { return ""; } };

const pagina = (h) => { root.innerHTML = `<section class="center keypage">${h}</section>`; };
/** Een nieuw blad. Het oude blijft gelden tot je een groep van het nieuwe hebt overgetypt; zo kun je halverwege stoppen. */
export function renderNieuwBlad() {
  pagina(`<h1>Een nieuw herstelblad</h1>
    <p class="lead">Op één blad staat alles om je cloud op een nieuwe telefoon terug te halen. Je scant het, of je typt het over.</p>
    <p>Er komt een nieuwe sleutel op, die alleen jij hebt. Ook je servers kennen hem niet. Je oude blad blijft gelden tot je het nieuwe hebt gecontroleerd.</p>
    <form class="fields" id="f"><p class="msg"></p><div class="next"><button class="btn primary">Nieuw blad maken</button><button type="button" class="btn quiet" id="weg">Niet nu</button></div></form>`);
  const f = $("#f");
  $("#weg").onclick = () => goHash("");
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { toonNieuw(await busy($("button", f), () => api("/api/blad/nieuw", { method: "POST" }))); } catch (err) { formMsg(f, err.message); }
  };
}
function toonNieuw(k) {
  pagina(`<h1>Bewaar je nieuwe blad</h1>
    <p class="lead">Druk het af, of schrijf de sleutel over. Bewaar het op papier op twee plekken.</p>
    ${sleutelVakken(k)}
    <form class="fields" id="f"><p class="msg"></p><div class="next"><button type="button" class="btn primary" id="af">Herstelblad opslaan of afdrukken</button><button class="btn">Ik heb het bewaard</button></div></form>`);
  const f = $("#f");
  $("#af").onclick = async (e) => { try { drukAf("Herstelblad Eigen Cloud", (await busy(e.target, () => api("/api/blad/nieuw"))).html); } catch (err) { formMsg(f, err.message); } };
  f.onsubmit = (e) => { e.preventDefault(); keyCheck(k, pagina, { stuur: (value) => api("/api/blad/klaar", { method: "POST", body: { value } }), goed: "Klopt. Vanaf nu geldt je nieuwe blad.", klaar: () => klaar(), terug: () => toonNieuw(k) }); };
}
async function klaar() {
  zetConfig(await api("/api/config"));
  // De kluis zit nu met de nieuwe sleutel op slot: de vingerafdruk moet er opnieuw bij.
  const vinger = state.keyLock && state.biometric?.enrolled;
  if (vinger) await enrollAfterCreate({ useKey: true });
  pagina(`<h1>Je nieuwe blad geldt</h1>
    <p class="lead">Met dit blad haal je op een andere telefoon alles terug.</p>
    <ul><li>Je oude blad opent de kluis op ${DEVICE} niet meer.</li><li>De back-ups van je cloud gaan er nog wel mee open. Verscheur het oude blad dus.</li></ul>
    <div class="next"><button class="btn primary" id="ok">Klaar</button></div>`);
  $("#ok").onclick = () => goHash("");
}
