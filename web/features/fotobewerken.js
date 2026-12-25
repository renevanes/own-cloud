import { icoon } from "/shared/iconen.js";
import { HELE_FOTO, goedeVorm, naarSchuin, rechtzetten, velMaat, vindPapier } from "./scanbeeld.js";
import { SCHEEF, gradenVan, scheefHoeken, vanzelf } from "./fotorekenen.js";

/**
 * Een foto rechttrekken, stukken zwart maken, bijsnijden, draaien, spiegelen en lichter of kleuriger maken. Je bewaart alleen wat er moet gebeuren (het recept, zie
 * src/photos/beeld.ts); het origineel blijft zoals het is en is altijd terug te zetten.
 *
 * Zwarte vlakken en de vier hoeken om recht te trekken staan in delen van het origineel; `basis` past die toe op het voorbeeld.
 * De uitsnede staat, net als bij de server, in delen van de foto die dan overblijft, voordat hij gedraaid is. `naarScherm` en `naarFoto` rekenen om.
 */
const LEEG = { zwart: [], recht: null, snij: [0, 0, 1, 1], spiegel: false, draai: 0, licht: 0, contrast: 0, kleur: 0 };
const SCHUIVEN = [["licht", "Licht"], ["contrast", "Contrast"], ["kleur", "Kleur"]];
const KLEINST = 0.05, VOORBEELD = 2048;
const paren = (v) => [0, 2, 4, 6].map((i) => [v[i], v[i + 1]]);

/** Eén rechthoek [x, y, breed, hoog] een kwartslag met de klok mee. */
const kwart = ([x, y, b, h]) => [1 - y - h, x, h, b];
const spiegel = ([x, y, b, h]) => [1 - x - b, y, b, h];
export function naarScherm(r, { draai, spiegel: s }) { if (s) r = spiegel(r); for (let i = 0; i < draai / 90; i++) r = kwart(r); return r; }
export function naarFoto(r, { draai, spiegel: s }) { for (let i = draai / 90; i < 4 && draai; i++) r = kwart(r); return s ? spiegel(r) : r; }

