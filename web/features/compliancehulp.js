import { cloudAdres } from "/shared/cloudadres.js";
import { icoon } from "/shared/iconen.js";
import { icoonVan } from "/shared/keuzeiconen.js";
import { kern } from "/shared/schrijfhulp.js";
import { dag, nf } from "./backupdoelen.js";
import { knopRij } from "./compliancelijsten.js";

/**
 * Wat je cloud bij Compliance uit handen neemt: de taken, in één keer goedkeuren, de stukken, het antwoord aan iemand die naar zijn gegevens vraagt, en de AI
 * die meeschrijft. Je cloud zet alles klaar (src/compliance/helpen.ts); hier kijkt de eigenaar het na en zegt ja.
 */
/** Het icoon van een taak, naar wat je ervoor doet. */
const DOET = { rij: "schrijf", lijst: "lijst", akkoord: "vink", bijwerken: "ververs", stuk: "tekst", toestellen: "telefoon", scherm: "instellingen", regel: "beveiligd", onderwerp: "goed", samen: "personen", toegang: "sleutel", lekken: "let-op", signaal: "bel" };
const WIE = { cloud: "Je cloud", ai: "AI" };
const vinkRij = (attr, kop, klein) => `<li><label class="check"><input type="checkbox" checked ${attr}><span class="grow"><b>${kop}</b>${klein ? `<small>${klein}</small>` : ""}</span></label></li>`;

