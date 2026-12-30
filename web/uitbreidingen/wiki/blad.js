import { cloudAdres } from "/shared/cloudadres.js";
import { icoon } from "/shared/iconen.js";
import { haal, lees as uitLade, zet as inLade } from "/shared/lade.js";
import { wieErZijn } from "/shared/meetypen.js";
import { voegSamen } from "/shared/tekstverschil.js";
import { bytes } from "/shared/weergave.js";
import { adressenIn, bijlagenIn, dingVan, schrijfRegel } from "/shared/wikitekst.js";
import { maakBalk } from "./balk.js";
import { lees } from "./lezen.js";
import { maakVeld } from "./veld.js";
import { doorWie, moment, titelVan, zin } from "./woorden.js";

/**
 * Eén pagina: lezen, en schrijven met anderen tegelijk (features/samen.js). Wat je typt wordt vanzelf bewaard. Lukt dat niet, dan staat het op dit toestel (in de
 * lade) tot het wel lukt; intussen veranderd door een ander, dan komen beide wijzigingen erin.
 */
const KLAD = "wiki-klad", WACHT = 1200;

/** `op` = { terug(), ga(sub), veranderd(p): titel of plek anders, boom(): de boom van deze ruimte, labels(): alle labels ervan, vensters }. */
export function maakBlad(kit, root, op) {
  const { api, esc, me, delen, melding } = kit, { vensters } = op;
  root.innerHTML = `<div class="wiki-kop"><button type="button" class="ghost icoonknop wiki-terug" data-doe="terug" aria-label="Terug">${icoon("links")}</button><nav class="wiki-pad" aria-label="Waar je bent"></nav><span class="wiki-stand muted" role="status"></span>
      <button type="button" class="ghost icoonknop" data-doe="ster" aria-label="Met een ster">${icoon("ster")}</button><button type="button" class="ghost icoonknop" data-doe="menu" aria-label="Meer over deze pagina">${icoon("puntjes")}</button><button type="button" class="primary" data-doe="wissel" data-geen-icoon></button></div>
    <div class="wiki-rol"><article class="wiki-vel"><h1 class="wiki-titel" tabindex="-1"></h1><textarea class="wiki-titel" rows="1" maxlength="300" aria-label="Titel van de pagina" placeholder="Titel van de pagina" enterkeyhint="next"></textarea><p class="wiki-wie muted"></p><p class="wiki-mensen muted" role="status" hidden></p>
      <div class="wiki-lees wiki-tekst"></div><div class="wiki-veldvak"><div class="wiki-lees wiki-veld" role="textbox" aria-multiline="true" aria-label="Tekst van de pagina" spellcheck="true" autocapitalize="sentences"></div></div><div class="wiki-voet"></div></article></div>
    <button type="button" class="wiki-praat" data-doe="praat" hidden>${icoon("vraag")}Reageren op deze tekst</button><div class="wiki-balk" hidden></div>`;
  const $ = (s) => root.querySelector(s), kopEl = $("h1.wiki-titel"), titel = $("textarea.wiki-titel"), veldEl = $(".wiki-veld"), tekstEl = $(".wiki-tekst"), rol = $(".wiki-rol"), voet = $(".wiki-voet"), balkEl = $(".wiki-balk"), mensen = $(".wiki-mensen"), wissel = $("[data-doe=wissel]");
  let p = null, schrijft = false, sessie = null, wacht, bezig = null, beurt = 0, klad = null, kladTimer, citaat = "", uitgeklapt = null;
  const actief = () => !!sessie?.actief(), vuil = () => !!p && schrijft && (actief() ? !sessie.klaar() : titel.value !== p.titel || veldEl.value !== p.tekst), zeg = (t) => { const s = $(".wiki-stand"); if (s.textContent !== t) s.textContent = t; };
  const ding = (a) => p?.dingen[a];
  const veld = maakVeld(veldEl, { ding, bijlagen: () => p?.bijlagen ?? {}, bij: (getypt) => gewijzigd("tekst", getypt), bijKeuze: (k) => balk.toon(k), bestanden: (f) => void stuurOp(f), samen: actief, opdracht: (wat, a) => { if (wat === "bewaar") void bewaar(); else if (wat === "klaar") void klaar(); else if (wat === "ding") void zetDing(a); else balk.doe(wat); } });
  const balk = maakBalk(balkEl, kit, vensters, { veld: () => veld, bestanden: (f) => void stuurOp(f), pagina: () => p, kent: (a, d) => { p.dingen[a] ??= d; }, naarPagina: async (t) => { const n = await api("/api/wiki/paginas", { method: "POST", body: { ruimte: p.ruimte.id, boven: p.id, titel: t } }); op.veranderd(n); return n; } });
  // In een oude browser groeit een tekstvak niet vanzelf mee.
  const hoogte = () => { if (CSS.supports("field-sizing", "content")) return; titel.style.height = "auto"; titel.style.height = `${titel.scrollHeight}px`; };

  // ───────── Laten zien ─────────

  function teken() {
    const leeg = !p; root.classList.toggle("schrijft", schrijft); for (const k of root.querySelectorAll(".wiki-kop [data-doe]:not(.wiki-terug)")) k.hidden = leeg; $(".wiki-vel").hidden = leeg; balkEl.hidden = !schrijft; if (leeg) return;
    const deel = (naar, t) => `<a href="#deel/wiki/${naar}">${esc(t)}</a>`; $(".wiki-pad").innerHTML = [deel(`r${p.ruimte.id}`, p.ruimte.naam), ...p.pad.map((x) => deel(x.id, titelVan(x)))].join(`<i aria-hidden="true">${icoon("rechts", "klein")}</i>`);
    const ster = $("[data-doe=ster]"); ster.setAttribute("aria-pressed", String(p.ster)); ster.hidden = schrijft || p.sjabloon; wissel.hidden = !p.schrijven; wissel.textContent = schrijft ? "Klaar" : "Bewerken"; $("[data-doe=menu]").hidden = schrijft;
    kopEl.hidden = schrijft; titel.hidden = !schrijft; tekstEl.hidden = schrijft; $(".wiki-veldvak").hidden = !schrijft; voet.hidden = schrijft; const wie = $(".wiki-wie"); wie.hidden = schrijft;
    if (schrijft) return; const { titel: heet, tekst } = klad ?? p; kopEl.textContent = titelVan({ titel: heet });
    wie.innerHTML = `${p.sjabloon ? `<b>Sjabloon.</b> ` : ""}${esc(doorWie(p.door, p.gewijzigd))}${p.labels.map((l) => ` <a class="wiki-label" href="#deel/wiki/r${p.ruimte.id}/${encodeURIComponent(l)}">${esc(l)}</a>`).join("")}`;
    tekstEl.innerHTML = tekst.trim() ? lees(tekst, { ding, bijlagen: p.bijlagen, onder: p.onder, vinken: p.schrijven && !klad }) : `<p class="muted">${p.schrijven ? "Deze pagina is nog leeg." : "Hier staat nog niets."}</p>`;
    tekenVoet();
  }
  /** Onder de tekst: wat eronder hangt, wat ernaartoe wijst, bestanden en reacties. Elk een blok dat je openklapt. */
  function tekenVoet() {
    const erin = new Set(bijlagenIn(p.tekst)), los = Object.entries(p.bijlagen).filter(([id]) => !erin.has(Number(id))), blok = (id, ic, naam, aantal, html) => `<details data-blok="${id}" ${uitgeklapt === id ? "open" : ""}><summary>${icoon(ic)}<span class="grow">${naam}</span><span class="muted">${aantal || ""}</span></summary>${html}</details>`;
    const link = (x) => `<li><a class="meer-row" href="${esc(x.naar)}">${icoon(x.icoon)}<span class="grow">${esc(x.titel)}${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span></a></li>`;
    const reactie = (r) => `<li><div class="wiki-reactie">${r.citaat ? `<q>${esc(r.citaat)}</q>` : ""}<p>${esc(r.tekst)}</p><small class="muted">${esc(`${r.van.ik ? "Jij" : r.van.naam}, ${moment(r.op)}`)}${r.gewijzigd ? " (gewijzigd)" : ""}</small></div>${r.van.ik || p.schrijven ? `<button type="button" class="ghost icoonknop" data-reactie="${r.id}" aria-label="Meer over deze reactie">${icoon("puntjes")}</button>` : ""}</li>`;
    voet.innerHTML = p.sjabloon ? (p.schrijven ? `<div class="row-actions"><button type="button" class="ghost" data-doe="hiermee">${icoon("plus")}Pagina hiermee maken</button></div>` : "") : `${p.onder.length && !p.tekst.split("\n").includes("{paginas}") ? blok("onder", "wiki", "Pagina's hieronder", p.onder.length, `<ul class="files-acts">${p.onder.map((x) => link({ naar: `#deel/wiki/${x.id}`, icoon: "tekst", titel: titelVan(x) })).join("")}</ul>`) : ""}
      ${p.hierheen.length ? blok("hierheen", "link", "Verwijst hiernaartoe", p.hierheen.length, `<ul class="files-acts">${p.hierheen.map(link).join("")}</ul>`) : ""}
      ${los.length ? blok("bestanden", "bijlage", "Bestanden", los.length, `<ul class="files-acts">${los.map(([id, f]) => `<li><a class="meer-row" ${f ? `href="/api/wiki/bijlage/${id}/inhoud?download=1" data-bijlage="${id}" download="${esc(f.naam)}"` : ""}>${icoon("bestand")}<span class="grow">${esc(f?.naam ?? "Dit bestand is er niet meer")}<small>${f ? esc(bytes(f.grootte)) : ""}</small></span></a></li>`).join("")}</ul>`) : ""}
      ${blok("reacties", "vraag", "Reacties", p.reacties.length, `${p.reacties.length ? `<ul class="wiki-reacties">${p.reacties.map(reactie).join("")}</ul>` : ""}<form class="wiki-reageer">${citaat ? `<div class="wiki-citaat"><q>${esc(citaat)}</q><button type="button" class="ghost icoonknop" data-doe="geen-citaat" aria-label="Zonder deze tekst">${icoon("sluit")}</button></div>` : ""}<textarea name="tekst" rows="2" maxlength="4000" aria-label="Je reactie" placeholder="Bijvoorbeeld een vraag of een aanvulling"></textarea><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="ghost">Plaatsen</button></div></form>`)}`;
  }
  voet.addEventListener("toggle", (e) => { const d = e.target.dataset.blok; if (!d) return; if (e.target.open) { uitgeklapt = d; for (const x of voet.querySelectorAll("details[open]")) if (x !== e.target) x.open = false; } else if (uitgeklapt === d) uitgeklapt = null; }, true);
  voet.addEventListener("submit", (e) => { e.preventDefault(); const f = e.target, t = f.elements.tekst.value.trim(); if (!t) return f.elements.tekst.focus(); void doe(async () => { const r = await api(`/api/wiki/paginas/${p.id}/reacties`, { method: "POST", body: { tekst: t, ...(citaat ? { citaat } : {}) } }); citaat = ""; p.reacties = r.reacties; tekenVoet(); }, (err) => { f.querySelector(".error").textContent = zin(err); }); });

  // ───────── Openen ─────────

  const pad = (id) => `/api/wiki/paginas/${id}`;
  /** `schrijven` = meteen aan de slag, zoals bij een nieuwe pagina. */
  async function open(id, { schrijven = false } = {}) {
    if (p?.id === id) { if (schrijven && !schrijft) begin(); else await ververs(); return p; }
    await dicht(); const mijn = ++beurt; zeg(""); citaat = ""; uitgeklapt = null; let n; try { await stuurKladden(); if (mijn !== beurt) return null; n = await api(pad(id)); } catch (err) { if (mijn === beurt) { p = null; teken(); } throw err; }
    if (mijn !== beurt) return null; neem(n); rol.scrollTop = 0; if (klad) zeg("Staat nog op dit apparaat"); if (schrijven && n.schrijven) begin(); return n;
  }
  function neem(n) { p = n; klad = uitLade(KLAD, {})[n.id] ?? null; teken(); }
  /** Opnieuw ophalen; je blijft lezen waar je was. */
  async function ververs() {
    if (!p || schrijft) return; const id = p.id, mijn = beurt; let n; try { n = await api(pad(id)); } catch (err) { if (err.status === 404 && mijn === beurt) { p = null; teken(); op.terug(); } return; }
    if (mijn !== beurt || schrijft || p?.id !== id) return; const typt = voet.contains(document.activeElement) && voet.querySelector("textarea")?.value; if (typt || JSON.stringify(n) === JSON.stringify(p)) { if (typt) Object.assign(p, n); return; } const y = rol.scrollTop; neem(n); rol.scrollTop = y;
  }
  /** Weg van deze pagina: eerst bewaren. */
  async function dicht() { beurt++; praatKnop.hidden = true; if (!p) return; if (schrijft) await stopSchrijven(); p = null; teken(); }

  // ───────── Schrijven ─────────

  function begin() {
    if (!p?.schrijven || schrijft) return; schrijft = true; praatKnop.hidden = true; const plek = voorsteRegel(), oud = klad; titel.value = p.titel; veld.begin(p.tekst, true); teken(); hoogte(); zeg("");
    // Er stond nog iets op dit toestel dat nooit aankwam: dat komt erbij.
    if (oud) { const t = voegSamen(oud.basis.titel, oud.titel, p.titel), b = voegSamen(oud.basis.tekst, oud.tekst, p.tekst); if (t === null || b === null) { kladWeg(); void doe(() => alsKopie(oud)); } else { titel.value = t; veldEl.value = b; hoogte(); if (vuil()) wacht = setTimeout(bewaar, 100); else kladWeg(); } }
    koppel(); if (!titel.value && !veldEl.value) titel.focus(); else { veld.focus(!veldEl.value.trim() || plek === null); if (plek) { const blok = veldEl.children[plek]; if (blok) rol.scrollTop += blok.getBoundingClientRect().top - rol.getBoundingClientRect().top - 12; } }
  }
  /** De regel die nu bovenaan in beeld staat: daar ga je verder als je gaat schrijven. */
  function voorsteRegel() { const boven = rol.getBoundingClientRect().top; if (rol.scrollTop < 40) return 0; for (const h of tekstEl.querySelectorAll("[data-regel], [data-vink]")) if (h.getBoundingClientRect().bottom > boven) return Number(h.dataset.regel ?? h.dataset.vink); return null; }
  function koppel() {
    sessie?.dicht(); sessie = null; toonMensen([]); const n = p; if (!delen.samen || n.queued) return;
    const s = sessie = delen.samen.koppel({
      ding: `wiki:${n.id}`, velden: { titel, tekst: veldEl }, basis: () => ({ titel: n.titel, tekst: n.tekst }), vooraf: async () => { while (bezig) await bezig; return true; },
      bijTekst(v) { if (v === "titel") hoogte(); }, bijMensen: (l) => { if (p === n) toonMensen(l); },
      bijBewaard({ velden, gewijzigd: g, mijn }) { const heet = n.titel !== velden.titel; Object.assign(n, velden, { gewijzigd: g }); if (mijn) { zeg("Opgeslagen"); if (!vuil()) kladWeg(); } if (heet) op.veranderd(n); void nieuweDingen(); },
      bijSchrijven(mag) { if (mag === n.schrijven) return; n.schrijven = mag; if (!mag && p === n && schrijft) { melding("Je mag in deze ruimte nu alleen nog lezen."); void klaar(); } },
      bijWeg(mijn) { if (sessie !== s) return; sessie = null; if (mijn) void bewaar(); else { melding("Deze pagina is er niet meer."); schrijft = false; p = null; teken(); op.terug(); } }, bijLos: () => void bewaar(),
    });
  }
  function toonMensen(l) { const wie = wieErZijn(l); if (mensen.textContent !== wie) mensen.textContent = wie; mensen.hidden = !wie; veld.mensen(l.filter((m) => m.plek?.veld === "tekst").map((m) => ({ naam: m.zelf ? "Jij" : m.naam, van: m.plek.van, tot: m.plek.tot, vers: m.typt }))); }
  function gewijzigd(v, getypt = true) { if (!schrijft) return; clearTimeout(wacht); zeg(""); if (v === "titel") hoogte(); if (!sessie?.lokaal(v, getypt)) wacht = setTimeout(bewaar, WACHT); onthoud(); }
  titel.oninput = () => gewijzigd("titel"); titel.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); veld.focus(!veldEl.value); } }; titel.onblur = () => { if (!actief()) void bewaar(); }; veldEl.addEventListener("blur", () => { if (!actief()) void bewaar(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && schrijft) { onthoud(true); void bewaar(); } });

  /** Zolang het niet in de cloud staat, staat het hier op het toestel. */
  function onthoud(nu = false) { clearTimeout(kladTimer); const n = p, doe2 = () => { if (p !== n || !vuil()) return; klad = { titel: titel.value, tekst: veldEl.value, basis: { titel: n.titel, tekst: n.tekst } }; void inLade(KLAD, { ...uitLade(KLAD, {}), [n.id]: klad }); }; if (nu) doe2(); else kladTimer = setTimeout(doe2, 2500); }
  function kladWeg() { clearTimeout(kladTimer); klad = null; const alle = uitLade(KLAD, {}); if (p && p.id in alle) { const { [p.id]: _, ...rest } = alle; void inLade(KLAD, Object.keys(rest).length ? rest : null); } }

  /** Wat eerder niet aankwam alsnog bewaren: bij het openen, en zodra er weer verbinding is. */
  let stuurt = null; const stuurKladden = () => (stuurt ??= (async () => {
    for (const [id, k] of Object.entries(await haal(KLAD, {}))) {
      if (schrijft && p?.id === Number(id)) continue; const klaar2 = () => { const { [id]: _, ...rest } = uitLade(KLAD, {}); if (p?.id === Number(id)) klad = null; return inLade(KLAD, Object.keys(rest).length ? rest : null); };
      try {
        const hun = await api(pad(id)), t = voegSamen(k.basis.titel, k.titel, hun.titel), b = voegSamen(k.basis.tekst, k.tekst, hun.tekst); if (!hun.schrijven) throw Object.assign(new Error(), { status: 403 });
        if (t === null || b === null) await api("/api/wiki/paginas", { method: "POST", body: { ruimte: hun.ruimte.id, boven: hun.boven, titel: `${k.titel || "Pagina"} (kopie)`, tekst: k.tekst } }); else if (t !== hun.titel || b !== hun.tekst) await api(pad(id), { method: "PATCH", body: { titel: t, tekst: b, basis: hun.gewijzigd } }); await klaar2();
      } catch (err) { if (err.status !== 403 && err.status !== 404) return; await klaar2(); melding(`Je laatste wijziging in ${titelVan(k)} kon niet meer bewaard worden.`, () => navigator.clipboard.writeText(k.tekst), 30_000, "Tekst kopiëren"); }
    }
  })().catch(() => {}).finally(() => { stuurt = null; }));

  /** Elders gewijzigd: beide wijzigingen erin. Null = jullie wijzigden dezelfde woorden. */
  async function voegErbij(n, mijn) {
    for (let keer = 0; keer < 3; keer++) {
      const hun = await api(pad(n.id)), t = voegSamen(n.titel, mijn.titel, hun.titel), b = voegSamen(n.tekst, mijn.tekst, hun.tekst); if (!hun.schrijven || t === null || b === null) return null; const nu = { titel: t, tekst: b };
      try { return { r: t === hun.titel && b === hun.tekst ? hun : await api(pad(n.id), { method: "PATCH", body: { ...nu, basis: hun.gewijzigd } }), nu }; } catch (err) { if (err.status !== 409) throw err; }
    }
    return null;
  }
  /** Samenvoegen kon niet: jouw tekst komt als pagina ernaast te staan. */
  async function alsKopie(t) { const n = await api("/api/wiki/paginas", { method: "POST", body: { ruimte: p.ruimte.id, boven: p.boven, titel: `${t.titel || "Pagina"} (kopie)`, tekst: t.tekst } }); op.veranderd(n); return n; }
  /** Bewaren wat er nu staat. Steeds één tegelijk; typte je door, dan volgt er vanzelf nog een. */
  async function bewaar() {
    clearTimeout(wacht); if (!vuil()) return bezig ?? undefined; await sessie?.rustig(); if (actief()) { if (!sessie.klaar()) zeg("Opslaan…"); if (await sessie.bewaar()) return; return bewaar(); }
    if (bezig) { await bezig; return bewaar(); } if (!vuil()) return; const n = p, stuur = { titel: titel.value, tekst: veldEl.value }; let nu = stuur; zeg("Opslaan…");
    bezig = (async () => {
      let r; try {
        try { r = await api(pad(n.id), { method: "PATCH", body: { ...stuur, basis: n.gewijzigd } }); }
        catch (err) {
          if (err.status === 409 && !err.uncertain) { const erbij = await voegErbij(n, stuur); if (!erbij) { const k = await alsKopie(stuur); kladWeg(); schrijft = false; sessie?.dicht(); sessie = null; melding("Iemand anders wijzigde dezelfde woorden. Jouw tekst staat nu op een eigen pagina ernaast."); op.ga(String(k.id)); return; } ({ r, nu } = erbij); }
          else throw err;
        }
      } catch (err) {
        onthoud(true); if (p !== n) return; if (err.status === 403 || err.status === 404) return zeg("Je kunt hier niet meer schrijven. Kopieer je tekst voor je weggaat."); zeg(!err.status || err.status >= 500 ? "Nog niet opgeslagen. Je tekst staat op dit apparaat." : err.message); if (!err.status || err.status >= 500 || err.status === 429) wacht = setTimeout(bewaar, 8000); return;
      }
      const heet = n.titel !== nu.titel; if (p === n && schrijft) for (const [v, el] of [["titel", titel], ["tekst", veldEl]]) { const samen = voegSamen(stuur[v], el.value, nu[v]); if (samen !== null && samen !== el.value) el.value = samen; }
      Object.assign(n, nu, { gewijzigd: r.gewijzigd, door: r.door ?? n.door, dingen: { ...n.dingen, ...r.dingen } }); if (heet) op.veranderd(n); if (p !== n) return; hoogte(); if (vuil()) { zeg(""); wacht = setTimeout(bewaar, WACHT); } else { zeg("Opgeslagen"); kladWeg(); veld.verfris(); }
    })(); try { await bezig; } finally { bezig = null; }
  }
  /** Van een verwijzing die je plakte weten we nog niet hoe hij heet. */
  async function nieuweDingen() { const n = p; if (!n || !adressenIn(n.tekst).some((a) => !(a in n.dingen) && dingVan(a))) return; try { const r = await api(pad(n.id)); for (const a of adressenIn(n.tekst)) n.dingen[a] ??= r.dingen[a] ?? null; if (p === n) veld.verfris(); } catch { /* dan staat er hoe het heette */ } }
  async function zetDing(a) { const d = dingVan(a); let naam = d?.soort === "wiki" ? titelVan(op.boom(p)?.pagina(Number(d.id)) ?? {}) : ""; if (d?.soort === "wiki") try { const x = await api(pad(d.id)); p.dingen[a] = { titel: titelVan(x), icoon: "wiki", naar: a }; naam = titelVan(x); } catch { /* geen toegang: dan alleen het adres */ } veld.ding(`[[${a} ${(naam || "Verwijzing").replace(/[\\\]|]/g, "\\$&")}]]`); void bewaar().then(nieuweDingen); }

  async function stopSchrijven() { await bewaar(); schrijft = false; sessie?.dicht(); sessie = null; toonMensen([]); if (!klad) veld.begin("", false); }
  async function klaar() { if (!schrijft) return; wissel.disabled = true; try { const n = p; await stopSchrijven(); if (p !== n) return; teken(); zeg(klad ? "Staat nog op dit apparaat" : ""); const y = rol.scrollTop; if (!klad) await ververs(); rol.scrollTop = y; if (p) wissel.focus(); } finally { wissel.disabled = false; } }

  async function stuurOp(files) {
    if (!files.length || !p) return; const n = p, data = new FormData(); for (const f of files.slice(0, 20)) data.append("f", f, f.name || "foto.png"); zeg(files.length === 1 ? "Het bestand wordt toegevoegd…" : `${files.length} bestanden worden toegevoegd…`);
    try {
      const uit = await api(`${pad(n.id)}/bijlage`, { method: "POST", body: data }), goed = uit.filter((x) => x.bijlage), fout = uit.find((x) => x.fout); for (const x of goed) n.bijlagen[x.bijlage.id] = x.bijlage; if (p !== n) return; zeg(fout ? `${fout.naam}: ${fout.fout}` : "");
      if (schrijft && goed.length) { veld.zet(goed.map((x) => (x.bijlage.kijk === "beeld" ? schrijfRegel({ soort: "beeld", onder: "", bijlage: x.bijlage.id, maat: "" }, []) : schrijfRegel({ soort: "tekst", vak: "" }, [{ t: x.naam, m: 0, l: `bijlage:${x.bijlage.id}` }])))); veld.focus(); }
    } catch (err) { if (p === n) zeg(zin(err)); }
  }

  // ───────── Knoppen ─────────

  const doe = async (werk, mis = (err) => melding(zin(err))) => { try { return await werk(); } catch (err) { mis(err); } };
  const praatKnop = $(".wiki-praat"), gekozen = () => { const s = getSelection(); return !schrijft && p && !p.sjabloon && s.rangeCount && !s.isCollapsed && tekstEl.contains(s.anchorNode) && tekstEl.contains(s.focusNode) ? s.toString().replace(/\s+/g, " ").trim().slice(0, 300) : ""; };
  let praatTimer; document.addEventListener("selectionchange", () => { clearTimeout(praatTimer); if (!root.isConnected || root.closest("[hidden]")) return; praatTimer = setTimeout(() => { praatKnop.hidden = !gekozen(); }, 250); });
  praatKnop.addEventListener("pointerdown", (e) => e.preventDefault());
  function bekijk(id) { const f = p.bijlagen[id]; if (!f) return; const adres = `/api/wiki/bijlage/${id}/inhoud`; delen.bestanden.view({ id: Number(id), naam: f.naam, soort: "", foto: false, grootte: f.grootte, isMap: false, adres, beeldAdres: `/api/wiki/bijlage/${id}/beeld`, acties: () => { vensters.open(`${vensters.kop(f.naam)}<ul class="files-acts"><li><a class="meer-row" href="${adres}?download=1" download="${esc(f.naam)}" data-close>${icoon("download")}<span class="grow">Downloaden</span></a></li></ul>`); } }); }
  const KNOP = {
    terug: () => op.terug(), wissel: () => (schrijft ? klaar() : begin()), menu,
    ster: async () => { const n = p, aan = !n.ster; await api(`${pad(n.id)}/ster`, { method: "PUT", body: { aan } }); n.ster = aan; if (p === n) teken(); op.veranderd(n); },
    praat: () => { citaat = gekozen(); praatKnop.hidden = true; uitgeklapt = "reacties"; tekenVoet(); const t = voet.querySelector(".wiki-reageer textarea"); t.focus(); t.scrollIntoView({ block: "center" }); }, "geen-citaat": () => { const t = voet.querySelector("textarea").value; citaat = ""; tekenVoet(); voet.querySelector("textarea").value = t; },
    hiermee: async () => { const n = await api(`${pad(p.id)}/kopie`, { method: "POST", body: { titel: "" } }); op.veranderd(n); op.ga(`${n.id}/schrijf`); },
  };
  root.addEventListener("click", (e) => {
    const k = e.target.closest("[data-doe], [data-naar], [data-kijk], [data-reactie]"); if (!k || balkEl.contains(k) || veldEl.contains(k)) return; const d = k.dataset;
    if (d.doe) return void doe(KNOP[d.doe]); if (d.kijk) return bekijk(d.kijk); if (d.reactie) return reactieMenu(p.reacties.find((r) => r.id === Number(d.reactie)));
    const h = tekstEl.querySelector(`[data-regel="${d.naar}"]`); if (h) { h.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); h.focus({ preventScroll: true }); }
  });
  tekstEl.addEventListener("change", (e) => {
    const v = e.target.closest("[data-vink]"); if (!v) return; const n = p, regel = Number(v.dataset.vink), aan = v.checked; v.disabled = true;
    void doe(async () => { const r = await api(`${pad(n.id)}/vink`, { method: "POST", body: { regel, tekst: n.tekst.split("\n")[regel], aan } }); if (p === n) { const y = rol.scrollTop; neem(r); rol.scrollTop = y; tekstEl.querySelector(`[data-vink="${regel}"]`)?.focus({ preventScroll: true }); } }, (err) => { v.checked = !aan; v.disabled = false; melding(zin(err)); if (err.status === 409) void ververs(); });
  });
  function reactieMenu(r) {
    vensters.open(`${vensters.kop("Reactie")}<ul class="files-acts">${r.van.ik ? vensters.rij("wijzig", "schrijf", "Wijzigen") : ""}${vensters.rij("weg", "prullenbak", "Weghalen", "", "danger")}</ul><p class="error" role="alert"></p>`); const klaar2 = (x) => { p.reacties = x.reacties; tekenVoet(); vensters.dlg.close(); };
    vensters.knoppen({ weg: async () => klaar2(await api(`/api/wiki/reacties/${r.id}`, { method: "DELETE" })), wijzig: () => { vensters.open(`<form>${vensters.kop("Reactie wijzigen")}<textarea name="tekst" rows="4" maxlength="4000" required aria-label="Je reactie">${esc(r.tekst)}</textarea>${vensters.voet("Opslaan")}</form>`); vensters.formulier(async (v) => klaar2(await api(`/api/wiki/reacties/${r.id}`, { method: "PATCH", body: { tekst: v.tekst.value } }))); } });
  }
  function menu() {
    const n = p, { rij } = vensters, s = n.schrijven, tickets = delen.tickets?.aan();
    vensters.open(`${vensters.kop(titelVan(n))}<ul class="files-acts wiki-menu" data-geen-icoon>${s && !n.sjabloon ? rij("onder", "plus", "Pagina hieronder maken") : ""}${rij("versies", "klok", "Eerdere versies")}${s ? rij("labels", "label", "Labels") : ""}${s && !n.sjabloon ? rij("plaats", "map-in", "Verplaatsen") : ""}${n.sjabloon ? "" : rij("kopie", "kopieer", "Kopie maken")}${s && !n.sjabloon ? rij("sjabloon", "sjabloon", "Als sjabloon bewaren") : ""}
      ${tickets && !n.sjabloon ? rij("ticket", "hulp", "Ticket maken") : ""}${rij("link", "link", "Link kopiëren", "Voor wie bij deze ruimte mag")}${rij("print", "print", "Afdrukken of pdf")}${s ? rij("weg", "prullenbak", "Weggooien", "", "danger") : ""}</ul><p class="error" role="alert"></p>`);
    const dicht2 = (f) => async () => { vensters.dlg.close(); await f(); };
    vensters.knoppen({
      onder: dicht2(async () => { const x = await vensters.nieuw({ ruimte: n.ruimte.id, boven: n.id }); if (x) { op.veranderd(x); op.ga(`${x.id}/schrijf`); } }), plaats: () => vensters.plaats(n), kopie: () => vensters.plaats(n, true), labels: () => vensters.labels(n, op.labels(n), (l) => { n.labels = l; if (p === n) teken(); op.veranderd(n); }),
      versies: () => vensters.versies(n, s ? async (id) => { const r = await api(`${pad(n.id)}/versies/${id}/terug`, { method: "POST", body: {} }); if (p === n) neem(r); op.veranderd(r); melding("De eerdere versie staat er weer. Wat er stond is nu zelf een eerdere versie."); } : null),
      sjabloon: async () => { const x = await api(`${pad(n.id)}/kopie`, { method: "POST", body: { titel: titelVan(n), sjabloon: true } }); vensters.dlg.close(); op.veranderd(x); melding("Een nieuwe pagina in deze ruimte kan hier nu mee beginnen.", () => op.ga(String(x.id)), 8000, "Bekijken"); },
      ticket: dicht2(() => delen.tickets.nieuw({ dingen: [{ soort: "wiki", id: String(n.id), titel: titelVan(n) }] })),
      link: async () => { await navigator.clipboard.writeText(`${cloudAdres()}/#deel/wiki/${n.id}`); vensters.dlg.close(); melding("De link is gekopieerd."); }, print: dicht2(() => druk(n)),
      weg: async () => { const { aantal } = await api(pad(n.id), { method: "DELETE" }); vensters.dlg.close(); const naar = n.pad.at(-1)?.id ?? `r${n.ruimte.id}`; p = null; teken(); op.ga(String(naar)); op.veranderd(n); melding(aantal > 1 ? `${titelVan(n)} en wat eronder staat liggen in de prullenbak.` : `${titelVan(n)} ligt in de prullenbak.`, async () => { await api(`/api/wiki/weg/pagina/${n.id}/terug`, { method: "POST", body: {} }); op.veranderd(n); op.ga(String(n.id)); }); },
    });
  }
  /** Afdrukken: de foto's gaan als gegevens mee, want het afdrukvel mag zelf niets ophalen. */
  async function druk(n) {
    const doos = document.createElement("div"); doos.innerHTML = lees(n.tekst, { ding: (a) => n.dingen[a], bijlagen: n.bijlagen, onder: n.onder }); for (const x of doos.querySelectorAll("svg")) x.remove(); for (const x of doos.querySelectorAll("button")) x.replaceWith(...x.childNodes); for (const x of doos.querySelectorAll("input")) x.replaceWith(x.checked || x.hasAttribute("checked") ? "☑ " : "☐ ");
    await Promise.all([...doos.querySelectorAll("img")].map(async (i) => { try { const b = await (await fetch(i.getAttribute("src"))).blob(); i.src = await new Promise((k, mis) => { const l = new FileReader(); l.onload = () => k(l.result); l.onerror = mis; l.readAsDataURL(b); }); } catch { i.remove(); } }));
    delen.afdrukken.print(titelVan(n), `<h1>${esc(titelVan(n))}</h1>${doos.innerHTML}`, "table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 8px;text-align:left;vertical-align:top}blockquote,.wiki-vak{border-left:3px solid #888;margin:8px 0;padding:2px 12px}.wiki-vinken{list-style:none;padding-left:4px}pre{background:#f3f3f3;padding:8px}figure{margin:12px 0}figcaption{color:#555;font-size:12px}.klein img{max-width:240px}a{color:inherit}.wiki-inhoud ul{list-style:none}h2,h3,h4{break-after:avoid}tr,figure{break-inside:avoid}");
  }

  teken(); // Tot de pagina er is staat er niets, ook geen knoppen die nog niets doen.
  return { open, ververs, dicht, bewaar, stuurKladden, id: () => p?.id ?? null, pagina: () => p, schrijft: () => schrijft, vuil, /** Van scherm gewisseld: bewaren en niet meer meelezen. */ async weg() { if (schrijft) { await bewaar(); if (!root.closest("[hidden]")) return; sessie?.dicht(); sessie = null; toonMensen([]); } }, /** Weer in beeld: verder waar je was. */ terug() { if (schrijft && !sessie) koppel(); } };
}
