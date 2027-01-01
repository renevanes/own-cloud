import { icoon } from "/shared/iconen.js";
import { STERKE_SLEUTEL } from "/shared/cloudstappen.js";
import { vlag } from "/shared/soevereiniteit.js";
import { oneOpen } from "./fold.js";
import { melding } from "./melding.js";
import { eur } from "./profielschuiven.js";

const pad = "/api/cluster/clouds", BLAD = 6;
const LANDEN = ["AT", "BE", "BG", "CH", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GB", "GR", "HR", "HU", "IE", "IS", "IT", "LI", "LT", "LU", "LV", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK", "AU", "BR", "CA", "CN", "IN", "JP", "SG", "TR", "UA", "US", "ZA"];
const land = (c) => new Intl.DisplayNames(["nl-NL"], { type: "region" }).of(c);
const perGb = (n) => `€ ${Number(n).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 5 })}`;
const inVeld = (n) => (n === null || n === undefined ? "" : String(n).replace(".", ","));
/** Een bedrag uit een invoerveld; leeg = niets ingevuld. */
function bedrag(tekst, cijfers) {
  const t = tekst.trim().replace(/^€\s*/, "");
  if (!t) return null;
  if (!new RegExp(`^\\d{1,6}([.,]\\d{1,${cijfers}})?$`).test(t)) throw new Error("Vul een bedrag in, bijvoorbeeld 12,50");
  return Number(t.replace(",", "."));
}

/**
 * De vensters bij Aanbieders waarmee de eigenaar een aanbieder naar zijn hand zet (src/cluster/aanbiederroutes.ts): locaties, servertypes, prijzen en
 * opslag aanpassen, een eigen aanbieder toevoegen en opslag koppelen als extra back-up. `klaar` ververst het scherm eronder.
 */
