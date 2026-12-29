/** Het herstelblad: de code lezen van een foto, en een nieuw blad maken in plaats van het oude. */
import { drukAf } from "./afdrukken.js";
import { $, api, busy, DEVICE, formMsg, NATIVE, root } from "./basis.js";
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

// ───────── Klopt je blad? ─────────

/** De uitslag in gewone woorden: kop, uitleg, en of er een nieuw blad nodig is (proefBlad in src/console/herstelsleutel.ts). */
const PROEF = {
  ok: () => ["Je blad klopt", "Met de sleutel op je blad haalden we net je instellingen uit je opslag. Op een nieuwe telefoon is alles dus zo terug.", false],
  deels: ({ open, plekken }) => ["Je blad werkt, maar niet overal", `Het opent ${open} van de ${plekken} opslagplaatsen. Met een nieuw afgedrukt blad werken ze allemaal.`, true],
  opslag: () => ["De sleutel klopt, de opslag niet", "We kwamen met dit blad niet bij je back-ups. Heb je verbinding? Druk het blad dan opnieuw af, want de toegang tot je opslag is veranderd.", true],
  ander: () => ["Dit is een ander blad", "Dit is het blad van een andere cloud, of een oud blad. Pak je nieuwste, of maak hier een nieuw blad.", false],
};
/** Doet wat een nieuwe telefoon zou doen, zonder iets te veranderen. Vanuit de zelfcontrole in je cloud, of vanaf je herstelsleutel. */
export function renderBladProef() {
  pagina(`<h1>Klopt je herstelblad?</h1>
    <p class="lead">Pak het blad erbij. We halen er je instellingen mee op, zoals een nieuwe telefoon dat zou doen. Er verandert niets.</p>
    <form class="fields" id="f">
      <input type="file" id="foto" accept="image/*" capture="environment" hidden>
      <div class="actions" style="margin:0"><button type="button" class="btn primary" id="maak">${NATIVE ? "Maak een foto van de code" : "Kies een foto van de code"}</button><button type="button" class="btn quiet" id="typ">Liever overtypen</button></div>
      <p class="muted" style="margin:0"><small>De foto blijft op ${DEVICE}, en gaat daarna weg.</small></p>
      <div class="fields" id="zelf" hidden><label>Herstelsleutel<input name="key" placeholder="8 groepen van 8 tekens" autocomplete="off" autocapitalize="off" spellcheck="false"><small>Spaties maken niet uit.</small></label>
        <div><button class="btn">Controleren</button></div></div>
      <p class="msg" role="status"></p>
    </form>`);
  const f = $("#f"), foto = $("#foto"), knop = $("#maak");
  const proef = async (bij, wat) => { try { toonProef(await busy(bij, async () => api("/api/blad/proef", { method: "POST", body: await wat() }))); } catch (err) { formMsg(f, err.message); } };
  knop.onclick = () => foto.click();
  foto.onchange = () => { const b = foto.files[0]; foto.value = ""; if (b) { formMsg(f, "", true); void proef(knop, async () => ({ blad: await leesBlad(b) })); } };
  $("#typ").onclick = () => { $("#zelf").hidden = false; f.key.focus(); };
  f.onsubmit = (e) => { e.preventDefault(); void proef($("button.btn:not([type])", f), async () => ({ sleutel: f.key.value })); };
}
async function toonProef(r) {
  const [kop, zin, nieuw] = PROEF[r.code](r.n), sluit = typeof window.EigenNative?.sluit === "function";
  zetConfig(await api("/api/config"));
  pagina(`<h1>${kop}</h1><p class="lead">${zin}</p>
    <div class="next">${nieuw ? `<a class="btn primary" href="/api/recovery-sheet" target="_blank" rel="noopener">Blad opnieuw afdrukken</a>` : ""}<button class="btn ${nieuw ? "" : "primary"}" id="ok">${sluit ? "Terug naar je cloud" : "Klaar"}</button>${r.stand === "goed" ? "" : `<button class="btn quiet" id="weer">Nog een keer</button>`}</div>`);
  $("#ok").onclick = () => (sluit ? window.EigenNative.sluit() : goHash(""));
  if ($("#weer")) $("#weer").onclick = () => renderBladProef();
}
