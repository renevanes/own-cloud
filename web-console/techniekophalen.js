/** De beperkte kluis van het technisch beheer ophalen, met een code uit de cloud. */
import { $, api, busy, DEVICE, esc, formMsg, root } from "./basis.js";
import { vaultBody } from "./kluis.js";
import { boot } from "./scherm.js";
import { state } from "./stand.js";
import { goHash } from "./terug.js";

export function renderTechniekOphalen(adres = "", code = "") {
  const klaar = !!adres && !!code;
  root.innerHTML = `<section class="center" style="max-width:620px">
    <h1>Technisch beheer in Beheer</h1>
    <p class="lead">${klaar ? `Daarna kun je ${esc(adres)} weer laten draaien vanaf ${DEVICE}.` : "Maak eerst een code. Open de cloud, ga naar Technisch beheer, en kies Een code voor je kluis."}</p>
    <p class="muted">Deze kluis kan minder dan die van de eigenaar: geen hoofdsleutel, geen herstelblad, geen mail en geen bestanden.</p>
    <form class="fields" id="f">
      <div class="fields" id="wat" ${klaar ? "hidden" : ""}>
        <label>Adres van de cloud<input name="adres" placeholder="Bijvoorbeeld cloud.jouwnaam.nl" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(adres)}" required></label>
        <label>Code<input name="code" placeholder="Bijv. ABCDE-FGHJK" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="14" value="${esc(code)}" required></label>
      </div>
      <h2 style="margin:0">Kluis op ${DEVICE}</h2>
      <p class="muted" style="margin:0">Kies een wachtwoordzin die je nergens anders gebruikt, bijvoorbeeld vier losse woorden. Deze kluis heeft geen herstelblad.</p>
      <div class="row"><label>Wachtwoordzin<input type="password" name="pass" minlength="12" autocomplete="new-password" required></label>
        <label>Nog een keer<input type="password" name="pass2" minlength="12" autocomplete="new-password" required></label></div>
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Zet deze kluis op ${DEVICE}</button><button type="button" class="btn quiet" id="back">Terug</button></div>
    </form></section>`;
  const f = $("#f");
  $("#back").onclick = () => goHash(state.vault ? "" : "herstellen");
  f.onsubmit = async (e) => {
    e.preventDefault();
    formMsg(f, "", true);
    try {
      const slot = vaultBody(f);
      if (slot.useKey) throw new Error("Kies een wachtwoordzin. Deze kluis heeft geen herstelblad.");
      await busy($("button.primary", f), () => api("/api/setup/techniek", { method: "POST", body: { adres: f.adres.value, code: f.code.value, ...slot } }));
      location.hash = ""; boot();
    } catch (err) { formMsg(f, err.message); $("#wat").hidden = false; }
  };
}
