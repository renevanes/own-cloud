import { SOEV_CSS, afhankelijkHtml, inGebruik, koppelSoev, metenHtml, nuHtml, vergelijkHtml } from "/shared/soevereiniteit.js";
import { zoekLijst } from "/shared/zoeklijst.js";
import { foldSections } from "./fold.js";

/** Soevereiniteit: wie er macht heeft over je cloud, hoe andere aanbieders het doen en waar je verder van afhankelijk bent. */
export function createSoevereiniteit({ api, esc, section }) {
  const root = section("soevereiniteit", "Soevereiniteit"), fold = {}, zoek = {};
  const stijl = document.createElement("style"); stijl.textContent = SOEV_CSS; document.head.append(stijl);
  koppelSoev(root);
  async function render() {
    root.innerHTML = `<h2>Soevereiniteit</h2><p class="muted">Ophalen…</p>`;
    let nu;
    try { const c = await api("/api/cluster/status"); nu = nuHtml(inGebruik(c.enabled ? c : {})); } catch (e) { nu = `<p class="error" role="alert">${esc(e.message)}</p>`; }
    root.innerHTML = `<h2>Soevereiniteit</h2>${nu}
      <h3>Vergelijk aanbieders</h3>${vergelijkHtml()}
      <h3>Ook van afhankelijk</h3><p class="muted">Dit gebruikt elke Eigen Cloud, welke aanbieder je ook kiest.</p>${afhankelijkHtml()}
      <h3>Hoe we meten</h3>${metenHtml()}`;
    zoekLijst(root.querySelector("[data-vergelijk]"), { per: 6, onthoud: zoek });
    foldSections(root, fold);
  }
  return { show: (name) => (name === "soevereiniteit" ? render() : undefined) };
}

export const onderdeel = { maak: createSoevereiniteit, instellingen: (deel, naam) => deel.show(naam) };
