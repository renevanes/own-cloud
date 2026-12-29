import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";
import { SKINNAMEN } from "./thema.js";

/**
 * De plank Stijlen in Meer: kiezen hoe de app eruitziet, met van elke stijl een plaatje.
 *
 *   #meer/stijlen       alle stijlen
 *   #meer/stijl-atlas   één stijl: drie schermen, en de knop om hem te gebruiken
 *
 * Een paar stijlen zitten in de app zelf (web/shared/skins.css), de rest zijn losse pakketten met een eigen versie (stijlen/, src/stijlen). Een pakket dat nog niet
 * in je cloud staat, komt binnen zodra je het kiest. Bewaren doet features/thema.js.
 * De plaatjes maakt scripts/stijlbeelden.mjs.
 */
const EIGEN = {
  strak: "Rustig en licht, met dunne lijnen. Zo ziet de app eruit als je niets kiest.",
  vlak: "Zachte vlakken en ronde knoppen, zonder lijnen en schaduwen.",
  glas: "Matglas over een zacht verloop van kleur.",
  relief: "Knoppen en kaarten liggen als een zacht kussen op het scherm.",
  strip: "Dikke lijnen en harde schaduwen, zoals in een stripboek.",
  klassiek: "Rechte hoeken en randen, zoals programma's er vroeger uitzagen.",
};
const SCHERMEN = { vandaag: "Vandaag", mail: "Mail", agenda: "Agenda" };

function maak({ esc }, { thema }) {
  const plek = document.querySelector("#meerStijlen"); let lijst = null, fout = "", winkelDicht = false, hier = "", bezig = false, staat = "";
  /** Alleen wat anders is tekenen: anders verdwijnt een stijl onder je vinger, elke keer dat de lijst opnieuw binnenkomt. */
  const zet = (html) => { if (html !== staat) plek.innerHTML = staat = html; };

  const eigen = () => Object.keys(EIGEN).map((id) => ({ id, naam: SKINNAMEN[id], over: EIGEN[id], beelden: Object.fromEntries(Object.keys(SCHERMEN).map((s) => [s, `/beelden/stijlen/${id}-${s}.webp`])) }));
  async function haal() {
    try { const { stijlen, dicht } = await thema.plank(); fout = ""; winkelDicht = dicht; lijst = [...stijlen, ...eigen()]; } catch (err) { fout = err.message; lijst ??= eigen(); }
  }
  const beeld = (s, scherm, alt) => (s.beelden[scherm] ? `<img src="${esc(s.beelden[scherm])}" alt="${alt}" width="390" height="760" loading="lazy" decoding="async">` : "");

  function plank() {
    const nu = thema.stijl();
    zet(`<h2>Stijlen</h2><p class="muted">Tik op een stijl om hem te bekijken. Er komen er vanzelf bij. De kleuren kies je apart, bij <a href="#instellingen/thema">Thema</a>.</p>${fout ? `<p class="error" role="alert">${esc(fout)}</p>` : winkelDicht ? '<p class="note">Nieuwe stijlen zijn nu niet op te halen. Hieronder staat wat je cloud al heeft.</p>' : ""}
      <ul class="stijl-plank">${lijst.map((s) => `<li><a href="#meer/stijl-${esc(s.id)}" ${s.id === nu ? 'aria-current="true"' : ""}><span class="stijl-beeld">${beeld(s, "vandaag", "")}</span><b>${esc(s.naam)}</b>${s.id === nu ? `<small>${icoon("vink", "klein")} In gebruik</small>` : ""}</a></li>`).join("")}</ul>`);
  }
  function een() {
    const s = lijst.find((x) => x.id === hier), vast = thema.stijlVast();
    if (!s) { zet(`<h2>Stijlen</h2><p>${esc(fout || "Deze stijl is er niet in jouw cloud.")}</p><p><a class="btn" href="#meer/stijlen">Alle stijlen</a></p>`); return; }
    const aan = s.id === thema.stijl(), beter = s.nieuwer;
    const knop = (tekst, druk) => `<p class="app-doe"><button type="button" class="primary" data-gebruik data-geen-icoon ${bezig ? "disabled" : ""}>${bezig ? druk : tekst}</button></p>`;
    const versie = !s.versie ? "" : `<p class="muted"><small>Versie ${s.versie}. ${esc(s.nieuw ?? "")} ${s.heeft ? "" : "Je cloud haalt hem op zodra je hem kiest."}</small></p>`;
    zet(`<h2>${esc(s.naam)}</h2><p>${esc(s.over)}</p>
      <div class="stijl-platen" role="group" tabindex="0" aria-label="Zo ziet de app er dan uit">${Object.entries(SCHERMEN).map(([scherm, naam]) => beeld(s, scherm, naam)).join("")}</div>
      ${vast ? `<p class="note">${icoon("slot", "klein")} ${vast}</p>` : aan ? `<p class="stijl-aan" tabindex="-1">${icoon("vink")} Je gebruikt deze stijl</p>${beter ? `<p>Er is een nieuwe versie. ${esc(beter.nieuw ?? "")}</p>${knop("Bijwerken", "Bijwerken…")}` : ""}` : knop("Gebruiken", "Ophalen…")}${versie}
      <ul class="meer-group"><li><a class="meer-row" href="#instellingen/thema"><span class="grow">Kleuren en letters aanpassen</span>${icoon("rechts", "chev")}</a></li></ul>`);
  }
  const teken = () => { if (!lijst) zet('<h2>Stijlen</h2><p class="muted">Laden…</p>'); else if (hier) een(); else plank(); };

  async function kies(id, terug) {
    const vorige = thema.stijl(), pad = () => lijst.find((s) => s.id === id)?.pad, was = pad(); bezig = true; teken();
    await thema.kiesStijl(id); bezig = false; await haal(); teken();
    if (thema.stijl() !== id || (vorige === id && pad() === was)) return; // niet gelukt: de melding staat er al
    plek.querySelector(".stijl-aan")?.focus({ preventScroll: true });
    const { naam } = lijst.find((s) => s.id === id);
    if (vorige === id) melding(`${naam} is bijgewerkt.`);
    else if (!terug) melding(thema.alleenHier() ? `${naam} staat aan op dit apparaat.` : `${naam} staat aan, op al je apparaten.`, () => kies(vorige, true));
  }
  plek.addEventListener("click", (e) => { if (e.target.closest("[data-gebruik]")) void kies(hier); });
  window.addEventListener("stijl", () => { if (lijst && !plek.hidden && plek.offsetParent) teken(); });

  return {
    /** `sub` is wat er achter #meer/ staat. */
    past: (sub) => sub === "stijlen" || sub.startsWith("stijl-"),
    async show(sub) { hier = sub === "stijlen" ? "" : sub.slice("stijl-".length); teken(); await haal(); teken(); },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
