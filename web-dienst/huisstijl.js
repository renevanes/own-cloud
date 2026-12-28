/** Huisstijl, en je vermelding op de openbare lijst van aanbieders. */
import { $, busy, esc, formObj, root, setMsg, toast } from "./basis.js";
import { icoon } from "./iconen.js";
import { applyBrand } from "./inloggen.js";
import { rerender } from "./navigatie.js";
import { api } from "./sessie.js";

export async function huisstijl() {
  const { brand: b, defaults, own } = await api("/v1/admin/brand");
  const ownLink = (k) => (own ? own[k] : b[k]) ?? "";
  root.innerHTML = `<h1>Huisstijl</h1><p class="lead">Zo zien je klanten jou in de app: naam, logo, kleur en hoe ze je bereiken.</p>
    <h2 class="alleen-tel">Naam, kleur en contact</h2>
    <form class="panel fields" id="f">
      <label>Naam van je bedrijf of dienst<input name="name" value="${esc(b.name)}" maxlength="80" placeholder="${esc(defaults.name)}"></label>
      <label>Accentkleur<span class="row" style="align-items:center"><input type="color" id="pick" aria-label="Accentkleur kiezen" value="${esc(b.accentColor ?? "#0c6b4e")}"><input name="accentColor" id="hex" aria-label="Accentkleur als code" value="${esc(b.accentColor ?? "")}" placeholder="Bijv. #0c6b4e" maxlength="7" style="flex:1 1 120px"></span><small>Kies een kleur waar witte tekst goed op leesbaar is.</small></label>
      <div class="row"><label>E-mail voor klanten<input name="email" type="email" value="${esc(b.contact.email ?? "")}"></label><label>Telefoon<input name="phone" type="tel" value="${esc(b.contact.phone ?? "")}"></label></div>
      <label>Website<input name="website" type="url" value="${esc(b.contact.website ?? "")}" placeholder="https://"></label>
      <div class="row"><label>Algemene voorwaarden<input name="termsUrl" type="url" value="${esc(ownLink("termsUrl"))}" placeholder="${esc(defaults.termsUrl ?? "https://")}"></label>
        <label>Privacyverklaring<input name="privacyUrl" type="url" value="${esc(ownLink("privacyUrl"))}" placeholder="${esc(defaults.privacyUrl ?? "https://")}"></label></div>
      <p class="hint" style="margin:0">Alleen als je ze ergens anders hebt. Leeg laten: de pagina's die je bij <a href="#/voorwaarden">Voorwaarden en privacy</a> maakt.</p>
      <div class="row"><button class="btn primary">Opslaan</button></div><p class="msg" id="m"></p></form>
    <h2>Logo</h2><div class="panel fields">
      ${b.logoUrl ? `<img class="logo-preview" alt="Huidig logo" src="${esc(new URL(b.logoUrl).pathname + new URL(b.logoUrl).search)}">` : `<p class="muted">Nog geen logo.</p>`}
      <label>PNG of SVG, hooguit 200 KB<input type="file" id="logo" accept="image/png,image/svg+xml"></label>
      <div class="row">${b.logoUrl ? `<button class="btn danger" id="dellogo" type="button">Logo verwijderen</button>` : ""}</div><p class="msg" id="lm"></p></div>`;
  $("#pick").oninput = () => { $("#hex").value = $("#pick").value; };
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(e.target);
    const body = { name: v.name, accentColor: v.accentColor, termsUrl: v.termsUrl, privacyUrl: v.privacyUrl, contact: { email: v.email, phone: v.phone, website: v.website } };
    await busy(e.submitter, async () => {
      try { const r = await api("/v1/admin/brand", { method: "PUT", body }); applyBrand(r.brand); setMsg($("#m"), "Opgeslagen", true); } catch (err) { setMsg($("#m"), err.message); }
    });
  };
  $("#logo").onchange = () => {
    const file = $("#logo").files[0];
    if (!file) return;
    if (file.size > 200 * 1024) return setMsg($("#lm"), "Het logo is te groot (hooguit 200 KB)");
    const rd = new FileReader();
    rd.onload = async () => {
      try { const r = await api("/v1/admin/brand/logo", { method: "PUT", body: { dataUrl: rd.result } }); applyBrand(r.brand); toast("Logo opgeslagen"); rerender(); }
      catch (err) { setMsg($("#lm"), err.message); }
    };
    rd.readAsDataURL(file);
  };
  const del = $("#dellogo");
  if (del) del.onclick = () => busy(del, async () => { await api("/v1/admin/brand/logo", { method: "DELETE" }); location.reload(); });
}

export async function lijst() {
  const r = await api("/v1/admin/lijst");
  const entry = { ...r.entry };
  const show = () => JSON.stringify(entry, null, 2);
  const full = () => {
    if (!r.nieuweLijst) return null;
    const list = JSON.parse(r.nieuweLijst);
    const i = list.findIndex((a) => String(a.url ?? "").replace(/\/+$/, "").toLowerCase() === String(entry.url).toLowerCase());
    if (i >= 0) list[i] = entry; else list.push(entry);
    return `${JSON.stringify(list, null, 2)}\n`;
  };
  root.innerHTML = `<h1>Op de lijst van aanbieders</h1>
    <p class="lead">In de app kiezen nieuwe klanten een aanbieder uit een openbare lijst. Je zet jezelf erop met een voorstel dat de beheerders van het project goedkeuren.</p>
    <div class="note"><b>Sneller in de app:</b> in de Eigen Cloud-app of de beheerconsole doe je dit in één tik bij <b>Je dienst → Op de lijst</b>. Hieronder kan het ook met de hand.</div>
    ${!r.voorwaarden?.termsUrl || !r.voorwaarden?.privacyUrl ? `<p class="note warn">Zet eerst je <a href="#/voorwaarden">voorwaarden en privacyverklaring</a> klaar: de beheerders van de lijst kijken daarnaar.</p>` : ""}
    ${r.opLijst ? (r.actueel ? `<p class="note">${icoon("vink", "klein")} Je staat op de lijst, en je regel klopt.</p>` : `<p class="note warn">Je staat op de lijst, maar je regel is niet meer actueel${r.sleutelKlopt ? "" : " (de sleutel klopt niet: gratis adressen werken dan niet)"}. Werk hem bij zoals hieronder.</p>`) : ""}
    <h2 class="alleen-tel">Je regel</h2>
    <form class="panel fields" id="lf"><div class="row"><label>Land<input name="land" value="${esc(entry.land ?? "NL")}" maxlength="2" style="max-width:5em"></label>
      <label>Omschrijving <small>(één zin, gewone taal)</small><input name="omschrijving" value="${esc(entry.omschrijving ?? "")}" maxlength="140"></label></div>
      <p class="hint">Naam en contact komen uit je huisstijl.${entry.adressen ? ` Op deze server draait de gratis-adressendienst (${esc(entry.adressen)}); andere Diensten vinden hem via "adressen" op de standaardregel.` : ""}${entry.standaard ? " Deze regel is de standaard van de app (alleen de beheerders van het project zetten dat)." : ""}</p></form>
    <h2 class="alleen-tel">Met de hand op de lijst</h2>
    <ol class="steps">
      <li>Kopieer ${r.nieuweLijst ? "de hele nieuwe lijst (met jouw regel erin)" : "je regel"}.</li>
      <li>Open het bestand op GitHub (je hebt een gratis GitHub-account nodig), kies het potlood, ${r.nieuweLijst ? "selecteer alles en plak de nieuwe lijst eroverheen" : "zet de regel tussen de blokhaken (met een komma ertussen als er al aanbieders staan)"}.</li>
      <li>Kies <i>Propose changes</i>. Daarmee maak je een voorstel; je hoeft niets te installeren.</li>
    </ol>
    <h2 class="alleen-tel">Regel kopiëren</h2>
    <pre class="code" id="entry">${esc(show())}</pre>
    <p>${r.nieuweLijst ? `<button class="btn primary" id="copyAll">Hele lijst kopiëren</button> ` : ""}<button class="btn" id="copy">Regel kopiëren</button> <a class="btn" href="${esc(r.editUrl)}" target="_blank" rel="noopener">aanbieders.json openen op GitHub</a></p>
    <p class="muted"><small>De sleutel hoort bij deze dienst; daarmee herkent de gedeelde adressendienst je, zodat je klanten een gratis adres kunnen nemen en meenemen als ze overstappen. Deel nooit het bestand aanbieder.key zelf.${r.adresUrl ? ` Gratis adressen komen nu van ${esc(r.adresUrl)}.` : ""}</small></p>`;
  $("#lf").oninput = () => {
    const v = formObj($("#lf"));
    entry.land = v.land.trim().toUpperCase();
    entry.omschrijving = v.omschrijving.trim();
    $("#entry").textContent = show();
  };
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); toast("Gekopieerd"); }
    catch { const sel = getSelection(); const range = document.createRange(); range.selectNodeContents($("#entry")); sel.removeAllRanges(); sel.addRange(range); toast("Geselecteerd: kopieer met je toetsenbord"); }
  };
  $("#copy").onclick = () => copy(show());
  const ca = $("#copyAll");
  if (ca) ca.onclick = () => copy(full());
}
