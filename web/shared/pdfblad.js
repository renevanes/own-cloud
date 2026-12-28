import { icoon } from "./iconen.js";
import { vergroten } from "./vergroten.js";

/**
 * Een pdf bekijken met één bladzijde tegelijk, en iets eroverheen leggen: de plek van een handtekening bijvoorbeeld. Gebruikt door de pagina waar iemand
 * ondertekent (web/tekenen.js) en door het scherm waar je de plekken aanwijst (web/uitbreidingen/tekenen).
 *
 * `maten` is [[breed, hoog], …] per bladzijde, zodat er niets verspringt tijdens het laden. In `laag` zet je je eigen dingen, met plekken in procenten van
 * de bladzijde. `opBlad(n, laag)` komt zodra je een andere bladzijde ziet; de laag is dan leeg. Het lezen zelf doet PDF.js, met de tekst en al: zie pdflezer.js.
 */
const MAX_PUNTEN = 12e6;
export function pdfBlad(vak, { url, maten, blad = 0, opBlad }) {
  vak.classList.add("pdfblad");
  vak.innerHTML = `<div class="pd-om" tabindex="0" role="group" aria-label="Bladzijde"><div class="pd-blad"><p class="pd-laden">Laden…</p><div class="pd-laag"></div></div></div><div class="pd-balk"><button type="button" data-ga="-1" aria-label="Vorige bladzijde">${icoon("links")}</button><span role="status"></span><button type="button" data-ga="1" aria-label="Volgende bladzijde">${icoon("rechts")}</button></div>`;
  const $ = (s) => vak.querySelector(s), om = $(".pd-om"), vel = $(".pd-blad"), laag = $(".pd-laag"), bericht = $(".pd-laden"); let nu = -1, beurt = 0, taak = null, werk = null, open = true, wacht;
  const doc = (async () => {
    await import("/pdf/aanvulling.js"); const lib = await import("/pdf/pdf.min.mjs"); if (!open) return null; lib.GlobalWorkerOptions.workerSrc = "/pdf/worker.js";
    taak = lib.getDocument({ url, useWasm: false, wasmUrl: "/pdf/" }); return taak.promise;
  })();
  doc.catch(() => {});
  async function teken() {
    const mij = ++beurt; werk?.cancel();
    try {
      const p = await (await doc)?.getPage(nu + 1); if (!p || mij !== beurt || !open) return;
      const vp1 = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: Math.min((vel.clientWidth / vp1.width) * Math.min(devicePixelRatio || 1, 3), Math.sqrt(MAX_PUNTEN / (vp1.width * vp1.height))) }), c = document.createElement("canvas"); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      werk = p.render({ canvas: c, viewport: vp }); await werk.promise; if (mij !== beurt || !open) return;
      c.setAttribute("role", "img"); c.setAttribute("aria-label", `Bladzijde ${nu + 1}`); vel.querySelector("canvas")?.remove(); vel.prepend(c); bericht.hidden = true;
    } catch (e) { if (e?.name !== "RenderingCancelledException" && mij === beurt && open) { bericht.textContent = "Deze bladzijde kan hier niet worden getoond."; bericht.hidden = false; } }
  }
  const zoom = vergroten(om, { inhoud: () => vel, max: 5, zet(k) { vel.style.width = `${k * 100}%`; clearTimeout(wacht); wacht = setTimeout(teken, 180); } });
  om.addEventListener("dblclick", (e) => { if (!e.target.closest("button")) zoom.naar(zoom.k > 1 ? 1 : 2.2, e.clientX, e.clientY); });
  function naar(n) {
    n = Math.max(0, Math.min(maten.length - 1, n)); if (n === nu) return; nu = n;
    if (zoom.k !== 1) { zoom.passend(); vel.style.width = "100%"; } om.scrollTop = om.scrollLeft = 0;
    vel.style.aspectRatio = `${maten[n][0]} / ${maten[n][1]}`; vel.querySelector("canvas")?.remove(); bericht.textContent = "Laden…"; bericht.hidden = false;
    $("[role=status]").textContent = `${n + 1} van ${maten.length}`; $("[data-ga='-1']").disabled = !n; $("[data-ga='1']").disabled = n === maten.length - 1;
    laag.replaceChildren(); opBlad?.(n, laag); teken();
  }
  $(".pd-balk").onclick = (e) => { const d = e.target.closest("[data-ga]")?.dataset.ga; if (d) naar(nu + Number(d)); };
  $(".pd-balk").append(zoom.balk); $(".pd-balk").classList.toggle("een", maten.length < 2);
  // Draait de telefoon, dan is de bladzijde ineens breder.
  let breed = om.clientWidth; const past = new ResizeObserver(() => { if (Math.abs(om.clientWidth - breed) < 2) return; breed = om.clientWidth; clearTimeout(wacht); wacht = setTimeout(teken, 180); }); past.observe(om);
  naar(blad);
  return { naar, laag, vel, get n() { return nu; }, dicht() { open = false; beurt++; clearTimeout(wacht); past.disconnect(); werk?.cancel(); taak?.destroy(); } };
}
