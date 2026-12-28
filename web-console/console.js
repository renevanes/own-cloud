// Eigen Cloud — beheerconsole: wat er gebeurt als de pagina opent. De schermen staan elk in een eigen bestand (scherm.js kiest).
import { MAP_CSS } from "/shared/europe.js";
import { hulpLink } from "/shared/hulplink.js";
import { vulIconen } from "/shared/iconen.js";
import { volgKnoppen } from "/shared/knopiconen.js";
import { SOEV_CSS } from "/shared/soevereiniteit.js";
import { $, api, root } from "./basis.js";
import { NODIG_CSS } from "./nodig.js";
import { startProbleem } from "./probleem.js";
import { boot, render } from "./scherm.js";
import { state } from "./stand.js";
import { goBack, updateBackBtn } from "./terug.js";

vulIconen();
volgKnoppen();
startProbleem();
document.head.insertAdjacentHTML("beforeend", `<style>${MAP_CSS}${NODIG_CSS}${SOEV_CSS}</style>`);

// Weergave en regio (licht of donker, zwart, tekstgrootte, klok …), zelfde als in de cloud: web/shared/weergave.js.
import("/shared/weergave.js").then((w) => {
  $("#viewBtn")?.addEventListener("click", () => {
    const dlg = document.createElement("dialog");
    dlg.className = "confirm wdlg";
    dlg.innerHTML = `<h2>Weergave en regio</h2><div id="wBox"></div><div class="row"><button class="btn primary" data-r="ok">Klaar</button></div>`;
    document.body.append(dlg);
    const box = dlg.querySelector("#wBox");
    box.innerHTML = w.formulier({ metTaal: true });
    w.koppel(box);
    dlg.showModal();
    dlg.addEventListener("close", () => dlg.remove());
    dlg.querySelector("[data-r=ok]").onclick = () => dlg.close();
  });
}).catch(() => { $("#viewBtn")?.remove(); });
// De uitleg op de openbare site: bij het opzetten hoe je begint, daarna het onderhoud.
const uitleg = () => { $("#hulpLink").href = hulpLink(state?.done ? "onderhoud" : "beginnen"); };
uitleg(); for (const e of ["pointerdown", "click"]) $("#hulpLink").addEventListener(e, uitleg);
window.__eigenBack = goBack;
new MutationObserver(updateBackBtn).observe(root, { childList: true, subtree: true });
window.addEventListener("hashchange", updateBackBtn);
$("#backBtn")?.addEventListener("click", () => { goBack(); });

$("#lockBtn").onclick = async () => { await api("/api/lock", { method: "POST" }); location.hash = ""; boot(); };
window.addEventListener("hashchange", () => { if (state?.unlocked || (state && !state.vault)) render(); });

boot();
