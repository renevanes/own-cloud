import { icoon } from "/shared/iconen.js";
import { haalInkt } from "/shared/inkt.js";
import { vak } from "/shared/vak.js";

/**
 * Je handtekening zetten: tekenen, of van een foto van papier halen. Hij blijft bij de hand zolang de app open is. Alleen als je dat aanvinkt
 * bewaart dit toestel hem, in een vak dat bij uitloggen gewist wordt (web/sw.js); hij gaat nooit naar je cloud.
 */
const INKT = "#14213d", VAK = "eigen-private-handtekening", ADRES = "/handtekening-bewaard", MAX_FOTO = 1400;
const alsPng = async (c) => { const blob = await new Promise((ok) => c.toBlob(ok, "image/png")); return { png: new Uint8Array(await blob.arrayBuffer()), url: c.toDataURL("image/png"), vorm: c.height / c.width }; };
const naarCanvas = (b, breed, hoog) => { const c = document.createElement("canvas"); c.width = breed; c.height = hoog; c.getContext("2d").drawImage(b, 0, 0, breed, hoog); return c; };

export function maakHandtekening() {
  let nu = null, bewaard = false, gezocht = false;
  const opslag = async () => { try { return await window.caches?.has(VAK) ? await vak(VAK) : null; } catch { return null; } };
  async function haal() {
    if (nu || gezocht) return nu; gezocht = true;
    try { const r = await (await opslag())?.match(ADRES); if (r) { const b = await createImageBitmap(await r.blob()); nu = await alsPng(naarCanvas(b, b.width, b.height)); bewaard = true; } } catch { /* dan zet je hem opnieuw */ }
    return nu;
  }
  async function bewaar(aan) {
    try { if (aan) { await (await vak(VAK)).put(ADRES, new Response(new Blob([nu.png], { type: "image/png" }), { headers: { "Content-Type": "image/png" } })); bewaard = true; } else { await window.caches?.delete(VAK); bewaard = false; } } catch { bewaard = false; }
  }

  function vraag(klaar) {
    const t = document.createElement("dialog"); t.className = "dlg pb-teken";
    t.innerHTML = `<h3>Zet je handtekening</h3><canvas aria-label="Tekenvlak"></canvas><p class="muted" role="status">Met je vinger, pen of muis. Of maak een foto van je handtekening op wit papier.</p>
      <div class="row"><button type="button" class="ghost" data-foto>${icoon("foto")}Van een foto</button><button type="button" class="ghost" data-opnieuw>Opnieuw</button><input type="file" accept="image/*" hidden></div>
      <label class="check"><input type="checkbox" ${bewaard ? "checked" : ""}> Bewaren op dit apparaat</label><p class="muted">Hij gaat niet naar je cloud. Bij uitloggen verdwijnt hij.</p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button type="button" class="primary" disabled>Klaar</button></div>`;
    document.body.append(t); t.showModal(); t.addEventListener("close", () => t.remove());
    const c = t.querySelector("canvas"), S = 3, g = c.getContext("2d"), knop = t.querySelector(".primary"), kiezer = t.querySelector("input[type=file]"), zeg = (s) => { t.querySelector("[role=status]").textContent = s; }; c.width = c.clientWidth * S; c.height = c.clientHeight * S;
    let vak = null, vorig = null; g.lineCap = g.lineJoin = "round"; g.strokeStyle = g.fillStyle = INKT;
    const plek = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * S, (e.clientY - r.top) * S]; };
    const raak = ([x, y]) => { vak = vak ? [Math.min(vak[0], x), Math.min(vak[1], y), Math.max(vak[2], x), Math.max(vak[3], y)] : [x, y, x, y]; };
    const schoon = () => { g.clearRect(0, 0, c.width, c.height); vak = null; knop.disabled = true; };
    c.onpointerdown = (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); vorig = { p: plek(e), m: plek(e), dik: 2.4 * S }; raak(vorig.p); g.beginPath(); g.arc(...vorig.p, 1.2 * S, 0, 7); g.fill(); knop.disabled = false; };
    c.onpointermove = (e) => {
      if (!vorig) return;
      for (const ev of e.getCoalescedEvents?.() ?? [e]) {
        const p = plek(ev), snel = Math.hypot(p[0] - vorig.p[0], p[1] - vorig.p[1]), dik = vorig.dik * .7 + Math.max(1.3, 3 - snel / (14 * S)) * S * .3, m = [(p[0] + vorig.p[0]) / 2, (p[1] + vorig.p[1]) / 2];
        g.lineWidth = dik; g.beginPath(); g.moveTo(...vorig.m); g.quadraticCurveTo(...vorig.p, ...m); g.stroke(); raak(p); vorig = { p, m, dik };
      }
    };
    c.onpointerup = c.onpointercancel = () => { vorig = null; };
    t.querySelector("[data-foto]").onclick = () => kiezer.click();
    kiezer.onchange = async () => {
      const [f] = kiezer.files; kiezer.value = ""; if (!f) return; zeg("Handtekening zoeken…");
      try {
        const b = await createImageBitmap(f), k = Math.min(1, MAX_FOTO / Math.max(b.width, b.height)), w = Math.round(b.width * k), h = Math.round(b.height * k), inkt = haalInkt(naarCanvas(b, w, h).getContext("2d").getImageData(0, 0, w, h)); b.close(); if (!t.isConnected) return;
        if (!inkt) return zeg("Op deze foto is geen handtekening te vinden. Schrijf hem met een donkere pen op wit papier en maak de foto van dichtbij.");
        const los = document.createElement("canvas"); los.width = inkt.width; los.height = inkt.height; los.getContext("2d").putImageData(new ImageData(inkt.data, inkt.width, inkt.height), 0, 0);
        schoon(); const p = Math.min((c.width - 24 * S) / inkt.width, (c.height - 24 * S) / inkt.height), bb = inkt.width * p, hh = inkt.height * p, x = (c.width - bb) / 2, y = (c.height - hh) / 2; g.imageSmoothingQuality = "high"; g.drawImage(los, x, y, bb, hh); raak([x, y]); raak([x + bb, y + hh]); knop.disabled = false; zeg("Gevonden. Niet goed? Probeer een andere foto of teken hem zelf.");
      } catch { zeg("Deze foto kan hier niet worden gelezen."); }
    };
    t.querySelector("[data-opnieuw]").onclick = schoon; t.querySelector("[data-close]").onclick = () => t.close();
    t.querySelector("[type=checkbox]").onchange = (e) => { if (!e.target.checked && bewaard) bewaar(false); }; // uitvinken haalt hem meteen weg
    knop.onclick = async () => {
      knop.disabled = true; const rand = 3 * S, x = Math.max(0, vak[0] - rand), y = Math.max(0, vak[1] - rand), b = Math.min(c.width, vak[2] + rand) - x, h = Math.min(c.height, vak[3] + rand) - y, u = document.createElement("canvas"); u.width = b; u.height = h; u.getContext("2d").drawImage(c, -x, -y);
      nu = await alsPng(u); if (t.querySelector("[type=checkbox]").checked) await bewaar(true); t.close(); klaar(nu);
    };
  }
  return { haal, vraag };
}
export { alsPng };
