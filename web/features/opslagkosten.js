import { bytes } from "/shared/weergave.js";
import { eur as bedrag } from "./profielschuiven.js";

/**
 * Boven aan Opslag en kosten: wat je cloud nu kost en straks, je grens, en een profiel voor je opslag met wat het scheelt. Rekenen doet de server
 * (src/cluster/opslagkosten.ts). Weet hij een prijs niet, dan staat dat er, en geen bedrag.
 */
const UITLEG = {
  0: "Alles blijft op je servers en in gewone opslag. Alles opent meteen.",
  1: "Wat groter is dan 1 MB en een jaar niet open was, gaat van je servers af en in goedkopere opslag als dat echt scheelt. Een oud groot bestand opent de eerste keer trager.",
  2: "Wat groter is dan 1 MB en 90 dagen niet open was, gaat van je servers af en in goedkopere opslag als dat echt scheelt. Een oud groot bestand opent de eerste keer trager.",
  3: "Wat groter is dan 1 MB en 30 dagen niet open was, gaat van je servers af en in goedkopere opslag als dat echt scheelt. Je merkt vaker dat een groot bestand trager opent.",
};
const NAAM = { 0: "Alles bij de hand", 1: "Na een jaar", 2: "Na drie maanden", 3: "Na een maand" };
const KOSTEN = "#instellingen/kosten";
const eur = (n) => bedrag(n).replace(" ", "\u00a0");

