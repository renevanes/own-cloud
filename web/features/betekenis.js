import { blokStand } from "/shared/binnen.js";
import { bytes } from "/shared/weergave.js";

/**
 * Notities zoeken op betekenis (src/betekenis). Het zoeken zelf gaat via het gewone zoekveld bij Notities, de zoekbalk en de assistent;
 * hier staat het aanzetten, hoe ver het is, en de regel onder het zoekveld zolang het nog uit staat of bezig is.
 */
export function createBetekenis({ api, esc, section }) {
  const root = section("betekenis", "Notities zoeken op betekenis"), veld = document.querySelector("#noteSearch");
  const regel = document.createElement("p"); regel.className = "muted"; regel.id = "betekenisRegel"; regel.hidden = true; veld.closest(".files-head").after(regel);
  let s = null, volgt, scherm = false, vers = 0;

  const laad = async () => { try { s = await api("/api/betekenis"); } catch { s = null; } }; // oudere cloud: dan zoekt hij zoals eerst
  const bezig = () => s && (s.stand === "ophalen" || (s.stand === "klaar" && s.gelezen < s.totaal));
  const ver = () => s.stand === "ophalen" ? `Het zoekmodel wordt opgehaald, ${Math.floor((s.deel || 0) * 100)}%.` : s.stand === "fout" ? s.fout
    : s.gelezen < s.totaal ? `${s.gelezen} van je ${s.totaal} notities zijn gelezen. Dit gaat vanzelf verder.` : "Al je notities zijn gelezen.";

  async function zet(aan, knop, fout) {
    knop.disabled = true;
    try { await api("/api/betekenis", { method: "PUT", body: { aan } }); await laad(); teken(); volg(); }
    catch (err) { knop.disabled = false; fout.textContent = err.message; }
  }
  function tekenRegel() {
    regel.hidden = !s || !veld.value.trim() || (s.stand === "uit" ? !s.eigenaar || !s.past : !bezig() && s.stand !== "fout");
    if (regel.hidden) return;
    regel.innerHTML = s.stand === "uit" ? `Je kunt notities ook vinden als je andere woorden gebruikt. <button type="button" class="link">Aanzetten</button> <span class="error" role="alert"></span>` : esc(ver());
    const knop = regel.querySelector("button"); if (knop) knop.onclick = () => zet(true, knop, regel.querySelector(".error"));
  }
  function tekenScherm() {
    if (!scherm) return;
    if (!s) { root.innerHTML = "<h3>Notities zoeken op betekenis</h3><p>Je servers worden nog bijgewerkt. Dit kan daarna.</p>"; return; }
    const uit = s.stand === "uit"; blokStand(root, uit ? "Uit" : "Aan");
    root.innerHTML = `<h3>Notities zoeken op betekenis</h3>
      <p>Zoek je op cadeau voor mijn vader, dan vind je ook je notitie over papa's verjaardag. Je cloud leest je notities zelf; ze gaan nergens anders heen. De assistent vindt ze zo ook beter. Notities in de Kluis doen niet mee.</p>
      ${uit ? "" : `<p role="status">${esc(ver())}</p>`}
      ${!s.eigenaar ? (uit ? "<p>De eigenaar van deze cloud kan dit aanzetten.</p>" : "") : uit && !s.past ? "<p>Deze server heeft hier te weinig geheugen voor.</p>"
        : `<p class="muted">${uit ? `Je cloud haalt eerst een zoekmodel op (${bytes(s.grootte)}). Daarna leest hij op de achtergrond alle notities.` : "Zet je het uit, dan wissen we het zoekmodel en wat het van je notities onthield. Je notities blijven staan."}</p>
        <div class="row-actions"><button type="button" class="${uit ? "primary" : "ghost"}">${uit ? "Aanzetten" : "Uitzetten"}</button></div>`}<p class="error" role="alert"></p>`;
    const knop = root.querySelector("button"); if (knop) knop.onclick = () => zet(uit, knop, root.querySelector(".error"));
  }
  const teken = () => { tekenRegel(); tekenScherm(); };
  function volg() {
    clearTimeout(volgt);
    if (bezig() && ((scherm && !root.hidden) || !regel.hidden)) volgt = setTimeout(async () => { await laad(); teken(); volg(); }, 4000);
  }
  veld.addEventListener("input", async () => {
    if (veld.value.trim() && Date.now() - vers > 30_000) { vers = Date.now(); await laad(); }
    tekenRegel(); volg();
  });
  return { async settings(naam) { scherm = naam === "betekenis"; if (!scherm) return; await laad(); teken(); volg(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c) => createBetekenis(c), instellingen: (d, naam) => d.settings(naam) };
