import { icoon } from "/shared/iconen.js";
import { ANDERS, TIP, waarom, zin } from "./zinnen.js";

/**
 * Het venster met de website, zoals je eigen server hem ziet (src/webtaken/zitting.ts). Je tikt op het beeld; wat je typt gaat naar het veld op de website. Hier
 * komt niets van de website zelf binnen, alleen een plaatje. Een wachtwoord dat je typt wordt nergens bewaard.
 */
export function maakVenster({ api, esc, melding, klaar }) {
  const dlg = document.createElement("dialog"); dlg.className = "wt-venster"; dlg.id = "webtaakVenster"; dlg.setAttribute("aria-label", "De website"); document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s), slaap = (ms) => new Promise((k) => setTimeout(k, ms));
  let nu = null; // { id, soort, s, weg, was }
  const stuur = (body) => api(`/api/webtaken/venster/${nu.id}`, { method: "POST", body });
  const doe = async (body) => { try { await stuur(body); } catch (e) { if (nu) fout(e.message); } };
  const fout = (t) => { const p = $(".error"); if (p) p.textContent = t; else melding(t); };
  const knop = (id, tekst, ic, klas = "ghost") => `<button type="button" class="${klas}" data-v="${id}">${ic ? icoon(ic) : ""}${tekst}</button>`;

  /** Wat er onder het beeld staat: wat je nu kunt doen, in één zin met de knoppen erbij. */
  function onder(s) {
    const v = s.veld && nu.weg !== s.veld.naam + s.veld.doe ? s.veld : null, p = (t, klas = "") => `<p class="${klas}">${t}</p>`, rij = (...k) => `<div class="wt-knoppen" data-geen-icoon>${k.join("")}</div>`, mis = `<p class="error" role="alert"></p>`;
    if (s.einde) return { goed: !s.einde.reden, html: `${p(einde(s))}${mis}${rij(knop("sluit", "Sluiten", "", "primary"))}` };
    if (s.vraag) return { html: `${p(`${icoon("let-op")}<span>${s.vraag.onthoud || s.soort === "spelen" ? `Hiermee verstuurt of wijzigt de website iets: <b>${esc(s.vraag.tekst)}</b>` : `De website vraagt: <b>${esc(s.vraag.tekst)}</b>`}</span>`, "wt-let")}${mis}${rij(knop("nee", s.vraag.onthoud ? "Niet doen" : "Nee"), s.vraag.onthoud ? knop("onthoud", "Alleen onthouden") : "", knop("ja", s.vraag.onthoud || s.soort === "spelen" ? "Ja, doe het" : "Ja", "", "primary"))}` };
    if (s.soort === "spelen") return { html: `${p(s.stappen?.length || !nu.stappen?.[s.stap - 1] ? "De website wordt geopend." : `Stap ${s.stap} van ${nu.stappen.length}. ${zin(nu.stappen[s.stap - 1], esc)}`)}${mis}${rij(knop("stop", "Stoppen", "stop"))}` };
    if (!s.maat) return { html: `${p("Je server opent de website. Dat duurt een paar tellen.", "muted")}${mis}` };
    if (v?.doe === "vul") return { veld: true, html: `<form class="wt-typ" data-typ><label>${v.geheim ? "Wachtwoord of code" : v.naam ? esc(v.naam) : "Wat wil je invullen?"}<input name="tekst" maxlength="1000" autocomplete="off" autocapitalize="none" spellcheck="false" type="${v.geheim ? "password" : "text"}" inputmode="${{ email: "email", number: "decimal", tel: "tel" }[v.soort] ?? "text"}" enterkeyhint="done" value="${esc(v.waarde)}"></label>${mis}${rij(knop("weg", "Annuleren"), knop("enter", "Invullen en Enter"), `<button class="primary">Invullen</button>`)}</form>` };
    if (v?.doe === "kies") return { veld: true, html: `<form class="wt-typ" data-kies><label>${v.naam ? esc(v.naam) : "Kies"}<select name="tekst">${v.opties.map((o) => `<option ${o === v.waarde ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>${mis}${rij(knop("weg", "Annuleren"), `<button class="primary">Kiezen</button>`)}</form>` };
    if (v?.doe === "lees") return { veld: true, html: `<form class="wt-typ" data-lees>${p(`Hier staat nu: <b>${esc(v.waarde)}</b>`)}<label>Hoe noem je dit?<input name="tekst" maxlength="60" required autocomplete="off" placeholder="Bijvoorbeeld Verbruik" value="${esc(v.naam)}"></label>${mis}${rij(knop("weg", "Annuleren"), `<button class="primary">Bijhouden</button>`)}</form>` };
    if (s.lezen) return { html: `${p("Tik op het getal of de tekst die je wilt bijhouden.")}${mis}${rij(knop("niet-lezen", "Annuleren"))}` };
    if (s.fase === "opnemen") {
      const n = s.stappen.length - 1, laatst = s.stappen.at(-1);
      return { html: `${p(s.tip ? TIP[s.tip] : n ? `${n === 1 ? "1 stap" : `${n} stappen`}. ${zin(laatst, esc)}` : "Doe nu voor wat hij moet doen. Tik op het beeld.", s.tip ? "wt-tip" : "")}${mis}${rij(n ? knop("ongedaan", "Stap terug") : "", knop("lezen", "Tekst bijhouden"), knop("klaar", "Klaar", "", "primary"))}` };
    }
    if (s.soort === "inloggen") return { html: `${p("Log in zoals je altijd doet. Je wachtwoord wordt niet bewaard.")}${mis}${rij(knop("klaar", "Ik ben ingelogd", "vink", "primary"))}` };
    return { html: `${p(s.aanmelden ? "Log eerst in, zoals je altijd doet. Je wachtwoord wordt niet bewaard." : "Ben je waar je wilt beginnen? Vanaf nu onthoudt hij wat je doet.")}${mis}${rij(knop("opnemen", "Begin met voordoen", "hand", s.aanmelden ? "ghost" : "primary"))}` };
  }
  function einde(s) {
    const e = s.einde; if (e.reden) return `${s.soort === "spelen" && e.stap ? `Hij stopte bij stap ${e.stap}. ` : ""}${waarom(e.reden)}${ANDERS.includes(e.reden) ? ` ${"Sluit dit om te zien wat je kunt doen."}` : ""}`;
    const lees = Object.entries(e.gelezen).map(([k, w]) => `${esc(k)}: <b>${esc(w)}</b>`).join("<br>");
    return `${e.nieuw === 1 ? "Klaar, met 1 nieuw bestand." : e.nieuw ? `Klaar, met ${e.nieuw} nieuwe bestanden.` : nu.haalt && !lees ? "Klaar. Er was niets nieuws." : "Klaar."}${lees ? `<br>${lees}` : ""}`;
  }

  function toon(s) {
    nu.s = s; if (s.beeld) { const i = $("img"); i.src = `data:image/jpeg;base64,${s.beeld}`; i.hidden = false; $(".wt-wacht").hidden = true; }
    if (s.maat) $(".wt-beeld").style.setProperty("--verhouding", s.maat.breed / s.maat.hoog);
    $(".wt-host").textContent = s.host; $("img").alt = s.titel ? `Beeld van de website: ${s.titel}` : "Beeld van de website"; $("[data-v=terug]").hidden = !s.maat || s.soort === "spelen" || !!s.einde;
    const o = onder(s), vak = $(".wt-onder"); if (o.html === nu.was) return; const typte = document.activeElement?.closest?.(".wt-typ"); nu.was = o.html; vak.innerHTML = o.html;
    if (o.veld) { const i = $(".wt-typ input, .wt-typ select"); i.focus({ preventScroll: true }); i.select?.(); } else if (typte) $(".wt-beeld").focus({ preventScroll: true });
  }
  async function volg(mijn) {
    for (let na = 0, mis = 0; nu === mijn;) {
      try { const s = await api(`/api/webtaken/venster/${mijn.id}?na=${na}`); if (nu !== mijn) return; mis = 0; na = s.n; toon(s); if (s.einde) { if (!s.einde.reden && s.soort !== "spelen") { dicht(); klaar(mijn, s); } else klaar(mijn, s, true); return; } await slaap(60); }
      catch (e) { if (nu !== mijn) return; if (e.status === 410 || ++mis > 8) { fout(e.message); return; } await slaap(700 * mis); }
    }
  }

  // ───────── Tikken, schuiven en typen ─────────
  const plek = (e) => { const i = $("img"), r = i.getBoundingClientRect(), m = nu?.s?.maat; return m && !i.hidden && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom ? { x: ((e.clientX - r.left) / r.width) * m.breed, y: ((e.clientY - r.top) / r.height) * m.hoog, schaal: m.hoog / r.height } : null; };
  const mag = () => nu?.s?.maat && nu.s.soort !== "spelen" && !nu.s.vraag && !nu.s.einde; let begin = null, rol = 0, wacht;
  const schuif = (dy) => { rol += dy; wacht ??= setTimeout(() => { wacht = undefined; const d = Math.round(rol); rol = 0; if (d && mag()) void doe({ doe: "rol", dy: Math.max(-3000, Math.min(3000, d)) }); }, 90); };
  function luister() {
    const b = $(".wt-beeld");
    b.onpointerdown = (e) => { const p = mag() && plek(e); begin = p ? { ...p, cy: e.clientY, cx: e.clientX, schoof: false } : null; if (p) b.setPointerCapture(e.pointerId); };
    b.onpointermove = (e) => { if (!begin) return; const dy = begin.cy - e.clientY; if (!begin.schoof && Math.abs(dy) < 8) return; begin.schoof = true; begin.cy = e.clientY; schuif(dy * begin.schaal); };
    b.onpointerup = (e) => { const p = begin; begin = null; if (!p || p.schoof || Math.abs(e.clientX - p.cx) > 12) return; nu.weg = ""; const s = $(".wt-stip"), r = b.getBoundingClientRect(); s.style.left = `${e.clientX - r.left}px`; s.style.top = `${e.clientY - r.top}px`; s.classList.remove("aan"); void s.offsetWidth; s.classList.add("aan"); void doe({ doe: "tik", x: p.x, y: p.y }); };
    b.onpointercancel = () => { begin = null; }; b.addEventListener("wheel", (e) => { e.preventDefault(); if (mag()) schuif(e.deltaY); }, { passive: false });
    b.onkeydown = (e) => { const d = { PageDown: 500, PageUp: -500, ArrowDown: 120, ArrowUp: -120 }[e.key]; if (d && mag()) { e.preventDefault(); schuif(d); } };
  }
  const typ = async (f, enter) => { nu.weg = nu.s.veld.naam + nu.s.veld.doe; await doe({ doe: "typ", tekst: f.elements.tekst.value, enter }); };
  dlg.addEventListener("submit", (e) => { e.preventDefault(); const f = e.target, w = f.elements.tekst.value, d = f.dataset; if ("typ" in d) void typ(f, false); else if ("kies" in d) void doe({ doe: "kies", tekst: w }); else if ("lees" in d) void doe({ doe: "lees", naam: w }); });
  dlg.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-v]"); if (!b || !nu) return; const v = b.dataset.v;
    if (v === "sluit") { if (nu.s?.fase === "opnemen" && nu.s.stappen.length > 1 && !nu.s.einde && !confirm("Stoppen met voordoen? Wat je net voordeed wordt dan niet bewaard.")) return; return dlg.close(); }
    if (v === "weg") { nu.weg = nu.s.veld.naam + nu.s.veld.doe; return toon(nu.s); }
    if (v === "enter") return typ(b.form, true);
    b.disabled = true;
    if (v === "stop") await api(`/api/webtaken/venster/${nu.id}`, { method: "DELETE" }).catch((err) => fout(err.message));
    else await doe({ ja: { doe: "antwoord", met: "ja" }, nee: { doe: "antwoord", met: "nee" }, onthoud: { doe: "antwoord", met: "onthoud" }, lezen: { doe: "lezen", aan: true }, "niet-lezen": { doe: "lezen", aan: false } }[v] ?? { doe: v });
    b.disabled = false;
  });
  /** Dicht zonder dat het venster op je server nog iets hoeft. */
  function dicht() { nu = null; dlg.close(); }
  // Weg is weg: ook met de terugknop. Een taak die loopt gaat wel gewoon door.
  dlg.addEventListener("close", () => { const z = nu; nu = null; if (z && z.soort !== "spelen" && !z.s?.einde) void api(`/api/webtaken/venster/${z.id}`, { method: "DELETE" }).catch(() => {}); dlg.innerHTML = ""; if (z) klaar(z, null, true); });

  /** soort: inloggen, voordoen of spelen. */
  return function open(id, taak, soort) {
    nu = { id, taak: taak.id, soort, stappen: taak.stappen ?? [], haalt: (taak.stappen ?? []).some((s) => s.doe === "download"), s: null, weg: "", was: "" };
    dlg.innerHTML = `<header>${`<button type="button" class="ghost icoonknop" data-v="terug" aria-label="Vorige pagina" hidden>${icoon("links")}</button>`}<span class="wt-adres">${icoon("slot")}<b class="wt-host"></b></span>${`<button type="button" class="ghost icoonknop" data-v="sluit" aria-label="Sluiten">${icoon("sluit")}</button>`}</header>
      <div class="wt-beeld" tabindex="0" role="group" aria-label="De website. Tik om iets te kiezen, schuif om verder te lezen."><img alt="" hidden draggable="false"><p class="wt-wacht" role="status">${icoon("wereld")}Even geduld…</p><i class="wt-stip" aria-hidden="true"></i></div><div class="wt-onder" aria-live="polite"></div>`;
    luister(); if (!dlg.open) dlg.showModal(); void volg(nu);
  };
}