export function maakOpslagKosten({ api, esc, root, klaar }) {
  const pad = "/api/cluster/opslagkosten"; let k = null;
  const zuinig = () => k.profielen.at(-1).trede;

  function straks() {
    if (!k.bekend) return k.schijfOnbekend ? "Van een schijf is de grootte of de prijs niet bekend. Die telt niet als 25 GB mee, en wat het straks kost is niet te zeggen." : "Niet van alles is de prijs in euro's bekend. Het echte bedrag ligt hoger, en wat het straks kost is niet te zeggen.";
    if (k.straks === null) return k.meet ? "Over een paar dagen weet je cloud hoe hard hij groeit, en wat hij straks kost." : "Wat het straks kost, is nog niet te zeggen.";
    if (k.straks - k.bedrag < 0.5) return "Als het zo doorgaat, blijft dat het komende half jaar ongeveer gelijk.";
    return `Als het zo doorgaat, is dat over een half jaar ongeveer <b>${eur(k.straks)}</b>.${k.grens.bedrag !== null && k.straks > k.grens.bedrag && k.bedrag <= k.grens.bedrag ? " Dan kom je boven je grens." : ""}`;
  }
  const grens = () => (k.grens.bedrag === null ? `Je hebt nog geen grens. <a href="${KOSTEN}">Grens kiezen</a>` : k.grens.bevestigd ? `Je grens is <a href="${KOSTEN}">${eur(k.grens.bedrag)}</a>.` : `Je grens van ${eur(k.grens.bedrag)} is nog niet bevestigd. <a href="${KOSTEN}">Grens bevestigen</a>`);
  const vol = () => (!k.vol ? "" : `<p class="note" role="status">${k.vol.naam ? (k.vol.dagen < 2 ? `${esc(k.vol.naam)} is bijna vol.` : `${esc(k.vol.naam)} is over ongeveer ${k.vol.dagen} dagen vol.`) : k.vol.dagen < 2 ? "Je server is bijna vol." : `Je server is over ongeveer ${k.vol.dagen} dagen vol.`}</p>`);
  const waar = () => `${k.plekken > 1 ? `Je opslag staat op ${k.plekken} plekken buiten je servers.` : "Je opslag staat op één plek buiten je servers."}${k.goedkoper.bytes ? ` ${bytes(k.goedkoper.bytes)} aan oude bestanden staat goedkoper.` : ""}`;

  function kop() {
    if (!k?.enabled) return "";
    return `<div class="kosten-kop" data-opslagkosten>${k.bedrag === null ? `<p class="muted">De kosten zijn nog niet bekend. Kijk over een kwartier nog eens.</p>` : `<p><b>${eur(k.bedrag)}</b> ${k.btw ? "per maand voor je hele cloud, met btw" : "per maand voor je hele cloud, zonder btw"}</p><p>${grens()}</p><p>${straks()}</p>`}${vol()}<p class="muted">${waar()}</p></div>`;
  }

  /** Wat een profiel scheelt met hoe het nu staat, voor de bestanden die er nu zijn. */
  function scheelt(p) {
    if (!k.gerekend) return "Je cloud rekent nog uit wat dit scheelt.";
    if (p.verschil === null) return "Wat dit scheelt is niet bekend, want er mist een prijs.";
    if (Math.abs(p.verschil) < 0.01) return "Kost voor jouw bestanden evenveel als nu.";
    const naar = k.bekend && k.bedrag !== null ? k.bedrag + p.verschil : null;
    if (naar !== null) return p.verschil < 0 ? `Je cloud kost dan ongeveer ${eur(naar)} per maand, ${eur(-p.verschil)} minder dan nu.` : `Je cloud kost dan ongeveer ${eur(naar)} per maand, ${eur(p.verschil)} meer dan nu.`;
    return p.verschil < 0 ? `Scheelt ongeveer ${eur(-p.verschil)} per maand.` : `Kost ongeveer ${eur(p.verschil)} per maand meer.`;
  }
  const nu = () => k.profielen.find((p) => p.trede === k.trede);
  function profiel() {
    if (!k?.enabled) return "";
    const eigen = k.trede !== null && !nu(), a = k.archief;
    return `<h3 data-teken="recht" data-state="${nu() ? NAAM[k.trede] : eigen ? "Volgens je profiel" : "Vanzelf"}">Profiel voor je opslag</h3><form class="form os-profiel">
      ${k.trede === null ? !k.telt ? "" : `<p>Je koos nog niets. Grote bestanden die je drie maanden niet opende, gaan dan van je servers af.</p>` : eigen ? `<p>Je koos bij Profiel dat oude bestanden na een jaar goedkoper gaan staan.</p>` : ""}
      ${k.telt ? "" : `<p class="note">Vanzelf ruimte maken staat niet aan. Dit profiel telt pas als je dat aanzet.</p>`}
      ${k.profielen.map((p) => `<label class="check os-wijze"><input type="radio" name="trede" value="${p.trede}" ${p.trede === k.trede ? "checked" : ""}><span>${NAAM[p.trede]}<small>${UITLEG[p.trede]}</small><small><b>${scheelt(p)}</b></small></span></label>`).join("")}
      ${a.kan ? `<div data-archief><label class="check os-wijze"><input type="checkbox" name="archief" ${a.aan ? "checked" : ""}><span>Ook één back-up in het archief<small>Je merkt dat niet: openen gaat via een andere kopie. Moet die back-up ooit terug, dan duurt dat uren. Zet je dit uit, dan blijft wat er al in het archief staat daar.${a.scheelt >= 0.01 ? ` Scheelt ongeveer ${eur(a.scheelt)} per maand voor elke 100 GB die erbij komt.` : ""}</small></span></label></div>` : ""}
      <p class="muted">Een map, bestand of soort waar je zelf iets voor koos, blijft zoals jij het wilde.</p><p class="error" role="alert"></p><button class="primary">Opslaan</button></form>`;
  }
  const toon = (f) => { const a = f?.querySelector("[data-archief]"); if (a) a.hidden = Number(f.elements.trede.value || -1) !== zuinig(); };
  root.addEventListener("change", (e) => { const f = e.target.closest(".os-profiel"); if (f) { toon(f); f.querySelector(".error").textContent = ""; } });
  root.addEventListener("submit", async (e) => {
    const f = e.target.closest(".os-profiel"); if (!f) return;
    e.preventDefault(); const knop = f.querySelector(".primary"), err = f.querySelector(".error"); err.textContent = "";
    if (!f.elements.trede.value) { err.textContent = "Kies eerst een profiel."; return; }
    knop.disabled = true; const trede = Number(f.elements.trede.value), vink = f.elements.archief;
    try { await api(pad, { method: "PUT", body: { trede, ...(vink && trede === zuinig() ? { archief: vink.checked } : {}) } }); await klaar("Opgeslagen. Je cloud gaat er rustig mee aan de slag."); }
    catch (x) { err.textContent = x.message; knop.disabled = false; }
  });
  return { kop, profiel, enabled: () => !!k?.enabled, teken: () => toon(root.querySelector(".os-profiel")),
    /** Lukt dit niet, bijvoorbeeld op een server met een oudere versie, dan blijft de rest van het scherm gewoon werken. */
    laad: async () => { k = await api(pad).catch(() => null); } };
}
/** Zo staat een keuze hier in de lijst met wat er veranderd is. */
export const opslagRegel = (r) => (r.wat === "opslagprofiel" ? { 0: "Profiel voor je opslag: Alles bij de hand", 1: "Profiel voor je opslag: Na een jaar", 2: "Profiel voor je opslag: Na drie maanden", 3: "Profiel voor je opslag: Na een maand" }[r.naar] : r.wat === "archiefkopie" ? (r.naar === "aan" ? "Eén back-up in het archief: aan" : "Eén back-up in het archief: uit") : null);
