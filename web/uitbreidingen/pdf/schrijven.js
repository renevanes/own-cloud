import { icoon } from "/shared/iconen.js";
import { vanBeeld } from "/shared/pdfbladen.js";
import { kanTekst, REGEL } from "/shared/pdfschrijven.js";
import { vergroten } from "/shared/vergroten.js";
import { alsPng, maakHandtekening } from "./handtekening.js";

/**
 * Op één bladzijde schrijven: tekst, de datum, een kruisje, je handtekening, en vlakken zwart maken. Wat je zet kun je slepen,
 * groter maken en weghalen tot je opslaat. Bladeren kan zonder te sluiten; pas bij Klaar gaat alles in één keer naar de pdf. Alles staat in delen van de bladzijde (shared/pdfschrijven.js).
 */
const LETTER = "Helvetica, Arial, sans-serif", MATEN = [8, 10, 12, 14, 18, 24, 36], KLEUREN = [["#000000", "Zwart"], ["#1a4fb4", "Blauw"], ["#c0202a", "Rood"]];

export function maakSchrijven({ esc, tekenBlad }) {
  const dlg = document.createElement("dialog"); dlg.id = "pdfSchrijfDlg"; dlg.className = "viewer pb-schrijf"; dlg.setAttribute("aria-label", "Schrijven op de bladzijde"); document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  const handtekening = maakHandtekening();
  /** `werk`: de bladen die je al wijzigde, op nummer; `terug`: hoe dit blad eruitzag vóór elke stap. */
  let bladen, i = 0, werk, klaar, maat, dingen, dicht, nu, terug = [], verg, breek = null, zwartAan = false, gewijzigd = false, kleur = KLEUREN[0][0];
  const lijst = () => [...dingen, ...dicht], kopie = () => [dingen, dicht].map((l) => l.map((d) => ({ ...d })));
  /** Vlak voor een wijziging. */
  const stap = () => { terug.push({ was: kopie(), gewijzigd }); if (terug.length > 60) terug.shift(); gewijzigd = true; };
  const vuil = () => gewijzigd || werk?.size > 0;

  const sluit = () => { if (dlg.open) history.back(); };
  let klaarMetBlad = false;
  addEventListener("popstate", () => {
    if (!dlg.open) return;
    if (vuil() && !klaarMetBlad && !confirm("Weggooien wat je erop zette?")) { history.pushState({ venster: dlg.id }, ""); return; }
    klaarMetBlad = false; dlg.close(); dlg.innerHTML = "";
  });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); sluit(); });

  // ───────── Meten en tonen ─────────

  /** Hoe groot tekst is, in punten. */
  function meet(tekst, pt) {
    const g = document.createElement("canvas").getContext("2d"); g.font = `100px ${LETTER}`; const regels = tekst.split("\n");
    return [Math.max(...regels.map((r) => g.measureText(r || " ").width)) * pt / 100, regels.length * pt * REGEL];
  }
  function pas(d) { const [b, h] = meet(d.tekst, d.maat), [bb, hh] = d.k % 2 ? [h, b] : [b, h]; d.b = bb / maat.breed; d.h = hh / maat.hoog; }
  function teken() {
    const vel = $(".pb-vel"), pt = vel.clientWidth / maat.breed;
    for (const el of vel.querySelectorAll(".pb-ding")) el.remove();
    for (const d of lijst()) {
      const el = document.createElement("div"), k = d.k ?? 0, zwart = dicht.includes(d); el.className = `pb-ding${zwart ? " zwart" : ""}${d === nu ? " nu" : ""}`; el.tabIndex = 0; el.ding = d;
      el.setAttribute("role", "group"); el.setAttribute("aria-label", zwart ? "Zwart vlak" : d.png ? "Handtekening" : d.tekst);
      Object.assign(el.style, { left: `${d.x * 100}%`, top: `${d.y * 100}%`, width: `${d.b * 100}%`, height: `${d.h * 100}%` });
      if (!zwart) {
        const in_ = document.createElement(d.png ? "img" : "span"), [ib, ih] = k % 2 ? [d.h * maat.hoog, d.b * maat.breed] : [d.b * maat.breed, d.h * maat.hoog];
        if (d.png) { in_.src = d.url; in_.alt = ""; in_.draggable = false; } else { in_.textContent = d.tekst; in_.style.fontSize = `${d.maat * pt}px`; in_.style.color = d.kleur ?? ""; }
        Object.assign(in_.style, { width: `${ib * pt}px`, height: `${ih * pt}px`, transform: `translate(-50%, -50%) rotate(${k * 90}deg)` }); el.append(in_);
      }
      if (d === nu) el.insertAdjacentHTML("beforeend", `<button type="button" class="pb-weg" aria-label="Weghalen">${icoon("sluit")}</button>${d.png || zwart ? `<i class="pb-greep"></i>` : ""}`);
      vel.append(el);
    }
    const t = nu && !nu.png && !dicht.includes(nu); $(".pb-maat").hidden = !t; $(".pb-kleur").hidden = !t; $("[data-ander]").hidden = !nu?.hand; $("[data-stap]").disabled = !terug.length; if (t) { $(".pb-maat select").value = String(nu.maat); $(".pb-kleur select").value = nu.kleur ?? KLEUREN[0][0]; }
    $("[data-zet=zwart]").setAttribute("aria-pressed", String(zwartAan)); $(".pb-hulp").textContent = zwartAan ? "Sleep over wat weg moet. Bij het opslaan verdwijnt de tekst eronder echt." : nu ? nu.tekst && !nu.png ? "Sleep om te verplaatsen. Tik nog eens op tekst om hem te wijzigen." : "Sleep om te verplaatsen, of aan het rondje om groter te maken." : "Kies wat je erop wilt zetten.";
  }
  const klem = (n, max) => Math.max(0, Math.min(Math.max(0, max), n));
  /** Midden in wat je nu van de bladzijde ziet. */
  function midden(d) {
    const v = $(".pb-vel").getBoundingClientRect(), o = $(".pb-om").getBoundingClientRect(), y = (Math.max(v.top, o.top) + Math.min(v.bottom, o.bottom)) / 2, x = (Math.max(v.left, o.left) + Math.min(v.right, o.right)) / 2;
    d.x = klem((x - v.left) / v.width - d.b / 2, 1 - d.b); d.y = klem((y - v.top) / v.height - d.h / 2, 1 - d.h);
    // Niet boven op wat er al staat, als er onder nog plek is.
    const raakt = (a) => a !== d && a.x < d.x + d.b && d.x < a.x + a.b && a.y < d.y + d.h && d.y < a.y + a.h, begin = d.y;
    for (let a; (a = lijst().find(raakt)); ) { d.y = a.y + a.h + .012; if (d.y + d.h > 1) { d.y = begin; break; } }
    return d;
  }
  function erbij(d) { stap(); midden(d); dingen.push(d); nu = d; zwartAan = false; teken(); }

  // ───────── Tekst en handtekening ─────────

  function vraagTekst(d) {
    const t = document.createElement("dialog"); t.className = "dlg files-dlg"; t.innerHTML = `<form><h3>Tekst</h3><textarea name="v" rows="3" maxlength="2000" aria-label="Tekst">${esc(d?.tekst ?? "")}</textarea><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Klaar</button></div></form>`;
    document.body.append(t); t.showModal(); const veld = t.querySelector("textarea"); veld.focus(); veld.setSelectionRange(veld.value.length, veld.value.length);
    t.addEventListener("close", () => t.remove()); t.querySelector("[data-close]").onclick = () => t.close();
    t.querySelector("form").onsubmit = (e) => {
      e.preventDefault(); const tekst = veld.value.replace(/\r/g, "").trimEnd(); t.close(); if (!tekst.trim()) return;
      if (d) { stap(); d.tekst = tekst; pas(d); teken(); } else zetTekst(tekst);
    };
  }
  function zetTekst(tekst, pt = 12) { const d = { tekst, maat: pt, kleur, k: 0 }; pas(d); erbij(d); }
  function zetHandtekening({ png, url, vorm }) {
    const b = Math.min(150, maat.breed * .4, maat.hoog * .15 / vorm); erbij({ png, url, hand: true, k: 0, b: b / maat.breed, h: b * vorm / maat.hoog });
  }
  /** Een andere op dezelfde plek, even breed. */
  function anders() {
    const d = nu; handtekening.vraag(({ png, url, vorm }) => { if (!dingen.includes(d)) return; stap(); const om = d.k % 2, b = om ? d.h * maat.hoog : d.b * maat.breed, h = b * vorm; Object.assign(d, { png, url, b: (om ? h : b) / maat.breed, h: (om ? b : h) / maat.hoog }); teken(); });
  }
  /** Tekens die de gewone letter in een pdf niet kent (Pools, Grieks, een smiley) gaan er als plaatje op. */
  async function alsPlaatje(d) {
    const S = 4, [b, h] = meet(d.tekst, d.maat), c = document.createElement("canvas"), g = c.getContext("2d"); c.width = Math.ceil(b * S); c.height = Math.ceil(h * S); g.font = `${d.maat * S}px ${LETTER}`; g.fillStyle = d.kleur ?? "#000";
    d.tekst.split("\n").forEach((r, i) => g.fillText(r, 0, d.maat * S * (i * REGEL + .93))); return { ...d, png: (await alsPng(c)).png };
  }

  // ───────── Slepen ─────────

  function wijs(e) {
    const vel = e.target.closest(".pb-vel"); if (!vel || e.button) return;
    const r = vel.getBoundingClientRect(), van = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height], el = e.target.closest(".pb-ding");
    if (e.target.closest(".pb-weg")) return;
    if (zwartAan && !el) {
      e.preventDefault(); const voor = terug.length; stap(); const d = { x: van[0], y: van[1], b: 0, h: 0, k: 0 }; dicht.push(d); nu = null; teken();
      return sleep(vel, e.pointerId, voor, (x, y) => { d.x = klem(Math.min(van[0], x), 1); d.y = klem(Math.min(van[1], y), 1); d.b = Math.min(1, Math.max(van[0], x)) - d.x; d.h = Math.min(1, Math.max(van[1], y)) - d.y; }, () => { if (d.b * maat.breed < 4 || d.h * maat.hoog < 4) herstel(); else nu = d; });
    }
    if (!el) { if (nu) { nu = null; teken(); } return; }
    e.preventDefault(); const d = el.ding, was = { ...d }, al = nu === d, groter = !!e.target.closest(".pb-greep"); let bewogen = false; nu = d; teken();
    sleep(vel, e.pointerId, terug.length, (x, y) => {
      const dx = x - van[0], dy = y - van[1]; if (!bewogen && Math.hypot(dx * r.width, dy * r.height) < 5) return; if (!bewogen) { stap(); bewogen = true; }
      if (!groter) { d.x = klem(was.x + dx, 1 - d.b); d.y = klem(was.y + dy, 1 - d.h); } else if (d.png) { const f = Math.max(.2, Math.min((was.b + dx) / was.b, (1 - was.x) / was.b, (1 - was.y) / was.h)); d.b = was.b * f; d.h = was.h * f; } else { d.b = Math.max(.01, Math.min(1 - d.x, was.b + dx)); d.h = Math.max(.005, Math.min(1 - d.y, was.h + dy)); }
    }, () => { if (!bewogen && al && d.tekst && !d.png) vraagTekst(d); });
  }
  function sleep(vel, id, stappen, ga, eind) {
    vel.setPointerCapture(id); const r = vel.getBoundingClientRect(), los = () => { vel.onpointermove = vel.onpointerup = vel.onpointercancel = breek = null; };
    // Een tweede vinger erbij is vergroten: wat de eerste deed gaat terug.
    breek = () => { los(); if (terug.length > stappen) herstel(); teken(); };
    vel.onpointermove = (e) => { ga((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); teken(); };
    vel.onpointerup = vel.onpointercancel = () => { los(); eind(); teken(); };
  }
  function herstel() { const t = terug.pop(); if (!t) return; [dingen, dicht] = t.was; gewijzigd = t.gewijzigd; nu = null; }
  function weg(d) { stap(); for (const l of [dingen, dicht]) { const i = l.indexOf(d); if (i >= 0) l.splice(i, 1); } nu = null; teken(); }
  dlg.addEventListener("keydown", (e) => {
    const d = e.target.closest?.(".pb-ding")?.ding; if (!d) return;
    const p = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], n = e.shiftKey ? .05 : .005;
    if (p) { stap(); d.x = klem(d.x + p[0] * n, 1 - d.b); d.y = klem(d.y + p[1] * n, 1 - d.h); nu = d; } else if (e.key === "Delete" || e.key === "Backspace") return e.preventDefault(), weg(d); else if (e.key === "Enter" && d.tekst && !d.png) return e.preventDefault(), vraagTekst(d); else return;
    e.preventDefault(); teken(); [...dlg.querySelectorAll(".pb-ding")].find((x) => x.ding === d)?.focus();
  });

  // ───────── Openen ─────────

  const ZET = {
    tekst: () => vraagTekst(), datum: () => zetTekst(new Date().toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" })), kruis: () => zetTekst("X", 14),
    async hand() { const h = await handtekening.haal(); if (h) zetHandtekening(h); else handtekening.vraag(zetHandtekening); }, zwart() { zwartAan = !zwartAan; nu = null; teken(); },
  };
  /** `alle` zijn de bladen, `n` waar je begint. Daarna krijg je een Map met de nieuwe bladen, op nummer. */
  function open(alle, n, daarna) {
    bladen = alle; werk = new Map(); klaar = daarna; gewijzigd = false;
    const knop = (id, teken_, naam) => `<button type="button" class="ghost" data-zet="${id}" ${id === "zwart" ? 'aria-pressed="false"' : ""}>${teken_}<span>${naam}</span></button>`;
    dlg.innerHTML = `<div class="viewer-bar"><button type="button" class="ghost" data-dicht>Annuleren</button><button type="button" class="ghost icoonknop" data-stap aria-label="Stap terug" disabled>${icoon("terugdraai")}</button><span class="grow"></span><button type="button" class="ghost" data-ander hidden>Andere</button><label class="pb-maat" hidden><select aria-label="Lettergrootte">${MATEN.map((m) => `<option>${m}</option>`).join("")}</select></label><label class="pb-kleur" hidden><select aria-label="Kleur">${KLEUREN.map(([k, naam]) => `<option value="${k}">${naam}</option>`).join("")}</select></label><button type="button" class="primary" data-klaar disabled>Klaar</button></div>
      <p class="pb-hulp" role="status"></p><div class="pb-vak"><div class="pb-om"><div class="pb-vel"></div></div></div>${bladen.length > 1 ? `<div class="pb-blader" data-geen-icoon><button type="button" class="ghost icoonknop" data-ga="-1" aria-label="Vorige bladzijde">${icoon("links")}</button><span></span><button type="button" class="ghost icoonknop" data-ga="1" aria-label="Volgende bladzijde">${icoon("rechts")}</button></div>` : ""}
      <div class="pb-zet" role="toolbar" aria-label="Erop zetten">${knop("tekst", icoon("tekst"), "Tekst")}${knop("datum", icoon("agenda"), "Datum")}${knop("kruis", icoon("sluit"), "Kruisje")}${knop("hand", icoon("schrijf"), "Handtekening")}${knop("zwart", icoon("verboden"), "Zwart maken")}</div>`;
    dlg.showModal(); history.pushState({ venster: dlg.id }, "");
    const om = $(".pb-om"); $("[data-dicht]").onclick = sluit; om.onpointerdown = wijs; $("[data-stap]").onclick = () => { herstel(); teken(); }; $("[data-ander]").onclick = anders;
    om.onclick = (e) => { const w = e.target.closest(".pb-weg"); if (w) weg(w.parentElement.ding); };
    $(".pb-zet").onclick = (e) => { const z = e.target.closest("[data-zet]")?.dataset.zet; if (z && maat) ZET[z](); };
    $(".pb-maat select").onchange = (e) => { stap(); nu.maat = Number(e.target.value); pas(nu); teken(); };
    $(".pb-kleur select").onchange = (e) => { stap(); nu.kleur = kleur = e.target.value; teken(); };
    if ($(".pb-blader")) $(".pb-blader").onclick = (e) => { const d = Number(e.target.closest("[data-ga]")?.dataset.ga); if (d) { houd(); toon(i + d); } };
    $("[data-klaar]").onclick = async (e) => {
      e.target.disabled = true; houd(); if (!werk.size) return sluit(); const uit = new Map();
      for (const [nr, b] of werk) { const af = []; for (const d of b.dingen) af.push(d.tekst && !d.png && !kanTekst(d.tekst) ? await alsPlaatje(d) : d); uit.set(nr, { ...b, dingen: af }); }
      klaarMetBlad = true; sluit(); addEventListener("popstate", () => klaar(uit), { once: true });
    };
    let wacht; verg = vergroten(om, { inhoud: () => $(".pb-vel"), max: 5, kan: () => !!maat, begin: () => breek?.(), zet() { past(); clearTimeout(wacht); wacht = setTimeout(scherp, 250); } }); $(".pb-vak").append(verg.balk);
    const maten = () => { if (!dlg.open || !om.isConnected) return removeEventListener("resize", maten); if (maat) past(); }; addEventListener("resize", maten); return toon(n);
  }
  /** Onthoud wat je op dit blad zette. */
  function houd() { if (gewijzigd) werk.set(i, { ...(werk.get(i) ?? bladen[i]), dingen, dicht }); gewijzigd = false; }
  const passend = () => { const om = $(".pb-om"); return Math.max(Math.min(om.clientWidth - 16, (om.clientHeight - 16) * maat.breed / maat.hoog), Math.min(om.clientWidth - 16, 560)); };
  function past() { $(".pb-vel").style.width = `${passend() * verg.k}px`; teken(); }
  const beeld = (keer = 1) => tekenBlad(bladen[i], Math.min(4000, Math.max(innerWidth, innerHeight) * Math.min(devicePixelRatio || 1, 2) * 1.3 * keer));
  /** Vergroot is de tekening te grof: opnieuw, met meer punten. */
  async function scherp() { const mijn = i, k = verg.k, oud = $(".pb-vel > canvas"); if (!dlg.open || !oud || k <= (oud.keer ?? 1)) return; try { const { canvas } = await beeld(k); canvas.keer = k; if (dlg.open && i === mijn && oud.isConnected) oud.replaceWith(canvas); } catch { /* dan blijft de grovere staan */ } }
  async function toon(n) {
    const mijn = i = n, b = werk.get(n) ?? bladen[n], vel = $(".pb-vel"); dingen = b.dingen ?? []; dicht = b.dicht ?? []; [dingen, dicht] = kopie(); nu = maat = null; terug = []; zwartAan = false; verg.passend(); vel.replaceChildren(); $(".pb-hulp").textContent = "Laden…";
    if ($(".pb-blader")) { $(".pb-blader span").textContent = `${n + 1} van ${bladen.length}`; $("[data-ga='-1']").disabled = n === 0; $("[data-ga='1']").disabled = n === bladen.length - 1; }
    try {
      const { canvas, breed, hoog } = await beeld(); if (i !== mijn || !dlg.open || !vel.isConnected || maat) return;
      maat = { breed, hoog }; vel.append(canvas); past(); $("[data-klaar]").disabled = false;
    } catch { if (i === mijn && dlg.open) $(".pb-hulp").textContent = "Deze bladzijde kan hier niet worden getoond."; }
  }

  /** Een bladzijde met zwarte vlakken, als pdf van één plaatje. */
  async function zwart(b) {
    const { canvas, breed, hoog } = await tekenBlad(b, 2400), g = canvas.getContext("2d"); g.fillStyle = "#000";
    for (const d of b.dicht) g.fillRect(Math.floor(d.x * canvas.width) - 1, Math.floor(d.y * canvas.height) - 1, Math.ceil(d.b * canvas.width) + 2, Math.ceil(d.h * canvas.height) + 2);
    const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", .9)); return vanBeeld({ jpeg: new Uint8Array(await blob.arrayBuffer()), breed, hoog });
  }
  return { open, zwart, dicht() { if (dlg.open) { gewijzigd = false; werk.clear(); dlg.close(); } } };
}
