import { CITIES, MAP_CSS, europeMap } from "/shared/europe.js";
import { AANBIEDERS, inEu, klasse, KLASSEN, koppelSoev, merkKnop, SOEV_CSS, venster, vlag, zwakste } from "/shared/soevereiniteit.js";
import { kaart, mistNaam, rolNaam, tekening, TEKENING_CSS } from "./cloudtekening.js";
import { foldSections } from "./fold.js";

const ROL = {
  hoofd: "Doet nu het werk, met al je gegevens", reserve: "Houdt alles bij en neemt het over", getuige: "Scheidsrechter: beslist mee bij een storing, zonder je gegevens",
  kopie: "Versleutelde back-up", thuis: "Je eigen kopie, los van elke cloud",
};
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
const MIST = {
  reserve: "Er is nog geen tweede server. Valt de hoofdserver uit, dan ligt je cloud stil tot hij terug is.", getuige: "Zonder scheidsrechter neemt de reserve het niet vanzelf over.",
  kopie: "Er is nog geen back-up op een andere plek. Gaat er iets mis, dan kun je gegevens kwijtraken.",
};
const WEERGAVEN = [["tekening", "Tekening"], ["kaart", "Kaart"], ["lijst", "Lijst"]], KEUZE = "waarAllesStaat", EVEN = 20_000;
const CSS = `.zk-kop { display: grid; grid-template-columns: 132px 1fr; gap: 16px; align-items: center; margin-bottom: 10px; } .zk-kop:not(:has(.zk-kaart)) { grid-template-columns: 1fr; }
.zk-kop p { margin: 0; } .zk-groot { font-size: 1.2rem; font-weight: 600; line-height: 1.4; } [data-sec="zekerheid"] p a { color: var(--accent); }
.zk-nu { margin: 0 0 10px; padding: 10px 12px; border-radius: 12px; background: var(--accent-soft); }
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
  const root = section("zekerheid", "Waar alles staat"), fold = {}, stijl = document.createElement("style");
  stijl.textContent = SOEV_CSS + MAP_CSS + TEKENING_CSS + CSS; document.head.append(stijl); koppelSoev(root);
  const rij = (kop, sub, rechts = "") => `<li><div><span class="sv-naam"><b>${kop}</b><small>${sub}</small></span>${rechts}</div></li>`;
  const naamVan = (g, soort) => (soort === "land" ? land(g) : soort === "cloud" ? AANBIEDERS[g]?.naam ?? g : g);
  const link = (sec, tekst) => (me()?.owner ? `<p><a href="#instellingen/${sec}">${tekst}</a></p>` : "");

  /** Welke weergave je het laatst koos, op dit apparaat. */
  let gekozen = WEERGAVEN.some(([w]) => w === localStorage.getItem(KEUZE)) ? localStorage.getItem(KEUZE) : "tekening", nu = null, gehaald = 0;
  const plek = (p) => p.stad ?? (p.land ? land(p.land) : p.naam);
  /** Voor onder de tekening: plaats en bedrijf. */
  const waar = (p) => [plek(p), (p.cloud || p.stad || p.land) && p.naam !== plek(p) ? p.naam : ""];

  function kies(w, opslaan = true) {
    if (!root.querySelector(`#zk-${w}`)) return;
    gekozen = w; if (opslaan) localStorage.setItem(KEUZE, w);
    for (const [x] of WEERGAVEN) { const k = root.querySelector(`#zk-knop-${x}`), aan = x === w; k.setAttribute("aria-selected", aan); k.tabIndex = aan ? 0 : -1; root.querySelector(`#zk-${x}`).hidden = !aan; }
    root.querySelector(".zk-stand").hidden = w === "lijst";
  }

  /** Twee servers zijn het zonder derde niet eens te krijgen over wie de leiding heeft. */
  const vanzelf = () => nu.plekken.filter((p) => ["hoofd", "reserve", "getuige"].includes(p.soort)).length > 2;
  /** Uitleg bij een of meer plekken. */
  function vertel(html) { const d = venster(html); koppelSoev(d); for (const a of d.querySelectorAll("a")) a.addEventListener("click", () => d.close()); }
  function toonPlek(p, kop) {
    const bedrijf = AANBIEDERS[p.cloud], [plaats, naam] = p.soort === "thuis" ? ["", ""] : waar(p), [t1, t2] = [`${esc(rolNaam(p))}`, [plaats, naam].filter(Boolean).map(esc).join(" · ")];
    return `<div class="zk-plek"><${kop}>${t1}</${kop}>${t2 ? `<p class="muted">${vlag(p.land)} ${t2}</p>` : ""}${p.werkt ? "" : `<p>${chip(p.soort === "thuis" ? ["Nog niet bij", "matig"] : ["Reageert niet", "slecht"])}</p>`}<p>${p.soort === "reserve" && !vanzelf() ? "Deze server houdt alles bij. Zonder scheidsrechter neemt hij het niet vanzelf over." : UITLEG[p.soort]}</p>
      ${bedrijf?.bedrijf ? `<p>${esc(bedrijf.naam)} is een bedrijf uit ${esc(land(bedrijf.bedrijf.land))}. ${merkKnop(p.cloud)}</p>` : ""}</div>`;
  }
  function tik(el) {
    const eigenaar = me()?.owner;
    if (el.dataset.mist) return vertel(`<h2>${mistNaam(el.dataset.mist)}</h2><p>${MIST[el.dataset.mist]}</p>${eigenaar ? `<p class="zk-verder"><a href="#instellingen/clouds">Een extra plek regelen</a></p>` : ""}`);
    const l = (el.dataset.plek ?? el.dataset.meer).split(",").map((i) => nu.plekken[Number(i)]);
    vertel(l.map((p, i) => toonPlek(p, i ? "h3" : "h2")).join("") + (eigenaar && nu.cluster ? `<p class="zk-verder"><a href="#nodes">Technische details</a></p>` : ""));
  }
  root.addEventListener("click", (e) => { const k = e.target.closest("[data-weergave]"), el = e.target.closest(".ct-ding"); if (k) kies(k.dataset.weergave); else if (el) tik(el); });
  root.addEventListener("keydown", (e) => {
    const el = e.target.closest(".ct-ding"), k = e.target.closest("[data-weergave]");
    if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); tik(el); }
    const stap = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!k || !stap) return;
    const i = WEERGAVEN.findIndex(([w]) => w === k.dataset.weergave), w = WEERGAVEN[(i + stap + WEERGAVEN.length) % WEERGAVEN.length][0]; kies(w); root.querySelector(`#zk-knop-${w}`).focus();
  });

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
      return rij(VAL[soort], `${ergst.uitslag === "door" ? "" : `${esc(wie)}: `}${UITSLAG[ergst.uitslag][2]}`, chip(UITSLAG[ergst.uitslag]));
    };
    const deelt = [
      landenData.length === 1 && [`Eén land: ${land(landenData[0])}`, "Alle kopieën van je gegevens vallen onder de regels van dat land."],
      landen.length > 1 && landen.every(inEu) && ["Europese regels", "Alle plekken liggen in de EU. Dat beschermt je gegevens, maar een nieuwe Europese wet geldt dan ook overal."],
      clouds.length === 1 && ["Eén cloudbedrijf", "Alle kopieën van je gegevens staan bij hetzelfde bedrijf. Een geschil of een fout daar raakt ze allemaal."],
      z.adres && [`Eén adres: ${esc(z.adres)}`, "Raak je dat adres kwijt, dan blijven je gegevens veilig, maar heeft je cloud een nieuw adres nodig."],
      ["Eén herstelsleutel", "Alle back-ups gaan open met dezelfde sleutel. Bewaar hem op papier, op twee plekken."],
      ["Hetzelfde programma", "Een fout in Eigen Cloud kan overal tegelijk optreden. Daarvoor zijn er de back-ups van eerder."],
    ].filter(Boolean);

    nu = z;
    const stuk = z.plekken.filter((p) => !p.werkt && p.soort !== "thuis"), servers = z.plekken.filter((p) => p.soort === "hoofd" || p.soort === "reserve").length, kopieen = data.length - servers;
    const wissel = z.wissel ? `${esc(z.wissel.nu)} doet nu het werk in plaats van ${esc(z.wissel.anders)}. Alles werkt gewoon. Het gaat later vanzelf terug.` : "";
    const weg = stuk.length ? `${esc(uniek(stuk.map(plek)).join(", "))} reageert nu niet. De andere plekken vangen het op.` : "";
    const opKaart = kaart(z.plekken, { waar, esc }), buiten = uniek(z.plekken.filter((p) => !CITIES[p.kaart]).map((p) => (p.soort === "thuis" ? "je kopie thuis" : waar(p).filter(Boolean).join(" · "))));
    const aantal = [servers === 1 ? "1 server" : `${servers} servers`, kopieen === 0 ? "" : kopieen === 1 ? "1 back-up" : `${kopieen} back-ups`].filter(Boolean);
    root.innerHTML = `<h2>Waar alles staat</h2>
      <div class="zk-keuze" role="tablist" aria-label="Weergave" data-geen-icoon>${WEERGAVEN.map(([w, naam]) => `<button type="button" role="tab" id="zk-knop-${w}" aria-controls="zk-${w}" data-weergave="${w}">${naam}</button>`).join("")}</div>
      <div id="zk-tekening" role="tabpanel" aria-labelledby="zk-knop-tekening"><div class="ct-toneel">${tekening(z.plekken, { waar, esc })}</div></div>
      <div id="zk-kaart" role="tabpanel" aria-labelledby="zk-knop-kaart" hidden>${opKaart ? `<div class="ct-toneel">${opKaart}</div>` : `<p>Van geen enkele plek weten we waar hij op de kaart ligt.</p>`}${opKaart && buiten.length ? `<p class="muted">Niet op de kaart: ${esc(buiten.join(", "))}.</p>` : ""}</div>
      <p class="zk-nu zk-stand${stuk.length ? " let" : ""}">${weg || wissel || `<b>Alles werkt</b><small>${aantal.length > 1 ? `Al je gegevens op ${aantal[0]} en in ${aantal[1]}.` : `Al je gegevens op ${aantal[0]}.`}</small>`}</p>
      <div id="zk-lijst" role="tabpanel" aria-labelledby="zk-knop-lijst" hidden>
      <div class="zk-kop">${z.plekken.some((p) => CITIES[p.kaart]) ? `<div class="zk-kaart">${europeMap(z.plekken.filter((p) => p.kaart).map((p) => { const [provider, ...r] = p.kaart.split("/"); return { id: esc(plek(p)), kind: p.soort === "getuige" ? "witness" : "data", provider: esc(provider), region: esc(r.join("/")), status: p.werkt ? "ready" : "weg", isLeader: p.soort === "hoofd" }; }), { home: false, label: "Kaart van Europa met de plekken van je cloud" })}</div>` : ""}
        <div><p class="zk-groot">${n === 1 ? "Eén plek" : `${n} plekken`}<br>${landenData.length === 1 ? "Eén land" : `${landenData.length} landen`}<br>${clouds.length === 1 ? "Eén cloudbedrijf" : `${clouds.length} cloudbedrijven`}</p>
        <p class="muted">${thuis ? "En een kopie thuis." : n > 1 ? "Elke plek heeft al je gegevens." : "Er is nog geen tweede kopie."}</p></div></div>
      ${wissel ? `<p class="zk-nu">${wissel}</p>` : ""}
      ${weg ? `<p class="zk-nu let">${weg}</p>` : ""}
      <h3 data-state="${z.plekken.length}">De plekken</h3>
      <ul class="sv-lijst">${z.plekken.map((p) => rij(p.soort === "thuis" ? "Bij jou thuis" : `${vlag(p.land)} ${esc(plek(p))}${p.cloud || p.stad ? ` · ${esc(p.naam)}` : ""}`, ROL[p.soort], p.werkt ? "" : chip(p.soort === "thuis" ? ["Nog niet bij", "matig"] : ["Reageert niet", "slecht"]))).join("")}</ul>
      ${kop("Blijft het werken?", z.blijft)}
      <ul class="sv-lijst">${val("stad")}${val("land")}${val("cloud")}${rij("Als jouw internet uitvalt", "Op je telefoon blijft staan wat je bij Offline hebt gekozen.")}</ul>
      ${z.blijft === "sterk" ? "" : z.gevolgen.land[0]?.uitslag !== "door" && z.gevolgen.cloud[0]?.uitslag === "door" ? link("clouds", "Sterker maken: verhuis een server naar een ander land") : link("clouds", "Sterker maken: zet een server bij een andere cloud")}
      ${kop("Raak ik niets kwijt?", z.kwijt)}
      <ul class="sv-lijst">${rij(n === 1 ? "Eén volledige kopie" : `${n} volledige kopieën`, clouds.length === 1 ? "Bij één cloudbedrijf." : `Verdeeld over ${clouds.length} cloudbedrijven.`)}
        ${rij("Terughalen getest", z.getest ? `Voor het laatst gelukt op ${new Date(z.getest).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })}.` : "Nog niet gelukt. Tot die tijd is een back-up een belofte.", chip(z.getest ? ["Gelukt", "goed"] : ["Nog niet", "matig"]))}
        ${rij("Iets weggegooid of gehackt", `Je cloud kan tot ${z.terugDagen} dagen terug in de tijd.`)}
        ${rij("Kopie thuis", thuis ? "Ook als alle clouds wegvallen, heb jij alles nog." : "De enige kopie die van geen enkele cloud afhangt.", thuis ? "" : chip(["Nog niet", "matig"]))}</ul>
      ${thuis ? "" : link("thuiskopie", "Een kopie thuis instellen")}
      ${kop("Van wie hangt het af?", vrij)}
      <ul class="sv-lijst">${alleClouds.map((id, i) => rij(esc(AANBIEDERS[id]?.naam ?? id), AANBIEDERS[id] ? esc(KLASSEN[klassen[i]].uitleg) : "Deze aanbieder is nog niet beoordeeld", AANBIEDERS[id] ? merkKnop(id) : "")).join("")}</ul>
      ${link("soevereiniteit", "Wie heeft er macht over je cloud?")}
      <h3 data-state="${deelt.length}">Wat delen de plekken nog?</h3>
      <p class="muted">Helemaal los van elkaar bestaat niet. Dit hebben ze nog gemeen.</p>
      <ul class="sv-lijst">${deelt.map(([a, b]) => rij(a, b)).join("")}</ul>
      <h3>Kan ik weg als ik wil?</h3>
      <ul class="sv-lijst">${rij("Van cloud wisselen", "De eigenaar kan elke server naar een ander bedrijf of land verhuizen. Je adres blijft hetzelfde.")}
        ${rij("Alles meenemen", "Iedereen kan zijn eigen gegevens downloaden, in gewone bestanden.")}
        ${rij("Zonder ons verder", "Het programma is openbaar en draait ook op je eigen server.")}</ul>
      <p><a href="#instellingen/gegevens">Je gegevens meenemen</a></p></div>`;
    foldSections(root.querySelector("#zk-lijst"), fold); inzoomen(root.querySelector(".eu-map")); kies(gekozen, false);
  }

  /** Alleen het stuk kaart rond de plekken: op een klein scherm vallen de stippen anders over elkaar. */
  function inzoomen(svg) {
    const p = [...(svg?.querySelectorAll(".eu-node") ?? [])].map((g) => g.getAttribute("transform").match(/-?[\d.]+/g).map(Number)); if (!p.length) return;
    const [x0, x1, y0, y1] = [Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))];
    const b = Math.min(270, Math.max(130, x1 - x0 + 50, y1 - y0 + 50));
    svg.setAttribute("viewBox", `${(x0 + x1 - b) / 2} ${(y0 + y1 - b) / 2} ${b} ${b}`);
  }

  let laatst = "";
  async function render(stil = false) {
    if (!root.innerHTML) root.innerHTML = `<h2>Waar alles staat</h2><p class="muted">Ophalen…</p>`;
    try {
      const z = await api("/api/zekerheid"), tekst = JSON.stringify(z); gehaald = Date.now();
      if (stil && tekst === laatst) return;
      laatst = tekst; if (z.cluster) teken(z); else los();
    } catch (e) { if (stil) return; laatst = ""; root.innerHTML = `<h2>Waar alles staat</h2><p class="error">${esc(e.message)}</p>`; }
  }
  // Valt er iets uit terwijl je kijkt, dan zie je dat vanzelf. Alleen als er iets veranderde wordt er opnieuw getekend.
  houdBij("zekerheid", async (knop) => { if (knop) await render(); else if (Date.now() - gehaald > EVEN) await render(true); return false; });
  return { show: (naam) => (naam === "zekerheid" ? render() : undefined) };
}

export const onderdeel = { maak: createZekerheid, instellingen: (deel, naam) => deel.show(naam) };