export function createAanpassen({ api, esc, klaar }) {
  function venster(html) {
    const d = document.createElement("dialog"); d.className = "dlg files-dlg clouds-dlg"; document.body.append(d); d.onclose = () => d.remove();
    d.innerHTML = html; d.querySelector("[data-dicht]").onclick = () => d.close(); d.showModal(); return d;
  }
  const landen = (nu = "NL") => [...LANDEN].sort((a, b) => land(a).localeCompare(land(b))).map((c) => `<option value="${c}" ${c === nu ? "selected" : ""}>${esc(land(c))}</option>`).join("");
  const landVeld = (nu, label = "Land") => `<label>${label}<select name="land">${landen(nu)}</select></label>`;
  const knoppen = (tekst, weg = "") => `<p class="error" role="alert"></p><div class="row wrap">${weg}<span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">${tekst}</button></div>`;
  /** Een venster met een formulier. `doe` geeft de melding terug; gaat er iets mis, dan blijft het venster staan met de reden erin. */
  function formulier(html, doe) {
    const d = venster(`<form class="form">${html}</form>`), form = d.querySelector("form"), err = form.querySelector(".error"), knop = form.querySelector("button.primary");
    form.onsubmit = async (e) => {
      e.preventDefault(); knop.disabled = true; knop.setAttribute("aria-busy", "true"); err.textContent = "";
      try { const tekst = await doe(form.elements, d); d.close(); if (tekst) melding(tekst); } catch (x) { err.textContent = x.message; } finally { knop.disabled = false; knop.removeAttribute("aria-busy"); }
    };
    return { d, form, err };
  }

  // ───────── Aanpassen ─────────

  /** Alles van één aanbieder in uitklapblokken. */
  function aanpassen(c) {
    const st = { plek: null, types: null, blad: 0 }, fold = { open: null }, basis = `${pad}/${c.id}`;
    const d = venster(`<h3>${esc(c.naam)} aanpassen</h3><p class="muted">Dit geldt voor nieuwe servers, voor het advies en voor de kosten in de app. Er verhuist niets en er wordt niets gewist.</p>
      <div data-inhoud><p class="muted">Ophalen…</p></div><p class="error" role="alert"></p>
      <div class="row wrap"><button type="button" class="ghost" data-standaard hidden>Terug naar standaard</button><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`);
    const doos = d.querySelector("[data-inhoud]"), err = d.querySelector(".error"), standaard = d.querySelector("[data-standaard]");
    d.addEventListener("close", () => { void klaar(); });
    let r = null;
    const probeer = (doe) => async () => { err.textContent = ""; try { await doe(); } catch (e) { err.textContent = e.message; } await teken(); };
    const zet = (body) => api(`${basis}/plek`, { method: "PUT", body });

    const plekRij = (p, soort) => {
      const klein = [p.gebruikt && "Je cloud gebruikt dit", p.eigen && "Door jou ingevuld", soort === "opslag" && !p.adres && "Nog zonder adres", p.geenNieuw].filter(Boolean).join(", ");
      return `<li><div><label class="switch"><input type="checkbox" data-soort="${soort}" data-plek="${esc(p.id)}" ${p.aan ? "checked" : ""} ${p.geenNieuw ? "disabled" : ""}><span><b>${vlag(p.land)} ${esc(p.naam)}</b><small>${esc(klein || p.id)}</small></span></label>${soort === "opslag" || p.eigen ? `<button type="button" class="ghost" data-wijzig="${esc(p.id)}" data-soort="${soort}" aria-label="${esc(p.naam)} wijzigen">${icoon("schrijf")}</button>` : ""}</div></li>`;
    };
    const blok = (id, kop, staat, html) => `<details class="fold" data-fold="${id}"><summary>${kop}<span class="fold-state">${esc(staat)}</span></summary>${html}</details>`;
    const aan = (l) => `${l.filter((p) => p.aan).length} van ${l.length}`;
    const servers = () => {
      const l = r.servers.plekken;
      return blok("plekken", "Locaties", aan(l), `<p class="muted">Zet uit waar je geen nieuwe server wilt. Wat er al staat blijft werken.</p>
        <ul class="sv-lijst">${l.map((p) => plekRij(p, "servers")).join("")}</ul><button type="button" class="ghost" data-bij="servers">${icoon("plus")}Locatie toevoegen</button>`)
        + blok("types", "Servertypes en prijzen", "", `${l.length ? `<label>Locatie<select data-typeplek>${l.map((p) => `<option value="${esc(p.id)}" ${p.id === st.plek ? "selected" : ""}>${esc(p.naam === p.id ? p.id : `${p.naam} (${p.id})`)}</option>`).join("")}</select></label><div data-types></div>` : `<p class="muted">Voeg eerst een locatie toe.</p>`}`);
    };
    const opslag = () => {
      const o = r.opslag, prijs = o.eigenPrijs ?? o.prijs;
      return blok("opslag", "Opslag", aan(o.plekken), `<p class="muted">Dit zijn de plekken waar je een back-up kunt neerzetten.</p>
        <ul class="sv-lijst">${o.plekken.map((p) => plekRij(p, "opslag")).join("")}</ul><button type="button" class="ghost" data-bij="opslag">${icoon("plus")}Locatie toevoegen</button>
        <form class="form" data-prijs><label>Prijs per GB per maand<input name="prijs" inputmode="decimal" autocomplete="off" value="${inVeld(o.eigenPrijs)}" placeholder="Bijv. ${inVeld(o.prijs ?? 0.012)}"><small>${o.eigenPrijs !== null ? (o.prijs === null ? "Dit is jouw prijs." : `Dit is jouw prijs. Wij gaan uit van ${perGb(o.prijs)}.`) : prijs === null ? "We weten de prijs niet. Zonder prijs telt deze opslag niet mee in je kosten." : `Leeg betekent onze prijs: ${perGb(prijs)}.`}</small></label><button class="ghost">Prijs bewaren</button></form>`);
    };
    const eigen = () => (c.zelf ? blok("gegevens", "Naam en land", "", `<form class="form" data-gegevens><label>Naam<input name="naam" required minlength="2" maxlength="40" autocomplete="off" value="${esc(c.zelf.naam)}"></label>${landVeld(c.zelf.land, "Land van het bedrijf")}<label>Website<input name="url" autocomplete="off" inputmode="url" value="${esc(c.zelf.url)}" placeholder="Bijv. https://aanbieder.eu"></label><button class="ghost">Bewaren</button></form>
        <button type="button" class="ghost danger" data-weg>Aanbieder weghalen</button>`) : "");

    async function typesOphalen() {
      const el = doos.querySelector("[data-types]"); if (!el) return;
      if (!c.sleutel) { el.innerHTML = `<p class="muted">Vul eerst een sleutel in. Dan haalt je cloud de types en prijzen bij de aanbieder op.</p>`; return; }
      el.innerHTML = `<p class="muted">Ophalen…</p>`;
      try { st.types = (await api(`${basis}/types?plek=${encodeURIComponent(st.plek)}`)).types; types(); } catch (e) { el.innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`; }
    }
    function types() {
      const el = doos.querySelector("[data-types]"), l = st.types, bladen = Math.max(1, Math.ceil(l.length / BLAD)); st.blad = Math.min(st.blad, bladen - 1);
      const merk = (t) => (!t.aan ? `<span class="sv-merk">Uit</span>` : t.eigenPrijs !== null ? `<span class="sv-merk matig">${eur(t.eigenPrijs)}</span>` : t.prijs === null ? `<span class="sv-merk">Prijs onbekend</span>` : `<span class="sv-merk goed">${eur(t.prijs)}</span>`);
      el.innerHTML = `<ul class="sv-lijst">${l.slice(st.blad * BLAD, (st.blad + 1) * BLAD).map((t) => `<li><button type="button" data-type="${esc(t.size)}"><span class="sv-naam"><b>${esc(t.size)}</b><small>${esc(t.label)}${t.eigenPrijs !== null ? ` · eigen prijs` : ""}</small></span>${merk(t)}</button></li>`).join("")}</ul>
        ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${st.blad ? "" : "disabled"}>Vorige</button><span class="muted">${st.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-blad="1" ${st.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
        <button type="button" class="ghost" data-typebij>${icoon("plus")}Servertype toevoegen</button>`;
      el.querySelectorAll("[data-blad]").forEach((b) => { b.onclick = () => { st.blad += Number(b.dataset.blad); types(); }; });
      el.querySelectorAll("[data-type]").forEach((b) => { b.onclick = () => type(l.find((t) => t.size === b.dataset.type)); });
      el.querySelector("[data-typebij]").onclick = () => type(null);
    }
    /** Eén servertype: gebruiken of niet, en een eigen prijs. Zonder `t` een nieuw type. */
    function type(t) {
      const { d: v } = formulier(`<h3>${t ? esc(t.size) : "Servertype toevoegen"}</h3>
        ${t ? `<p class="muted">${esc(t.label)}</p><label class="switch"><input type="checkbox" name="aan" ${t.aan ? "checked" : ""}><span><b>Gebruiken voor nieuwe servers</b></span></label>`
          : `<label>Naam bij de aanbieder<input name="size" required maxlength="100" autocomplete="off" autocapitalize="off" spellcheck="false"><small>Neem de naam precies over.</small></label><label>Geheugen in GB<input name="ram" type="number" required min="0.5" max="4096" step="0.5"></label><label>Processorkernen<input name="cpus" type="number" required min="1" max="512"></label>`}
        <label>Eigen prijs per maand<input name="prijs" inputmode="decimal" autocomplete="off" value="${inVeld(t?.eigenPrijs)}" placeholder="Bijv. 12,50"><small>${t && t.prijs !== null ? `Leeg betekent de prijs van de aanbieder: ${eur(t.prijs)}.` : "De aanbieder geeft hier geen prijs. Zonder prijs kiest het advies dit type niet."} Reken de schijf en het internetadres mee.</small></label>
        ${knoppen("Bewaren", t?.eigen ? `<button type="button" class="ghost danger" data-weg>Weghalen</button>` : "")}`, async (f) => {
        await api(`${basis}/type`, { method: "PUT", body: t ? { size: t.size, aan: f.aan.checked, prijs: bedrag(f.prijs.value, 2) } : { size: f.size.value, ramGb: Number(f.ram.value), cpus: Number(f.cpus.value), prijs: bedrag(f.prijs.value, 2) } });
        await teken(); return "Opgeslagen.";
      });
      const weg = v.querySelector("[data-weg]");
      if (weg) weg.onclick = async () => { try { await api(`${basis}/type?size=${encodeURIComponent(t.size)}`, { method: "DELETE" }); v.close(); await teken(); } catch (e) { v.querySelector(".error").textContent = e.message; } };
    }

    /** Een locatie erbij, of het adres of de naam van een bestaande wijzigen. */
    function plek(soort, p) {
      const s = soort === "servers", { d: v, form } = formulier(`<h3>${p ? esc(p.naam) : "Locatie toevoegen"}</h3>
        ${p ? "" : `<label>${s ? "Naam bij de aanbieder" : "Regio"}<input name="id" required maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Bijv. ${s ? "RegionOne" : "eu-west-1"}"><small>Neem de naam precies over. Bij de aanbieder heet dit vaak Region.</small></label><div data-vind></div>`}
        <label>Stad<input name="stad" required maxlength="60" autocomplete="off" value="${esc(p?.naam ?? "")}" placeholder="Bijv. Amsterdam"></label>${landVeld(p?.land)}
        ${s ? "" : `<label>Adres van de opslag<input name="adres" required maxlength="300" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url" value="${esc(p?.adres ?? "")}" placeholder="Bijv. https://s3.aanbieder.eu"><small>Bij de aanbieder heet dit S3 endpoint.</small></label>`}
        ${knoppen("Bewaren", p?.eigen ? `<button type="button" class="ghost danger" data-weg>${p.vast ? "Ons adres terugzetten" : "Weghalen"}</button>` : "")}`, async (f) => {
        await zet({ soort, id: p?.id ?? f.id.value, stad: f.stad.value, land: f.land.value, ...(s ? {} : { adres: f.adres.value }) });
        await teken(); return "Opgeslagen.";
      });
      const weg = v.querySelector("[data-weg]");
      if (weg) weg.onclick = async () => { try { await api(`${basis}/plek?soort=${soort}&id=${encodeURIComponent(p.id)}`, { method: "DELETE" }); v.close(); await teken(); } catch (e) { v.querySelector(".error").textContent = e.message; } };
      const vind = v.querySelector("[data-vind]");
      if (vind && s && r.servers.vind && c.sleutel) api(`${basis}/vind`).then(({ plekken }) => {
        if (!plekken.length) return;
        vind.innerHTML = `<p class="muted">Gevonden bij de aanbieder:</p><div class="row wrap">${plekken.slice(0, 12).map((x) => `<button type="button" class="ghost" data-neem="${esc(x)}">${esc(x)}</button>`).join("")}</div>`;
        vind.querySelectorAll("[data-neem]").forEach((b) => { b.onclick = () => { form.elements.id.value = b.dataset.neem; form.elements.stad.focus(); }; });
      }, () => {});
    }

    async function teken() {
      try { r = await api(`${basis}/aanpassen`); } catch (e) { doos.innerHTML = ""; err.textContent = e.message; return; }
      if (!d.isConnected) return;
      st.plek = r.servers?.plekken.some((p) => p.id === st.plek) ? st.plek : (r.servers?.plekken.find((p) => p.aan) ?? r.servers?.plekken[0])?.id ?? null;
      doos.innerHTML = `${r.servers ? servers() : ""}${r.opslag ? opslag() : ""}${eigen()}`;
      standaard.hidden = !r.gewijzigd;
      doos.querySelectorAll("input[data-plek]").forEach((i) => { i.onchange = probeer(() => zet({ soort: i.dataset.soort, id: i.dataset.plek, aan: i.checked })); });
      doos.querySelectorAll("[data-wijzig]").forEach((b) => { b.onclick = () => plek(b.dataset.soort, r[b.dataset.soort].plekken.find((p) => p.id === b.dataset.wijzig)); });
      doos.querySelectorAll("[data-bij]").forEach((b) => { b.onclick = () => plek(b.dataset.bij, null); });
      const kies = doos.querySelector("[data-typeplek]"), t = doos.querySelector("details[data-fold=types]"), prijs = doos.querySelector("form[data-prijs]"), geg = doos.querySelector("form[data-gegevens]"), weg = doos.querySelector("[data-weg]");
      if (kies) kies.onchange = () => { st.plek = kies.value; st.blad = 0; void typesOphalen(); };
      // Pas ophalen als het blok open gaat: dat is een vraag aan de aanbieder.
      if (t) t.addEventListener("toggle", () => { if (t.open) void typesOphalen(); });
      if (prijs) prijs.onsubmit = (e) => { e.preventDefault(); void probeer(async () => { await api(`${basis}/opslagprijs`, { method: "PUT", body: { prijs: bedrag(prijs.elements.prijs.value, 5) } }); melding("Opgeslagen."); })(); };
      if (geg) geg.onsubmit = (e) => { e.preventDefault(); const f = geg.elements, w = { naam: f.naam.value, land: f.land.value, url: f.url.value }; void probeer(async () => { await api(basis, { method: "PUT", body: w }); Object.assign(c.zelf, w); melding("Opgeslagen."); })(); };
      if (weg) weg.onclick = async () => {
        if (!confirm("Deze aanbieder uit je cloud halen? Je account bij de aanbieder blijft bestaan.")) return;
        try { await api(basis, { method: "DELETE" }); d.close(); melding("De aanbieder is weggehaald."); } catch (e) { err.textContent = e.message; }
      };
      oneOpen([...doos.querySelectorAll(":scope > details.fold")], fold);
    }
    standaard.onclick = async () => { if (confirm("Al je aanpassingen bij deze aanbieder weghalen?")) await probeer(async () => { await api(`${basis}/standaard`, { method: "POST", body: {} }); melding("Alles staat weer zoals het was."); })(); };
    void teken();
  }

  // ───────── Zelf een aanbieder toevoegen ─────────

  /** `open(id)` laat daarna het venster van de nieuwe aanbieder zien, met de volgende stap. */
  function toevoegen(open) {
    let id = null;
    const { d } = formulier(`<h3>Aanbieder toevoegen</h3><p class="muted">Dit kan met elke aanbieder die OpenStack gebruikt voor servers, of S3 voor opslag. Dat staat bij de aanbieder op de website.</p>
      <label>Naam<input name="naam" required minlength="2" maxlength="40" autocomplete="off" placeholder="Bijv. Mijn aanbieder"></label>${landVeld("NL", "Land van het bedrijf")}
      <label>Website<input name="url" autocomplete="off" inputmode="url" maxlength="300" placeholder="Bijv. https://aanbieder.eu"></label>
      <label class="switch"><input type="checkbox" name="servers" checked><span><b>Servers</b><small>De aanbieder gebruikt OpenStack</small></span></label>
      <label data-inlog>Inloggen voor servers<select name="inloggen"><option value="wachtwoord">Met een gebruikersnaam en wachtwoord</option><option value="sleutel">Met een sleutel (application credential)</option></select></label>
      <label class="switch"><input type="checkbox" name="opslag" checked><span><b>Opslag</b><small>De aanbieder heeft S3-opslag</small></span></label>${knoppen("Toevoegen")}`, async (f) => {
      const { naam, land: l, url, servers, inloggen, opslag } = f;
      ({ id } = await api(pad, { method: "POST", body: { naam: naam.value, land: l.value, url: url.value, ...(servers.checked ? { inloggen: inloggen.value } : {}), opslag: opslag.checked } }));
      return servers.checked ? "Toegevoegd. Vul nu de sleutel in." : "Toegevoegd. Vul nu bij Aanpassen in waar de opslag staat.";
    });
    const f = d.querySelector("form").elements;
    f.servers.onchange = () => { d.querySelector("[data-inlog]").hidden = !f.servers.checked; };
    d.addEventListener("close", async () => { if (id) { await klaar(); open(id); } });
  }

  // ───────── Opslag koppelen ─────────

  /** De velden waarmee iemand laat zien dat hij de eigenaar is. */
  const BEWIJS = `<label>Je wachtwoord van deze cloud<input name="wachtwoord" type="password" required autocomplete="current-password"></label><label>Tweede inlogcode, als je die gebruikt<input name="code" inputmode="numeric" autocomplete="one-time-code"></label>`;
  const geheimVeld = (naam, label, uitleg, geheim, verplicht = true) => `<label>${esc(label)}<input name="${naam}" ${geheim ? 'type="password"' : ""} ${verplicht ? "required" : ""} maxlength="1000" autocomplete="off" autocapitalize="off" spellcheck="false">${uitleg ? `<small>${esc(uitleg)}</small>` : ""}</label>`;

  /**
   * Opslag erbij bij deze aanbieder: een extra back-up, of een werkopslag voor het archief. Waar dat kan maakt je cloud alles zelf (src/cluster/opslagmaken.ts);
   * met `eigen` koppel je een bucket die je zelf al hebt. `gb` is hoeveel er nu in een back-up staat.
   */
  function opslagKoppelen(c, gb, { werk = false, eigen = false } = {}) {
    const maken = eigen ? null : c.opslagMaken, plekken = maken?.plekken ?? c.opslagPlekken, werkKan = plekken.some((p) => p.zuinig), plek = (p) => `<option value="${esc(p.id)}">${vlag(p.land)} ${esc(p.naam)}</option>`;
    const stap = c.opslagStap, maand = stap ? Math.max(1, Math.ceil(gb / stap.gb)) * stap.price : c.opslagPrijs === null ? null : gb * c.opslagPrijs;
    const kosten = maand === null ? "We weten de prijs van deze opslag niet. Kijk bij de aanbieder wat je gaat betalen."
      : stap ? `Dit kost ongeveer ${eur(maand)} per maand. Per ${stap.gb} GB komt er ${eur(stap.price)} bij.`
      : gb < 0.05 ? `Deze opslag kost ongeveer ${perGb(c.opslagPrijs)} per GB per maand. Er staat nog bijna niets in je cloud.`
      : `Je back-up is nu ${gb < 10 ? gb.toFixed(1).replace(".", ",") : Math.round(gb)} GB. Dat kost hier ongeveer ${eur(Math.max(0.01, maand))} per maand, en het groeit mee met je cloud.`;
    const sterk = maken && `${maken.zonder ? `<p>Je cloud maakt de opslag en de sleutels zelf, met de sleutel die hij hier al heeft.</p>` : `<p>Je cloud maakt de opslag zelf en heeft daar één keer een sterke sleutel voor nodig. Hij bewaart daarna alleen een beperkte sleutel. Haal de sterke bij ${esc(c.naam)} weg zodra de opslag klaar is, als hij niet vanzelf stopt.</p>`}
        <details><summary>${maken.zonder ? "Een andere sleutel gebruiken" : "Zo maak je de sterke sleutel"}</summary><ol class="clouds-stappen">${(STERKE_SLEUTEL[c.id] ?? []).map((s) => `<li>${esc(s.tekst)}${s.url ? `<br><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.naam)}</a>` : ""}</li>`).join("")}</ol>${maken.zonder ? maken.velden.map((f) => geheimVeld(`v-${esc(f.key)}`, f.label, "Leeg betekent de sleutel die je cloud al heeft.", f.geheim, false)).join("") : ""}</details>
        ${maken.zonder ? "" : maken.velden.map((f) => geheimVeld(`v-${esc(f.key)}`, f.label, f.help, f.geheim)).join("")}`;
    const zelf = () => `${c.opslagVanzelf ? `<p>De sleutels voor de opslag maakt je cloud zelf. Je hoeft bij de aanbieder niets te doen.</p>` : c.opslagHulp ? `<p><b>Zo maak je de sleutels</b><br>${esc(c.opslagHulp)}</p>` : ""}
      <label data-adres>Adres van de opslag<input name="adres" maxlength="300" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url" placeholder="Bijv. https://s3.aanbieder.eu"><small>Bij de aanbieder heet dit S3 endpoint.</small></label>
      ${c.opslagVanzelf ? "" : geheimVeld("toegang", "Toegangssleutel", "Bij de aanbieder heet dit Access key.", false) + geheimVeld("geheim", "Geheime sleutel", "Bij de aanbieder heet dit Secret key.", true)}
      <details><summary>Zelf een bucket kiezen</summary><label>Bucket<input name="bucket" maxlength="63" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Bijv. mijn-backup"><small>Leeg betekent dat je cloud er zelf een maakt. Neem anders een lege bucket die nergens anders voor dient.</small></label></details>`;
    const { d, form } = formulier(`<h3>${maken ? `Opslag maken bij ${esc(c.naam)}` : `Opslag koppelen bij ${esc(c.naam)}`}</h3>${werkKan ? `<fieldset class="os-doel"><legend>Waarvoor</legend>
        <label class="check os-wijze"><input type="radio" name="doel" value="backup" ${werk ? "" : "checked"}><span>Extra back-up<small>Bewaart elke versie. Wat er staat, blijft staan zoals het is.</small></span></label>
        <label class="check os-wijze"><input type="radio" name="doel" value="werk" ${werk ? "checked" : ""}><span>Werkopslag voor je archief<small>Hier wordt wat je archiveert echt goedkoper, ook wat er al staat. Het is geen back-up, maar komt ernaast.</small></span></label></fieldset>` : ""}
      <p class="muted">Alles staat er versleuteld. Je andere back-ups blijven zoals ze zijn.</p>
      <p class="note">${kosten} Je betaalt de aanbieder.</p>
      <label>Locatie<select name="plek">${plekken.map(plek).join("")}</select></label>
      ${maken ? sterk : zelf()}
      ${BEWIJS}
      ${c.opslagMaken && c.opslagPlekken.length ? `<p><button type="button" class="link" data-anders>${maken ? "Ik heb al een bucket met sleutels" : "Laat je cloud de opslag maken"}</button></p>` : ""}
      ${knoppen(maken ? "Opslag maken" : "Controleren en koppelen")}`, async (f) => {
      const doel = f.doel?.value === "werk" ? { doel: "werk" } : {}, wie = { password: f.wachtwoord.value, code: f.code.value };
      if (maken) {
        await api(`/api/security/clouds/${c.id}/opslag/maken`, { method: "POST", body: { plek: f.plek.value, ...doel, velden: Object.fromEntries(maken.velden.map((v) => [v.key, f[`v-${v.key}`].value])), ...wie } });
        await klaar();
        return maken.traag ? "Je cloud maakt de opslag. Dat kan een halfuur duren. Je hoeft niet te wachten." : "Je cloud maakt de opslag. Dat duurt meestal een paar minuten. Je hoeft niet te wachten.";
      }
      const { beschermd } = await api(`/api/security/clouds/${c.id}/opslag`, { method: "PUT", body: { plek: f.plek.value, ...doel, adres: f.adres.value, ...(c.opslagVanzelf ? {} : { toegang: f.toegang.value, geheim: f.geheim.value }), bucket: f.bucket.value, ...wie } });
      await klaar();
      if (doel.doel) return "Gekoppeld. Je cloud zet er nu alles neer. Daarna wordt wat je archiveert er vanzelf goedkoper.";
      return beschermd ? "Gekoppeld. Je cloud zet er nu een back-up neer." : "Gekoppeld. Je cloud zet er nu een back-up neer. Deze aanbieder kan een back-up niet tegen wissen vergrendelen.";
    });
    const anders = form.querySelector("[data-anders]"), isWerk = () => form.elements.doel?.value === "werk";
    if (anders) anders.onclick = () => { const w = isWerk(); d.close(); opslagKoppelen(c, gb, { werk: w, eigen: !!maken }); };
    const adres = () => { if (maken) return; const p = plekken.find((x) => x.id === form.elements.plek.value); form.elements.adres.value = p?.adres ?? ""; form.elements.adres.required = true; form.querySelector("[data-adres]").hidden = !!p?.adres && !c.zelf && !c.opslagAdres; };
    form.elements.plek.onchange = adres;
    // Niet elke locatie heeft een goedkopere soort.
    const doel = () => { const w = isWerk(), nu = form.elements.plek.value, l = plekken.filter((p) => !w || p.zuinig); form.elements.plek.innerHTML = l.map(plek).join(""); if (l.some((p) => p.id === nu)) form.elements.plek.value = nu; adres(); };
    for (const x of form.querySelectorAll("[name=doel]")) x.onchange = doel; doel();
  }

  return { aanpassen, toevoegen, opslagKoppelen };
}
