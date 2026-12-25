import { icoon } from "/shared/iconen.js";
import { vanBeeld } from "/shared/pdfbladen.js";
import { kanTekst, REGEL } from "/shared/pdfschrijven.js";

/**
 * Op één bladzijde schrijven: tekst, de datum, een kruisje, je handtekening, en vlakken zwart maken. Wat je zet kun je slepen,
 * groter maken en weghalen tot je opslaat. Alles staat in delen van de bladzijde (shared/pdfschrijven.js).
 */
const LETTER = "Helvetica, Arial, sans-serif", MATEN = [8, 10, 12, 14, 18, 24, 36], INKT = "#14213d", KLEUREN = [["#000000", "Zwart"], ["#1a4fb4", "Blauw"], ["#c0202a", "Rood"]];

export function maakSchrijven({ esc, tekenBlad }) {
  const dlg = document.createElement("dialog"); dlg.id = "pdfSchrijfDlg"; dlg.className = "viewer pb-schrijf"; dlg.setAttribute("aria-label", "Schrijven op de bladzijde"); document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  /** De handtekening blijft bij de hand zolang de app open is; hij wordt nergens bewaard. */
  let blad, klaar, maat, dingen, dicht, nu, handtekening = null, zwartAan = false, gewijzigd = false, kleur = KLEUREN[0][0];
  const lijst = () => [...dingen, ...dicht];

  const sluit = () => { if (dlg.open) history.back(); };
  let klaarMetBlad = false;
  addEventListener("popstate", () => {
    if (!dlg.open) return;
    if (gewijzigd && !klaarMetBlad && !confirm("Wat je op deze bladzijde zette weggooien?")) { history.pushState({ venster: dlg.id }, ""); return; }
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
    const t = nu && !nu.png && !dicht.includes(nu); $(".pb-maat").hidden = !t; $(".pb-kleur").hidden = !t; if (t) { $(".pb-maat select").value = String(nu.maat); $(".pb-kleur select").value = nu.kleur ?? KLEUREN[0][0]; }
    $("[data-zet=zwart]").setAttribute("aria-pressed", String(zwartAan)); $(".pb-hulp").textContent = zwartAan ? "Sleep over wat weg moet. Bij het opslaan verdwijnt de tekst eronder echt." : nu ? "Sleep om te verplaatsen. Tik nog eens op tekst om hem te wijzigen." : "Kies wat je erop wilt zetten.";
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
  function erbij(d) { midden(d); dingen.push(d); nu = d; zwartAan = false; gewijzigd = true; teken(); }

  // ───────── Tekst en handtekening ─────────

  function vraagTekst(d) {
    const t = document.createElement("dialog"); t.className = "dlg files-dlg"; t.innerHTML = `<form><h3>Tekst</h3><textarea name="v" rows="3" maxlength="2000" aria-label="Tekst">${esc(d?.tekst ?? "")}</textarea><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Klaar</button></div></form>`;
    document.body.append(t); t.showModal(); const veld = t.querySelector("textarea"); veld.focus(); veld.setSelectionRange(veld.value.length, veld.value.length);
    t.addEventListener("close", () => t.remove()); t.querySelector("[data-close]").onclick = () => t.close();
    t.querySelector("form").onsubmit = (e) => {
      e.preventDefault(); const tekst = veld.value.replace(/\r/g, "").trimEnd(); t.close(); if (!tekst.trim()) return;
      if (d) { d.tekst = tekst; pas(d); gewijzigd = true; teken(); } else zetTekst(tekst);
    };
  }
  function zetTekst(tekst, pt = 12) { const d = { tekst, maat: pt, kleur, k: 0 }; pas(d); erbij(d); }
  function vraagHandtekening() {
    const t = document.createElement("dialog"); t.className = "dlg pb-teken"; t.innerHTML = `<h3>Zet je handtekening</h3><canvas aria-label="Tekenvlak"></canvas><p class="muted">Met je vinger, pen of muis. Hij wordt niet bewaard.</p><div class="row"><button type="button" class="ghost" data-opnieuw>Opnieuw</button><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button type="button" class="primary" disabled>Klaar</button></div>`;
    document.body.append(t); t.showModal(); t.addEventListener("close", () => t.remove());
    const c = t.querySelector("canvas"), S = 3, g = c.getContext("2d"), knop = t.querySelector(".primary"); c.width = c.clientWidth * S; c.height = c.clientHeight * S;
    let vak = null, vorig = null; g.lineCap = g.lineJoin = "round"; g.strokeStyle = g.fillStyle = INKT;
    const plek = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * S, (e.clientY - r.top) * S]; };
    const raak = ([x, y]) => { vak = vak ? [Math.min(vak[0], x), Math.min(vak[1], y), Math.max(vak[2], x), Math.max(vak[3], y)] : [x, y, x, y]; };
    c.onpointerdown = (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); vorig = { p: plek(e), m: plek(e), dik: 2.4 * S }; raak(vorig.p); g.beginPath(); g.arc(...vorig.p, 1.2 * S, 0, 7); g.fill(); knop.disabled = false; };
    c.onpointermove = (e) => {
      if (!vorig) return;
      for (const ev of e.getCoalescedEvents?.() ?? [e]) {
        const p = plek(ev), snel = Math.hypot(p[0] - vorig.p[0], p[1] - vorig.p[1]), dik = vorig.dik * .7 + Math.max(1.3, 3 - snel / (14 * S)) * S * .3, m = [(p[0] + vorig.p[0]) / 2, (p[1] + vorig.p[1]) / 2];
        g.lineWidth = dik; g.beginPath(); g.moveTo(...vorig.m); g.quadraticCurveTo(...vorig.p, ...m); g.stroke(); raak(p); vorig = { p, m, dik };
      }
    };
    c.onpointerup = c.onpointercancel = () => { vorig = null; };
    t.querySelector("[data-opnieuw]").onclick = () => { g.clearRect(0, 0, c.width, c.height); vak = null; knop.disabled = true; };
    t.querySelector("[data-close]").onclick = () => t.close();
    knop.onclick = async () => {
      const rand = 3 * S, x = Math.max(0, vak[0] - rand), y = Math.max(0, vak[1] - rand), b = Math.min(c.width, vak[2] + rand) - x, h = Math.min(c.height, vak[3] + rand) - y, u = document.createElement("canvas"); u.width = b; u.height = h; u.getContext("2d").drawImage(c, -x, -y);
      handtekening = await alsPng(u); t.close(); zetHandtekening();
    };
  }
  const alsPng = async (c) => { const blob = await new Promise((ok) => c.toBlob(ok, "image/png")); return { png: new Uint8Array(await blob.arrayBuffer()), url: c.toDataURL("image/png"), vorm: c.height / c.width }; };
  function zetHandtekening() {
    const { png, url, vorm } = handtekening, b = Math.min(150, maat.breed * .4, maat.hoog * .15 / vorm);
    erbij({ png, url, k: 0, b: b / maat.breed, h: b * vorm / maat.hoog });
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
      e.preventDefault(); const d = { x: van[0], y: van[1], b: 0, h: 0, k: 0 }; dicht.push(d); nu = null; teken();
      return sleep(vel, e.pointerId, (x, y) => { d.x = klem(Math.min(van[0], x), 1); d.y = klem(Math.min(van[1], y), 1); d.b = Math.min(1, Math.max(van[0], x)) - d.x; d.h = Math.min(1, Math.max(van[1], y)) - d.y; }, () => { if (d.b * maat.breed < 4 || d.h * maat.hoog < 4) dicht.splice(dicht.indexOf(d), 1); else { nu = d; gewijzigd = true; } });
    }
    if (!el) { if (nu) { nu = null; teken(); } return; }
    e.preventDefault(); const d = el.ding, was = { ...d }, al = nu === d, groter = !!e.target.closest(".pb-greep"); let bewogen = false; nu = d; teken();
    sleep(vel, e.pointerId, (x, y) => {
      const dx = x - van[0], dy = y - van[1]; if (!bewogen && Math.hypot(dx * r.width, dy * r.height) < 5) return; bewogen = gewijzigd = true;
      if (!groter) { d.x = klem(was.x + dx, 1 - d.b); d.y = klem(was.y + dy, 1 - d.h); } else if (d.png) { const f = Math.max(.2, Math.min((was.b + dx) / was.b, (1 - was.x) / was.b, (1 - was.y) / was.h)); d.b = was.b * f; d.h = was.h * f; } else { d.b = Math.max(.01, Math.min(1 - d.x, was.b + dx)); d.h = Math.max(.005, Math.min(1 - d.y, was.h + dy)); }
    }, () => { if (!bewogen && al && d.tekst && !d.png) vraagTekst(d); });
  }
  function sleep(vel, id, ga, eind) {
    vel.setPointerCapture(id); const r = vel.getBoundingClientRect();
    vel.onpointermove = (e) => { ga((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); teken(); };
    vel.onpointerup = vel.onpointercancel = () => { vel.onpointermove = vel.onpointerup = vel.onpointercancel = null; eind(); teken(); };
  }
  function weg(d) { for (const l of [dingen, dicht]) { const i = l.indexOf(d); if (i >= 0) l.splice(i, 1); } nu = null; gewijzigd = true; teken(); }
  dlg.addEventListener("keydown", (e) => {
    const d = e.target.closest?.(".pb-ding")?.ding; if (!d) return;
    const p = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], n = e.shiftKey ? .05 : .005;
    if (p) { d.x = klem(d.x + p[0] * n, 1 - d.b); d.y = klem(d.y + p[1] * n, 1 - d.h); nu = d; gewijzigd = true; } else if (e.key === "Delete" || e.key === "Backspace") return e.preventDefault(), weg(d); else if (e.key === "Enter" && d.tekst && !d.png) return e.preventDefault(), vraagTekst(d); else return;
    e.preventDefault(); teken(); [...dlg.querySelectorAll(".pb-ding")].find((x) => x.ding === d)?.focus();
  });

  // ───────── Openen ─────────

  const ZET = {
    tekst: () => vraagTekst(), datum: () => zetTekst(new Date().toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" })), kruis: () => zetTekst("X", 14),
    hand: () => (handtekening ? zetHandtekening() : vraagHandtekening()), zwart() { zwartAan = !zwartAan; nu = null; teken(); },
  };
  async function open(b, daarna) {
    blad = b; klaar = daarna; dingen = (b.dingen ?? []).map((d) => ({ ...d })); dicht = (b.dicht ?? []).map((d) => ({ ...d })); nu = null; zwartAan = false; gewijzigd = false;
    const knop = (id, teken_, naam) => `<button type="button" class="ghost" data-zet="${id}" ${id === "zwart" ? 'aria-pressed="false"' : ""}>${teken_}<span>${naam}</span></button>`;
    dlg.innerHTML = `<div class="viewer-bar"><button type="button" class="ghost" data-dicht>Annuleren</button><span class="grow"></span><label class="pb-maat" hidden><select aria-label="Lettergrootte">${MATEN.map((m) => `<option>${m}</option>`).join("")}</select></label><label class="pb-kleur" hidden><select aria-label="Kleur">${KLEUREN.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label><button type="button" class="primary" data-klaar disabled>Klaar</button></div>
      <p class="pb-hulp" role="status">Laden…</p><div class="pb-om"><div class="pb-vel"></div></div>
      <div class="pb-zet" role="toolbar" aria-label="Erop zetten">${knop("tekst", icoon("tekst"), "Tekst")}${knop("datum", icoon("agenda"), "Datum")}${knop("kruis", icoon("sluit"), "Kruisje")}${knop("hand", icoon("schrijf"), "Handtekening")}${knop("zwart", icoon("verboden"), "Zwart maken")}</div>`;
    dlg.showModal(); history.pushState({ venster: dlg.id }, "");
    $("[data-dicht]").onclick = sluit; $(".pb-om").onpointerdown = wijs;
    $(".pb-om").onclick = (e) => { const w = e.target.closest(".pb-weg"); if (w) weg(w.parentElement.ding); };
    $(".pb-zet").onclick = (e) => { const z = e.target.closest("[data-zet]")?.dataset.zet; if (z && maat) ZET[z](); };
    $(".pb-maat select").onchange = (e) => { nu.maat = Number(e.target.value); pas(nu); gewijzigd = true; teken(); };
    $(".pb-kleur select").onchange = (e) => { nu.kleur = kleur = e.target.value; gewijzigd = true; teken(); };
    $("[data-klaar]").onclick = async (e) => {
      e.target.disabled = true; if (!gewijzigd) return sluit();
      const af = []; for (const d of dingen) af.push(d.tekst && !kanTekst(d.tekst) ? await alsPlaatje(d) : d);
      klaarMetBlad = true; const nieuw = { ...blad, dingen: af, dicht }; sluit(); addEventListener("popstate", () => klaar(nieuw), { once: true });
    };
    maat = null; const mijn = blad;
    try {
      const { canvas, breed, hoog } = await tekenBlad(b, Math.min(2400, Math.max(innerWidth, innerHeight) * Math.min(devicePixelRatio || 1, 2) * 1.3)); if (blad !== mijn || !dlg.open) return;
      maat = { breed, hoog }; const vel = $(".pb-vel"), om = $(".pb-om"); vel.append(canvas);
      const past = () => { if (!dlg.open || !vel.isConnected) return removeEventListener("resize", past); vel.style.width = `${Math.max(Math.min(om.clientWidth - 16, (om.clientHeight - 16) * breed / hoog), Math.min(om.clientWidth - 16, 560))}px`; teken(); };
      addEventListener("resize", past); past(); $("[data-klaar]").disabled = false;
    } catch { $(".pb-hulp").textContent = "Deze bladzijde kan hier niet worden getoond."; }
  }

  /** Een bladzijde met zwarte vlakken, als pdf van één plaatje. */
  async function zwart(b) {
    const { canvas, breed, hoog } = await tekenBlad(b, 2400), g = canvas.getContext("2d"); g.fillStyle = "#000";
    for (const d of b.dicht) g.fillRect(Math.floor(d.x * canvas.width) - 1, Math.floor(d.y * canvas.height) - 1, Math.ceil(d.b * canvas.width) + 2, Math.ceil(d.h * canvas.height) + 2);
    const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", .9)); return vanBeeld({ jpeg: new Uint8Array(await blob.arrayBuffer()), breed, hoog });
  }
  return { open, zwart, dicht() { if (dlg.open) { gewijzigd = false; dlg.close(); } } };
}
