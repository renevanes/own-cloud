import { icoon } from "/shared/iconen.js";

/**
 * Een foto bijsnijden, draaien, spiegelen en lichter of kleuriger maken. Je bewaart alleen wat er moet gebeuren (het recept, zie
 * src/photos/beeld.ts); het origineel blijft zoals het is en is altijd terug te zetten.
 *
 * De uitsnede staat, net als bij de server, in delen van de foto voordat hij gedraaid is. `naarScherm` en `naarFoto` rekenen om.
 */
const LEEG = { snij: [0, 0, 1, 1], spiegel: false, draai: 0, licht: 0, contrast: 0, kleur: 0 };
const SCHUIVEN = [["licht", "Licht"], ["contrast", "Contrast"], ["kleur", "Kleur"]];
const KLEINST = 0.05;

/** Eén rechthoek [x, y, breed, hoog] een kwartslag met de klok mee. */
const kwart = ([x, y, b, h]) => [1 - y - h, x, h, b];
const spiegel = ([x, y, b, h]) => [1 - x - b, y, b, h];
export function naarScherm(r, { draai, spiegel: s }) { if (s) r = spiegel(r); for (let i = 0; i < draai / 90; i++) r = kwart(r); return r; }
export function naarFoto(r, { draai, spiegel: s }) { for (let i = draai / 90; i < 4 && draai; i++) r = kwart(r); return s ? spiegel(r) : r; }

