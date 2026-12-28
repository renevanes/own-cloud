/**
 * De ondertekening van het bedrijf (src/ondertekening). Drie plekken: het scherm waar de eigenaar hem maakt (Inrichten, Ondertekening), ieders
 * eigen regels bij Handtekening en afwezigheid (gemak.js), en de regel onder een nieuw bericht (mail.js). De server zet hem pas onder het
 * bericht als het weggaat; hier zie je alleen hoe hij wordt.
 */
import { icoon } from "/shared/iconen.js";
import { foldFieldsets } from "./fold.js";
import { melding } from "./melding.js";

/** Het voorbeeld staat in een eigen vak zonder scripts, op wit zoals bij de meeste ontvangers. Het groeit mee met wat erin staat. */
export function toonVoorbeeld(vak, html, naam = "Voorbeeld van de ondertekening") {
  const f = document.createElement("iframe"); f.className = "onderteken-beeld"; f.title = naam; f.setAttribute("sandbox", "allow-same-origin");
  f.srcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>body{margin:14px;background:#fff;overflow-wrap:anywhere}a{pointer-events:none}</style></head><body>${html}</body></html>`;
  f.onload = () => { const pas = () => { const h = f.contentDocument?.documentElement.offsetHeight; if (h) f.style.height = `${h + 2}px`; }; pas(); new ResizeObserver(pas).observe(f); };
  vak.replaceChildren(f);
}

/** Ieders eigen deel, bij Handtekening en afwezigheid. `bewaar` krijgt wat er verandert. */
export const eigenRegels = (esc, b) => `<form id="bedrijfForm" class="form narrow-form"><div data-voorbeeld></div>
  ${b.vast ? `<p class="muted">${icoon("slot")} Staat onder alle mail van iedereen.</p>` : `<label class="check"><input type="checkbox" name="aan" ${b.aan ? "checked" : ""}> Onder mijn mail zetten</label><small>Je eigen handtekening hieronder wordt dan niet gebruikt. Per bericht kun je hem uitzetten.</small>`}
  <label>Naam<input name="naam" maxlength="80" value="${esc(b.eigen.naam)}"></label><label>Functie<input name="functie" maxlength="80" value="${esc(b.eigen.functie)}" placeholder="Bijvoorbeeld Hoofd verkoop"></label>
  <label>Je eigen nummer<input name="telefoon" type="tel" maxlength="40" value="${esc(b.eigen.telefoon)}" placeholder="Bijvoorbeeld 06 12345678"></label><label>Groet<input name="groet" maxlength="120" value="${esc(b.eigen.groet)}"></label>
  <p class="error" role="alert"></p><div class="row-actions"><button class="primary">Opslaan</button>${window.EigenPhone || !window.ClipboardItem ? "" : '<button type="button" class="ghost" data-kopieer>Kopiëren voor een ander mailprogramma</button>'}</div></form>`;
export function startEigenRegels(form, b, bewaar) {
  const f = form.elements; toonVoorbeeld(form.querySelector("[data-voorbeeld]"), b.html);
  form.onsubmit = (e) => { e.preventDefault(); bewaar({ bedrijf: { ...(b.vast ? {} : { aan: f.aan.checked }), ...Object.fromEntries(["naam", "functie", "telefoon", "groet"].map((k) => [k, f[k].value])) } }).catch((err) => { form.querySelector(".error").textContent = err.message; }); };
  form.querySelector("[data-kopieer]")?.addEventListener("click", async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([b.html], { type: "text/html" }), "text/plain": new Blob([b.tekst], { type: "text/plain" }) })]); melding("Gekopieerd. Plak hem in je andere mailprogramma bij Handtekening."); } catch { melding("Kopiëren lukte niet."); }
  });
}

/** De regel onder een nieuw bericht: komt de ondertekening eronder, en hoe ziet hij eruit? `haal(postvak)` geeft wat er voor dat adres geldt. */
export function regelBijBericht(form, na, { esc, haal }) {
  const rij = document.createElement("div"); rij.className = "onderteken-rij"; rij.hidden = true; na.after(rij);
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "ondertekenDlg"; document.body.append(dlg);
  let nu = null, aan = true;
  function teken() {
    rij.hidden = !nu; if (!nu) return rij.replaceChildren();
    rij.innerHTML = `${nu.vast ? `<span class="grow">${icoon("slot")} Met de ondertekening van ${esc(nu.naam)}</span>` : `<label class="check grow"><input type="checkbox" name="onderteken" ${aan ? "checked" : ""}> Ondertekening van ${esc(nu.naam)}</label>`}<button type="button" class="ghost">${icoon("oog")}Bekijken</button>`;
  }
  rij.onchange = (e) => { if (e.target.name === "onderteken") aan = e.target.checked; };
  rij.onclick = (e) => {
    if (!e.target.closest("button")) return;
    dlg.innerHTML = `<div class="row"><h3 class="grow">Onder je bericht</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div><div data-voorbeeld></div><p class="muted">Hij komt boven het bericht waar je op antwoordt. Je functie en nummer vul je in bij <a href="#instellingen/mailgemak" data-close>Handtekening en afwezigheid</a>.</p>`;
    dlg.showModal(); toonVoorbeeld(dlg.querySelector("[data-voorbeeld]"), nu.html);
  };
  dlg.onclick = (e) => { const b = e.target.closest("[data-close]"); if (e.target !== dlg && !b) return; dlg.close(); if (b?.href) form.closest("dialog").close(); };
  return {
    /** Een ander adres heeft een eigen ondertekening; `wil` zet het vinkje, zonder blijft het zoals het stond. */
    async kies(postvak, wil) { if (wil !== undefined) aan = wil; const b = await haal(postvak); nu = b && (b.aan || b.vast) ? b : null; teken(); },
    keuze: () => (nu ? { ondertekening: nu.vast || aan } : {}),
  };
}

const WIE = { voor: "Iedereen, en je mag hem uitzetten", vast: "Iedereen, altijd", zelf: "Alleen wie hem zelf aanzet" };
const LOGO = { links: "Links naast de tekst", boven: "Boven de tekst", geen: "Geen logo" };

function maak({ api, esc, section }) {
  const root = section("ondertekening", "Ondertekening"), fold = {};
  const kies = (naam, label, keuzes, nu, meer = "") => `<label>${label}<select name="${naam}" ${meer}>${Object.entries(keuzes).map(([k, n]) => `<option value="${k}" ${k === nu ? "selected" : ""}>${n}</option>`).join("")}</select></label>`;
  let d = null, wacht;
  function teken(tekst = "") {
    const g = d.gegevens, veld = (naam, label, max, bij = "") => `<label>${label}<input name="${naam}" maxlength="${max}" value="${esc(g[naam])}" ${bij}></label>`;
    root.innerHTML = `<h2>Ondertekening</h2><p class="muted">Eén ondertekening onder ieders mail, in je huisstijl. Ieder vult zelf zijn functie en nummer in.</p><div data-voorbeeld></div>
      <form class="form narrow-form"><fieldset><legend>Wat erin staat</legend>${veld("naam", "Naam van je bedrijf", 80, 'required autocomplete="organization"')}${veld("adres", "Adres", 160)}${veld("telefoon", "Telefoon", 40, 'type="tel"')}${veld("site", "Website", 160, 'placeholder="Bijvoorbeeld bakkerij.nl" autocapitalize="none" spellcheck="false"')}
        ${veld("regel", "Extra regel", 200, 'placeholder="Bijvoorbeeld Maandag gesloten"')}<label>Kleine letters<textarea name="voet" rows="2" maxlength="600" placeholder="Bijvoorbeeld KvK 12345678">${esc(g.voet)}</textarea></label></fieldset>
      <fieldset><legend>Hoe hij eruitziet</legend>${kies("logo", "Plaats van het logo", LOGO, g.logo, d.logo ? "" : "disabled")}${d.logo ? "" : "<small>Je hebt nog geen logo.</small>"}<small>Je logo en kleur kies je bij <a href="#instellingen/huisstijl">Huisstijl</a>.</small></fieldset>
      <fieldset><legend>Wie gebruikt hem</legend>${kies("wie", "Geldt voor", WIE, d.wie, d.dienst ? "disabled" : "")}<small>${d.dienst ? "Je aanbieder heeft dit vastgezet." : "Voor één groep regel je het bij Groepen, Regels voor deze groep."}</small><small>Onder mail uit een ander mailprogramma komt hij niet vanzelf.</small></fieldset>
      ${d.reden ? `<p class="muted">${esc(d.reden)}</p>` : ""}<p class="form-msg ok" role="status">${esc(tekst)}</p><div class="row-actions"><button class="primary" ${d.reden ? "disabled" : ""}>${d.gemaakt ? "Opslaan" : "In gebruik nemen"}</button>${d.gemaakt ? '<button type="button" class="ghost danger" data-weg>Niet meer gebruiken</button>' : ""}</div></form>`;
    toonVoorbeeld(root.querySelector("[data-voorbeeld]"), d.html); foldFieldsets(root.querySelector("form"), fold);
  }
  const inhoud = () => { const f = root.querySelector("form").elements; return Object.fromEntries(["naam", "adres", "telefoon", "site", "regel", "voet", "logo"].map((k) => [k, f[k].value])); };
  const zeg = (err) => { const s = root.querySelector("[role=status]"); s.className = "error"; s.textContent = err.message; };
  root.addEventListener("input", () => { clearTimeout(wacht); wacht = setTimeout(async () => { try { const r = await api("/api/ondertekening/voorbeeld", { method: "POST", body: inhoud() }); toonVoorbeeld(root.querySelector("[data-voorbeeld]"), r.html); } catch { /* het voorbeeld blijft zoals het was */ } }, 400); });
  root.addEventListener("submit", async (e) => {
    e.preventDefault(); clearTimeout(wacht);
    try { d = await api("/api/ondertekening", { method: "PUT", body: { ...inhoud(), wie: root.querySelector("form").elements.wie.value } }); teken("Bewaard. Hij komt onder nieuwe mail."); } catch (err) { zeg(err); }
  });
  root.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-weg]") || !confirm("Iedereen gebruikt dan weer zijn eigen handtekening. Doorgaan?")) return;
    try { d = await api("/api/ondertekening", { method: "DELETE" }); teken("De ondertekening staat uit."); } catch (err) { zeg(err); }
  });
  return { async show() { try { d = await api("/api/ondertekening"); teken(); } catch (err) { root.innerHTML = `<h2>Ondertekening</h2><p class="error" role="alert">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "ondertekening") d.show(); } };
