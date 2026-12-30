import { icoon } from "/shared/iconen.js";
import { icoonVan } from "/shared/keuzeiconen.js";
import { alsWeg, neemtOver } from "/shared/serverindeling.js";
import { CITIES } from "/shared/europe.js";
import { AANBIEDERS, inEu, klasse, KLASSEN, koppelSoev, merkKnop, SOEV_CSS, venster, vlag, zetZelf, zwakste } from "/shared/soevereiniteit.js";
import { cloudKaart, opKaart } from "./cloudkaart.js";
import { mistNaam, plaatsVan as plek, rolBadge, rolBeeld, ROLLEN, rolNaam, tekening, TEKENING_CSS, waarStaat as waar } from "./cloudtekening.js";
import { foldSections } from "./fold.js";
import { onderdeelLink } from "/shared/onderdeellink.js";

const ROL = {
  hoofd: "Doet nu het werk, met al je gegevens", reserve: "Houdt alles bij en neemt het over", getuige: "Beslist mee bij een storing, zonder je gegevens",
  kopie: "Versleutelde kopie van alles", thuis: "Je eigen kopie, los van elke cloud",
};
/** Het icoon van elke rol; de hoofdserver heeft in de tekening ook een kroon. */
const TEKEN = { hoofd: "kroon", reserve: "server", getuige: "recht", kopie: "bewaar", thuis: "huis" };
const OORDEEL = { sterk: ["Sterk", "goed"], kan: ["Kan sterker", "matig"], zwak: ["Kwetsbaar", "slecht"] };
const UITSLAG = {
  door: ["Werkt door", "goed", "Hooguit een korte pauze. Je hoeft niets te doen."],
  stil: ["Wacht even", "matig", "Je gegevens staan er nog, maar je cloud wacht tot die plek terug is of de eigenaar ingrijpt."],
  terug: ["Uit de back-up", "matig", "Je cloud wordt opnieuw opgebouwd uit de back-up. De eigenaar start dat, en het kan uren duren."],
  thuis: ["Alleen thuis", "matig", "Alleen je kopie thuis is er dan nog. Daarmee haal je alles terug."],
  weg: ["Alles weg", "slecht", "Er is dan geen kopie meer."],
};
const VAL = { stad: "Als een stad uitvalt", land: "Als een land wegvalt", cloud: "Als een cloudbedrijf stopt" };
/** Een tik op de tekening: wat deze plek doet, in twee zinnen. */
const UITLEG = {
  hoofd: "Deze server doet nu het werk. Al je gegevens staan erop.", reserve: "Deze server houdt alles bij. Valt de hoofdserver uit, dan neemt hij het over.",
  getuige: "Deze kleine server beslist mee als er iets uitvalt. Je gegevens staan er niet op.", kopie: "Hier staat een versleutelde kopie van alles. Wie hem bewaart, kan er niets van lezen.",
  thuis: "Een apparaat bij jou thuis haalt zelf een versleutelde kopie op. Die hangt van geen enkele cloud af.",
};
/** Een tik op een badge: wat doet hij, staan mijn gegevens erop, en wat als hij uitvalt? Bij een server volgt dat laatste uit de indeling (serverindeling.js). */
const OVER = {
  hoofd: ["Hij doet het werk. Je telefoon en je computer praten met deze server.", "Ja, alles."],
  reserve: ["Hij houdt elke wijziging bij en staat klaar om het werk over te nemen.", "Ja, alles."],
  getuige: ["Hij beslist mee wie het werk doet als er iets uitvalt. Zo gaan er nooit twee servers tegelijk aan de slag.", "Nee."],
  kopie: ["Hier staat een kopie van alles, ook van eerdere dagen. Daarmee kun je terug in de tijd.", "Ja, maar op slot. Het bedrijf dat hem bewaart, kan er niets van lezen.", "Je cloud werkt gewoon door. Je hebt dan wel een kopie minder."],
  thuis: ["Een apparaat bij jou thuis, zoals een NAS, haalt zelf een kopie van alles op.", "Ja, maar op slot. Hij gaat open met je herstelsleutel.", "Je cloud werkt gewoon door. Je hebt dan wel een kopie minder."],
};
const MIST = {
  reserve: "Er is nog geen tweede server. Valt de hoofdserver uit, dan ligt je cloud stil tot hij terug is.", getuige: "Zonder scheidsrechter neemt de reserve het niet vanzelf over. Dat kan een kleine derde server zijn, je eigen opslag of je telefoon.",
  kopie: "Er is nog geen back-up op een andere plek. Gaat er iets mis, dan kun je gegevens kwijtraken.",
};
const WEERGAVEN = [["tekening", "Tekening"], ["kaart", "Kaart"], ["lijst", "Lijst"]], KEUZE = "waarAllesStaat", EVEN = 20_000;
const CSS = `[data-sec="zekerheid"] p a { color: var(--accent); } .zk-samen { margin: 0 0 10px; } .zk-over { display: flex; align-items: center; gap: 14px; } .zk-rollen { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 14px; }
.zk-link { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; text-decoration: underline; cursor: pointer; }
.zk-rechts { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.zk-nu { margin: 0 0 10px; padding: 10px 12px; border-radius: 12px; background: var(--accent-soft); }
.zk-profiel { margin: 0 0 10px; border: 1px solid var(--line); border-radius: var(--hoek-vak, 16px); }
.zk-nu b, .zk-nu small { display: block; } .zk-nu small { color: var(--muted); font-size: 13px; } .zk-nu.let { background: var(--warn-soft); }
@media (max-width: 900px) { .zk-stand { padding-right: 62px; } } .sv-dlg .zk-verder a { color: var(--accent); }
.zk-keuze { display: flex; gap: 2px; margin: 10px 0; padding: 4px; border-radius: 12px; background: var(--sunk); } .zk-keuze button { flex: 1; min-width: 0; padding: 6px; border-radius: 9px; color: var(--muted); }
.zk-keuze [aria-selected=true] { background: var(--panel); color: var(--accent); font-weight: 600; box-shadow: var(--shadow); }
[data-sec="zekerheid"] .ct-toneel { max-width: 440px; margin-bottom: 10px; } .zk-plek + .zk-plek { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line); } .zk-plek h3 { margin: 0; } .zk-plek p { margin: 4px 0; } .sv-dlg .zk-plek h2 { margin: 0; }`;
const chip = ([tekst, toon]) => `<span class="sv-merk ${toon}">${tekst}</span>`;
const land = (cc) => new Intl.DisplayNames("nl-NL", { type: "region" }).of(cc);
const uniek = (l) => [...new Set(l.filter(Boolean))];