function createFotobewerken({ api }) {
  const dlg = document.createElement("dialog"); dlg.id = "bewerkDlg"; dlg.className = "viewer"; dlg.setAttribute("aria-label", "Foto bewerken"); document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  let r, foto, breed, hoog, klaar, vlak;

  function teken() {
    const ruimte = $(".bw-vlak"), op = r.draai % 180 !== 0, B = op ? hoog : breed, H = op ? breed : hoog;
    const maat = Math.min((ruimte.clientWidth - 32) / B, (ruimte.clientHeight - 32) / H), b = B * maat, h = H * maat;
    vlak = { b, h };
    Object.assign($(".bw-foto").style, { width: `${b}px`, height: `${h}px` });
    const img = $(".bw-foto img"), c = 1 + r.contrast / 200;
    Object.assign(img.style, { width: `${breed * maat}px`, height: `${hoog * maat}px`, transform: `translate(-50%, -50%) rotate(${r.draai}deg)${r.spiegel ? " scaleX(-1)" : ""}`,
      filter: `brightness(${1 + r.licht / 200}) contrast(${c}) saturate(${1 + r.kleur / 100})` });
    const [x, y, sb, sh] = naarScherm(r.snij, r);
    Object.assign($(".bw-snij").style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${sb * 100}%`, height: `${sh * 100}%` });
    for (const [k] of SCHUIVEN) { const el = $(`[name=${k}]`); el.value = r[k]; el.style.setProperty("--vol", `${(r[k] + 100) / 2}%`); }
  }

  /** Een hoek of de hele uitsnede verschuiven, in delen van wat je op het scherm ziet. */
  function schuif(begin, hoek, dx, dy) {
    let [x, y, b, h] = begin; const klem = (n, min, max) => Math.max(min, Math.min(max, n));
    if (!hoek) { x = klem(x + dx, 0, 1 - b); y = klem(y + dy, 0, 1 - h); }
    if (hoek.includes("w")) { const nx = klem(x + dx, 0, x + b - KLEINST); b += x - nx; x = nx; }
    if (hoek.includes("o")) b = klem(b + dx, KLEINST, 1 - x);
    if (hoek.includes("n")) { const ny = klem(y + dy, 0, y + h - KLEINST); h += y - ny; y = ny; }
    if (hoek.includes("z")) h = klem(h + dy, KLEINST, 1 - y);
    r.snij = naarFoto([x, y, b, h], r); teken();
  }
  function sleep(e) {
    const pak = e.target.closest(".bw-snij, [data-hoek]"); if (!pak) return;
    e.preventDefault();
    const hoek = pak.dataset.hoek ?? "", begin = naarScherm(r.snij, r), van = [e.clientX, e.clientY], doel = $(".bw-snij");
    doel.setPointerCapture(e.pointerId);
    doel.onpointermove = (m) => schuif(begin, hoek, (m.clientX - van[0]) / vlak.b, (m.clientY - van[1]) / vlak.h);
    doel.onpointerup = doel.onpointercancel = () => { doel.onpointermove = null; };
  }

  async function open(p, opgeslagen) {
    foto = p; klaar = opgeslagen;
    const { bewerking } = await api(`/api/photos/${p.id}`);
    r = { ...LEEG, ...bewerking };
    dlg.innerHTML = `<div class="viewer-bar"><button type="button" class="ghost" data-dicht>Annuleren</button><span class="grow"></span><button type="button" class="primary" data-bewaar>Opslaan</button></div>
      <div class="bw-vlak"><div class="bw-foto" hidden><img alt="" draggable="false"><div class="bw-snij">${[["nw", "linksboven"], ["no", "rechtsboven"], ["zw", "linksonder"], ["zo", "rechtsonder"]].map(([h, n]) => `<button type="button" data-hoek="${h}" aria-label="Hoek ${n}, verplaats met de pijltjes"></button>`).join("")}</div></div></div>
      <div class="bw-balk"><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-draai>${icoon("draai")}Draaien</button><button type="button" class="ghost" data-spiegel>${icoon("wissel")}Spiegelen</button><span class="grow"></span><button type="button" class="ghost" data-terug>${icoon("terugdraai")}Origineel</button></div>
      ${SCHUIVEN.map(([k, n]) => `<label class="pf-schuif"><span>${n}</span><input type="range" name="${k}" min="-100" max="100" step="5"></label>`).join("")}</div>`;
    const img = $("img"), fout = (t) => { $(".error").textContent = t; };
    $("[data-dicht]").onclick = () => dlg.close();
    $("[data-draai]").onclick = () => { r.draai = (r.draai + 90) % 360; teken(); };
    // Spiegelen is wat je op het scherm ziet: ligt de foto op zijn kant, dan hoort er een halve slag bij.
    $("[data-spiegel]").onclick = () => { r.spiegel = !r.spiegel; if (r.draai % 180) r.draai = (r.draai + 180) % 360; teken(); };
    $("[data-terug]").onclick = () => { r = { ...LEEG, snij: [...LEEG.snij] }; teken(); };
    for (const [k] of SCHUIVEN) $(`[name=${k}]`).oninput = (e) => { r[k] = Number(e.target.value); teken(); };
    $(".bw-snij").onpointerdown = sleep;
    $(".bw-snij").onkeydown = (e) => {
      const stap = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key], hoek = e.target.dataset.hoek;
      if (stap && hoek) { e.preventDefault(); schuif(naarScherm(r.snij, r), hoek, ...stap); }
    };
    $("[data-bewaar]").onclick = async (e) => {
      e.target.disabled = true; fout("");
      try { const { bewerkt } = await api(`/api/photos/${foto.id}/bewerking`, { method: "PUT", body: r }); foto.bewerkt = bewerkt; dlg.close(); klaar(); }
      catch (err) { fout(err.message); e.target.disabled = false; }
    };
    $("[data-bewaar]").disabled = true;
    dlg.showModal();
    img.onload = () => { breed = img.naturalWidth; hoog = img.naturalHeight; $(".bw-foto").hidden = false; $("[data-bewaar]").disabled = false; teken(); };
    img.onerror = () => fout("Deze foto kan je cloud niet laten zien. Downloaden kan wel.");
    img.src = `/api/photos/${p.id}/beeld?origineel=1`;
  }
  addEventListener("resize", () => { if (dlg.open && breed) teken(); });
  return { open };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFotobewerken };
