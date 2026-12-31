import { icoon } from "/shared/iconen.js";
import { onderdeelLink } from "/shared/onderdeellink.js";
import { bytes } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { groeiRegel, maakGroeikeuze } from "./groeikeuze.js";
import { melding } from "./melding.js";
import { noodBlok } from "./noodruimte.js";
import { maakOpslagKosten, opslagRegel } from "./opslagkosten.js";
import { eur } from "./profielschuiven.js";

/**
 * Opslag en kosten: welke gegevens snel, goedkoop of in het archief staan, wat dat kost, wat je cloud daar verder slim aan doet en wie wat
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
const ZELF_GOEDKOOP = ["Vanzelf", "Grote bestanden die je drie maanden niet opende, gaan van je servers af. Wat al een week langer niet open was, staat in je opslag goedkoper."];
const NIET = {
  een: "Je koos voor één back-up. Alles blijft daarom op je servers, tot er een tweede kopie is.",
  plek: "Je opslag staat op één plek. Er gaat pas iets van je servers af als er kopieën op twee plekken staan, bijvoorbeeld in twee steden.",
  versie: "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien.",
  pakket: "Dit zit niet in je pakket. Je aanbieder kan het aanzetten.",
  prijs: "Ophalen uit deze opslag kan je aanbieder geld kosten. Daarom blijft alles op je servers.",
};
/** Waarom het proefbestand (src/cluster/klasseproef.ts) het niet haalde. */
const PROEF = {
  schrijven: "Een klein proefbestand kon er niet in.", heen: "Een klein proefbestand kwam niet in de goedkope soort.", terug: "Een klein proefbestand kwam niet terug in de gewone soort.",
  inhoud: "Een klein proefbestand kwam niet hetzelfde terug.", wissen: "Een klein proefbestand was niet weg te halen.",
};
const TIJD = { 30: "1 maand", 90: "3 maanden", 365: "1 jaar" };
const LAAG = { gewoon: "Snel", zuinig: "Goedkoop", archief: "Archief" };
const OPTIE = {
  slim: ["Letten op gebruik en grootte", "Wat je vaak opent blijft langer snel. Grote bestanden gaan eerder weg, want die kosten het meest."],
  oud: ["Oude bestanden meteen goedkoop", "Haal je veel binnen, zoals bestanden of mail van Google of een ander postvak, dan telt de datum van daar. Wat al oud is, vult je server dan niet."],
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
  const root = section("opslagsoorten", "Opslag en kosten"), pad = "/api/cluster/opslagsoorten", fold = {};
  let d = null, servers = null, gestart = () => {};
  const klaar = async (tekst) => { await laad(); melding(tekst); }, geld = maakOpslagKosten({ api, esc, root, klaar }), groei = maakGroeikeuze({ api, root, klaar });

  /** Wat het profiel doet, of je cloud uit zichzelf. */
  const profielWijze = () => (d.profiel ? [`${WIJZE.profiel[0]} (${d.profiel})`, WIJZE.profiel[1]] : inOpslagGoedkoper() ? ZELF_GOEDKOOP : ZELF);
  /** Zet je cloud oude bestanden uit zichzelf ook in een goedkopere soort opslag? Dat hangt van je opslag en de prijzen af. */
  const inOpslagGoedkoper = () => !d.profiel && d.wijzen.profiel.scheelt > 0;
  const keuzeTekst = (s) => (s.wijze === "profiel" && d.vanzelf?.stand === "vraag" ? "Eerst vragen" : s.wijze === "profiel" && d.vanzelf?.stand === "uit" ? "Blijft op je servers" : s.wijze === "profiel" && !d.profiel ? (s.geldt ? `Vanzelf, na ${dagen(s.geldt.dagen)}` : "Vanzelf: nu op je servers") : s.wijze === "profiel" ? `${WIJZE.profiel[0]}: ${s.geldt ? `goedkoper na ${dagen(s.geldt.dagen)}` : "altijd snel"}` : s.wijze === "snel" ? WIJZE.snel[0] : `${WIJZE[s.wijze][0]}, na ${TIJD[s.dagen]}`);
  /** Hoeveel er van deze soort is: de opslag met het meeste, want elke kopie bevat hetzelfde. */
  const groot = (id) => Math.max(0, ...(d.stand?.opslag ?? []).map((o) => Object.values(o.soorten[id]).reduce((a, b) => a + b, 0)));

  /** Bovenaan: maakt je cloud zelf ruimte, vanaf wanneer, en hoe je nee zegt. */
  function vanzelf() {
    const v = d.vanzelf; if (!v) return "";
    const iets = (d.soorten ?? []).some((s) => s.geldt), wacht = v.stand === "aan" && v.vanaf > Date.now(), wat = "Grote bestanden die je drie maanden niet opende, gaan van je servers af. Ze blijven versleuteld in je opslag, op twee plekken. Er raakt niets kwijt. Openen duurt de eerste keer langer.";
    const [stand, tekst] = !v.kan ? ["Kan nog niet", NIET[v.reden]] : v.stand === "uit" ? ["Uit", "Oude bestanden blijven op je servers. Alleen wat je zelf op goedkoop of archief zette, gaat eraf. Is een server bijna helemaal vol, dan gaat er toch wat af."] : v.stand === "vraag" ? ["Eerst vragen", "Er gaat niets van je servers af tot je ja zegt, behalve als een server bijna helemaal vol is. Kan er veel af, dan krijg je een melding, hooguit één keer per week."]
      : v.telt && wacht ? [`Vanaf ${dag(v.vanaf)}`, `${wat} Tot die dag gebeurt er niets.`] : v.telt && v.stand === "aan" ? ["Aan", `${wat} Is een server bijna vol, dan gaat het eerder.`]
      : v.telt ? ["Nog niet aan", v.reden === "prijs" ? "Ophalen uit jouw opslag kan geld kosten, of de prijs is niet bekend. Daarom begint dit niet uit zichzelf. Je kunt het hier aanzetten." : `${wat} Je krijgt eerst bericht, een week van tevoren.`]
      : iets ? ["Aan", d.profiel ? "Je profiel en je eigen keuzes bepalen wat er van je servers af gaat." : "Je koos hieronder zelf wat er van je servers af gaat."] : ["Niets te doen", d.profiel ? "Je profiel houdt alles op je servers." : "Je koos dat alles op je servers blijft."];
    const knop = (doe, naam) => `<button type="button" class="ghost" data-vanzelf="${doe}">${naam}</button>`, niets = !v.telt && !iets && v.stand !== "uit" && v.stand !== "vraag";
    const knoppen = !v.kan || niets ? "" : (d.beheerd ? "" : knop("nu", "Ruimte maken")) + knop("wanneer", "Aanpassen") + (v.telt && (wacht || !v.stand) && v.reden !== "prijs" ? knop("uit", "Niet doen") : "");
    return `<div class="os-vanzelf"><h3 data-teken="server">Vanzelf ruimte maken</h3><p><b>${stand}.</b> ${tekst}</p>${knoppen ? `<div class="row">${knoppen}</div>` : ""}<p class="error" role="alert"></p></div>`;
  }

  /** Een opslag waar goedkoper bewaren niet lukte met een eigen bestandje: daar blijven je bestanden in de gewone soort. */
  const proefMis = () => { const mis = d.opslagen.filter((o) => o.proef?.fout); return mis.length ? `<p class="note" role="status">${mis.map((o) => `<b>${esc([o.bedrijf, o.plek].filter(Boolean).join(", "))}: goedkoper bewaren lukt niet.</b> ${PROEF[o.proef.fout]}`).join(" ")} Je bestanden blijven staan. Na een dag volgt een nieuwe poging.</p>` : ""; };

  /** Per server wat eraf is, wat terugkwam en of hij meedoet. Komt apart: elke server telt dat zelf, en een kan er stil zijn. */
  function perServer() {
    if (!servers) return `<p class="muted">Je cloud vraagt het aan je servers…</p>`;
    const stand = (s) => { const x = s.stand; if (!x) return "Antwoordt niet, of heeft nog een oudere versie";
      const eraf = x.eraf.aantal ? `Eraf: ${x.eraf.aantal === 1 ? "1 bestand" : `${x.eraf.aantal} bestanden`}${x.eraf.bytes ? `, ${bytes(x.eraf.bytes)}` : ""}` : "Alles staat op deze server";
      return `${x.bezig ? "Bezig met ruimte maken. " : ""}${eraf}${x.terug.aantal ? `. Terug omdat je het opende: ${bytes(x.terug.bytes)} in 30 dagen` : ""}`; };
    return `<p>Welke servers doen mee met ruimte maken?</p><ul class="feature-list os-servers">${servers.map((s) => `<li><span class="grow"><a href="${onderdeelLink(s.id)}">${esc(s.naam)}</a><small>${stand(s)}</small></span><label class="switch"><input type="checkbox" role="switch" data-server="${esc(s.id)}" aria-label="${esc(s.naam)} doet mee" ${s.mee ? "checked" : ""}></label></li>`).join("")}</ul>
      <p class="muted">Een server die niet meedoet, houdt alles op zijn schijf. Wat eraf was haalt hij terug als er genoeg ruimte is. Wat je zelf op goedkoop of archief zette, gaat er wel af. Is zijn schijf bijna helemaal vol, dan gaan er toch grote bestanden af. Anders kan je cloud niet verder werken.</p><p class="error" role="alert"></p>`;
  }
  async function laadServers() {
    const l = (await api(`${pad}/servers`)).servers, vak = root.querySelector("[data-servers]"); servers = l;
    if (!vak) return false;
    const op = vak.contains(document.activeElement) ? document.activeElement.dataset.server : null;
    vak.innerHTML = perServer(); if (op) vak.querySelector(`[data-server="${CSS.escape(op)}"]`)?.focus();
    return l.some((s) => s.stand?.bezig);
  }

  const soorten = () => `<ul class="meer-group">${d.soorten.map((s) => `<li><button type="button" class="meer-row" data-soort="${s.id}">${icoon(SOORT[s.id][1])}<span class="grow">${SOORT[s.id][0]}<small>${esc(keuzeTekst(s))}</small></span><span class="val">${groot(s.id) ? bytes(groot(s.id)) : ""}</span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>
    ${d.eenKopie && !d.vanzelf ? `<p class="note">Je cloud heeft maar één back-up. Alles blijft daarom snel, tot er een tweede kopie is.</p>` : ""}
    ${d.vast.length ? `<p>Zelf gekozen: ${d.vast.map((v) => `${esc(v.naam)} (${VAST[v.wijze]})`).join(", ")}.</p>` : ""}
    <p class="muted">Eén map of bestand kies je bij Bestanden, via de drie puntjes. Daar is er ook een archief.</p>`;

  const naam = (n) => { const o = d.opslagen.find((x) => x.naam === n); return o ? [o.bedrijf, o.plek].filter(Boolean).join(", ") : n; };
  function prijzen() {
    const plek = (o) => `${esc(o.bedrijf)}${o.plek ? `, ${esc(o.plek)}` : ""}`;
    return `<p class="muted">Per maand voor 100 GB, zonder btw.</p>${d.opslagen.map((o) => `<h4>${plek(o)}</h4><dl class="pf-gevolg">${o.stap ? `<div><dt>Snel</dt><dd>${eur(o.stap.price)} per ${o.stap.gb} GB<small>Eén soort opslag, je betaalt per blok</small></dd></div>`
      : `<div><dt>Snel</dt><dd>${per100(o.prijs.gewoon)}</dd></div>${o.heeft.zuinig ? `<div><dt>Goedkoop</dt><dd>${per100(o.prijs.zuinig)}${o.prijs.ophalen ? `<small>Eruit halen kost ${eur(o.prijs.ophalen * 100)} per 100 GB.${o.duurder ? " Met het nakijken erbij is dit nu niet goedkoper. Je cloud gebruikt het daarom niet." : ""}</small>` : ""}</dd></div>` : ""}${o.heeft.archief ? `<div><dt>Archief</dt><dd>${per100(o.prijs.archief)}<small>Eruit halen duurt uren${o.prijs.uitArchief ? ` en kost ongeveer ${eur(o.prijs.uitArchief * 100)} per 100 GB` : " en kost extra"}</small></dd></div>` : ""}${o.heeft.zuinig ? "" : `<div><dt></dt><dd><small>Eén soort opslag</small></dd></div>`}`}</dl>`).join("")}`;
  }
  function stand() {
    if (!d.stand) return `<p class="muted">Je cloud kijkt nog waar alles staat. Kom over een paar minuten terug.</p>`;
    const verschil = d.stand.opslag.reduce((a, o) => a + (o.kosten === null || o.zonder === null ? 0 : o.zonder - o.kosten), 0);
    return `<ul class="sv-lijst">${d.stand.opslag.map((o) => `<li data-teken="${o.doel === "backup" ? "bewaar" : "opslag"}"><div><span class="sv-naam"><b>${esc(naam(o.naam))}</b><small>${Object.keys(LAAG).filter((l) => o.bytes[l]).map((l) => `${LAAG[l]}: ${bytes(o.bytes[l])}`).join(", ") || "Nog leeg"}</small></span><span class="sv-merk onbekend">${o.doel === "backup" ? "Back-up" : "Werkopslag"}</span></div></li>`).join("")}</ul>
      <p>${verschil >= 0.01 ? `Dit scheelt nu ongeveer ${eur(verschil)} per maand. ` : ""}${d.gemeten ? `Van ${d.gemeten} bestanden weet je cloud hoe vaak je ze opent. ` : ""}${d.klein ? `Ingepakt in je opslag: ${d.klein} bestanden.` : ""}</p>
      ${d.werkopslag ? "" : `<p class="note">Je cloud heeft alleen back-ups buiten de server. Daar gaan nieuwe bestanden meteen in de goedkope soort. Wat er al staat blijft zoals het is: verplaatsen zou het dubbel bewaren. Van je server gaan oude bestanden wel af.</p>`}`;
  }
  function hoe() {
    const eerste = d.soorten.find((s) => s.wacht), w = eerste && { ...eerste.wacht, server: eerste.geldt.zonderKosten };
    return `<ol class="os-hoe"><li>Elk nieuw bestand staat op je server en in al je back-ups.</li>
      <li>Je cloud onthoudt wanneer jij iets opent, en op hoeveel dagen. Wat hij zelf leest, zoals voor zoeken, telt niet.</li>
      <li>${w ? (w.server ? `Open je iets ${dagen(w.gewoon)} niet, dan gaat het van je servers af.` : `Open je iets ${dagen(w.gewoon)} niet, dan gaat het goedkoper staan.`) + `${d.opties.slim && w.groot < w.gewoon ? ` Boven 100 MB al na ${dagen(w.groot)}.` : ""}${d.opties.slim ? ` Opende je het op 3 dagen of meer, dan pas na ${dagen(w.soms)}, en vanaf 10 dagen na ${dagen(w.vaak)}.` : ""}` : d.vanzelf?.stand === "vraag" ? "Je cloud vraagt het eerst, voordat er iets van je servers af gaat." : d.vanzelf?.stand === "uit" ? "Vanzelf ruimte maken staat uit. Wat je niet opent, blijft staan waar het staat." : "Alles staat nu op altijd snel. Kies goedkoop of archief, dan gaat wat je lang niet opent goedkoper staan."}</li>
      <li>Alleen wat groter is dan 1 MB gaat van je server, en pas als er een kopie op twee andere plekken staat. Je cloud haalt die op en kijkt of ze heel zijn. Bij twijfel blijft het staan.</li>
      ${inOpslagGoedkoper() ? `<li>Een week later gaat het in je werkopslag naar een goedkopere soort.</li>` : ""}
      ${d.opslagen.some((o) => o.heeft.gebouw) ? `<li>De goedkope soort van je werkopslag staat in één gebouw. Daar gaat iets alleen heen als er ook een kopie in een andere stad staat.</li>` : ""}
      ${d.opslagen.some((o) => o.doel === "replica" && o.heeft.zuinig) ? `<li>Voordat er iets van jou goedkoper gaat staan, probeert je cloud het met een klein eigen bestand: heen, terug, vergelijken en weer weg.</li>` : ""}
      <li>Open je het weer, dan haalt je cloud het vanzelf terug.</li></ol>
      <p class="muted">Is je server bijna vol, dan gaat het eerder. Elke zes uur kijkt je cloud opnieuw. Je agenda, contacten, notities en voorbeelden van foto's blijven altijd snel.</p>`;
  }
  const opties = () => `<form class="form os-opties">${Object.keys(OPTIE).map((k) => `<label class="check"><input type="checkbox" name="${k}" ${d.opties[k] ? "checked" : ""}><span>${OPTIE[k][0]}<small>${OPTIE[k][1]}</small></span></label>`).join("")}</form>`;
  function regel(r) {
    const [w, n] = r.naar.split(":");
    if (SOORT[r.wat]) return `${SOORT[r.wat][0]}: ${w === "profiel" && !d.profiel ? ZELF[0] : WIJZE[w]?.[0] ?? w}${n ? `, na ${TIJD[n]}` : ""}`;
    if (r.wat === "vanzelf") return r.naar === "aan" ? "Vanzelf ruimte maken: aan" : r.naar === "vraag" ? "Vanzelf ruimte maken: eerst vragen" : "Vanzelf ruimte maken: uit";
    if (r.wat === "nu") return `${r.naar === "zoveel" ? "Zoveel mogelijk ruimte gemaakt" : "Ruimte gemaakt"}${r.naam ? `: ${r.naam}` : ""}`;
    if (r.wat === "server") return r.naar === "mee" ? `${r.naam}: doet mee met ruimte maken` : `${r.naam}: houdt alles op zijn schijf`;
    if (r.wat === "vast") return `${r.naam}: ${VAST[r.naar] ?? r.naar}`;
    return opslagRegel(r) ?? groeiRegel(r) ?? `${OPTIE[r.wat]?.[0] ?? r.wat}: ${r.naar === "aan" ? "aan" : "uit"}`;
  }
  const log = () => (d.log.length ? `<ul class="feature-list">${d.log.map((r) => `<li><span class="grow">${esc(regel(r))}<small>${esc(r.door)}${r.door ? ", " : ""}${dag(r.at)}</small></span></li>`).join("")}</ul>` : `<p class="muted">Er is nog niets veranderd. Alles staat zoals je cloud het voorstelt.</p>`);

  function teken() {
    const aan = Object.values(d.opties).filter(Boolean).length, kop = `<h2>Opslag en kosten</h2>`;
    const samen = `<h3 data-state="${aan} van ${Object.keys(OPTIE).length} aan">Slim bewaren</h3>${opties()}`, wie = `<h3>Wat er veranderd is</h3>${log()}`;
    if (!d.enabled) root.innerHTML = `${kop}<p class="muted">${d.beheerd ? "Je aanbieder regelt in welke opslag alles staat. Of je cloud zelf ruimte maakt, kies je hier." : "Deze cloud bewaart alles op je eigen server. Kiezen tussen snel en goedkoop kan zodra je er opslag buiten je server bij hebt."}</p>${vanzelf()}${groei.blok()}${samen}${wie}`;
    else root.innerHTML = `${kop}${d.vanzelf ? "" : `<p class="muted">Kies wat snel moet zijn en wat goedkoper mag.</p>`}
      ${geld.kop()}${vanzelf()}${proefMis()}${geld.profiel()}${groei.blok()}<h3>Wat gaat waar</h3>${soorten()}${d.vanzelf?.kan ? `<h3 data-teken="server">Per server</h3><div data-servers>${perServer()}</div>` : ""}${noodBlok(d.nood, esc)}<h3>Prijzen</h3>${prijzen()}<h3>Waar het nu staat</h3>${stand()}${samen}<h3>Hoe het werkt</h3>${hoe()}${wie}`;
    // Staan de kosten er niet boven, dan is er plek om meteen te laten zien wat waar gaat.
    if (!("open" in fold)) fold.open = geld.enabled() ? null : "Wat gaat waar";
    foldSections(root, fold); geld.teken();
  }

  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-soort]"), z = e.target.closest("[data-vanzelf]");
    if (b) kies(d.soorten.find((s) => s.id === b.dataset.soort)); else if (z) void zet(z);
  });
  async function zet(knop) {
    const doe = knop.dataset.vanzelf; if (doe === "nu") return ruimteMaken(); if (doe === "wanneer") return wanneer();
    knop.disabled = true;
    try { await zetStand(doe); } catch (err) { root.querySelector(".os-vanzelf .error").textContent = err.message; knop.disabled = false; }
  }
  async function zetStand(stand) {
    await api(`${pad}/vanzelf`, { method: "PUT", body: { stand } }); await laad(); root.querySelector("[data-vanzelf]")?.focus();
    melding(stand === "aan" ? "Aangezet. Je cloud gaat er rustig mee aan de slag." : stand === "vraag" ? "Opgeslagen. Je cloud vraagt het eerst." : "Uitgezet. Je cloud maakt niet meer zelf ruimte.");
  }
  /** Een venster met een formulier; `doe` gooit een fout als het niet lukt. */
  function venster(inhoud, knop, doe) {
    const dlg = document.createElement("dialog"); dlg.className = "dlg files-dlg clouds-dlg"; document.body.append(dlg); dlg.onclose = () => dlg.remove();
    dlg.innerHTML = `<form>${inhoud}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">${knop}</button></div></form>`;
    const f = dlg.querySelector("form"), klaar = f.querySelector(".primary"); dlg.querySelector("[data-dicht]").onclick = () => dlg.close();
    f.onsubmit = async (e) => { e.preventDefault(); klaar.disabled = true; try { await doe(f); dlg.close(); } catch (err) { dlg.querySelector(".error").textContent = err.message; klaar.disabled = false; } };
    dlg.showModal(); return { dlg, f, klaar };
  }
  const keus = (naam, w, aan, kop, uitleg) => `<label class="check os-wijze"><input type="radio" name="${naam}" value="${w}" ${aan ? "checked" : ""}><span>${kop}<small>${uitleg}</small></span></label>`;
  function wanneer() {
    const nu = d.vanzelf.stand ?? (d.profiel ? "aan" : "");
    venster(`<h3>Wanneer je cloud ruimte maakt</h3>${keus("stand", "aan", nu === "aan", "Vanzelf", d.profiel ? "Je profiel bepaalt wat er van je servers af gaat." : "Grote bestanden die je drie maanden niet opende, gaan van je servers af.")}
      ${d.beheerd ? "" : keus("stand", "vraag", nu === "vraag", "Eerst vragen", "Kan er veel af, dan krijg je een melding. Zonder ja gebeurt er niets.")}
      ${keus("stand", "uit", nu === "uit", "Niet doen", "Alles blijft op je servers, behalve wat je zelf op goedkoop of archief zette.")}`, "Opslaan", async (f) => {
      const stand = f.elements.stand.value; if (!stand) throw new Error("Kies eerst wat je cloud moet doen."); if (stand !== d.vanzelf.stand) await zetStand(stand);
    });
  }
  /** Eén keer ruimte maken. Eerst zie je hoeveel dat is; tot je op de knop tikt gebeurt er niets. */
  async function ruimteMaken() {
    const { dlg, f, klaar } = venster(`<h3>Nu ruimte maken</h3><p class="muted">Dit gebeurt één keer. Wat je cloud daarna vanzelf doet, blijft zoals het is.</p><div data-kan><p class="muted" role="status">Je cloud rekent uit hoeveel er af kan. Dat kan even duren…</p></div>`, "Ruimte maken", async () => {
      await api(`${pad}/nu`, { method: "POST", body: { hoeveel: f.elements.hoeveel.value, ...(f.elements.server?.value ? { server: f.elements.server.value } : {}) } });
      await laad(); gestart(); melding("Je servers beginnen nu. Dat kan even duren.");
    });
    klaar.disabled = true; let l;
    try { l = (await api(`${pad}/servers?kan=1`)).servers; } catch (err) { dlg.querySelector("[data-kan]").innerHTML = ""; dlg.querySelector(".error").textContent = err.message; return; }
    const mee = l.filter((s) => s.mee && s.stand?.kan), stil = l.filter((s) => s.mee && !s.stand?.kan), houdt = l.filter((s) => !s.mee), namen = (x) => x.map((s) => esc(s.naam)).join(", ");
    const som = (wat) => mee.filter((s) => !f.elements.server?.value || s.id === f.elements.server.value).reduce((n, s) => n + s.stand.kan[wat], 0), noem = (wat) => (som(wat) ? `Ongeveer ${bytes(som(wat))} vrij.` : "Nu niets.");
    const vak = dlg.querySelector("[data-kan]"), start = mee.some((s) => s.stand.kan.gewoon) ? "gewoon" : "zoveel";
    vak.innerHTML = `${mee.length > 1 ? `<label>Op welke server<select name="server"><option value="">Alle servers</option>${mee.map((s) => `<option value="${esc(s.id)}">${esc(s.naam)}</option>`).join("")}</select></label>` : ""}
      ${keus("hoeveel", "gewoon", start === "gewoon", "Wat je lang niet opende", `<b data-som="gewoon"></b> Volgens je eigen keuzes, en anders na drie maanden.`)}
      ${keus("hoeveel", "zoveel", start === "zoveel", "Zoveel mogelijk", `<b data-som="zoveel"></b> Alles boven 1 MB dat je een dag niet opende. Wat op altijd snel staat, blijft.`)}
      <p class="muted">Een bestand gaat er pas af als er een goede kopie op twee andere plekken staat. Openen duurt daarna de eerste keer langer.${d.vanzelf.reden === "prijs" ? " Ophalen uit jouw opslag kan geld kosten, of de prijs is niet bekend." : ""}</p>
      ${stil.length ? `<p class="note">Van deze servers weten we het nu niet: ${namen(stil)}.</p>` : ""}${houdt.length ? `<p class="muted">Houdt alles en doet niet mee: ${namen(houdt)}.</p>` : ""}`;
    const toon = () => { for (const b of vak.querySelectorAll("[data-som]")) b.textContent = noem(b.dataset.som); klaar.disabled = !som(f.elements.hoeveel.value); };
    f.onchange = toon; toon();
  }
  root.addEventListener("change", async (e) => {
    const v = e.target;
    if (v.dataset.server) {
      v.disabled = true; const mee = v.checked;
      try { await api(`${pad}/server`, { method: "PUT", body: { id: v.dataset.server, mee } }); await laadServers(); melding(mee ? "Deze server doet weer mee." : "Deze server houdt alles op zijn schijf."); }
      catch (err) { v.checked = !mee; v.disabled = false; root.querySelector("[data-servers] .error").textContent = err.message; }
      return;
    }
    if (!OPTIE[v.name]) return;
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

  async function laad() { [d] = await Promise.all([api(pad), geld.laad(), groei.laad()]); teken(); if (d.vanzelf?.kan) void laadServers().catch(() => { /* de volgende keer weer */ }); }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Opslag en kosten</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    if (!d) root.innerHTML = `<h2>Opslag en kosten</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Opslag en kosten</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  gestart = houdBij("opslagsoorten", async (knop) => { if (!me()?.owner) return false; if (knop) await laad(); return !!d?.vanzelf?.kan && laadServers(); });
  return { show: (naam) => (naam === "opslagsoorten" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => d.show(naam) };
