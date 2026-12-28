import { icoon } from "/shared/iconen.js";
import { phoneScreen } from "./fold.js";
import { goedeVorm, HELE_FOTO, ophelderen, rechtzetten, velMaat, vindPapier } from "./scanbeeld.js";

const MAX_BLADEN = 40, MAX_FOTO = 3600;
const SOORTEN = { helder: "Helder", grijs: "Zwart-wit", foto: "Zoals de foto" };

/**
 * Papier scannen: foto maken, het vel wordt vanzelf gevonden en rechtgezet, en alle bladzijden samen worden één pdf in de
 * map waar je bent. `map` geeft die map, `klaar` krijgt { id, naam } als de pdf er staat.
 */
export function createScannen({ esc, map, klaar }) {
  const dialog = document.createElement("dialog"); dialog.className = "viewer scan"; dialog.id = "scanDlg"; dialog.setAttribute("aria-label", "Papier scannen"); document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s);
  // Foto maken gaat naar de camera van de telefoon; kiezen naar je foto's (op de computer: een bestand).
  const kies = (camera) => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; i.hidden = true;
    if (camera) i.setAttribute("capture", "environment"); else i.multiple = true;
    i.dataset.scan = camera ? "camera" : "kiezen"; dialog.append(i);
    i.onchange = () => { const files = [...i.files]; i.remove(); erbij(files); }; i.oncancel = () => i.remove();
    i.click();
  };
  let bladen = [], soort = "helder", rij = [], nu = null, naam = "", bezig = false, xhr = null;

  // ───────── Openen en sluiten ─────────

  function open() {
    if (dialog.open) return;
    bladen = []; rij = []; nu = null; bezig = false;
    const d = new Date(), t = (n) => String(n).padStart(2, "0");
    naam = `Scan ${d.getFullYear()}-${t(d.getMonth() + 1)}-${t(d.getDate())}`;
    dialog.showModal(); history.pushState({ scan: 1 }, "");
    overzicht();
  }
  const sluit = () => { if (dialog.open) history.back(); };
  const weg = () => { xhr?.abort(); for (const b of bladen) URL.revokeObjectURL(b.url); bladen = []; rij = []; nu = null; dialog.close(); dialog.innerHTML = ""; };
  // De terugknop van de telefoon sluit de scan, maar gooit gemaakte bladzijden niet zomaar weg.
  window.addEventListener("popstate", () => {
    if (!dialog.open) return;
    if ((bladen.length || nu) && !klaarMetScan && !confirm("Deze scan weggooien?")) { history.pushState({ scan: 1 }, ""); return; }
    klaarMetScan = false; weg();
  });
  let klaarMetScan = false;
  dialog.addEventListener("cancel", (e) => { if (e.target !== dialog) return; e.preventDefault(); sluit(); });

  const kop = (titel) => `<div class="viewer-bar"><span class="grow files-name">${esc(titel)}</span><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const fout = (tekst) => { const p = $(".error"); if (p) p.textContent = tekst; };

  // ───────── De bladzijden ─────────

  function overzicht() {
    nu = null;
    const vol = bladen.length >= MAX_BLADEN, telefoon = phoneScreen();
    dialog.innerHTML = kop("Papier scannen") + (bladen.length ? `<div class="scan-bladen">${bladen.map((b, i) => `<figure><button type="button" data-blad="${i}" aria-label="Bladzijde ${i + 1} aanpassen"><img src="${b.url}" alt=""></button><figcaption>${i + 1}<button type="button" class="ghost icoonknop" data-wis="${i}" aria-label="Bladzijde ${i + 1} weghalen">${icoon("prullenbak")}</button></figcaption></figure>`).join("")}</div>`
      : `<div class="scan-leeg">${icoon("scan")}<p>${telefoon ? "Leg je brief of bon op een donkere ondergrond en maak een foto van bovenaf." : "Kies foto's van je brief of bon. Elke foto wordt een bladzijde."}</p></div>`) + `<form class="scan-onder">
        ${bladen.length ? `<label>Naam<input name="naam" maxlength="190" required autocomplete="off" value="${esc(naam)}"></label>` : ""}<p class="error" role="alert"></p>
        <div class="row${bladen.length ? "" : " midden"}">${telefoon ? `<button type="button" class="ghost" data-kies ${vol ? "disabled" : ""}>${icoon("foto")}${bladen.length ? "Kiezen" : "Foto's kiezen"}</button>` : ""}<button type="button" class="${bladen.length ? "ghost" : "primary"}" data-foto ${vol ? "disabled" : ""}>${icoon(telefoon ? "camera" : "foto")}${bladen.length ? "Nog een" : telefoon ? "Foto maken" : "Foto's kiezen"}</button>${bladen.length ? `<span class="grow"></span><button class="primary">Bewaren</button>` : ""}</div></form>`;
    $("form").onsubmit = (e) => { e.preventDefault(); bewaren(); };
    const veld = $("[name=naam]"); if (veld) veld.oninput = () => { naam = veld.value; };
  }
  dialog.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("dicht" in b.dataset) return sluit();
    if (bezig) return;
    if ("kies" in b.dataset) kies(false);
    else if ("foto" in b.dataset) kies(phoneScreen());
    else if (b.dataset.wis) { const [w] = bladen.splice(Number(b.dataset.wis), 1); URL.revokeObjectURL(w.url); overzicht(); }
    else if (b.dataset.blad) { const at = Number(b.dataset.blad); bijsnijden(bladen[at].foto, at); }
  });

  function erbij(files) {
    const ruimte = MAX_BLADEN - bladen.length;
    rij = files.slice(0, ruimte); if (rij.length) bijsnijden(rij.shift()).then(() => { if (files.length > ruimte) fout(`Een scan kan hooguit ${MAX_BLADEN} bladzijden hebben.`); });
  }

  // ───────── Bijsnijden ─────────

  /** De foto op een canvas, kleiner als hij enorm is: anders loopt een telefoon vast. */
  async function lees(foto) {
    const url = URL.createObjectURL(foto), img = new Image();
    try {
      img.src = url; await img.decode();
      const k = Math.min(1, MAX_FOTO / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
  const verklein = (c, maat) => { const k = Math.min(1, maat / Math.max(c.width, c.height)), d = document.createElement("canvas"); d.width = Math.max(1, Math.round(c.width * k)); d.height = Math.max(1, Math.round(c.height * k)); const x = d.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; x.drawImage(c, 0, 0, d.width, d.height); return d; };
  const beeld = (c) => c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  const zoek = (c) => { const r = vindPapier(beeld(verklein(c, 420))); return { hoeken: r.hoeken.map((p) => [...p]), gevonden: r.gevonden }; };

  async function bijsnijden(foto, at = null) {
    const oud = at === null ? null : bladen[at];
    dialog.innerHTML = `${kop(at === null ? "Laden…" : `Bladzijde ${at + 1}`)}<div class="scan-foto"></div>`;
    let c;
    try { c = await lees(foto); for (let i = 0; i < (oud?.draai ?? 0); i++) c = kwart(c); }
    catch { if (!dialog.open) return; rij = []; overzicht(); fout("Deze foto kan hier niet worden gelezen. Kies een andere."); return; }
    if (!dialog.open) return;
    const r = oud ? { hoeken: oud.hoeken.map((p) => [...p]), gevonden: true } : zoek(c);
    nu = { foto, at, c, draai: oud?.draai ?? 0, hoeken: r.hoeken }; if (oud) soort = oud.soort;
    dialog.innerHTML = `${kop(at === null ? `Bladzijde ${bladen.length + 1}` : `Bladzijde ${at + 1}`)}<div class="scan-foto"><div class="scan-vlak"><svg aria-hidden="true"><path></path></svg>${["linksboven", "rechtsboven", "rechtsonder", "linksonder"].map((n, i) => `<button type="button" class="scan-hoek" data-hoek="${i}" aria-label="Hoek ${n}, verschuif met de pijltjes"></button>`).join("")}<canvas class="scan-loep" width="120" height="120" hidden></canvas></div></div>
      <div class="scan-onder"><p class="error" role="alert"></p><p class="scan-uitleg">${r.gevonden ? "Sleep de hoeken als ze niet kloppen." : "Sleep de hoeken naar de randen van het papier."}</p>
      <div class="row"><button type="button" class="ghost icoonknop" data-draai aria-label="Een kwartslag draaien">${icoon("draai")}</button><select aria-label="Hoe het eruitziet">${Object.entries(SOORTEN).map(([k, v]) => `<option value="${k}" ${k === soort ? "selected" : ""}>${v}</option>`).join("")}</select></div><div class="row"><button type="button" class="ghost" data-terug>${at === null ? "Opnieuw" : "Terug"}</button><span class="grow"></span><button type="button" class="primary" data-goed>${at === null ? "Verder" : "Klaar"}</button></div></div>`;
    $("select").onchange = (e) => { soort = e.target.value; };
    $("[data-terug]").onclick = () => { if (bezig) return; rij = []; overzicht(); if (at === null) kies(phoneScreen()); };
    $("[data-draai]").onclick = () => { if (bezig) return; nu.c = kwart(nu.c); nu.draai = (nu.draai + 1) % 4; const h = nu.hoeken.map(([x, y]) => [1 - y, x]); nu.hoeken = [h[3], h[0], h[1], h[2]]; toon(); };
    $("[data-goed]").onclick = overnemen;
    hoekenSlepen(); toon();
  }

  function kwart(c) { const d = document.createElement("canvas"); d.width = c.height; d.height = c.width; const x = d.getContext("2d", { willReadFrequently: true }); x.translate(d.width, 0); x.rotate(Math.PI / 2); x.drawImage(c, 0, 0); return d; }

  /** De foto zo groot als er ruimte is, met de hoeken erop. */
  function toon() {
    if (!nu) return;
    const doos = $(".scan-foto"), vlak = $(".scan-vlak"), k = Math.min((doos.clientWidth - 32) / nu.c.width, (doos.clientHeight - 32) / nu.c.height);
    nu.w = Math.round(nu.c.width * k); nu.h = Math.round(nu.c.height * k);
    vlak.style.width = `${nu.w}px`; vlak.style.height = `${nu.h}px`;
    vlak.querySelector(":scope > .scan-beeld")?.remove();
    const klein = verklein(nu.c, Math.max(nu.w, nu.h) * Math.min(2, devicePixelRatio || 1)); klein.className = "scan-beeld"; vlak.prepend(klein);
    lijnen();
  }
  function lijnen() {
    const p = nu.hoeken.map(([x, y]) => [x * nu.w, y * nu.h]);
    $(".scan-vlak path").setAttribute("d", `M0 0H${nu.w}V${nu.h}H0ZM${p.map((q) => q.map((n) => n.toFixed(1)).join(" ")).join("L")}Z`);
    dialog.querySelectorAll(".scan-hoek").forEach((b, i) => { b.style.left = `${p[i][0]}px`; b.style.top = `${p[i][1]}px`; });
  }
  addEventListener("resize", () => { if (dialog.open && nu?.w) toon(); });

  function hoekenSlepen() {
    const vlak = $(".scan-vlak"), loep = $(".scan-loep");
    const zet = (i, x, y) => {
      const oud = nu.hoeken[i]; nu.hoeken[i] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
      if (!goedeVorm(nu.hoeken)) nu.hoeken[i] = oud;
      lijnen();
    };
    // Je vinger ligt op de hoek: een vergroting aan de andere kant laat zien waar hij precies staat.
    const vergroot = (i) => {
      const [x, y] = nu.hoeken[i], g = loep.getContext("2d"), bron = Math.max(nu.c.width, nu.c.height) / 12;
      loep.hidden = false; loep.classList.toggle("rechts", x < 0.5);
      g.fillStyle = "#0a0d0c"; g.fillRect(0, 0, 120, 120); g.drawImage(nu.c, x * nu.c.width - bron / 2, y * nu.c.height - bron / 2, bron, bron, 0, 0, 120, 120);
      g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(60, 46); g.lineTo(60, 74); g.moveTo(46, 60); g.lineTo(74, 60); g.stroke();
    };
    for (const b of vlak.querySelectorAll(".scan-hoek")) {
      const i = Number(b.dataset.hoek); let van = null;
      b.onpointerdown = (e) => { if (bezig) return; b.setPointerCapture(e.pointerId); van = [e.clientX, e.clientY, ...nu.hoeken[i]]; vergroot(i); };
      b.onpointermove = (e) => { if (!van) return; zet(i, van[2] + (e.clientX - van[0]) / nu.w, van[3] + (e.clientY - van[1]) / nu.h); vergroot(i); };
      b.onpointerup = b.onpointercancel = () => { van = null; loep.hidden = true; };
      b.onkeydown = (e) => { const s = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!s || bezig) return; e.preventDefault(); const [x, y] = nu.hoeken[i], n = e.shiftKey ? 0.03 : 0.005; zet(i, x + s[0] * n, y + s[1] * n); };
    }
  }

  async function overnemen() {
    if (bezig) return;
    const { c, at, foto, hoeken, draai } = nu, knop = $("[data-goed]"); bezig = true; knop.disabled = true; knop.textContent = "Even…";
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); // eerst de knop laten zien, dan rekenen
    try {
      const punten = hoeken.map(([x, y]) => [x * c.width, y * c.height]), heel = hoeken.every((p, i) => p[0] === HELE_FOTO[i][0] && p[1] === HELE_FOTO[i][1]);
      let r = heel ? beeld(verklein(c, 3000)) : rechtzetten(beeld(c), punten, velMaat(punten, c));
      if (soort !== "foto") r = ophelderen(r, soort === "grijs");
      const uit = document.createElement("canvas"); uit.width = r.width; uit.height = r.height; uit.getContext("2d").putImageData(new ImageData(r.data, r.width, r.height), 0, 0);
      const blob = await new Promise((ok) => uit.toBlob(ok, "image/jpeg", 0.88)); if (!blob) throw new Error();
      if (!dialog.open) return;
      const blad = { foto, hoeken, draai, soort, blob, url: URL.createObjectURL(blob) };
      if (at === null) bladen.push(blad); else { URL.revokeObjectURL(bladen[at].url); bladen[at] = blad; }
    } catch { fout("Dat lukte niet. Probeer het met een nieuwe foto."); knop.disabled = false; knop.textContent = "Verder"; return; }
    finally { bezig = false; }
    if (rij.length) await bijsnijden(rij.shift()); else overzicht();
  }

  // ───────── Bewaren ─────────

  function bewaren() {
    if (bezig || !naam.trim()) return;
    const fd = new FormData(), knop = $("form .primary"), m = map(); bezig = true; knop.disabled = true;
    bladen.forEach((b, i) => fd.append(b.soort === "grijs" ? "grijs" : "kleur", b.blob, `${i + 1}.jpg`));
    const x = xhr = new XMLHttpRequest(); x.open("POST", `/api/bestanden/scan?${new URLSearchParams({ naam: naam.trim(), ...(m ? { map: m } : {}) })}`);
    x.upload.onprogress = (e) => { knop.textContent = e.loaded < e.total ? `${Math.round((e.loaded / e.total) * 100)}%` : "Even…"; };
    const mis = (tekst) => { xhr = null; bezig = false; if (!dialog.open) return; knop.disabled = false; knop.textContent = "Bewaren"; fout(tekst); };
    x.onerror = () => mis("De verbinding viel weg. Je bladzijden staan hier nog: probeer het zo opnieuw."); x.onabort = () => { xhr = null; bezig = false; };
    x.onload = () => {
      let r; try { r = JSON.parse(x.responseText); } catch { r = {}; }
      // uncertain: hij staat er, alleen loopt de tweede kopie nog.
      if (x.status !== 200 && !r.uncertain) return mis(r.error || "Bewaren lukte niet. Probeer het zo opnieuw.");
      xhr = null; bezig = false; const naar = r.naam ?? `${naam.trim()}.pdf`;
      if (dialog.open) { klaarMetScan = true; sluit(); }
      klaar({ id: r.id, naam: naar });
    };
    x.send(fd);
  }
  return { open };
}
