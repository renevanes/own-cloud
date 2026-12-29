/** Een cloud die al draait in Beheer zetten, met een code uit de cloud zelf (src/console/ophalen.ts). */
import { $, api, busy, DEVICE, esc, formMsg, root } from "./basis.js";
import { enrollAfterCreate, vaultBody, vaultFields } from "./kluis.js";
import { boot } from "./scherm.js";
import { state } from "./stand.js";
import { goHash } from "./terug.js";

const dag = (t) => new Date(t).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });

/** `adres` en `code` staan er al als je uit je cloud in de app komt. */
export function renderOphalen(adres = "", code = "") {
  const kluis = state.vault, klaar = !!adres && !!code;
  root.innerHTML = `<section class="center" style="max-width:620px">
    <h1>Je cloud in Beheer</h1>
    <p class="lead">${klaar ? `Daarna beheer je ${esc(adres)} vanaf ${DEVICE}, ook als er van je cloud niets meer over is.` : "Maak eerst een code. Open je cloud en ga naar Mijn cloud, Onderhoud en back-ups, Beheer in de app."}</p>
    <form class="fields" id="f">
      <div class="fields" id="wat" ${klaar ? "hidden" : ""}>
        <label>Adres van je cloud<input name="adres" placeholder="Bijvoorbeeld cloud.jouwnaam.nl" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(adres)}" required></label>
        <label>Code<input name="code" placeholder="Bijv. ABCDE-FGHJK" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="14" value="${esc(code)}" required></label>
      </div>
      ${kluis ? "" : vaultFields(`Kluis op ${DEVICE}`)}
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Zet mijn cloud in Beheer</button><button type="button" class="btn quiet" id="back">Terug</button></div>
    </form>
    <div class="panel" id="blad" hidden></div></section>`;
  const f = $("#f");
  $("#back").onclick = () => goHash(kluis ? "" : "herstellen");
  const stuur = async (knop, toch = false) => {
    formMsg(f, "", true);
    try {
      const lijf = { adres: f.adres.value, code: f.code.value, toch }, slot = kluis ? {} : vaultBody(f);
      await busy(knop, async () => {
        await api(kluis ? "/api/cloud/ophalen" : "/api/setup/ophalen", { method: "POST", body: { ...lijf, ...slot } });
        if (!kluis) await enrollAfterCreate(slot);
      });
      location.hash = kluis ? "" : "herstelsleutel"; boot();
    } catch (err) {
      if (err.data?.blad !== undefined) return vraag(err.data.blad);
      formMsg(f, err.message); $("#wat").hidden = false;
    }
  };
  /** Er is al een blad van een ander toestel: dat scannen is beter dan een tweede maken. */
  function vraag(at) {
    f.hidden = true; const p = $("#blad"); p.hidden = false;
    p.innerHTML = `<h2 style="margin-top:0">Je hebt al een herstelblad</h2>
      <p>${at ? `Je maakte het op ${dag(at)}. ` : ""}${kluis ? "Ga je door, dan geldt vanaf nu het blad van deze kluis. Het andere haalt je cloud daarna niet meer terug." : "Heb je het nog, maak er dan een foto van. Dan staat alles hier, en blijft dat blad gelden. Ben je het kwijt, maak dan een nieuw. Het oude blad haalt je cloud daarna niet meer terug."}</p>
      <div class="actions" style="margin:0">${kluis ? "" : `<button type="button" class="btn primary" id="scanblad">Ik heb het blad nog</button>`}<button type="button" class="btn" id="toch">${kluis ? "Doorgaan" : "Nieuw blad maken"}</button></div>`;
    if ($("#scanblad")) $("#scanblad").onclick = () => goHash("herstellen");
    $("#toch").onclick = async (e) => { await stuur(e.target, true); f.hidden = false; p.hidden = true; };
  }
  f.onsubmit = (e) => { e.preventDefault(); void stuur($("button.primary", f)); };
}
