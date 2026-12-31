import { icoon } from "/shared/iconen.js";
import { icoonVan, tegel } from "/shared/keuzeiconen.js";
import { eisVerschillen, houdLijst, metKeuze, telVerschil, verschillen } from "/shared/profielverschil.js";
import { foldSections } from "./fold.js";
import { kopieer } from "/shared/persoonlijk.js";
import { melding } from "./melding.js";
import { createEisen } from "./aanbiedereisen.js";
import { tekening, waarStaat } from "./cloudtekening.js";
import { createAanbieders } from "./profielaanbieders.js";
import { adresHtml } from "./profieladres.js";
import { createSchuiven, eur } from "./profielschuiven.js";
import { createVerschil } from "./profielterug.js";
import { GROEPEN, groepHtml, groepStand } from "./profielgroepen.js";
import { maakGroeikeuze } from "./groeikeuze.js";

const LAAG = { gewoon: (x) => `Gewoon: ${x}`, zuinig: (x) => `Goedkoper: ${x}`, archief: (x) => `Archief: ${x}` };
const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} GB` : `${Math.round(b / 1e6)} MB`);
const moment = (ts) => new Date(ts).toLocaleString("nl-NL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/**
 * Profiel: wat je belangrijk vindt aan de plek van je cloud, het advies dat daaruit volgt, en of je cloud dat zelf uitvoert. De
 * afweging zelf maakt de server (src/cluster/afweging.ts); hier staat alleen het scherm.
 */
export function createProfiel({ api, esc, section, me, houdBij }) {
  const root = section("profiel", "Profiel"), fold = { open: "Advies" }, pad = "/api/cluster/profiel";
  let p = null;

  const gekozen = () => p.profielen.find((x) => x.id === p.voorkeur?.profiel);
  /** Wat er anders is dan het gekozen profiel zegt. */
  const anders = () => verschillen({ ...p, profiel: gekozen(), bijwerken: p.bijwerken, bijwerkenLater: p.bijwerkenLater, onderhoud: p.onderhoud });
  const servernaam = (s) => (s.kind === "data" ? "Server met je gegevens" : "Scheidsrechter");
  const serverRij = (s, soort) => `<li data-teken="${s.kind === "data" ? "server" : "recht"}"><div><span class="sv-naam"><b>${esc(s.stad ? `${s.naam}, ${s.stad}` : s.naam)}</b><small>${servernaam(s)}${s.bedrag ? `, ${eur(s.bedrag)}` : ""}</small></span><span class="sv-merk ${soort === "erbij" ? "goed" : soort === "weg" ? "slecht" : "onbekend"}">${soort === "erbij" ? "Erbij" : soort === "weg" ? "Weg" : "Blijft"}</span></div></li>`;
  const backupRij = (s, weer) => `<li data-teken="bewaar"><div><span class="sv-naam"><b>${esc(s.plek ? `${s.bedrijf}, ${s.plek}` : s.bedrijf)}</b><small>Back-up</small></span><span class="sv-merk ${weer ? "goed" : "slecht"}">${weer ? "Weer mee" : "Los"}</span></div></li>`;
  const lijst = (plan) => `<ul class="sv-lijst">${plan.erbij.map((s) => serverRij(s, "erbij")).join("")}${plan.weg.map((s) => serverRij(s, "weg")).join("")}${plan.servers.filter((s) => s.nodeId).map((s) => serverRij(s, "blijft")).join("")}${plan.weer.map((s) => backupRij(s, true)).join("")}${plan.los.map((s) => backupRij(s, false)).join("")}</ul>`;
  const ietsTeDoen = (plan) => !!plan && [plan.erbij, plan.weg, plan.los, plan.weer].some((l) => l.length);
  const planHtml = (plan) => (plan ? `${lijst(plan)}
      <p>${plan.waarom.map(esc).join(" ")}</p>${plan.alles > plan.bedrag + 0.005 ? `<p class="muted">Met verkeer, vaste kosten en btw: ${eur(plan.alles)} per maand.</p>` : ""}${plan.letOp.map((t) => `<p class="note">${esc(t)}</p>`).join("")}`
    : `<p class="note">Met deze keuzes past er geen enkele server. Verhoog je grens, of kies ruimer.</p>`);

  /** Waar alles staat als je dit advies doorvoert, op dezelfde tekening als bij Waar alles staat. Een server van een vorige versie stuurt dit nog niet mee. */
  const straks = (s) => (s?.plekken.length ? `<details class="pf-straks"><summary>${icoon("kaart")}Zo staat alles straks</summary><div class="ct-toneel">${tekening(s.plekken, { waar: waarStaat, esc, vast: true })}</div><p class="muted">Hoe het nu is, zie je bij <a href="#instellingen/zekerheid">Waar alles staat</a>.</p></details>` : "");

  const FASE = { bij: "De nieuwe servers worden gemaakt.", kijk: "De servers die blijven staan klaar. Je cloud controleert of alles over is.", weg: "De oude servers worden weggehaald.", los: "Je cloud gaat minder back-ups gebruiken." };
  function advies() {
    const w = p.werk;
    if (w && FASE[w.fase]) {
      const stop = ["weg", "los"].includes(w.fase) ? "" : `<button type="button" class="ghost" data-stop>${icoon("stop")}Stoppen en terug</button>`;
      if (p.adres?.nodig && !p.adres.klaar) return adresHtml(p.adres, { esc, moment, knop: stop });
      return `<p><b>${FASE[w.fase]}</b></p>${w.wacht ? `<p class="muted">${esc(w.wacht)}</p>` : ""}${w.rest > 0 ? `<p class="muted">Nog ongeveer ${w.rest.toLocaleString("nl-NL")} bestanden te halen.</p>` : ""}${w.dubbel ? `<p class="muted">Zolang je oude server er nog staat, betaal je voor allebei. Dat kost ongeveer ${eur(w.dubbel.dag)} per dag, en tot nu toe ${eur(w.dubbel.tot)}.</p>` : ""}${adresHtml(p.adres, { esc, moment })}<p class="muted">Je cloud blijft gewoon werken. Je krijgt een melding als het klaar is.</p>${stop}`;
    }
    const iets = ietsTeDoen(p.plan);
    return `${w?.fase === "mislukt" ? `<p class="note">${esc(w.fout)}</p>` : ""}${adresHtml(p.adres, { esc, moment })}${p.voorkeur ? planHtml(p.plan) : ""}${iets ? straks(p.straks) : ""}
      ${p.losgekoppeld.map((x) => `<p class="note">De back-up ${esc(x.naam)} bij ${esc(x.bedrijf)} wordt niet meer gebruikt, maar kost nog geld. Gooi hem daar weg als je zeker weet dat je hem niet meer nodig hebt. Is hij beveiligd tegen wissen, dan kan dat pas na 30 dagen.${x.url ? ` <a href="${esc(x.url)}" target="_blank" rel="noopener">Naar ${esc(x.bedrijf)}</a>` : ""}</p>`).join("")}
      ${iets && p.voorkeur?.zelf && p.plan.vanzelf ? `<p class="note grens-wacht">Dit gaat niet vanzelf. ${esc(p.plan.vanzelf)}${p.grens?.bevestigd === false ? ` <a href="#instellingen/kosten">Naar Kosten</a>` : ""}</p>` : ""}
      ${p.vooraf ? `<p class="note">Je cloud doet dit vanzelf na ${esc(moment(p.vooraf))}.</p>` : ""}
      ${p.terugNiet ? `<p class="note" data-terugniet>${esc(p.terugNiet)}</p>` : ""}
      <div class="row wrap">${iets ? `<button type="button" class="primary" data-doen>Nu doorvoeren</button>` : ""}${p.vooraf ? `<button type="button" class="ghost" data-tegen>Tegenhouden</button>` : ""}${p.terug && !p.terugNiet ? `<button type="button" class="ghost" data-terug>${icoon("terugdraai")}Laatste aanpassing terugdraaien</button>` : ""}</div>`;
  }

  /** Wat een keuze betekent: aantallen, plekken en regels, met erbij hoe het nu is als dat anders is. */
  const gevolgen = (l) => (l ? `<dl class="pf-gevolg">${l.map((g) => `<div><dt>${esc(g.naam)}</dt><dd>${esc(g.waarde)}${g.nu ? `<small>Nu: ${esc(g.nu)}</small>` : ""}</dd></div>`).join("")}</dl>` : "");

  const schuiven = createSchuiven({ esc, lijst, gevolgen, rekenen: (body) => api(`${pad}/voorbeeld`, { method: "POST", body }), venster });
  const bijstellen = (keuze) => schuiven({ keuze, treden: p.treden, profiel: p.profielen.find((x) => x.id === keuze.profiel), bewaar: (k) => bewaar(k) });

  const wie = createAanbieders({ esc, lijst, venster, rekenen: (aanbieders) => api(`${pad}/voorbeeld`, { method: "POST", body: { max: p.max, zelf: false, ...p.voorkeur, aanbieders } }) });
  const bewaarWie = async (aanbieders) => { await api(`${pad}/aanbieders`, { method: "PUT", body: { aanbieders } }); if (p.voorkeur) fold.open = "Advies"; await laad(); melding("Opgeslagen. Er verhuist pas iets als je het advies doorvoert."); };

  const eisen = createEisen({ api, esc, venster });
  const pasEisenAan = () => eisen.open({ criteria: p.criteria, wegingen: p.wegingen, eisen: p.eisen, profiel: gekozen(), voorkeur: { max: p.max, zelf: false, ...p.voorkeur }, bewaar: (k) => bewaar(k) });

  const verschil = createVerschil({ esc, eur, venster, rekenen: (body) => api(`${pad}/voorbeeld`, { method: "POST", body: { max: p.max, zelf: false, ...body } }), bewaar: (k) => bewaar(k, "Teruggezet. Het advies is bijgewerkt.") });
  const groei = maakGroeikeuze({ api, root, hier: true, klaar: async (tekst) => { await groei.laad(); teken(); melding(tekst); } });

  /** Met één back-up blijft alles op de server (verdelen.ts). */
  const oud = () => (p.voorkeur.kopie === 0 ? 0 : p.voorkeur.opslag);
  /** Waar de bestanden nu staan: van de server af, en per opslag in welke klasse. */
  function bestanden() {
    const v = p.verdeling, keuze = p.treden.find((t) => t.id === "opslag")?.opties[oud()] ?? "", uit = `<p><b>${esc(keuze)}</b></p>`;
    const wacht = p.ruimte === "uit" ? `<p class="note">Vanzelf ruimte maken staat uit. Wat je niet opent, blijft staan waar het staat.</p>` : p.ruimte === "vraag" ? `<p class="note">Je cloud vraagt het eerst, voordat er iets van je servers af gaat.</p>` : "";
    if (!v) return `${uit}${wacht}<p class="muted">Je cloud kijkt nog waar alles staat. Kom over een paar minuten terug.</p>`;
    const verschil = v.opslag.reduce((a, o) => a + (o.kosten === null || o.zonder === null ? 0 : o.zonder - o.kosten), 0);
    return `${uit}${wacht}<ul class="sv-lijst">${v.opslag.map((o) => `<li data-teken="${o.doel === "backup" ? "bewaar" : "opslag"}"><div><span class="sv-naam"><b>${esc(o.naam)}</b><small>${Object.keys(LAAG).filter((l) => o.bytes[l]).map((l) => LAAG[l](gb(o.bytes[l]))).join(", ") || "Nog leeg"}</small></span><span class="sv-merk onbekend">${o.doel === "backup" ? "Back-up" : "Werkopslag"}</span></div></li>`).join("")}</ul>
      ${v.server.aantal ? `<p>Van je server af: ${v.server.aantal} grote bestanden, samen ${gb(v.server.bytes)}. Open je er een, dan komt hij vanzelf terug.</p>` : ""}
      ${verschil >= 0.01 ? `<p>Dit scheelt ongeveer ${eur(verschil)} per maand aan opslag.</p>` : ""}
      <p class="muted">Per soort gegevens kiezen, prijzen en uitleg: <a href="#instellingen/opslagsoorten">Opslag en kosten</a>.</p>`;
  }

  /** De profielen om uit te kiezen. Wat over snelheid en schijf gaat staat apart, net als een reserve zonder derde server: dan blijft de lijst kort. */
  const keuzes = (l) => { const v = p.voorkeur, bezig = !!FASE[p.werk?.fase]; return `<ul class="sv-lijst">${l.map((x) => `<li><button type="button" data-profiel="${x.id}" ${bezig ? "disabled" : ""}><span class="sv-naam"><span class="pf-kop"><b>${esc(x.naam)}</b>${v?.profiel === x.id ? `<span class="sv-merk goed">Gekozen</span>` : x.aanrader && !v ? `<span class="sv-merk goed">Aanrader</span>` : ""}</span><small>${x.bedrag === null ? "Past niet binnen je grens" : x.gehaald ? `${eur(x.bedrag)} per maand` : `${eur(x.bedrag)} per maand, lukt nog niet helemaal`}</small>${x.kort ? `<small>${x.kort.map(esc).join(", ")}</small>` : ""}</span></button></li>`).join("")}</ul>`; };

  function teken() {
    const v = p.voorkeur, g = v && gekozen(), bezig = !!FASE[p.werk?.fase], lijstAnders = v ? anders() : [], eisAnders = v ? telVerschil(eisVerschillen({ ...p, profiel: g })) : "";
    if (!v && fold.open === "Advies") fold.open = "Laatste aanpassing";
    root.innerHTML = `<h2>Profiel</h2>
      ${v ? `<p class="pf-nu" data-nofold>${tegel(icoonVan(g.naam) ?? "recht")}<span><b>${esc(g.naam)}</b>${lijstAnders.length ? ` <span class="sv-merk matig" data-anders>${telVerschil(lijstAnders)}</span>` : ""}${p.kostenBedrag != null ? `<small>${p.kostenBtw ? `Je cloud kost ${eur(p.kostenBedrag)} per maand, met btw` : `Je cloud kost ${eur(p.kostenBedrag)} per maand, zonder btw`}</small>` : p.plan ? `<small>Nu ${eur(p.plan.nu)} per maand</small>` : ""}</span></p>` : `<p class="muted">Kies wat je belangrijk vindt. Je cloud kijkt dan steeds opnieuw welke plek daar het beste bij past.</p>`}
      <button type="button" class="ghost pf-knop" data-bijstellen data-nofold ${bezig ? "disabled" : ""}>Zelf bijstellen met schuiven</button>
      ${lijstAnders.length ? `<h3 data-teken="aanuit" data-state="${telVerschil(lijstAnders)}">Anders dan ${esc(g.naam)}</h3>${verschil.html(lijstAnders, g.naam, bezig)}` : ""}
      ${!v && (bezig || p.terug || p.werk?.fase === "mislukt") ? `<h3 data-state="${bezig ? "Bezig" : ""}">Laatste aanpassing</h3>${advies()}` : ""}
      ${v ? `<h3 data-state="${bezig ? "Bezig" : ietsTeDoen(p.plan) ? "Er is iets te doen" : p.plan ? "Alles goed" : "Lukt niet"}">Advies</h3>${advies()}${v.beslist ? `<p><a href="#instellingen/meebeslissen">${v.beslist === 2 ? "Je opslag aanzetten, en zien hoe het ermee gaat" : "Je telefoon koppelen, en zien hoe vaak hij bereikbaar is"}</a></p>` : ""}` : ""}
      ${p.gevolgen ? `<h3>Wat dit betekent</h3>${gevolgen(p.gevolgen)}<p><a href="#instellingen/thuiskopie">Een eigen kopie, op je telefoon of thuis</a></p>` : ""}
      <h3 data-state="${v ? esc(g.naam) : ""}">Kies een profiel</h3>
      ${keuzes(p.profielen)}
      ${v ? `<h3 data-state="${esc(telVerschil(lijstAnders) || g.naam)}">Wat je profiel invult</h3>${GROEPEN.map(([naam]) => `<details class="fold"><summary>${esc(naam)}${groepStand(naam, p, g) ? ` <span class="fold-state">${esc(groepStand(naam, p, g))}</span>` : ""}</summary>${groepHtml({ esc, groep: naam, p, g, bezig })}</details>`).join("")}` : ""}
      ${v && p.eisen ? `<h3 data-state="${eisAnders || esc(g.naam)}">Eisen aan aanbieders</h3>${eisen.html(p)}<div class="row wrap"><button type="button" class="ghost" data-eisen ${bezig ? "disabled" : ""}>Eisen aanpassen</button><a href="#instellingen/beoordeling">Alle beoordelingen</a></div>` : ""}
      ${p.aanbieders?.length ? `<h3 data-state="${wie.stand(p.aanbieders)}">Welke aanbieders</h3>${wie.html(p.aanbieders, bezig)}` : ""}
      ${groei.blok()}
      ${v ? `<h3 data-state="${p.ruimte === "uit" ? "Uit" : p.ruimte === "vraag" ? "Eerst vragen" : oud() ? "Aan" : "Uit"}">Oude bestanden</h3>${bestanden()}` : ""}
      ${v ? `<h3 data-state="${v.zelf ? "Aan" : "Uit"}">Vanzelf doorvoeren</h3><form id="profielZelf" class="form narrow-form"><label>Hooguit per maand, in euro<input name="max" inputmode="decimal" autocomplete="off" placeholder="Bijvoorbeeld 30" value="${v.max == null ? "" : String(v.max).replace(".", ",")}"><small>Dit is dezelfde grens als bij Kosten, voor alles samen. Het advies blijft eronder. Met Opslaan bevestig je dit bedrag.</small></label>
        <label class="check"><input type="checkbox" name="zelf" ${v.zelf ? "checked" : ""}> Mijn cloud mag het advies zelf uitvoeren</label>
        <p class="muted">Je hoort het een dag van tevoren en kunt het tegenhouden. Er gaat pas een server weg als alles over is en herstellen uit de back-up is getest.</p>
        ${p.adresVanzelf ? "" : `<p class="note">Je houdt je DNS zelf bij. Een server met je gegevens gaat daarom nooit vanzelf weg. Dat doe je met Nu doorvoeren: je cloud zegt dan wat je in je DNS aanpast. De scheidsrechter verhuist wel vanzelf.</p>`}
        <p class="error" role="alert"></p><button class="primary" ${bezig ? "disabled" : ""}>Opslaan</button></form>` : ""}
      <p class="muted" data-nofold>${!p.sleutels ? "Je cloud heeft nog geen sleutel om zelf servers te maken." : p.prijzen?.nagekeken ? `Prijzen nagekeken op ${moment(p.prijzen.nagekeken)}, zonder btw.` : "Prijzen komen van de aanbieder zelf, zonder btw."} <a href="#instellingen/${p.sleutels ? "prijzen" : "clouds"}">${p.sleutels ? "Alle prijzen" : "Aanbieders"}</a></p>`;
    if (!v) fold.open = "Kies een profiel";
    foldSections(root, fold);

    root.querySelectorAll("[data-profiel]").forEach((b) => { b.onclick = () => bekijk(p.profielen.find((x) => x.id === b.dataset.profiel)); });
    const op = (sel, doe) => { const b = root.querySelector(sel); if (b) b.onclick = async () => { b.disabled = true; try { await doe(); } catch (e) { melding(e.message); } finally { b.disabled = false; } }; };
    const stuur = async (naar, tekst, body = {}) => { await api(`${pad}/${naar}`, { method: "POST", body }); await laad(); melding(tekst); };
    op("[data-doen]", () => bevestig(() => stuur("doen", "Je cloud gaat aan de slag. Je krijgt een melding als het klaar is.", { wat: p.plan.wat, bedrag: p.plan.bedrag })));
    op("[data-tegen]", () => stuur("tegen", "Tegengehouden. Je cloud doet dit niet vanzelf."));
    op("[data-adres]", async () => {
      const r = await api(`${pad}/adres`, { method: "POST", body: {} }); await laad();
      melding(r.goed ? "Je DNS klopt. Je cloud gaat vanzelf verder." : r.leesbaar ? "Je DNS klopt nog niet. Een wijziging kan een paar minuten duren." : "Je cloud kan je DNS nu niet lezen. Probeer het zo nog eens.");
    });
    root.querySelectorAll("[data-ip]").forEach((b) => { b.onclick = async () => melding(await kopieer(b.dataset.ip) ? "Gekopieerd" : "Kopiëren lukt hier niet. Houd het adres ingedrukt om het te kopiëren."); });
    op("[data-stop]", async () => { if (confirm("Stoppen? De nieuwe servers gaan weer weg en alles blijft zoals het was.")) await stuur("stop", "Gestopt. Alles blijft zoals het was."); });
    op("[data-terug]", async () => { if (confirm([p.werk?.kleiner ? "Terug naar de server van hiervoor? Een kleinere server vraagt je cloud dan weer eerst." : p.werk?.groter ? "Terug naar de server van hiervoor? Een grotere server vraagt je cloud dan weer eerst." : "Terug naar de servers en back-ups van hiervoor? Vanzelf doorvoeren gaat dan uit.", p.terugOver].filter(Boolean).join("\n\n"))) await stuur("terug", "Je cloud gaat terug naar hoe het was."); });

    const kiezen = root.querySelector("[data-aanbieders]");
    if (kiezen) kiezen.onclick = () => wie.open(p.aanbieders, !!v, bewaarWie);
    root.querySelectorAll("[data-zetterug]").forEach((b) => { b.onclick = () => {
      const id = b.dataset.zetterug, g = gekozen();
      if (id && ["wacht", "proef", "rust", "alleen"].includes(id) && g?.bijwerken) return void bewaar({ bijwerken: { wacht: p.bijwerken.wacht, proef: p.bijwerken.proef, rust: p.bijwerken.rust, alleen: p.bijwerken.alleen, [id]: g.bijwerken[id] } }, "Teruggezet.");
      if (id === "onderhoud" && p.onderhoud) return void api("/api/onderhoud", { method: "POST", body: { stand: p.onderhoud.vanProfiel } }).then(() => laad()).catch((e) => melding(e.message));
      if (id && p.criteria?.some((c) => c.id === id)) { const eisen = { ...(p.voorkeur.eisen ?? {}) }; delete eisen[id]; return void bewaar({ eisen }, "Teruggezet."); }
      const l = anders(); void verschil.vraag(id ? l.filter((x) => x.id === id) : l, p.voorkeur, g);
    }; });
    root.querySelectorAll("select[data-groep]").forEach((s) => { s.onchange = async () => {
      const id = s.name, n = s.value;
      try {
        if (s.dataset.groep === "Bijwerken") await bewaar({ bijwerken: { wacht: p.bijwerken.wacht, proef: p.bijwerken.proef, rust: p.bijwerken.rust, alleen: p.bijwerken.alleen, [id]: Number(n) } });
        else if (id === "onderhoud") { await api("/api/onderhoud", { method: "POST", body: { stand: n } }); await laad(); }
        else if (p.criteria?.some((c) => c.id === id)) await bewaar({ eisen: { ...(p.voorkeur.eisen ?? {}), [id]: Number(n) } });
        else await bewaar({ [id]: Number(n) });
      } catch (e) { melding(e.message); teken(); }
    }; });
    const eis = root.querySelector("[data-eisen]"); if (eis) eis.onclick = pasEisenAan;
    const zelf = root.querySelector("#profielZelf");
    root.querySelector("[data-bijstellen]").onclick = () => { const a = p.profielen.find((x) => x.aanrader); bijstellen(v ?? { profiel: a.id, ...a.v, max: p.max, zelf: false }); };
    if (zelf) zelf.onsubmit = async (e) => {
      e.preventDefault();
      const t = zelf.elements.max.value.trim().replace(/^€\s*/, ""), err = zelf.querySelector(".error");
      if (t && !/^\d+([.,]\d{1,2})?$/.test(t)) { err.textContent = "Vul een bedrag in, bijvoorbeeld 12,50"; return; }
      try { await bewaar({ max: t ? Number(t.replace(",", ".")) : null, zelf: zelf.elements.zelf.checked, bevestig: true }); } catch (x) { err.textContent = x.message; }
    };
  }

  async function bewaar(w, tekst = "Opgeslagen. Het advies is bijgewerkt.") {
    await api(pad, { method: "PUT", body: { max: p.max, zelf: false, ...p.voorkeur, ...w } });
    fold.open = "Advies"; await laad(); melding(tekst);
  }

  function venster(html) {
    const d = document.createElement("dialog"); d.className = "dlg files-dlg clouds-dlg"; document.body.append(d); d.onclose = () => d.remove();
    d.innerHTML = html; d.querySelector("[data-dicht]").onclick = () => d.close(); d.showModal();
    d.addEventListener("click", (e) => { if (e.target.closest('a[href^="#"]')) d.close(); }); // naar een ander scherm: dan is dit venster klaar
    return d;
  }

  /** Oude bestanden en het testen van de back-up volgen een keuze meteen. De rest wacht op Nu doorvoeren. */
  const METEEN = new Set(["Oude bestanden", "Back-up getest", "Volledige back-up"]);
  const gekozenZin = () => (p.voorkeur?.zelf
    ? "Profiel gekozen. Oude bestanden en het testen van de back-up gaan meteen in. Wat je cloud vanzelf gaat doen, hoor je een dag van tevoren."
    : "Profiel gekozen. Oude bestanden en het testen van de back-up gaan meteen in. Je servers en je aantal back-ups veranderen pas als je het advies doorvoert.");
  const delen = (lijst) => {
    const meteen = [], straks = [];
    for (const g of lijst ?? []) (METEEN.has(g.naam) ? meteen : straks).push(g);
    const blok = (kop, rows) => (rows.length ? `<h4>${esc(kop)}</h4>${gevolgen(rows)}` : "");
    return blok("Meteen na Kiezen", meteen) + blok("Pas als je op Nu doorvoeren tikt", straks);
  };

  /** Eerst zien wat een profiel zou veranderen, dan pas kiezen. Aangevinkte aanpassingen gaan mee; de rest vult het nieuwe profiel in. */
  async function bekijk(x) {
    const oud = p.voorkeur && gekozen();
    const houden = oud && oud.id !== x.id ? houdLijst({ ...p, voorkeur: p.voorkeur, oud, nieuw: x }) : [];
    const basis = p.voorkeur ?? { max: p.max, zelf: false, eisen: {} };
    const gekozenNu = () => {
      const keuze = metKeuze(basis, x, houden.filter((g) => d.querySelector(`[data-houd="${g.id}"]`)?.checked));
      if (!x.bijwerken || !p.bijwerken) return keuze;
      const bij = { wacht: x.bijwerken.wacht, proef: x.bijwerken.proef, rust: x.bijwerken.rust, alleen: x.bijwerken.alleen };
      for (const id of ["wacht", "proef", "rust", "alleen"]) if (houden.some((g) => g.id === id) && d.querySelector(`[data-houd="${id}"]`)?.checked) bij[id] = p.bijwerken[id];
      return { ...keuze, bijwerken: bij };
    };
    const d = venster(`<h3 class="pf-nu">${tegel(icoonVan(x.naam) ?? "recht")}<span>${esc(x.naam)}</span></h3><p>${esc(x.uitleg)}</p>
      ${houden.length ? `<fieldset class="pf-houd"><legend>Wat je houdt</legend><p class="muted">Dit koos je zelf anders. Alles staat aan. Zet uit wat ${esc(x.naam)} mag invullen.</p>${houden.map((g) => `<label class="check"><input type="checkbox" data-houd="${esc(g.id)}" checked>${esc(g.naam)}<small>Nu: ${esc(g.tekst)}. ${esc(x.naam)}: ${esc(g.straks)}</small></label>`).join("")}</fieldset>` : ""}
      <div data-plan><p class="muted">Bezig met uitrekenen…</p></div><p class="error" role="alert"></p>
      <div class="row wrap"><button type="button" class="ghost" data-schuif>Bijstellen</button><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button type="button" class="primary" data-kies>Kiezen</button></div>`);
    const err = d.querySelector(".error"), kies = d.querySelector("[data-kies]"), planVak = d.querySelector("[data-plan]");
    const toon = async () => {
      const keuze = gekozenNu();
      try {
        const { plan, gevolgen: wat, straks: dan } = await api(`${pad}/voorbeeld`, { method: "POST", body: keuze });
        planVak.innerHTML = `${plan ? `<p><b>Ongeveer ${eur(plan.bedrag)} per maand voor servers en opslag</b>, nu ${eur(plan.nu)}</p>${plan.los.length || !p.adresVanzelf && plan.weg.some((s) => s.kind === "data") ? plan.letOp.map((t) => `<p class="note">${esc(t)}</p>`).join("") : ""}` : ""}${delen(wat)}${straks(dan)}${plan ? `<details><summary>Welke servers</summary>${planHtml(plan)}</details>` : planHtml(plan)}`;
      } catch (e) { planVak.innerHTML = ""; err.textContent = e.message; }
    };
    d.querySelector("[data-schuif]").onclick = () => { d.close(); bijstellen(gekozenNu()); };
    d.querySelectorAll("[data-houd]").forEach((b) => { b.onchange = () => { err.textContent = ""; void toon(); }; });
    kies.onclick = async () => { kies.disabled = true; try { await bewaar(gekozenNu(), gekozenZin()); d.close(); } catch (e) { err.textContent = e.message; kies.disabled = false; } };
    await toon();
  }

  function bevestig(doe) {
    const d = venster(`<h3>Nu doorvoeren?</h3>${planHtml(p.plan)}<p><b>Servers en opslag kosten daarna ongeveer ${eur(p.plan.bedrag)} per maand</b>, nu ${eur(p.plan.nu)}.${p.plan.erbij.length ? ` Tijdens het verhuizen betaal je even voor allebei${p.plan.eenmalig ? `: eenmalig ongeveer ${eur(p.plan.eenmalig)}` : ""}.` : ""}</p>${p.plan.over ? `<p class="note" data-over><b>${esc(p.plan.over)}</b> Je kunt het toch doorvoeren. Je grens verandert niet.</p>` : ""}<p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button type="button" class="primary" data-ja>Doorvoeren</button></div>`);
    const ja = d.querySelector("[data-ja]");
    ja.onclick = async () => { ja.disabled = true; try { await doe(); d.close(); } catch (e) { d.querySelector(".error").textContent = e.message; ja.disabled = false; } };
  }

  async function laad() {
    p = await api(pad); await groei.laad(); toonAlles();
  }
  function toonAlles() {
    if (p.enabled) return teken();
    root.innerHTML = `<h2>Profiel</h2><p class="muted">${p.beheerd ? "Je aanbieder regelt waar je cloud draait." : "Deze cloud draait op een eigen server. Daar valt niets te kiezen."}</p>${p.beheerd ? `<p><a href="#instellingen/beoordeling">Kies wat je van je aanbieder eist</a></p>` : ""}`;
  }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Profiel</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    if (!p) root.innerHTML = `<h2>Profiel</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Profiel</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  // Terwijl je cloud servers maakt of weghaalt, zie je elke stap vanzelf. Anders alleen met de knop: prijzen veranderen niet elke minuut.
  houdBij("profiel", async (knop) => {
    if (!me()?.owner || !p || !knop && !FASE[p.werk?.fase]) return false;
    const was = JSON.stringify(p), nieuw = await api(pad);
    if (knop || JSON.stringify(nieuw) !== was) { p = nieuw; await groei.laad(); toonAlles(); }
    return !!FASE[p.werk?.fase];
  });
  return { show: (naam) => (naam === "profiel" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createProfiel, instellingen: (d, naam) => d.show(naam) };