export function maakHulp({ api, esc, toon, mis, dialog, knoppen, ververs, lijsten, onderwerp, delen, stand, samen, bewaken }) {
  const $ = (s) => dialog.querySelector(s), aan = () => [...dialog.querySelectorAll("[data-vink]:checked")].map((x) => x.dataset.vink);
  const stuur = (url, body, method = "POST") => api(url, { method, body }), nette = (id) => encodeURIComponent(id);
  /** Doet iets, laadt het scherm opnieuw en gaat dan verder. Bij een fout blijft het venster staan. */
  const na = (doen, dan) => async (e) => { const b = e?.currentTarget?.tagName === "BUTTON" ? e.currentTarget : null; if (b) b.disabled = true; try { const r = await doen(); await ververs(); await dan(r); } catch (err) { if (b) b.disabled = false; mis(err); } };
  const kopieer = (b, tekst) => navigator.clipboard?.writeText(tekst).then(() => { b.textContent = "Gekopieerd"; }, () => mis(new Error("Kopiëren lukt hier niet. Selecteer de tekst en kopieer hem zelf.")));

  // ───────── Taken ─────────
  const taakRij = (t, beeld) => knopRij(`data-taak="${esc(t.id)}"`, esc(t.titel), esc(t.uitleg), t.rang < 2 ? `<span class="sv-merk slecht">Let op</span>` : t.wie === "klaar" ? `<span class="sv-merk goed">Staat klaar</span>` : "", beeld);
  /** De eerste paar op het scherm, de rest in een venster. */
  const eerste = (max = 3) => { const l = stand().taken; return l.length ? `<ul class="meer-group cp-taken" aria-label="Wat je nu kunt doen">${l.slice(0, max).map((t) => taakRij(t, DOET[t.doe.hoe])).join("")}${l.length > max ? knopRij("data-taken", "Alles wat er te doen is", l.length === 1 ? "1 taak" : `${nf(l.length)} taken`, "", "taken") : ""}</ul>` : ""; };
  function alles() {
    const l = stand().taken, blok = (kop, uitleg, in_) => (in_.length ? `<h4>${kop}</h4><p class="muted">${uitleg}</p><ul class="meer-group">${in_.map((t) => taakRij(t)).join("")}</ul>` : ""), nu = l.filter((t) => t.rang < 2), rest = l.filter((t) => t.rang >= 2);
    toon(`<h3>Alles wat er te doen is</h3>${l.length ? "" : `<p>Er is nu niets te doen.</p>`}${blok("Kan niet wachten", "Hier loopt een termijn.", nu)}${blok("Staat klaar", "Je cloud deed het voorwerk. Jij kijkt het na en zegt ja.", rest.filter((t) => t.wie === "klaar"))}${blok("Alleen jij kunt dit", "Hier kan je cloud niet bij, of hij weet het niet.", rest.filter((t) => t.wie === "jij"))}${knoppen()}`);
  }
  function doe(id) {
    const { doe: d } = stand().taken.find((t) => t.id === id);
    if (d.hoe === "rij") return lijsten.open(d.lijst, "", d.id);
    if (d.hoe === "lijst") return lijsten.open(d.lijst);
    if (d.hoe === "akkoord") return akkoord(d.lijst);
    if (d.hoe === "bijwerken") return bijwerken(d.lijst);
    if (d.hoe === "stuk") return stuk(d.id);
    if (d.hoe === "toestellen") return toestellen();
    if (d.hoe === "samen" || d.hoe === "toegang") return samen()[d.hoe]();
    if (d.hoe === "lekken") return bewaken().lekken(); if (d.hoe === "signaal") return bewaken().signaal(d.id);
    if (d.hoe === "scherm") { dialog.close(); location.hash = `#instellingen/${d.naar}`; return; }
    return onderwerp(d.hoe === "regel" ? d.onderwerp : d.id);
  }
  /** Wat er klaarstaat in een lijst, met per regel een vinkje. */
  async function akkoord(soort) {
    let l; try { l = await api(`/api/compliance/register/${soort}`); } catch (err) { return mis(err); }
    const open = l.rijen.filter((r) => r.open), toonWaarde = (v, w) => (v.soort === "keuze" ? v.keuzes.find(([k]) => k === w)?.[1] : v.soort === "dag" && w ? dag(Date.parse(w)) : w) ?? "";
    toon(`<h3>${esc(l.naam)}</h3><p>Klopt dit met hoe jullie werken? Haal het vinkje weg bij wat niet klopt. Dat pas je daarna aan.</p>
      <ul class="feature-list cp-vinken">${open.map((r) => `<li><label class="check"><input type="checkbox" checked data-vink="${esc(r.id)}" aria-label="${esc(r.waarden.naam)}"></label><details class="grow"><summary data-geen-icoon>${esc(r.waarden.naam)}</summary><dl>${l.velden.filter((v) => v.id !== "naam" && r.waarden[v.id]).map((v) => `<dt>${esc(v.naam)}</dt><dd>${esc(toonWaarde(v, r.waarden[v.id]))}</dd>`).join("")}</dl></details></li>`).join("")}</ul>
      <p class="error" role="alert"></p>${knoppen(`<button type="button" class="ghost" data-heel>De hele lijst</button>`)}<div class="row"><span class="grow"></span><button type="button" class="primary" data-akkoord>Dit klopt</button></div>`);
    $("[data-heel]").onclick = () => lijsten.open(soort); $("[data-akkoord]").onclick = na(() => stuur(`/api/compliance/register/${soort}/akkoord`, { ids: aan() }), (r) => (r.aantal === open.length ? alles() : lijsten.open(soort, "Opgeslagen.")));
  }
  async function bijwerken(soort) {
    let l; try { l = await api(`/api/compliance/register/${soort}`); } catch (err) { return mis(err); }
    toon(`<h3>${esc(l.naam)}</h3><p>Dit veranderde in je cloud. Zal de lijst meeveranderen?</p><ul class="feature-list cp-vinken">${l.rijen.filter((r) => r.anders.length).map((r) => vinkRij(`data-vink="${esc(r.id)}"`, esc(r.waarden.naam), r.anders.map((v) => `${esc(v.naam)} ${esc(v.wordt)}. ${v.was ? `Er stond: ${esc(v.was)}.` : ""}`).join("<br>"))).join("")}</ul>
      <p class="error" role="alert"></p>${knoppen()}<div class="row"><span class="grow"></span><button type="button" class="primary" data-akkoord>Bijwerken</button></div>`);
    $("[data-akkoord]").onclick = na(() => stuur(`/api/compliance/register/${soort}/bijwerken`, { ids: aan() }), alles);
  }
  async function toestellen() {
    let l; try { l = (await api("/api/compliance/toestellen")).mag; } catch (err) { return mis(err); }
    toon(`<h3>Vergeten toestellen</h3><p>Deze toestellen zijn al twee maanden niet gebruikt, maar nog wel ingelogd. Wie er toch nog een gebruikt, logt daar gewoon opnieuw in.</p><ul class="feature-list cp-vinken">${l.map((v) => vinkRij(`data-vink="${esc(v.id)}"`, esc(v.toestel), `Van ${esc(v.naam)}, laatst gebruikt op ${esc(dag(v.laatst))}`)).join("")}</ul>
      <p class="error" role="alert"></p>${knoppen()}<div class="row"><span class="grow"></span><button type="button" class="primary" data-akkoord>Afsluiten</button></div>`);
    $("[data-akkoord]").onclick = na(() => stuur("/api/compliance/toestellen", { ids: aan() }), alles);
  }

  // ───────── Wat je cloud zelf doet ─────────
  const zelfRijen = () => { const d = stand(); return `${d.zelf.map((z) => knopRij(`data-zelf="${z.id}"`, esc(z.naam), esc(z.keuzes.find((k) => k.id === z.stand).naam), "", icoonVan(z.naam))).join("")}${knopRij("data-ai", "Hulp van AI bij het schrijven", d.ai.keuze === "eigen" ? "Je eigen AI" : d.ai.keuze === "uit" ? "Uit" : esc(d.ai.buiten.find((k) => k.id === d.ai.keuze).naam), "", "assistent")}${knopRij("data-gedaan", "Wat er gebeurde", "Wat je cloud en de AI deden, en wat jij goedkeurde", "", "logboek")}`; };
  const keuzes = (naam, l, nu) => `<div role="radiogroup" aria-label="${esc(naam)}" class="cp-keuzes">${l.map((k) => `<label class="check"><input type="radio" name="keuze" value="${esc(k.id)}" ${k.id === nu ? "checked" : ""} ${stand().beheer && !stand().dicht ? "" : "disabled"}><span class="grow"><b>${esc(k.naam)}</b><small>${esc(k.uitleg)}</small></span></label>`).join("")}</div>`;
  const kies = (opnieuw, bewaar) => { for (const r of dialog.querySelectorAll("[name=keuze]")) r.onchange = na(() => bewaar(r.value), () => opnieuw("Opgeslagen.")); };
  function zelf(id, melding = "") {
    const z = stand().zelf.find((x) => x.id === id);
    toon(`<h3>${esc(z.naam)}</h3>${keuzes(z.naam, z.keuzes, z.stand)}<p class="muted">Wat je cloud zelf doet, lees je terug bij Wat er gebeurde.</p><p class="form-msg ok" role="status">${esc(melding)}</p><p class="error" role="alert"></p>${knoppen()}`);
    kies((m) => zelf(id, m), (v) => stuur("/api/compliance/zelf", { werk: id, stand: v }, "PUT"));
  }
  function aiKeuze(melding = "") {
    const { ai } = stand(), l = [{ id: "eigen", naam: "Je eigen AI", uitleg: "Die draait op je eigen server of telefoon. Er gaat niets naar buiten." }, ...ai.buiten.map((k) => ({ id: k.id, naam: k.naam, uitleg: "Deze AI is van een ander bedrijf. Je ziet elke keer eerst wat erheen gaat." })), { id: "uit", naam: "Geen AI", uitleg: "Je schrijft alles zelf. De voorstellen van je cloud blijven staan, want die maakt hij zonder AI." }];
    toon(`<h3>Hulp van AI bij het schrijven</h3><p>Bij een tekst kun je vragen om hem te schrijven of te zeggen wat er mist. De AI ziet alleen die tekst, en legt nooit iets vast.</p>${keuzes("Hulp van AI bij het schrijven", l, ai.keuze)}
      <p class="muted">Een AI van buiten koppel je zelf bij <a href="#instellingen/koppelingen">Koppelingen</a>.</p><p class="form-msg ok" role="status">${esc(melding)}</p><p class="error" role="alert"></p>${knoppen()}`);
    kies(aiKeuze, (v) => stuur("/api/compliance/ai", { keuze: v }, "PUT"));
  }
  async function log() {
    let l; try { l = (await api("/api/compliance/gedaan")).regels; } catch (err) { return mis(err); }
    toon(`<h3>Wat er gebeurde</h3><p class="muted">Wat je cloud en de AI deden, en wat jij goedkeurde. Dit zit ook in het dossier.</p>${l.length ? `<ul class="feature-list">${l.map((g) => `<li><span class="grow">${esc(g.wat)}${g.detail ? `<small>${esc(g.detail)}</small>` : ""}<small>${esc(dag(g.at))}, ${WIE[g.wie] ?? esc(g.naam)}</small></span></li>`).join("")}</ul>` : `<p>Nog niets.</p>`}${knoppen()}`);
  }

  // ───────── AI die meeschrijft ─────────
  /** Onder een tekstveld. `lang`: een stuk dat te lang is om door een klein model te laten herschrijven; dat kan alleen zeggen wat er mist. */
  const aiBlok = (lang = false) => (stand().ai.keuze === "uit" || !stand().beheer ? "" : `<details class="fold cp-ai"><summary>${icoon("assistent", "klein")} Hulp van AI</summary>${lang ? "" : `<label>Wat moet erin of anders?<input name="wens" maxlength="1000" placeholder="Bijvoorbeeld ons papieren archief"></label>`}
      <div class="row">${lang ? "" : `<button type="button" class="ghost" data-schrijf>Schrijven</button>`}<button type="button" class="ghost" data-mist>Wat mist er nog?</button></div><div data-uit aria-live="polite"></div></details>`);
  function koppelAi(id, veld) {
    const blok = $(".cp-ai"); if (!blok) return; let rem = null;
    const uit = blok.querySelector("[data-uit]"), wens = blok.querySelector("[name=wens]"), zeg = (html) => { uit.innerHTML = html; };
    const klaar = (wat, tekst) => {
      if (!tekst) return zeg(`<p class="error">Er kwam geen tekst. Probeer het opnieuw, of zeg er iets bij.</p>`);
      zeg(`<blockquote class="cp-tekst">${esc(tekst)}</blockquote><p class="muted">Lees het na, want een AI vergist zich soms.</p>${wat === "schrijf" ? `<div class="row"><button type="button" class="ghost" data-neem>Zet dit in het veld</button></div>` : ""}`);
      uit.querySelector("[data-neem]")?.addEventListener("click", () => { const oud = veld.value; veld.value = tekst; veld.focus(); zeg(`<p class="muted">Het staat in het veld, maar is nog niet vastgelegd. <button type="button" class="link">Terug naar mijn tekst</button></p>`); uit.querySelector("button").onclick = () => { veld.value = oud; zeg(""); }; });
    };
    async function vraag(wat) {
      const v = { wat, id, tekst: veld.value.slice(0, 12000), ...(wens?.value.trim() ? { wens: wens.value.trim() } : {}) }; rem?.abort(); const hier = (rem = new AbortController()); zeg(`<p class="muted">Aan het lezen…</p>`);
      try {
        if (stand().ai.keuze !== "eigen") {
          const p = await stuur("/api/compliance/ai/vooraf", v); if (rem !== hier) return;
          zeg(`<p>Dit gaat naar <b>${esc(p.naar)}</b> (${esc(p.adres)}). Verder niets.</p><blockquote class="cp-tekst cp-vooraf" tabindex="0">${esc(p.tekst)}</blockquote><div class="row"><button type="button" class="ghost" data-stuur>Versturen</button></div>`);
          uit.querySelector("[data-stuur]").onclick = async () => { zeg(`<p class="muted">Wachten op antwoord…</p>`); try { klaar(wat, (await stuur("/api/compliance/ai", { ...v, som: p.som })).tekst); } catch (err) { zeg(`<p class="error" role="alert">${esc(err.message)}</p>`); } };
          return;
        }
        const o = await delen.assistent.schrijf(v, { rem: hier, bij: (x) => { if (rem === hier && kern(x.tekst)) zeg(`<blockquote class="cp-tekst">${esc(kern(x.tekst))}</blockquote><p class="muted">Aan het schrijven…</p>`); } }, "compliance");
        if (rem === hier && o) klaar(wat, kern(o.tekst));
      } catch (err) { if (rem === hier && !hier.signal.aborted) zeg(`<p class="error" role="alert">${esc(err.message)}</p>`); }
    }
    blok.querySelector("[data-schrijf]")?.addEventListener("click", () => void vraag("schrijf")); blok.querySelector("[data-mist]").onclick = () => void vraag("mist");
    if (wens) wens.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); void vraag("schrijf"); } };
    dialog.addEventListener("close", () => rem?.abort(), { once: true });
  }

  // ───────── Stukken ─────────
  async function stuk(id, melding = "") {
    let s; try { s = await api(`/api/compliance/stuk/${nette(id)}`); } catch (err) { return mis(err); }
    const v = s.vast, privacy = id === "privacyverklaring", nieuw = !v || s.anders, adres = `${cloudAdres()}${s.adres}`;
    toon(`<h3>${esc(s.titel)}</h3><p>${privacy ? "Hierin staat voor je klanten wat je met hun gegevens doet. Je cloud maakt hem uit je lijsten." : id === "afspraken" ? "Dit vraag je van iedereen die in je cloud werkt. Ze lezen het bij Veilig werken en zeggen of ze akkoord gaan." : "Dit onderzoek laat zien dat je vooraf nadacht over de risico's voor mensen."}</p>
      ${v ? `<p class="muted">Vastgelegd door ${esc(v.naam)} op ${esc(dag(v.at))}. ${s.anders ? "Er veranderde daarna iets in je lijsten. Hieronder staat een nieuwe tekst." : v.oud ? "Kijk of het nog klopt." : `Opnieuw nakijken op ${esc(dag(v.tot))}.`}</p>` : ""}
      ${s.mist.length ? `<p class="muted">Er mist nog iets: ${esc(s.mist.join(", "))}. Zet je dat bij <a href="#werk/facturen">Werk, Facturen</a> bij je bedrijfsgegevens, dan staat het hier voortaan vanzelf.</p>` : ""}<p class="form-msg ok" role="status">${esc(melding)}</p>
      <form class="form"><label>De tekst<textarea name="tekst" rows="12" maxlength="30000" required ${s.beheer ? "" : "readonly"}>${esc(nieuw ? s.voorstel : v.tekst)}</textarea></label>
        ${s.beheer && /\[[^\]]{3,}\]/.test(nieuw ? s.voorstel : v.tekst) ? `<p class="muted">Wat tussen blokhaken staat vul je zelf in.</p>` : ""}${aiBlok(true)}<p class="error" role="alert"></p>
        <div class="row"><button type="button" class="ghost" data-kopie>Kopiëren</button><span class="grow"></span>${s.beheer ? `<button class="primary" ${stand().dicht ? "disabled" : ""}>${v ? "Opnieuw vastleggen" : "Vastleggen"}</button>` : ""}</div></form>
      ${privacy && v && s.beheer ? `<h4>Op een openbare pagina</h4><label class="switch"><input type="checkbox" name="pagina" ${s.openbaar.pagina ? "checked" : ""}><span><b>Iedereen kan hem lezen</b><small>Op ${esc(adres)}, en onder elke link die je deelt.</small></span></label>
        <label class="switch"><input type="checkbox" name="vragen" ${s.openbaar.vragen ? "checked" : ""} ${s.openbaar.pagina ? "" : "disabled"}><span><b>Mensen kunnen daar iets vragen</b><small>Hun vraag komt in de lijst Vragen van mensen, en je ziet hem op Vandaag.</small></span></label>${s.openbaar.pagina ? `<p><a href="${esc(s.adres)}" target="_blank" rel="noopener">Bekijk de pagina</a></p>` : ""}` : ""}
      ${id === "afspraken" && v ? `<div><button type="button" class="ghost" data-samen>Wie ging er akkoord?</button></div>` : ""}
      ${s.eerder.length ? `<details class="fold"><summary>Eerdere teksten</summary><ul class="feature-list">${s.eerder.map((x) => `<li><span class="grow">${esc(dag(x.at))}, ${esc(x.naam)}<small class="cp-tekst">${esc(x.tekst.slice(0, 600))}${x.tekst.length > 600 ? "…" : ""}</small></span></li>`).join("")}</ul></details>` : ""}${knoppen()}`);
    const form = $("form"); form.onsubmit = (e) => { e.preventDefault(); void na(() => stuur(`/api/compliance/stuk/${nette(id)}`, { tekst: form.tekst.value }), () => stuk(id, "Vastgelegd."))(); };
    $("[data-kopie]").onclick = (e) => kopieer(e.currentTarget, form.tekst.value); koppelAi(["doc", id].join(":"), form.tekst);
    for (const n of ["pagina", "vragen"]) { const x = $(`[name=${n}]`); if (x) x.onchange = na(() => stuur("/api/compliance/openbaar", { pagina: $("[name=pagina]").checked, vragen: $("[name=vragen]").checked }, "PUT"), () => stuk(id, "Opgeslagen.")); }
  }

  // ───────── Een vraag van iemand, en een datalek ─────────
  const vandaag = () => new Date().toLocaleDateString("sv-SE"), zet = (soort, r, w, terug) => na(() => stuur(`/api/compliance/register/${soort}/${nette(r.id)}`, { waarden: { ...r.waarden, ...w } }, "PUT"), terug);
  /** Knoppen boven een regel uit de lijst: wat je cloud hiervoor kan doen. */
  const bijRij = (soort, r) => (soort === "verzoeken" && r.open ? `<div class="row cp-doen"><button type="button" class="ghost" data-zoek>Opzoeken en antwoorden</button><button type="button" class="ghost" data-uitstel>Meer tijd vragen</button></div>`
    : soort === "voorvallen" && r.waarden.soort === "datalek" && r.open ? `<div class="row cp-doen"><button type="button" class="ghost" data-meld>Melding voorbereiden</button></div>` : soort === "verwerkingen" && !r.open && r.waarden.hoog !== "nee" ? `<div class="row cp-doen"><button type="button" class="ghost" data-dpia>Onderzoek naar de risico's</button></div>` : "");
  function koppelRij(soort, r, terug) {
    $("[data-zoek]")?.addEventListener("click", () => void zoek(r, terug)); $("[data-uitstel]")?.addEventListener("click", () => void tekst(r, "uitstel", [], terug));
    $("[data-meld]")?.addEventListener("click", () => void meld(r, terug)); $("[data-dpia]")?.addEventListener("click", () => void stuk(["dpia", r.id].join(":")));
  }
  async function zoek(r, terug) {
    toon(`<h3>${esc(r.waarden.naam)}</h3><p class="muted" role="status">Je cloud zoekt op naam en adres…</p>${knoppen()}`);
    let z; try { z = await api(`/api/compliance/verzoek/${nette(r.id)}/zoek`); } catch (err) { return mis(err); }
    toon(`<h3>Wat we hebben van ${esc(r.waarden.naam)}</h3>${z.plekken.length ? `<p>Je cloud zocht op naam en adres. Haal het vinkje weg bij wat over iemand anders gaat.</p><ul class="feature-list cp-vinken">${z.plekken.map((p) => `<li><label class="check"><input type="checkbox" checked data-vink="${esc(p.soort)}" aria-label="${esc(p.titel)}"></label><details class="grow"><summary>${esc(p.titel)}: ${nf(p.aantal)}${p.meer ? " of meer" : ""}</summary><ul>${p.items.map((i) => `<li>${i.naar ? `<a href="${esc(i.naar)}">${esc(i.titel)}</a>` : esc(i.titel)}${i.sub || i.datum ? `<small>${esc([i.sub, i.datum && dag(i.datum)].filter(Boolean).join(", "))}</small>` : ""}</li>`).join("")}${p.aantal > p.items.length ? `<li class="muted">En nog ${nf(p.aantal - p.items.length)}</li>` : ""}</ul></details></li>`).join("")}</ul>` : `<p>Er staat niets in je cloud met deze naam of dit adres.</p>`}
      <p class="muted">Je cloud zoekt in wat jij kunt zien.${z.collegas ? (z.collegas === 1 ? " Vraag ook na bij de andere persoon in je cloud." : ` Vraag ook na bij de ${nf(z.collegas)} andere mensen in je cloud.`) : ""} Kijk zelf op papier en bij je leveranciers.</p><p class="error" role="alert"></p>
      <div class="row"><button type="button" class="ghost" data-terug>Terug</button><span class="grow"></span><button type="button" class="primary" data-antwoord>Antwoord klaarzetten</button></div>`);
    $("[data-terug]").onclick = terug;
    $("[data-antwoord]").onclick = () => { const l = z.plekken.filter((p) => aan().includes(p.soort)).map((p) => ({ titel: p.titel, aantal: p.aantal })); void tekst(r, "antwoord", l, terug); };
  }
  async function tekst(r, wat, gevonden, terug) {
    let a; try { a = await stuur(`/api/compliance/verzoek/${nette(r.id)}/tekst`, { wat, gevonden }); } catch (err) { return mis(err); }
    const uitstel = wat === "uitstel";
    toon(`<h3>${uitstel ? "Meer tijd vragen" : "Je antwoord"}</h3>${r.waarden.wie === "ja" ? "" : `<p class="error">Kijk eerst of het echt deze persoon is. Geef nooit gegevens aan een ander.</p>`}<p class="muted">Wat tussen blokhaken staat vul je zelf in. Je cloud verstuurt niets.</p>
      <form class="form"><label>De tekst<textarea name="tekst" rows="12">${esc(a.tekst)}</textarea></label><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-terug>Terug</button><button type="button" class="ghost" data-kopie>Kopiëren</button><span class="grow"></span><button class="primary">Openen in Mail</button></div></form>
      <div class="row"><button type="button" class="link" data-verstuurd>${uitstel ? "Dit is verteld" : "Het antwoord is verstuurd"}</button></div>`);
    const form = $("form"); $("[data-terug]").onclick = terug; $("[data-kopie]").onclick = (e) => kopieer(e.currentTarget, form.tekst.value);
    form.onsubmit = (e) => { e.preventDefault(); const t = form.tekst.value; dialog.close(); void delen.mail.open({ to: a.naar, subject: a.onderwerp, text: t }); };
    const lijst = gevonden.map((g) => `${g.titel}: ${g.aantal}`).join("\n");
    $("[data-verstuurd]").onclick = zet("verzoeken", r, uitstel ? { uitstel: "ja" } : { beantwoord: vandaag(), gevonden: r.waarden.gevonden || lijst || null }, () => lijsten.open("verzoeken", "Opgeslagen.", r.id));
  }
  async function meld(r, terug) {
    let m; try { m = await api(`/api/compliance/voorval/${nette(r.id)}/melding`); } catch (err) { return mis(err); }
    const blok = (kop, uitleg, t, naam) => `<h4>${kop}</h4><p class="muted">${uitleg}</p><textarea rows="8" aria-label="${kop}" data-tekst="${naam}">${esc(t)}</textarea><div class="row"><button type="button" class="ghost" data-kopie="${naam}">Kopiëren</button>`;
    toon(`<h3>Melding voorbereiden</h3><p>Wat tussen blokhaken staat vul je zelf in. Je cloud verstuurt niets.</p>${blok("Voor de Autoriteit Persoonsgegevens", "Je meldt op hun website. Daar neem je dit over. Weet je iets nog niet, dan vul je de melding later aan.", m.melding, "ap")}<a class="btn ghost" href="https://www.autoriteitpersoonsgegevens.nl" target="_blank" rel="noopener">Naar hun website</a><span class="grow"></span>${r.waarden.gemeld ? "" : `<button type="button" class="ghost" data-gemeld="gemeld">Gemeld</button>`}</div>
      ${blok("Voor de mensen om wie het gaat", "Is het risico groot, dan vertel je het hun ook.", m.bericht.tekst, "mensen")}<span class="grow"></span>${r.waarden.ingelicht ? "" : `<button type="button" class="ghost" data-gemeld="ingelicht">Verteld</button>`}</div><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-terug>Terug</button></div>`);
    $("[data-terug]").onclick = terug; for (const b of dialog.querySelectorAll("[data-kopie]")) b.onclick = () => kopieer(b, $(`[data-tekst="${b.dataset.kopie}"]`).value);
    for (const b of dialog.querySelectorAll("[data-gemeld]")) b.onclick = zet("voorvallen", r, { [b.dataset.gemeld]: Date.now() }, () => lijsten.open("voorvallen", "Opgeslagen.", r.id));
  }
  return { eerste, alles, doe, zelfRijen, zelf, aiKeuze, log, stuk, akkoord, aiBlok, koppelAi, bijRij, koppelRij };
}