/**
 * Waar je gegevens staan: op welke plekken, wat er gebeurt als er een wegvalt, en wat die plekken nog wel met elkaar delen. Voor
 * iedereen in de cloud, in gewone taal. Het oordeel komt uit vaste regels (src/zekerheid/plekken.ts) en noemt ook wat niet sterk is.
 */
export function createZekerheid({ api, esc, section, me, houdBij }) {
  const root = section("zekerheid", "Waar alles staat"), fold = { open: "Servers en back-ups" }, stijl = document.createElement("style");
  stijl.textContent = SOEV_CSS + TEKENING_CSS + CSS; document.head.append(stijl); koppelSoev(root);
  const rij = (kop, sub, rechts = "", beeld = "") => `<li${beeld ? ` data-teken="${beeld}"` : ""}><div><span class="sv-naam"><b>${kop}</b><small>${sub}</small></span>${rechts}</div></li>`;
  const naamVan = (g, soort) => (soort === "land" ? land(g) : soort === "cloud" ? AANBIEDERS[g]?.naam ?? g : g);
  const link = (sec, tekst) => (me()?.owner ? `<p><a href="#instellingen/${sec}">${tekst}</a></p>` : "");

  /** Welke weergave je het laatst koos, op dit apparaat. */
  let gekozen = WEERGAVEN.some(([w]) => w === localStorage.getItem(KEUZE)) ? localStorage.getItem(KEUZE) : "tekening", nu = null, gehaald = 0;

  function kies(w, opslaan = true) {
    if (!root.querySelector(`#zk-${w}`)) return;
    gekozen = w; if (opslaan) localStorage.setItem(KEUZE, w);
    for (const [x] of WEERGAVEN) { const k = root.querySelector(`#zk-knop-${x}`), aan = x === w; k.setAttribute("aria-selected", aan); k.tabIndex = aan ? 0 : -1; root.querySelector(`#zk-${x}`).hidden = !aan; }
    root.querySelector(".zk-stand").hidden = w === "lijst";
  }

  /** Hoeveel servers met je gegevens, en hoeveel scheidsrechters. */
  const aantallen = () => [nu.plekken.filter((p) => p.soort === "hoofd" || p.soort === "reserve").length, nu.plekken.filter((p) => p.soort === "getuige" && !((p.telefoon || p.opslag) && !p.werkt)).length], vanzelf = () => neemtOver(...aantallen());
  /** Wat een plek doet, zoals je cloud nu is ingedeeld. */
  const uitleg = ({ soort, telefoon, opslag, ander }) => (opslag ? (ander ? "De opslag van deze cloud beslist mee als er iets uitvalt. Er staat een klein bestand in met wie de leiding heeft." : "Je opslag beslist mee als er iets uitvalt. Er staat een klein bestand in met wie de leiding heeft.") : telefoon && soort === "thuis" ? "Op deze telefoon staat een versleutelde kopie, als extra naast de back-ups. Hij gaat ook open als er geen internet of geen cloud is."
    : telefoon ? (ander ? "De telefoon van de eigenaar beslist mee als er iets uitvalt. Met de sleutel die hij daarvoor heeft, kan niemand je gegevens lezen." : "Je telefoon beslist mee als er iets uitvalt. Met de sleutel die hij daarvoor heeft, kan niemand je gegevens lezen.") : soort === "reserve" && !vanzelf() ? "Deze server houdt alles bij. Zonder scheidsrechter neemt hij het niet vanzelf over."
    : soort === "getuige" && aantallen()[0] < 2 ? "Deze kleine server beslist mee als er iets uitvalt. Er is nu geen reserve, dus hij doet nog niets." : UITLEG[soort]);
  /** Uitleg bij een of meer plekken. */
  function vertel(html) { const d = venster(html); koppelSoev(d); d.addEventListener("click", rolTik); for (const a of d.querySelectorAll("a")) a.addEventListener("click", () => d.close()); }
  /** De uitleg van een rol, met de andere rollen eronder om door te tikken. */
  function toonRol(soort) {
    document.querySelector("dialog.sv-dlg[open]")?.close();
    const [wat, data, uit = alsWeg(soort, ...aantallen())] = OVER[soort], d = venster(`<div class="zk-over">${rolBeeld(soort)}<h2>${rolNaam({ soort })}</h2></div><dl><dt>Wat doet hij?</dt><dd>${wat}</dd><dt>Staan mijn gegevens erop?</dt><dd>${data}</dd><dt>En als hij uitvalt?</dt><dd>${uit}</dd></dl>
      <p class="muted">De andere rollen</p><div class="zk-rollen">${ROLLEN.filter((r) => r !== soort).map(rolBadge).join("")}</div>`);
    d.addEventListener("click", rolTik);
  }
  function rolTik(e) { const b = e.target.closest("[data-rol]"); if (b) toonRol(b.dataset.rol); return !!b; }
  function toonPlek(p, kop) {
    const bedrijf = AANBIEDERS[p.cloud], [plaats, naam] = p.soort === "thuis" ? ["", ""] : waar(p), [t1, t2] = [`${esc(rolNaam(p))}`, [plaats, naam].filter(Boolean).map(esc).join(" · ")];
    return `<div class="zk-plek"><${kop}>${t1}</${kop}>${t2 ? `<p class="muted">${vlag(p.land)} ${t2}</p>` : ""}${p.werkt ? "" : `<p>${chip(p.soort === "thuis" ? ["Nog niet bij", "matig"] : p.telefoon || p.opslag ? ["Niet bereikbaar", "matig"] : ["Reageert niet", "slecht"])}</p>`}<p>${uitleg(p)}${p.telefoon && p.soort === "thuis" ? "" : ` <button type="button" class="zk-link" data-rol="${p.soort}">Meer over deze rol</button>`}</p>
      ${bedrijf?.bedrijf ? `<p>${esc(bedrijf.naam)} is een bedrijf uit ${esc(land(bedrijf.bedrijf.land))}. ${merkKnop(p.cloud)}</p>` : ""}${(p.telefoon || p.opslag) && me()?.owner ? `<p class="zk-verder"><a href="#instellingen/${p.soort === "thuis" ? "thuiskopie" : "meebeslissen"}">Hoe het ermee gaat</a></p>` : p.onderdeel ? `<p class="zk-verder"><a href="${esc(onderdeelLink(p.onderdeel))}">Alle gegevens hiervan</a></p>` : ""}</div>`;
  }
  function tik(el) {
    const eigenaar = me()?.owner;
    if (el.dataset.mist) return vertel(`<h2>${mistNaam(el.dataset.mist)}</h2><p>${MIST[el.dataset.mist]}</p>${eigenaar ? `<p class="zk-verder">${el.dataset.mist === "getuige" ? `<a href="#instellingen/meebeslissen">Je opslag of telefoon laten meebeslissen</a>` : `<a href="#instellingen/clouds">Een extra plek regelen</a>`}</p>` : ""}`);
    const l = (el.dataset.plek ?? el.dataset.meer).split(",").map((i) => nu.plekken[Number(i)]);
    vertel(l.map((p, i) => toonPlek(p, i ? "h3" : "h2")).join(""));
  }
  function opTik(e) { const k = e.target.closest("[data-weergave]"), el = e.target.closest(".ct-ding"); if (rolTik(e)) return; if (k) kies(k.dataset.weergave); else if (el) tik(el); }
  function opToets(e) {
    const el = e.target.closest(".ct-ding"), k = e.target.closest("[data-weergave]");
    if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); tik(el); }
    if (e.target.closest(".ct-pil") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); rolTik(e); }
    const stap = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!k || !stap) return;
    const i = WEERGAVEN.findIndex(([w]) => w === k.dataset.weergave), w = WEERGAVEN[(i + stap + WEERGAVEN.length) % WEERGAVEN.length][0]; kies(w); root.querySelector(`#zk-knop-${w}`).focus();
  }

  /** De kaart schermvullend, in een eigen venster. Verandert er iets terwijl je kijkt, dan tekent hij opnieuw op dezelfde plek. */
  const standen = { kaart: {}, groot: {} }, groot = document.createElement("dialog");
  groot.id = "cloudKaart"; groot.className = "dlg kaart-dlg"; groot.setAttribute("aria-label", "Kaart van je cloud"); document.body.append(groot);
  groot.innerHTML = `<div class="kaart-kop"><h2 class="grow">Kaart van je cloud</h2><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div><div class="ck-om"></div>`;
  groot.querySelector("[data-dicht]").onclick = () => groot.close();
  const vulGroot = () => cloudKaart(groot.querySelector(".ck-om"), nu.plekken, { api, waar, esc, land, stand: standen.groot });
  function openGroot() { standen.groot = {}; groot.showModal(); vulGroot(); }
  for (const el of [root, groot]) { el.addEventListener("click", opTik); el.addEventListener("keydown", opToets); }

  function los() {
    nu = { cluster: false, plekken: [{ soort: "hoofd", stad: null, land: null, cloud: null, naam: "Eén server", werkt: true }] };
    root.innerHTML = `<h2>Waar alles staat</h2><p>Alles staat op één server, zonder kopie bij een ander. Valt die server uit, dan ligt je cloud stil en kun je gegevens kwijtraken.</p>
      <div class="ct-toneel">${tekening(nu.plekken, { waar: () => [], esc })}</div>${link("gegevens", "Je gegevens nu downloaden")}${link("clouds", "Een tweede plek regelen")}`;
  }

  function teken(z) {
    const data = z.plekken.filter((p) => p.soort !== "getuige" && p.soort !== "thuis"), thuis = z.plekken.find((p) => p.soort === "thuis");
    const n = new Set(data.map((p) => `${p.cloud ?? p.naam}/${plek(p)}`)).size, landen = uniek(z.plekken.map((p) => p.land)), clouds = uniek(data.map((p) => p.cloud ?? p.naam));
    const landenData = uniek(data.map((p) => p.land));
    const alleClouds = uniek(z.plekken.map((p) => p.cloud)), klassen = alleClouds.map((id) => (AANBIEDERS[id] ? klasse(AANBIEDERS[id]) : "onbekend")), zwak = zwakste(klassen);
    const vrij = zwak && KLASSEN[zwak].toon === "goed" && alleClouds.length > 1 && landen.length > 1 ? "sterk" : klassen.length && klassen.every((k) => k === "niet") ? "zwak" : "kan";
    const kop = (tekst, o) => `<h3 data-state="${OORDEEL[o][0]}">${tekst}</h3>`;

    const val = (soort) => {
      const l = z.gevolgen[soort], ergst = l[0]; if (!ergst) return "";
      const wie = l.filter((x) => x.uitslag === ergst.uitslag).map((x) => naamVan(x.waar, soort)).join(", ");
      return rij(VAL[soort], `${ergst.uitslag === "door" ? "" : `${esc(wie)}: `}${UITSLAG[ergst.uitslag][2]}`, chip(UITSLAG[ergst.uitslag]), { stad: "plek", land: "vlag", cloud: "wolk" }[soort]);
    };
    const deelt = [
      landenData.length === 1 && [`Eén land: ${land(landenData[0])}`, "Alle kopieën van je gegevens vallen onder de regels van dat land.", "vlag"],
      landen.length > 1 && landen.every(inEu) && ["Europese regels", "Alle plekken liggen in de EU. Dat beschermt je gegevens, maar een nieuwe Europese wet geldt dan ook overal.", "hamer"],
      clouds.length === 1 && ["Eén cloudbedrijf", "Alle kopieën van je gegevens staan bij hetzelfde bedrijf. Een geschil of een fout daar raakt ze allemaal.", "wolk"],
      z.adres && [`Eén adres: ${esc(z.adres)}`, "Raak je dat adres kwijt, dan blijven je gegevens veilig, maar heeft je cloud een nieuw adres nodig.", "wereld"],
      ["Eén herstelsleutel", "Alle back-ups gaan open met dezelfde sleutel. Bewaar hem op papier, op twee plekken.", "sleutel"],
      ["Hetzelfde programma", "Een fout in Eigen Cloud kan overal tegelijk optreden. Daarvoor zijn er de back-ups van eerder.", "pakket"],
    ].filter(Boolean);

    // De kopie op een telefoon staat wel in de tekening, maar telt nergens mee als volledige back-up. Staat er al een telefoon of NAS in, dan staat hij alleen in de lijst.
    const beeld = [...z.plekken.map((p) => (p.telefoon || p.opslag ? { ...p, ander: !me()?.owner } : p)), ...(z.opTelefoon && !thuis && !z.plekken.some((p) => p.telefoon) ? [{ soort: "thuis", telefoon: true, ander: !me()?.owner, stad: null, land: null, cloud: null, naam: "telefoon", werkt: z.opTelefoon.vers }] : [])];
    nu = { ...z, plekken: beeld };
    const stuk = z.plekken.filter((p) => !p.werkt && p.soort !== "thuis" && !p.telefoon && !p.opslag), servers = z.plekken.filter((p) => p.soort === "hoofd" || p.soort === "reserve").length, kopieen = data.length - servers;
    const wissel = z.wissel ? `${esc(z.wissel.nu)} doet nu het werk in plaats van ${esc(z.wissel.anders)}. Alles werkt gewoon. Het gaat later vanzelf terug.` : "";
    const weg = stuk.length ? `${esc(uniek(stuk.map(plek)).join(", "))} reageert nu niet. ${data.some((p) => p.werkt && p.soort !== "hoofd") ? "De andere plekken vangen het op." : "Je cloud werkt door, maar er is nu geen tweede kopie die bijblijft."}` : z.plekken.some((p) => p.opslag && !p.werkt) ? "De opslag die meebeslist is niet bereikbaar. Alles werkt, maar valt de hoofdserver nu uit, dan ligt de cloud stil tot hij terug is." : z.plekken.some((p) => p.telefoon && !p.werkt) ? (me()?.owner ? "Je telefoon is niet bereikbaar. Alles werkt, maar valt je hoofdserver nu uit, dan ligt je cloud stil tot hij terug is." : "De telefoon van de eigenaar is niet bereikbaar. Alles werkt, maar valt de hoofdserver nu uit, dan ligt de cloud stil tot hij terug is.") : "";
    const kaart = opKaart(z.plekken), buiten = uniek(z.plekken.filter((p) => !CITIES[p.kaart]).map((p) => (p.soort === "thuis" ? "je kopie thuis" : waar(p).filter(Boolean).join(" · "))));
    const aantal = [servers === 1 ? "1 server" : `${servers} servers`, kopieen === 0 ? "" : kopieen === 1 ? "1 back-up" : `${kopieen} back-ups`].filter(Boolean);
    root.innerHTML = `<h2>Waar alles staat</h2>
      <div class="zk-keuze" role="tablist" aria-label="Weergave" data-geen-icoon>${WEERGAVEN.map(([w, naam]) => `<button type="button" role="tab" id="zk-knop-${w}" aria-controls="zk-${w}" data-weergave="${w}">${naam}</button>`).join("")}</div>
      <div id="zk-tekening" role="tabpanel" aria-labelledby="zk-knop-tekening"><div class="ct-toneel">${tekening(beeld, { waar, esc })}</div></div>
      <div id="zk-kaart" role="tabpanel" aria-labelledby="zk-knop-kaart" hidden>${kaart ? `<div data-kaart></div>` : `<p>Van geen enkele plek weten we waar hij op de kaart ligt.</p>`}${kaart && buiten.length ? `<p class="muted">Niet op de kaart: ${esc(buiten.join(", "))}.</p>` : ""}</div>
      <p class="zk-nu zk-stand${stuk.length ? " let" : ""}">${weg || wissel || `<b>Alles werkt</b><small>${aantal.length > 1 ? `Al je gegevens op ${aantal[0]} en in ${aantal[1]}.` : `Al je gegevens op ${aantal[0]}.`}</small>`}</p>
      ${me()?.owner && !me().kastje ? `<a class="meer-row zk-profiel" href="#instellingen/profiel"><span class="tegel">${icoon("weergave")}</span><span class="grow">Profiel<small>Hoe je cloud het liefst draait</small></span>${icoon("rechts", "chev")}</a>` : ""}
      <div id="zk-lijst" role="tabpanel" aria-labelledby="zk-knop-lijst" hidden>
      <p class="zk-samen">${n === 1 ? "Al je gegevens staan op één plek. Er is nog geen tweede kopie." : `Al je gegevens staan op ${n} plekken, in ${landenData.length === 1 ? "1 land" : `${landenData.length} landen`}, bij ${clouds.length === 1 ? "1 cloudbedrijf" : `${clouds.length} cloudbedrijven`}.`}${thuis ? " En er is een kopie thuis." : ""}</p>
      ${wissel ? `<p class="zk-nu">${wissel}</p>` : ""}
      ${weg ? `<p class="zk-nu let">${weg}</p>` : ""}
      <h3 data-state="${z.plekken.length}">Servers en back-ups</h3>
      <ul class="sv-lijst">${[...z.plekken].sort((a, b) => ROLLEN.indexOf(a.soort) - ROLLEN.indexOf(b.soort)).map((p) => rij(p.soort === "thuis" ? "Bij jou thuis" : `${vlag(p.land)} ${p.onderdeel ? `<a href="${esc(onderdeelLink(p.onderdeel))}">${esc(plek(p))}</a>` : esc(plek(p))}${p.cloud || p.stad ? ` · ${esc(p.naam)}` : ""}`, ROL[p.soort], `<span class="zk-rechts">${rolBadge(p.soort)}${p.werkt ? "" : chip(p.soort === "thuis" ? ["Nog niet bij", "matig"] : p.telefoon || p.opslag ? ["Niet bereikbaar", "matig"] : ["Reageert niet", "slecht"])}</span>`, p.telefoon ? "telefoon" : p.opslag ? "opslag" : TEKEN[p.soort])).join("")}</ul>
      ${kop("Blijft het werken?", z.blijft)}
      <ul class="sv-lijst">${val("stad")}${val("land")}${val("cloud")}${rij("Als jouw internet uitvalt", z.opTelefoon?.heel && me()?.owner ? "De kopie op je telefoon gaat ook open zonder internet." : "Op je telefoon blijft staan wat je bij Offline hebt gekozen.")}</ul>
      ${z.blijft === "sterk" ? "" : z.gevolgen.land[0]?.uitslag !== "door" && z.gevolgen.cloud[0]?.uitslag === "door" ? link("clouds", "Sterker maken: verhuis een server naar een ander land") : link("clouds", "Sterker maken: zet een server bij een andere cloud")}
      ${kop("Raak ik niets kwijt?", z.kwijt)}
      <ul class="sv-lijst">${rij(n === 1 ? "Eén volledige kopie" : `${n} volledige kopieën`, clouds.length === 1 ? "Bij één cloudbedrijf." : `Verdeeld over ${clouds.length} cloudbedrijven.`, "", "kopieer")}
        ${rij("Terughalen getest", z.getest ? `Voor het laatst gelukt op ${new Date(z.getest).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })}.` : "Nog niet gelukt. Tot die tijd is een back-up een belofte.", chip(z.getest ? ["Gelukt", "goed"] : ["Nog niet", "matig"]))}
        ${rij("Iets weggegooid of gehackt", `Je cloud kan tot ${z.terugDagen} dagen terug in de tijd.`)}
        ${rij("Kopie thuis", thuis ? "Ook als alle clouds wegvallen, heb jij alles nog." : "De enige kopie die van geen enkele cloud afhangt.", thuis ? "" : chip(["Nog niet", "matig"]))}
        ${z.opTelefoon ? rij(me()?.owner ? "Kopie op je telefoon" : "Kopie op de telefoon van de eigenaar", `${z.opTelefoon.heel ? `Bijgewerkt op ${new Date(z.opTelefoon.heel).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })}` : "De eerste keer ophalen loopt nog"}, versleuteld${z.opTelefoon.deels ? ", met een deel van de bestanden" : ""}.`, z.opTelefoon.vers ? "" : chip(["Niet bij", "matig"]), "telefoon") : ""}</ul>
      ${link("backuptests", "Alle back-uptests bekijken")}${thuis && z.opTelefoon ? "" : link("thuiskopie", thuis ? "Ook een kopie op je telefoon" : z.opTelefoon ? "Ook een kopie thuis" : "Een kopie op je telefoon of thuis")}
      ${kop("Van wie hangt het af?", vrij)}
      <ul class="sv-lijst">${alleClouds.map((id, i) => rij(esc(AANBIEDERS[id]?.naam ?? id), AANBIEDERS[id] ? esc(KLASSEN[klassen[i]].uitleg) : "Deze aanbieder is nog niet beoordeeld", AANBIEDERS[id] ? merkKnop(id) : "", "wolk")).join("")}</ul>
      ${link("beoordeling", "Hoe goed zijn je aanbieders?")}
      <h3 data-state="${deelt.length}">Wat delen de plekken nog?</h3>
      <p class="muted">Helemaal los van elkaar bestaat niet. Dit hebben ze nog gemeen.</p>
      <ul class="sv-lijst">${deelt.map(([a, b, beeld]) => rij(a, b, "", beeld)).join("")}</ul>
      <h3>Kan ik weg als ik wil?</h3>
      <ul class="sv-lijst">${rij("Van cloud wisselen", "De eigenaar kan elke server naar een ander bedrijf of land verhuizen. Je adres blijft hetzelfde.")}
        ${rij("Alles meenemen", "Iedereen kan zijn eigen gegevens downloaden, in gewone bestanden.")}
        ${rij("Zonder ons verder", "Het programma is openbaar en draait ook op je eigen server.")}
        ${z.programma ? rij("Ook als GitHub weg is", !z.programma.in ? "Je cloud zet het programma nog in je eigen opslag. Tot die tijd kan er zonder GitHub geen nieuwe server bij." : [z.programma.in === z.programma.van ? "Het programma staat in al je opslagplaatsen." : `Het programma staat in ${z.programma.in} van je ${z.programma.van} opslagplaatsen.`, "Een nieuwe server kan daarmee beginnen.", z.programma.code ? "De code staat er ook bij." : "", `Nu versie ${esc(z.programma.versie)} van ${new Date(z.programma.at).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })}.`].filter(Boolean).join(" "), chip(z.programma.in ? ["Klaar", "goed"] : ["Nog niet", "matig"]), "pakket") : ""}</ul>
      <p><a href="#instellingen/gegevens">Je gegevens meenemen</a></p>
      <p><a href="#instellingen/versleuteling">Wat op slot zit en wie de sleutel heeft</a></p></div>`;
    foldSections(root.querySelector("#zk-lijst"), fold); kies(gekozen, false);
    if (kaart) cloudKaart(root.querySelector("[data-kaart]"), z.plekken, { api, waar, esc, land, stand: standen.kaart, groot: openGroot });
    if (groot.open) vulGroot();
    if (me()?.owner && !me().kastje) void toonProfiel();
  }

  /** Welk profiel je koos en of je cloud daar al naar staat: dat bepaalt wat je hierboven ziet. De tekening van straks staat bij Profiel zelf. */
  async function toonProfiel() {
    const p = await api("/api/cluster/profiel").catch(() => null), a = root.querySelector(".zk-profiel"); if (!a || !p) return;
    if (!p.enabled && !p.beheerd) return a.remove();
    const gekozen = p.profielen?.find((x) => x.id === p.voorkeur?.profiel)?.naam, iets = p.plan && [p.plan.erbij, p.plan.weg, p.plan.los, p.plan.weer].some((l) => l.length), dan = p.straks?.blijft;
    const zin = p.beheerd ? "Je aanbieder regelt waar je cloud draait." : !gekozen ? "Nog niet gekozen. Zeg wat je belangrijk vindt, dan geeft je cloud advies."
      : ["bij", "kijk", "weg", "los"].includes(p.werk?.fase) ? "Je cloud is aan het verhuizen naar dit profiel." : !p.plan ? "Er past nu geen server bij. Bekijk je keuzes."
        : !iets ? "Alles staat zoals dit profiel het wil." : dan && dan !== nu.blijft ? `Met het advies gaat "Blijft het werken?" van ${OORDEEL[nu.blijft][0]} naar ${OORDEEL[dan][0]}.` : "Er ligt een advies klaar. Bekijk wat er verandert.";
    if (gekozen) a.querySelector(".tegel").innerHTML = icoon(icoonVan(gekozen) ?? "weergave");
    a.querySelector(".grow").innerHTML = `${gekozen ? `Profiel: ${esc(gekozen)}` : "Profiel"}<small>${esc(zin)}</small>`;
  }

  let laatst = "";
  async function render(stil = false) {
    if (!root.innerHTML) root.innerHTML = `<h2>Waar alles staat</h2><p class="muted">Ophalen…</p>`;
    try {
      const z = await api("/api/zekerheid"), tekst = JSON.stringify(z); gehaald = Date.now();
      if (stil && tekst === laatst) return;
      laatst = tekst; zetZelf(z.zelf); if (z.cluster) teken(z); else los();
    } catch (e) { if (stil) return; laatst = ""; root.innerHTML = `<h2>Waar alles staat</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  // Valt er iets uit terwijl je kijkt, dan zie je dat vanzelf. Alleen als er iets veranderde wordt er opnieuw getekend.
  houdBij("zekerheid", async (knop) => { if (knop) await render(); else if (Date.now() - gehaald > EVEN) await render(true); return false; });
  return { show: (naam) => (naam === "zekerheid" ? render() : undefined) };
}

export const onderdeel = { maak: createZekerheid, instellingen: (deel, naam) => deel.show(naam) };
