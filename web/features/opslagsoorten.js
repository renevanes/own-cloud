import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";
import { noodBlok } from "./noodruimte.js";
import { eur } from "./profielschuiven.js";

/**
 * Soorten opslag: welke gegevens snel, goedkoop of in het archief staan, wat dat kost, wat je cloud daar verder slim aan doet en wie wat
 * veranderde. De regels staan op de server (src/cluster/lagen.ts en src/opslag/opties.ts).
 */
const SOORT = { fotos: ["Foto's en video's", "foto"], mail: ["Mail en bijlagen", "mail"], bestanden: ["Bestanden", "map"] };
const WIJZE = {
  profiel: ["Volg mijn profiel", "Je profiel bepaalt hoe snel oude dingen goedkoper gaan."],
  snel: ["Altijd snel", "Blijft op je server en in gewone opslag. Alles opent meteen."],
  goedkoop: ["Goedkoop", "Wat je lang niet opent gaat naar goedkopere opslag. Openen kan gewoon, grote bestanden duren even."],
  archief: ["Archief", "Als goedkoop, en één van je back-ups gaat naar het archief. Je merkt dat niet: openen gaat via een andere kopie."],
};
/** Zonder profiel is er niets te volgen: dan doet je cloud wat hij uit zichzelf doet. */
const ZELF = ["Vanzelf", "Grote bestanden die je drie maanden niet opende, gaan van je servers af. In je opslag blijven ze staan zoals ze stonden."];
const NIET = {
  een: "Je koos voor één back-up. Alles blijft daarom op je servers, tot er een tweede kopie is.",
  plek: "Je opslag staat op één plek. Er gaat pas iets van je servers af als er kopieën op twee plekken staan, bijvoorbeeld in twee steden.",
  versie: "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien.",
};
const TIJD = { 30: "1 maand", 90: "3 maanden", 365: "1 jaar" };
const LAAG = { gewoon: "Snel", zuinig: "Goedkoop", archief: "Archief" };
const OPTIE = {
  slim: ["Letten op gebruik en grootte", "Wat je vaak opent blijft langer snel. Grote bestanden gaan eerder weg, want die kosten het meest."],
  oud: ["Oude bestanden meteen goedkoop", "Haal je veel binnen van Google Drive, OneDrive, andere opslag of een back-up van Google, dan telt de datum van daar. Wat je daar al lang niet opende, vult je server dan niet."],
  inpakken: ["Inpakken op je server", "Mail en tekst die een week niet open waren, worden kleiner bewaard. Je merkt er niets van."],
  koppelen: ["Dubbele inhoud één keer bewaren", "Staat een bijlage of foto ook bij Bestanden, dan neemt die op je server maar één keer ruimte in."],
  opslagInpakken: ["Ook inpakken in je back-ups", "Nieuwe mail en tekst gaan kleiner naar je opslag, en daarna pas op slot. Staat dit aan, ga dan niet meer terug naar een versie van Eigen Cloud van vóór deze keuze: die kan dat niet lezen."],
};
const VAST = { vanzelf: "vanzelf", snel: "altijd snel", gewoon: "niet in het archief", goedkoop: "liever goedkoop", archief: "archief", diep: "diep archief" };
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const dagen = (n) => (n === 1 ? "1 dag" : `${n} dagen`);
/** Prijs voor 100 GB: per GB is het een fractie van een cent, daar zegt niemand iets bij. */
const per100 = (p) => (p === null ? "Prijs onbekend" : eur(p * 100));

