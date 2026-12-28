import { icoon } from "/shared/iconen.js";
import { blokStand } from "/shared/binnen.js";
import { bytes } from "/shared/weergave.js";

/**
 * Foto's zoeken op wat erop staat (src/photos/inhoud). Het zoeken zelf gaat via het gewone zoekveld bij Foto's en de zoekbalk;
 * hier staat het aanzetten, hoe ver het is, en de regel onder het zoekveld zolang het nog uit staat of bezig is.
 */
export function createFotozoeken({ api, esc, section }) {
  const root = section("fotozoeken", "Foto's zoeken op inhoud"), veld = document.querySelector("#photoTextSearch");
  const regel = document.createElement("p"); regel.className = "muted foto-zoekregel"; regel.id = "fotoZoekregel"; regel.hidden = true; veld.after(regel);
  let s = null, volgt, scherm = false;

  const laad = async () => { try { s = await api("/api/fotozoeken"); } catch { s = null; } }; // oudere cloud: dan zoekt hij zoals eerst
  const bezig = () => s && (s.stand === "ophalen" || (s.stand === "klaar" && s.bekeken < s.totaal));
  const ver = () => s.stand === "ophalen" ? `Het zoekmodel wordt opgehaald, ${Math.floor((s.deel || 0) * 100)}%.` : s.stand === "fout" ? s.fout
    : s.bekeken < s.totaal ? `${s.bekeken} van je ${s.totaal} foto's zijn bekeken. Dit gaat vanzelf verder.` : "Al je foto's zijn bekeken.";

  async function zet(aan, knop, fout) {
    knop.disabled = true;
    try { await api("/api/fotozoeken", { method: "PUT", body: { aan } }); await laad(); teken(); volg(); }
    catch (err) { knop.disabled = false; fout.textContent = err.message; }
  }

  function tekenRegel() {
    const klaar = !s || (s.stand === "klaar" && !bezig()), kan = s?.eigenaar && s.past;
    regel.hidden = klaar || !veld.value.trim() || (s.stand === "uit" && !kan);
    if (regel.hidden) return;
    regel.innerHTML = s.stand === "uit" ? `Je kunt ook zoeken op wat er op je foto's staat, zoals strand of taart. <button type="button" class="link">Aanzetten</button> <span class="error" role="alert"></span>` : esc(ver());
    const knop = regel.querySelector("button"); if (knop) knop.onclick = () => zet(true, knop, regel.querySelector(".error"));
  }
  function tekenScherm() {
    if (!scherm) return;
    if (!s) { root.innerHTML = "<h3>Foto's zoeken op inhoud</h3><p>Je servers worden nog bijgewerkt. Dit kan daarna.</p>"; return; }
    const uit = s.stand === "uit"; blokStand(root, uit ? "Uit" : "Aan");
    root.innerHTML = `<h3>Foto's zoeken op inhoud</h3>
      <p>Zoek bij Foto's op wat je ziet, zoals strand, taart of rode fiets. Je cloud bekijkt je foto's zelf; ze gaan nergens anders heen. Personen herkennen is iets anders: dat zet je aan bij Foto's, Personen.</p>
      ${uit ? "" : `<p role="status">${esc(ver())}</p>`}
      ${!s.eigenaar ? (uit ? "<p>De eigenaar van deze cloud kan dit aanzetten.</p>" : "") : uit && !s.past ? "<p>Deze server heeft hier te weinig geheugen voor.</p>"
        : `<p class="muted">${uit ? `Je cloud haalt eerst een zoekmodel op (${bytes(s.grootte)}). Daarna bekijkt hij op de achtergrond al je foto's.` : "Zet je het uit, dan wissen we het zoekmodel en wat het van je foto's onthield. Je foto's blijven staan."}</p>
        <div class="row-actions"><button type="button" class="${uit ? "primary" : "ghost"}">${uit ? "Aanzetten" : "Uitzetten"}</button></div>`}<p class="error" role="alert"></p>`;
    const knop = root.querySelector("button"); if (knop) knop.onclick = () => zet(uit, knop, root.querySelector(".error"));
  }
  const teken = () => { tekenRegel(); tekenScherm(); };
  function volg() {
    clearTimeout(volgt);
    if (bezig() && ((scherm && !root.hidden) || !regel.hidden)) volgt = setTimeout(async () => { await laad(); teken(); volg(); }, 4000);
  }

  let vers = 0;
  veld.addEventListener("input", async () => {
    if (veld.value.trim() && Date.now() - vers > 30_000) { vers = Date.now(); await laad(); }
    tekenRegel(); volg();
  });
  return { async settings(naam) { scherm = naam === "fotozoeken"; if (!scherm) return; await laad(); teken(); volg(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. Het zoekveld is van Foto's, dus dat moet er al zijn. */
export const onderdeel = { maak: (c, delen) => { void delen.photos; return createFotozoeken(c); }, instellingen: (d, naam) => d.settings(naam) };
