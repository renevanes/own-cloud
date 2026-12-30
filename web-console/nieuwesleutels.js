/** Na een inbraak: een nieuwe opslag en een nieuw wachtwoord klaarzetten, en dan pas je cloud laten beginnen (src/console/nieuwesleutels.ts). */
import { $, api, busy, esc, eur, formMsg, root } from "./basis.js";
import { zetTimer } from "./stand.js";
import { koppelSleutel, sleutelUit, sleutelVak } from "./sterkesleutel.js";

const keuze = { id: "", plek: "", anders: false };
const blad = (kop, lead, inhoud) => { root.innerHTML = `<section class="center" style="max-width:620px"><h1>${kop}</h1><p class="lead">${lead}</p>${inhoud}</section>`; };
const TERUG = `<button type="button" class="btn quiet" id="back">Terug</button>`;

/** `terug`: het scherm hiervoor. `begin(wachtwoord)`: starten; een fout komt hier op het scherm. */
export async function klaarzetten(terug, begin) {
  const n = await api("/api/verder/nieuw");
  if (n.bezig && !n.bezig.fout && !n.bezig.klaar) return loopt(n, terug, begin);
  if (n.opslag.length) return wachtwoord(terug, begin);
  opslag(n, terug, begin);
}

function opslag(n, terug, begin) {
  const a = n.aanbod.find((x) => x.id === keuze.id) ?? n.aanbod[0], plek = a.plekken.find((p) => p.id === keuze.plek) ?? a.plekken[0];
  Object.assign(keuze, { id: a.id, plek: plek.id });
  const kies = (naam, lijst, nu) => `<select name="${naam}">${lijst.map((x) => `<option value="${esc(x.id)}" ${x.id === nu ? "selected" : ""}>${esc(x.naam)}</option>`).join("")}</select>`;
  blad("Een nieuwe opslag", "Hier komt alles in te staan, op slot met een nieuwe sleutel. Je oude opslag blijft zoals hij is.", `<form class="fields" id="f">
      <label>Aanbieder${kies("id", n.aanbod, a.id)}</label>
      <label>Locatie${kies("plek", a.plekken, plek.id)}</label>
      ${a.prijs ? `<p class="muted" style="margin:0">${a.btw ? `Ongeveer ${eur(a.prijs.euro)} per ${a.prijs.gb} GB per maand, zonder btw.` : `Ongeveer ${eur(a.prijs.euro)} per ${a.prijs.gb} GB per maand.`}</p>` : ""}
      ${sleutelVak(a, null, keuze.anders)}
      <p class="msg ${n.bezig?.fout ? "err" : ""}" role="${n.bezig?.fout ? "alert" : "status"}">${esc(n.bezig?.fout ?? "")}</p>
      <div class="actions" style="margin:0"><button class="btn primary">Opslag maken</button>${TERUG}</div>
    </form>`);
  const f = $("#f"), opnieuw = () => opslag({ ...n, bezig: null }, terug, begin);
  $("#back").onclick = terug;
  f.id.onchange = () => { Object.assign(keuze, { id: f.id.value, plek: "", anders: false }); opnieuw(); };
  f.plek.onchange = () => { keuze.plek = f.plek.value; };
  koppelSleutel(f, a, () => { keuze.anders = true; opnieuw(); }, () => klaarzetten(terug, begin));
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true);
    try { await busy($("button.primary", f), () => api("/api/verder/opslag", { method: "POST", body: { id: a.id, plek: f.plek.value, velden: sleutelUit(f, a, keuze.anders).velden } })); await klaarzetten(terug, begin); }
    catch (err) { formMsg(f, err.message); }
  };
}

function loopt(n, terug, begin) {
  const b = n.bezig;
  blad("Bezig met je opslag", `<span role="status">${esc(b.naam)} in ${esc(b.plek)} wordt klaargezet. ${n.aanbod.find((x) => x.id === b.aanbieder)?.traag ? "Dat kan een halfuur duren." : "Dat duurt meestal een paar minuten."} Houd Beheer open.</span>`, `<progress aria-label="Bezig met je opslag"></progress>`);
  const klok = setInterval(async () => {
    if (location.hash !== "#verder") return clearInterval(klok);
    const nu = await api("/api/verder/nieuw").catch(() => null);
    if (nu?.bezig && !nu.bezig.fout && !nu.bezig.klaar) return;
    if (nu && location.hash === "#verder") { clearInterval(klok); await klaarzetten(terug, begin); }
  }, 2000);
  zetTimer(klok);
}

function wachtwoord(terug, begin) {
  blad("Een nieuw wachtwoord", "Je nieuwe opslag staat klaar. Kies nu een wachtwoord dat je nog nergens gebruikt. Iedereen moet straks opnieuw inloggen.", `<form class="fields" id="f">
      <label>Nieuw wachtwoord voor je cloud<input type="password" name="w" minlength="10" autocomplete="new-password" required><small>Minstens 10 tekens.</small></label>
      <label>Nog een keer<input type="password" name="w2" minlength="10" autocomplete="new-password" required></label>
      <details class="adv"><summary>Wat er daarna nog moet</summary><ul><li>Druk een nieuw herstelblad af. Op het oude staat je oude opslag.</li><li>Vervang de sleutels die je cloud nog heeft, zoals die van je domein.</li><li>Trek bij je aanbieders de oude sleutels in.</li></ul></details>
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Hier verder</button>${TERUG}</div>
    </form>`);
  const f = $("#f"); $("#back").onclick = terug;
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true);
    if (f.w.value !== f.w2.value) return formMsg(f, "De twee wachtwoorden zijn niet hetzelfde.");
    try { await begin(f.w.value, $("button.primary", f)); } catch (err) { formMsg(f, err.message); }
  };
}

/** In het overzicht, zolang er na een nieuwe start nog iets overkomt. Dat het herstelblad niet meer past, zegt keyReminder (stappen.js). */
export const nieuwNoot = (s) => {
  const over = s.live?.vorige, n = over?.bestanden;
  return over ? `<p class="note" role="status">${n ? n === 1 ? "Er komt nog 1 bestand over uit je vorige opslag." : `Er komen nog ${n.toLocaleString("nl-NL")} bestanden over uit je vorige opslag.` : "Je cloud zet alles in je nieuwe opslag."} Laat je oude opslag staan tot dit klaar is.</p>` : "";
};