function createFotobewerken({ api }) {
  const dlg = document.createElement("dialog"); dlg.id = "bewerkDlg"; dlg.className = "viewer"; dlg.setAttribute("aria-label", "Foto bewerken"); document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  let r, foto, origineel, breed, hoog, klaar, vlak, stand = "", hoeken;

  /** Het voorbeeld opnieuw: het origineel, met zwarte vlakken en rechtgetrokken. Tijdens het rechttrekken zelf nog schuin. */
  function basis() {
    const c = $("canvas"), { width, height } = origineel, tussen = Object.assign(document.createElement("canvas"), { width, height }), g = tussen.getContext("2d", { willReadFrequently: true });
    g.drawImage(origineel, 0, 0); g.fillStyle = "#000";
    for (const v of r.zwart) { g.beginPath(); for (const [x, y] of paren(v)) g.lineTo(x * width, y * height); g.fill(); }
    let uit = g;
    if (r.recht && stand !== "recht") {
      const op = paren(r.recht).map(([x, y]) => [x * width, y * height]), vel = rechtzetten(g.getImageData(0, 0, width, height), op, velMaat(op, { width, height }, VOORBEELD));
      uit = Object.assign(document.createElement("canvas"), { width: vel.width, height: vel.height }).getContext("2d"); uit.putImageData(new ImageData(vel.data, vel.width, vel.height), 0, 0);
    }
    breed = c.width = uit.canvas.width; hoog = c.height = uit.canvas.height; c.getContext("2d").drawImage(uit.canvas, 0, 0); teken();
  }
  /** Gewoon bewerken (""), de vier hoeken aanwijzen ("recht") of vlakken trekken ("zwart"). */
  function zetStand(s) {
    stand = s; dlg.dataset.stand = s; $(".bw-uitleg").textContent = { recht: "Sleep de vier hoeken naar de hoeken van het papier, bord of schilderij.", zwart: "Trek een vlak over wat niemand mag zien. Het origineel blijft bewaard, alleen voor jou." }[s] ?? "";
    basis();
  }
  function rechttrekken() {
    if (r.recht) hoeken = paren(r.recht);
    else {
      const k = Math.min(1, 400 / origineel.width), c = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(origineel.width * k)), height: Math.max(1, Math.round(origineel.height * k)) }), g = c.getContext("2d");
      g.drawImage(origineel, 0, 0, c.width, c.height); hoeken = vindPapier(g.getImageData(0, 0, c.width, c.height)).hoeken;
    }
    hoeken = hoeken.map((p) => [...p]); zetStand("recht");
  }
  function klaarMetStand() {
    if (stand === "recht") {
      if (!goedeVorm(hoeken)) { $(".error").textContent = "Deze vier hoeken vormen geen vlak. Zet elke hoek op zijn eigen plek."; return; }
      const nieuw = hoeken.flat(), heel = nieuw.every((n, i) => Math.abs(n - HELE_FOTO.flat()[i]) < 0.005) ? null : nieuw;
      if (JSON.stringify(heel) !== JSON.stringify(r.recht)) { r.recht = heel; r.snij = [...LEEG.snij]; }
    }
    $(".error").textContent = ""; zetStand("");
  }
  /** Een hoek verslepen of met de pijltjes, in delen van wat je op het scherm ziet. */
  function zetHoek(i, x, y) { const k = (n) => Math.max(0, Math.min(1, n)); hoeken[i] = naarFoto([k(x), k(y), 0, 0], r).slice(0, 2); teken(); }
  function trek(e) {
    if (!stand) return sleep(e); e.preventDefault();
    const doos = $(".bw-foto").getBoundingClientRect(), plek = (m) => [(m.clientX - doos.left) / doos.width, (m.clientY - doos.top) / doos.height].map((n) => Math.max(0, Math.min(1, n))), doel = $(".bw-vlak");
    const punt = e.target.closest("[data-punt]"), begin = plek(e), nieuw = $(".bw-nieuw"); if (stand === "recht" && !punt) return;
    const vak = (m) => { const nu = plek(m); return [Math.min(nu[0], begin[0]), Math.min(nu[1], begin[1]), Math.abs(nu[0] - begin[0]), Math.abs(nu[1] - begin[1])]; };
    doel.setPointerCapture(e.pointerId);
    doel.onpointermove = (m) => { if (punt) return zetHoek(Number(punt.dataset.punt), ...plek(m)); const [x, y, b, h] = vak(m); nieuw.hidden = false; Object.assign(nieuw.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${b * 100}%`, height: `${h * 100}%` }); };
    doel.onpointerup = doel.onpointercancel = (m) => {
      doel.onpointermove = doel.onpointerup = doel.onpointercancel = null; nieuw.hidden = true; if (punt || m.type === "pointercancel") return;
      const v = vak(m); if (v[2] * vlak.b < 4 || v[3] * vlak.h < 4) return; if (r.zwart.length >= 40) { $(".error").textContent = "Meer dan 40 vlakken kan niet. Trek een groter vlak."; return; }
      const [x, y, b, h] = naarFoto(v, r), op = [[x, y], [x + b, y], [x + b, y + h], [x, y + h]];
      r.zwart = [...r.zwart, (r.recht ? op.map((p) => naarSchuin(paren(r.recht), p)) : op).flat().map((n) => Math.max(0, Math.min(1, n)))]; basis();
    };
  }

  function teken() {
    const ruimte = $(".bw-vlak"), op = r.draai % 180 !== 0, B = op ? hoog : breed, H = op ? breed : hoog;
    const maat = Math.min((ruimte.clientWidth - 32) / B, (ruimte.clientHeight - 32) / H), b = B * maat, h = H * maat;
    vlak = { b, h };
    Object.assign($(".bw-foto").style, { width: `${b}px`, height: `${h}px` });
    const img = $(".bw-foto canvas"), c = 1 + r.contrast / 200;
    Object.assign(img.style, { width: `${breed * maat}px`, height: `${hoog * maat}px`, transform: `translate(-50%, -50%) rotate(${r.draai}deg)${r.spiegel ? " scaleX(-1)" : ""}`,
      filter: `brightness(${1 + r.licht / 200}) contrast(${c}) saturate(${1 + r.kleur / 100})` });
    const [x, y, sb, sh] = naarScherm(r.snij, r);
    Object.assign($(".bw-snij").style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${sb * 100}%`, height: `${sh * 100}%` });
    if (stand === "recht") {
      const op = hoeken.map((p) => naarScherm([...p, 0, 0], r));
      op.forEach(([px, py], i) => Object.assign($(`[data-punt="${i}"]`).style, { left: `${px * 100}%`, top: `${py * 100}%` })); $(".bw-lijn polygon").setAttribute("points", op.map(([px, py]) => `${px * 100},${py * 100}`).join(" "));
    }
    $("[data-weg]").disabled = !r.zwart.length;
    const g = gradenVan(r.recht, origineel.width, origineel.height), s = $("[name=scheef]"); s.disabled = g === null; s.value = (g ?? 0) * (r.spiegel ? -1 : 1); s.style.setProperty("--vol", `${(Number(s.value) + SCHEEF) / SCHEEF * 50}%`);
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
    r = { ...LEEG, ...bewerking }; origineel = null; breed = 0; stand = "";
    dlg.innerHTML = `<div class="viewer-bar"><button type="button" class="ghost" data-dicht>Annuleren</button><span class="grow"></span><button type="button" class="primary" data-bewaar>Opslaan</button></div>
      <div class="bw-vlak"><div class="bw-foto" hidden><canvas role="img" aria-label="Foto"></canvas><div class="bw-snij">${[["nw", "linksboven"], ["no", "rechtsboven"], ["zw", "linksonder"], ["zo", "rechtsonder"]].map(([h, n]) => `<button type="button" data-hoek="${h}" aria-label="Hoek ${n}, verplaats met de pijltjes"></button>`).join("")}</div><svg class="bw-lijn" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon></polygon></svg>${["Eerste", "Tweede", "Derde", "Vierde"].map((n, i) => `<button type="button" class="bw-punt" data-punt="${i}" aria-label="${n} hoek van het vlak, verplaats met de pijltjes"></button>`).join("")}<div class="bw-nieuw" hidden></div></div></div>
      <div class="bw-balk"><p class="error" role="alert"></p><div class="bw-doen"><p class="bw-uitleg" role="status"></p><div class="row"><button type="button" class="ghost" data-weg>${icoon("terugdraai")}Laatste weghalen</button><button type="button" class="ghost" data-heel>Hele foto</button><span class="grow"></span><button type="button" class="primary" data-klaar>Klaar</button></div></div>
      <div class="bw-gewoon"><div class="row"><button type="button" class="ghost" data-recht>${icoon("scan")}Rechttrekken</button><button type="button" class="ghost" data-zwart>${icoon("verboden")}Zwart maken</button><button type="button" class="ghost" data-vanzelf>${icoon("zon")}Verbeteren</button></div><div class="row"><button type="button" class="ghost" data-draai>${icoon("draai")}Draaien</button><button type="button" class="ghost" data-spiegel>${icoon("wissel")}Spiegelen</button><span class="grow"></span><button type="button" class="ghost" data-terug>${icoon("terugdraai")}Origineel</button></div>
      <label class="pf-schuif"><span>Scheef</span><input type="range" name="scheef" min="-${SCHEEF}" max="${SCHEEF}" step="0.5"></label>${SCHUIVEN.map(([k, n]) => `<label class="pf-schuif"><span>${n}</span><input type="range" name="${k}" min="-100" max="100" step="5"></label>`).join("")}</div></div>`; dlg.dataset.stand = "";
    const img = new Image(), fout = (t) => { $(".error").textContent = t; };
    $("[data-dicht]").onclick = () => dlg.close();
    $("[data-draai]").onclick = () => { r.draai = (r.draai + 90) % 360; teken(); };
    // Spiegelen is wat je op het scherm ziet: ligt de foto op zijn kant, dan hoort er een halve slag bij.
    $("[data-spiegel]").onclick = () => { r.spiegel = !r.spiegel; if (r.draai % 180) r.draai = (r.draai + 180) % 360; teken(); };
    $("[data-terug]").onclick = () => { r = { ...LEEG, snij: [...LEEG.snij] }; basis(); };
    $("[data-recht]").onclick = rechttrekken; $("[data-zwart]").onclick = () => zetStand("zwart");
    $("[data-vanzelf]").onclick = () => { const c = $("canvas"), klein = Object.assign(document.createElement("canvas"), { width: 200, height: 200 }).getContext("2d"), [x, y, b, h] = r.snij; klein.drawImage(c, x * breed, y * hoog, b * breed, h * hoog, 0, 0, 200, 200); Object.assign(r, vanzelf(klein.getImageData(0, 0, 200, 200))); teken(); };
    // Wat je ziet draait mee met de schuif; ligt de foto gespiegeld, dan is dat andersom. Slepen tekent hooguit één keer per beeld.
    let beeld = 0; $("[name=scheef]").oninput = (e) => { const g = Number(e.target.value) * (r.spiegel ? -1 : 1); r.recht = g ? scheefHoeken(g, origineel.width, origineel.height) : null; r.snij = [...LEEG.snij]; cancelAnimationFrame(beeld); beeld = requestAnimationFrame(() => basis()); }; $("[data-klaar]").onclick = klaarMetStand;
    $("[data-weg]").onclick = () => { r.zwart = r.zwart.slice(0, -1); basis(); }; $("[data-heel]").onclick = () => { hoeken = HELE_FOTO.map((p) => [...p]); teken(); };
    for (const [k] of SCHUIVEN) $(`[name=${k}]`).oninput = (e) => { r[k] = Number(e.target.value); teken(); };
    $(".bw-vlak").onpointerdown = trek;
    $(".bw-foto").onkeydown = (e) => {
      const stap = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key], { hoek, punt } = e.target.dataset;
      if (stap && hoek) { e.preventDefault(); schuif(naarScherm(r.snij, r), hoek, ...stap); }
      if (stap && punt) { e.preventDefault(); const [x, y] = naarScherm([...hoeken[punt], 0, 0], r); zetHoek(Number(punt), x + stap[0] / 2, y + stap[1] / 2); }
    };
    $("[data-bewaar]").onclick = async (e) => {
      e.target.disabled = true; fout("");
      try { const { bewerkt } = await api(`/api/photos/${foto.id}/bewerking`, { method: "PUT", body: { ...r, recht: r.recht ?? undefined } }); foto.bewerkt = bewerkt; dlg.close(); klaar(); }
      catch (err) { fout(err.message); e.target.disabled = false; }
    };
    $("[data-bewaar]").disabled = true;
    dlg.showModal();
    img.onload = () => {
      const k = Math.min(1, VOORBEELD / Math.max(img.naturalWidth, img.naturalHeight)); origineel = Object.assign(document.createElement("canvas"), { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) }); const g = origineel.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, origineel.width, origineel.height); g.drawImage(img, 0, 0, origineel.width, origineel.height); $(".bw-foto").hidden = false; $("[data-bewaar]").disabled = false; basis();
    };
    img.onerror = () => fout("Deze foto kan je cloud niet laten zien. Downloaden kan wel.");
    img.src = `/api/photos/${p.id}/beeld?origineel=1`;
  }
  addEventListener("resize", () => { if (dlg.open && breed) teken(); });
  return { open };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFotobewerken };
