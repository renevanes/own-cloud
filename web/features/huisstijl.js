import { SITE } from "/shared/hulplink.js";
import { icoon, MERK } from "/shared/iconen.js";

const BEWAARD = "eigen-huisstijl";
const KLEUREN = [["#0c6b4e", "Groen"], ["#1f5fbf", "Blauw"], ["#0b7285", "Petrol"], ["#6741d9", "Paars"], ["#b02a6b", "Roze"], ["#c0342a", "Rood"], ["#b45309", "Oranje"], ["#37424a", "Grijs"]];

/**
 * De huisstijl van de cloud (src/huisstijl): de eigen naam en het logo in de kop, op het inlogscherm en in het tabblad, met klein
 * erbij dat het op Eigen Cloud werkt. En het scherm waar de eigenaar ze kiest; elke keuze is meteen te zien en bewaard.
 */
function maak({ api, esc, section }, delen) {
  const $ = (s, el = document) => el.querySelector(s), root = section("huisstijl", "Huisstijl"), basis = document.title, inlogkop = $("#loginForm h1"), inlogtekst = $("#loginForm h1 + p");
  const inlogNaam = inlogkop.textContent;
  let nu = { naam: null, logo: null }, d = null;

  // De kop op de telefoon krijgt een tweede regel, de computer een eigen kop.
  const vak = document.createElement("div"), regel = document.createElement("small"), titel = $("#schermTitel"); vak.className = "kop-naam"; titel.replaceWith(vak); vak.append(titel, regel);
  const kopLogo = document.createElement("img"); kopLogo.className = "merk kop-logo"; kopLogo.alt = ""; vak.before(kopLogo);
  const balk = document.createElement("div"); balk.className = "huisbalk"; $("#app").prepend(balk);
  const link = () => `<a class="werkt-op" href="${SITE}" target="_blank" rel="noopener">Werkt op Eigen Cloud</a>`;
  const onder = document.createElement("p"); onder.className = "huis-onder"; onder.hidden = true; onder.innerHTML = link(); $("#loginForm").append(onder);
  const voet = document.createElement("p"); voet.className = "broncode huis-voet"; voet.hidden = true; voet.innerHTML = link(); $("[data-sec=begin] .begin-voet").after(voet);

  function toon(h) {
    nu = h; const eigen = !!(h.naam || h.logo), naam = h.naam ?? inlogNaam;
    document.documentElement.toggleAttribute("data-huisstijl", eigen);
    delen.bovenbalk.cloud(h.naam ?? basis); $("link[rel=icon]").href = h.logo ?? "/icon.svg";
    for (const m of document.querySelectorAll("#login .merk, #invite .merk, .topbar .merk")) m.outerHTML = h.logo ? `<img class="merk" src="${esc(h.logo)}" alt="">` : MERK;
    inlogkop.textContent = naam; onder.hidden = voet.hidden = !eigen; inlogtekst.hidden = !!h.naam;
    if (h.logo) kopLogo.src = h.logo;
    regel.innerHTML = h.naam ? `<b>${esc(h.naam)}</b><span>· Eigen Cloud</span>` : "Eigen Cloud";
    balk.innerHTML = eigen ? `<img class="merk" src="${esc(h.logo)}" alt=""><b>${esc(naam)}</b>${link()}` : "";
  }
  async function haal() {
    try { const r = await fetch("/huisstijl.json", { cache: "no-cache" }); if (!r.ok) return; const h = await r.json(); toon(h); localStorage.setItem(BEWAARD, JSON.stringify(h)); } catch { /* geen verbinding: zoals het laatst was */ }
  }
  // Meteen zoals de vorige keer, zodat de kop niet verspringt.
  try { const h = JSON.parse(localStorage.getItem(BEWAARD)); if (h) toon(h); } catch { /* nog niets bewaard */ }
  haal();

  /** Na een wijziging: ook de kleuren opnieuw ophalen. De oude blijven staan tot de nieuwe er zijn. */
  async function ververs() {
    const oud = $('link[href^="/huisstijl.css"]'), nieuw = oud.cloneNode(); nieuw.href = `/huisstijl.css?${Date.now()}`;
    await Promise.all([haal(), new Promise((klaar) => { nieuw.onload = nieuw.onerror = klaar; oud.after(nieuw); })]); oud.remove(); window.dispatchEvent(new Event("huisstijl")); // een thema kan deze kleur overnemen
  }

  function teken(tekst = "") {
    const v = d.voorstel, eigen = d.naam || d.eigenLogo || d.kleur;
    root.innerHTML = `<h2>Huisstijl</h2><p class="muted">Zo ziet iedereen in je cloud de app. Klein erbij blijft staan dat het op Eigen Cloud werkt.</p>
      ${v && !eigen ? `<p><button type="button" class="primary" data-facturen>${icoon("bon")}Overnemen van je facturen</button></p>` : ""}
      <form class="form narrow-form"><label>Naam<input name="naam" maxlength="40" value="${esc(d.naam ?? "")}" placeholder="${esc(v?.naam || inlogNaam)}" autocomplete="organization" enterkeyhint="done"></label>
      <div class="huis-logo">${d.logo ? `<img src="${esc(d.logo)}" alt="Je logo">` : ""}<label class="btn ghost">${icoon("upload")}${d.eigenLogo ? "Ander logo" : "Logo kiezen"}<input type="file" name="logo" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden></label>${d.eigenLogo ? '<button type="button" class="ghost" data-logo-weg>Logo weghalen</button>' : ""}</div>
      <div class="huis-kleuren" role="group" aria-label="Kleur"><span>Kleur</span>${KLEUREN.map(([k, naam]) => `<button type="button" data-kleur="${k}" data-geen-icoon style="--k:${k}" title="${naam}" aria-label="${naam}" aria-pressed="${(d.kleur ?? KLEUREN[0][0]) === k}"></button>`).join("")}<input type="color" name="kleur" value="${d.kleur ?? KLEUREN[0][0]}" title="Eigen kleur" aria-label="Eigen kleur"></div>
      ${d.aangepast ? '<p class="muted"><small>Je kleur is voor tekst en knoppen iets donkerder gemaakt, zodat alles goed leesbaar blijft.</small></p>' : ""}
      <label class="check"><input type="checkbox" name="buiten" ${d.buiten ? "checked" : ""}> Ook op het inlogscherm en bij gedeelde links</label></form>
      <p role="status" class="muted">${esc(tekst)}</p>${eigen ? '<button type="button" class="ghost" data-terugzetten>Terug naar Eigen Cloud</button>' : ""}`;
    // Op het veld zelf: terwijl je een logo uitzoekt kan het scherm opnieuw getekend zijn (de naam werd net bewaard), en dan hoort root het niet meer.
    $("[name=logo]", root).onchange = (e) => { if (e.target.files[0]) bewaarLogo(e.target.files[0]); };
  }
  async function doe(werk, tekst) {
    try { d = await werk(); await ververs(); teken(tekst); } catch (err) { const s = $("[role=status]", root); s.className = "error"; s.textContent = err.message; }
  }
  const bewaarLogo = (bestand) => doe(async () => {
    const r = await fetch("/api/huisstijl/logo", { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: bestand }), uit = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(uit.error ?? "Het logo kon niet worden bewaard."); return uit;
  }, "Bewaard.");
  const bewaar = (body) => doe(() => api("/api/huisstijl", { method: "PUT", body }), "Bewaard.");
  root.addEventListener("submit", (e) => { e.preventDefault(); document.activeElement?.blur(); });
  root.addEventListener("change", (e) => {
    const { name, value, checked } = e.target;
    if (name === "naam") bewaar({ naam: value });
    if (name === "kleur") bewaar({ kleur: value });
    if (name === "buiten") bewaar({ buiten: checked });
  });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.kleur) bewaar({ kleur: b.dataset.kleur });
    if ("logoWeg" in b.dataset) doe(() => api("/api/huisstijl/logo", { method: "DELETE" }), "Bewaard.");
    if ("facturen" in b.dataset) doe(() => api("/api/huisstijl/facturen", { method: "POST" }), "Bewaard.");
    if ("terugzetten" in b.dataset && confirm("Je naam, logo en kleur gaan weg. Doorgaan?")) doe(() => api("/api/huisstijl", { method: "DELETE" }), "Alles staat weer zoals het was.");
  });
  return { haal, nu: () => nu, async show() { try { d = await api("/api/huisstijl"); teken(); } catch (err) { root.innerHTML = `<h2>Huisstijl</h2><p class="error" role="alert">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "huisstijl") d.show(); } };