function maak({ api, esc, section, me, houdBij }) {
  const root = section("opslagsoorten", "Soorten opslag"), pad = "/api/cluster/opslagsoorten", fold = { open: "Wat gaat waar" };
  let d = null;

  /** Wat het profiel doet, of je cloud uit zichzelf. */
  const profielWijze = () => (d.profiel ? [`${WIJZE.profiel[0]} (${d.profiel})`, WIJZE.profiel[1]] : ZELF);
  const keuzeTekst = (s) => (s.wijze === "profiel" && !d.profiel ? (s.geldt ? `Vanzelf, na ${dagen(s.geldt.dagen)}` : d.vanzelf?.stand === "uit" ? "Blijft op je servers" : "Vanzelf: nu op je servers") : s.wijze === "profiel" ? `${WIJZE.profiel[0]}: ${s.geldt ? `goedkoper na ${dagen(s.geldt.dagen)}` : "altijd snel"}` : s.wijze === "snel" ? WIJZE.snel[0] : `${WIJZE[s.wijze][0]}, na ${TIJD[s.dagen]}`);
  /** Hoeveel er van deze soort is: de opslag met het meeste, want elke kopie bevat hetzelfde. */
  const groot = (id) => Math.max(0, ...(d.stand?.opslag ?? []).map((o) => Object.values(o.soorten[id]).reduce((a, b) => a + b, 0)));

  /** Bovenaan: maakt je cloud zelf ruimte, vanaf wanneer, en hoe je nee zegt. */
  function vanzelf() {
    const v = d.vanzelf; if (!v) return "";
    const iets = d.soorten.some((s) => s.geldt), wacht = v.stand === "aan" && v.vanaf > Date.now(), wat = "Grote bestanden die je drie maanden niet opende, gaan van je servers af. Ze blijven versleuteld in je opslag staan, op twee plekken. Er raakt niets kwijt; alleen openen duurt de eerste keer langer.";
    const [stand, tekst] = !v.kan ? ["Kan nog niet", NIET[v.reden]] : v.stand === "uit" ? ["Uit", "Oude bestanden blijven op je servers. Alleen wat je zelf op goedkoop of archief zette, gaat eraf."]
      : v.telt && wacht ? [`Vanaf ${dag(v.vanaf)}`, `${wat} Tot die dag gebeurt er niets.`] : v.telt && v.stand === "aan" ? ["Aan", `${wat} Is een server bijna vol, dan gaat het eerder.`]
      : v.telt ? ["Nog niet aan", v.reden === "prijs" ? "Ophalen uit jouw opslag kan geld kosten, of de prijs is niet bekend. Daarom begint dit niet uit zichzelf. Je kunt het hier aanzetten." : `${wat} Je krijgt eerst bericht, een week van tevoren.`]
      : iets ? ["Aan", d.profiel ? "Je profiel en je eigen keuzes bepalen wat er van je servers af gaat." : "Je koos hieronder zelf wat er van je servers af gaat."] : ["Niets te doen", d.profiel ? "Je profiel houdt alles op je servers." : "Je koos dat alles op je servers blijft."];
    const knop = (doe, naam) => `<button type="button" class="ghost" data-vanzelf="${doe}">${naam}</button>`, eigen = v.telt || !!d.profiel;
    const knoppen = !v.kan ? "" : v.stand === "uit" ? knop("aan", "Aanzetten") : v.telt && v.stand !== "aan" ? (v.reden === "prijs" ? knop("aan", "Aanzetten") : knop("nu", "Nu verplaatsen") + knop("uit", "Niet doen")) : (iets || wacht) ? knop("nu", "Nu verplaatsen") + (eigen ? knop("uit", wacht && v.telt ? "Niet doen" : "Uitzetten") : "") : "";
    return `<div class="os-vanzelf"><h3 data-teken="server">Vanzelf ruimte maken</h3><p><b>${stand}.</b> ${tekst}</p>${knoppen ? `<div class="row">${knoppen}</div>` : ""}<p class="error" role="alert"></p></div>`;
  }

  const soorten = () => `<ul class="meer-group">${d.soorten.map((s) => `<li><button type="button" class="meer-row" data-soort="${s.id}">${icoon(SOORT[s.id][1])}<span class="grow">${SOORT[s.id][0]}<small>${esc(keuzeTekst(s))}</small></span><span class="val">${groot(s.id) ? bytes(groot(s.id)) : ""}</span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>
    ${d.eenKopie && !d.vanzelf ? `<p class="note">Je cloud heeft maar één back-up. Alles blijft daarom snel, tot er een tweede kopie is.</p>` : ""}
    ${d.vast.length ? `<p>Zelf gekozen: ${d.vast.map((v) => `${esc(v.naam)} (${VAST[v.wijze]})`).join(", ")}.</p>` : ""}
    <p class="muted">Voor één map of bestand kies je het bij Bestanden, via de drie puntjes. Daar zet je het ook in het archief. Je agenda, contacten, notities en voorbeelden van foto's blijven altijd snel.</p>`;

  const naam = (n) => { const o = d.opslagen.find((x) => x.naam === n); return o ? [o.bedrijf, o.plek].filter(Boolean).join(", ") : n; };
  function prijzen() {
    const plek = (o) => `${esc(o.bedrijf)}${o.plek ? `, ${esc(o.plek)}` : ""}`;
    return `<p class="muted">Per maand voor 100 GB, zonder btw.</p>${d.opslagen.map((o) => `<h4>${plek(o)}</h4><dl class="pf-gevolg">${o.stap ? `<div><dt>Snel</dt><dd>${eur(o.stap.price)} per ${o.stap.gb} GB<small>Eén soort opslag, je betaalt per blok</small></dd></div>`
      : `<div><dt>Snel</dt><dd>${per100(o.prijs.gewoon)}</dd></div>${o.heeft.zuinig ? `<div><dt>Goedkoop</dt><dd>${per100(o.prijs.zuinig)}</dd></div>` : ""}${o.heeft.archief ? `<div><dt>Archief</dt><dd>${per100(o.prijs.archief)}<small>Eruit halen duurt uren${o.bedrijf === "Scaleway" ? ` en kost ongeveer ${eur(0.9)} per 100 GB` : " en kost extra"}</small></dd></div>` : ""}${o.heeft.zuinig ? "" : `<div><dt></dt><dd><small>Eén soort opslag</small></dd></div>`}`}</dl>`).join("")}`;
  }
  function stand() {
    if (!d.stand) return `<p class="muted">Je cloud kijkt nog waar alles staat. Kom over een paar minuten terug.</p>`;
    const verschil = d.stand.opslag.reduce((a, o) => a + (o.kosten === null || o.zonder === null ? 0 : o.zonder - o.kosten), 0);
    return `<ul class="sv-lijst">${d.stand.opslag.map((o) => `<li data-teken="${o.doel === "backup" ? "bewaar" : "opslag"}"><div><span class="sv-naam"><b>${esc(naam(o.naam))}</b><small>${Object.keys(LAAG).filter((l) => o.bytes[l]).map((l) => `${LAAG[l]}: ${bytes(o.bytes[l])}`).join(", ") || "Nog leeg"}</small></span><span class="sv-merk onbekend">${o.doel === "backup" ? "Back-up" : "Werkopslag"}</span></div></li>`).join("")}</ul>
      <p>${d.stand.server.aantal ? `Van je server af: ${d.stand.server.aantal} grote bestanden, samen ${bytes(d.stand.server.bytes)}. ` : ""}${verschil >= 0.01 ? `Dit scheelt nu ongeveer ${eur(verschil)} per maand. ` : ""}${d.gemeten ? `Van ${d.gemeten} bestanden weet je cloud hoe vaak je ze opent. ` : ""}${d.klein ? `Ingepakt in je opslag: ${d.klein} bestanden.` : ""}</p>
      ${d.werkopslag ? "" : `<p class="note">Je cloud heeft alleen back-ups buiten de server. Daar gaan nieuwe bestanden meteen in de goedkope soort. Wat er al staat blijft zoals het is: verplaatsen zou het dubbel bewaren. Van je server gaan oude bestanden wel af.</p>`}`;
  }
  function hoe() {
    const eerste = d.soorten.find((s) => s.wacht), w = eerste && { ...eerste.wacht, server: eerste.geldt.alleenServer };
    return `<ol class="os-hoe"><li>Elk nieuw bestand staat op je server en in al je back-ups.</li>
      <li>Je cloud onthoudt wanneer jij iets opent, en op hoeveel dagen. Wat hij zelf leest, zoals voor zoeken, telt niet.</li>
      <li>${w ? (w.server ? `Open je iets ${dagen(w.gewoon)} niet, dan gaat het van je servers af.` : `Open je iets ${dagen(w.gewoon)} niet, dan gaat het goedkoper staan.`) + `${d.opties.slim && w.groot < w.gewoon ? ` Boven 100 MB al na ${dagen(w.groot)}.` : ""}${d.opties.slim ? ` Opende je het op 3 dagen of meer, dan pas na ${dagen(w.soms)}, en vanaf 10 dagen na ${dagen(w.vaak)}.` : ""}` : "Alles staat nu op altijd snel. Kies goedkoop of archief, dan gaat wat je lang niet opent goedkoper staan."}</li>
      <li>Alleen wat groter is dan 1 MB gaat van je server, en pas als er een kopie op twee andere plekken staat. Je cloud haalt die op en kijkt of ze heel zijn. Bij twijfel blijft het staan.</li>
      <li>Open je het weer, dan haalt je cloud het vanzelf terug.</li></ol>
      <p class="muted">Is je server bijna vol, dan gaat het eerder. Elke zes uur kijkt je cloud opnieuw.</p>`;
  }
  const opties = () => `<form class="form os-opties">${Object.keys(OPTIE).map((k) => `<label class="check"><input type="checkbox" name="${k}" ${d.opties[k] ? "checked" : ""}><span>${OPTIE[k][0]}<small>${OPTIE[k][1]}</small></span></label>`).join("")}</form>`;
  function regel(r) {
    const [w, n] = r.naar.split(":");
    if (SOORT[r.wat]) return `${SOORT[r.wat][0]}: ${w === "profiel" && !d.profiel ? ZELF[0] : WIJZE[w]?.[0] ?? w}${n ? `, na ${TIJD[n]}` : ""}`;
    if (r.wat === "vanzelf") return r.naar === "aan" ? "Vanzelf ruimte maken: aan" : "Vanzelf ruimte maken: uit";
    if (r.wat === "nu") return "Nu verplaatsen";
    if (r.wat === "vast") return `${r.naam}: ${VAST[r.naar] ?? r.naar}`;
    return `${OPTIE[r.wat]?.[0] ?? r.wat}: ${r.naar === "aan" ? "aan" : "uit"}`;
  }
  const log = () => (d.log.length ? `<ul class="feature-list">${d.log.map((r) => `<li><span class="grow">${esc(regel(r))}<small>${esc(r.door)}${r.door ? ", " : ""}${dag(r.at)}</small></span></li>`).join("")}</ul>` : `<p class="muted">Er is nog niets veranderd. Alles staat zoals je cloud het voorstelt.</p>`);

  function teken() {
    const aan = Object.values(d.opties).filter(Boolean).length, kop = `<h2>Soorten opslag</h2>`;
    const samen = `<h3 data-state="${aan} van ${Object.keys(OPTIE).length} aan">Slim bewaren</h3>${opties()}`, wie = `<h3>Wat er veranderd is</h3>${log()}`;
    if (!d.enabled) root.innerHTML = `${kop}<p class="muted">${d.beheerd ? "Je aanbieder regelt in welke opslag alles staat." : "Deze cloud bewaart alles op je eigen server. Kiezen tussen snel en goedkoop kan zodra je er opslag buiten je server bij hebt."}</p>${samen}${wie}`;
    else root.innerHTML = `${kop}<p class="muted">Kies wat snel moet zijn en wat goedkoper mag.</p>
      ${vanzelf()}<h3>Wat gaat waar</h3>${soorten()}<h3>Prijzen</h3>${prijzen()}<h3>Waar het nu staat</h3>${stand()}${noodBlok(d.nood, esc)}${samen}<h3>Hoe het werkt</h3>${hoe()}${wie}`;
    foldSections(root, fold);
  }

  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-soort]"), z = e.target.closest("[data-vanzelf]");
    if (b) kies(d.soorten.find((s) => s.id === b.dataset.soort)); else if (z) void zet(z);
  });
  async function zet(knop) {
    const doe = knop.dataset.vanzelf, alle = root.querySelectorAll("[data-vanzelf]"); for (const k of alle) k.disabled = true;
    try {
      if (doe === "nu") await api(`${pad}/nu`, { method: "POST" }); else await api(`${pad}/vanzelf`, { method: "PUT", body: { stand: doe } });
      await laad(); root.querySelector("[data-vanzelf]")?.focus();
      melding(doe === "nu" ? "Elke server begint nu. Dat kan even duren." : doe === "aan" ? "Aangezet. Je cloud gaat er rustig mee aan de slag." : "Uitgezet. Je cloud maakt niet meer zelf ruimte.");
    } catch (err) { root.querySelector(".os-vanzelf .error").textContent = err.message; for (const k of alle) k.disabled = false; }
  }
  root.addEventListener("change", async (e) => {
    const v = e.target; if (!OPTIE[v.name]) return;
    if (v.name === "opslagInpakken" && v.checked && !confirm("Ook inpakken in je back-ups?\n\nJe kunt daarna niet meer veilig terug naar een oudere versie van Eigen Cloud.")) { v.checked = false; return; }
    v.disabled = true;
    try { await api(`${pad}/opties`, { method: "PUT", body: { [v.name]: v.checked } }); await laad(); melding("Opgeslagen."); } catch (err) { v.checked = !v.checked; v.disabled = false; melding(err.message); }
  });

  function kies(s) {
    const dlg = document.createElement("dialog"); dlg.className = "dlg files-dlg clouds-dlg"; document.body.append(dlg); dlg.onclose = () => dlg.remove();
    const scheelt = (w) => { const x = d.wijzen[w]; return x.scheelt === null ? "" : x.scheelt >= 0.01 ? ` Scheelt ongeveer ${eur(x.scheelt)} per maand per 100 GB.` : w === "goedkoop" || w === "archief" ? " Jouw opslag is hier niet goedkoper van." : ""; };
    dlg.innerHTML = `<form><h3>${SOORT[s.id][0]}</h3>${Object.keys(WIJZE).map((w) => `<label class="check os-wijze"><input type="radio" name="wijze" value="${w}" ${s.wijze === w ? "checked" : ""}><span>${esc(w === "profiel" ? profielWijze()[0] : WIJZE[w][0])}<small>${w === "profiel" ? profielWijze()[1] : WIJZE[w][1]}${scheelt(w)}</small></span></label>`).join("")}
      <label data-na>Goedkoper als je het zo lang niet opent<select name="dagen">${d.dagen.map((n) => `<option value="${n}" ${n === s.dagen ? "selected" : ""}>${TIJD[n]}</option>`).join("")}</select></label>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    const f = dlg.querySelector("form"), na = dlg.querySelector("[data-na]"), toon = () => { na.hidden = !["goedkoop", "archief"].includes(f.elements.wijze.value); };
    toon(); f.onchange = toon; dlg.querySelector("[data-dicht]").onclick = () => dlg.close();
    f.onsubmit = async (e) => {
      e.preventDefault(); const knop = f.querySelector(".primary"); knop.disabled = true;
      const body = Object.fromEntries(d.soorten.map((x) => [x.id, { wijze: x.wijze, dagen: x.dagen }])); body[s.id] = { wijze: f.elements.wijze.value, dagen: Number(f.elements.dagen.value) };
      try { await api(pad, { method: "PUT", body }); dlg.close(); await laad(); melding("Opgeslagen. Je cloud gaat er rustig mee aan de slag."); } catch (err) { dlg.querySelector(".error").textContent = err.message; knop.disabled = false; }
    };
    dlg.showModal();
  }

  async function laad() { d = await api(pad); teken(); }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Soorten opslag</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    if (!d) root.innerHTML = `<h2>Soorten opslag</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Soorten opslag</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  houdBij("opslagsoorten", async (knop) => { if (knop && me()?.owner) await laad(); return false; });
  return { show: (naam) => (naam === "opslagsoorten" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => d.show(naam) };
