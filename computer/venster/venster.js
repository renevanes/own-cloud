/** Het venster van het programma op je computer. Het programma zelf (computer/programma) zegt hoe het staat; hier alleen wat iemand ziet. */
import { icoon } from "/iconen.js";

const $ = (s, e = document) => e.querySelector(s), inhoud = $("#inhoud"), dlg = $("#venster");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const getal = (n) => Number(n).toLocaleString("nl-NL");
const grootte = (n) => { for (const [e, d] of [["GB", 1e9], ["MB", 1e6], ["kB", 1e3]]) if (n >= d) return `${(n / d).toLocaleString("nl-NL", { maximumFractionDigits: n / d < 10 ? 1 : 0 })} ${e}`; return `${n} bytes`; };
const bestanden = (n) => (n === 1 ? "1 bestand" : `${getal(n)} bestanden`);

const FOUT = {
  adres: "Dit lijkt geen adres. Vul het adres in dat je ook in de browser gebruikt.",
  bereik: "Daar komt geen antwoord vandaan. Klopt het adres, en heb je internet?",
  geen: "Op dit adres staat geen Eigen Cloud.",
  teoud: "Deze cloud kent het programma nog niet. Werk je cloud eerst bij.",
  verlopen: "Het koppelen duurde te lang. Probeer het opnieuw.",
  binnen: "Deze map ligt in een map die al meedoet, of andersom. Kies een andere.",
  geenmap: "Deze map kan niet. Kies of maak een map die alleen hiervoor is.",
  al: "Deze map uit je cloud staat al op deze computer.",
  geentoegang: "Het programma mag deze map niet lezen.",
  algekoppeld: "Deze computer is al gekoppeld aan een cloud.",
  los: "Deze computer is niet gekoppeld.",
  leegkanniet: "Op deze schijf kan een bestand niet wachten tot je het opent. Kies een map op de schijf van Windows zelf, of kies Alles meteen hier.",
  anderbaas: "Een ander programma, zoals OneDrive, houdt deze map al bij. Kies een map die daar niet in staat.",
  stil: "Deze map staat nu stil. Kies eerst Verder gaan.",
};
const uitleg = (f) => FOUT[f?.fout] ?? f?.bericht ?? "Er ging iets mis. Probeer het opnieuw.";
async function api(pad, body) {
  const r = await fetch(`/api/${pad}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", "x-eigen": "1" }, body: JSON.stringify(body) });
  if (r.status === 401) throw Object.assign(new Error("buiten"), { buiten: true });
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(uitleg(j)), j); return j;
}

// ───────── Vensters ─────────

function open(html, klik = {}) {
  dlg.innerHTML = html; if (!dlg.open) dlg.showModal();
  dlg.onclick = async (e) => {
    if (e.target === dlg) return dlg.close(); // naast het venster
    const b = e.target.closest("[data-doe]"); if (!b) return;
    if (b.dataset.doe === "dicht") return dlg.close();
    b.disabled = true; const fout = $(".fout", dlg); if (fout) fout.textContent = "";
    try { await klik[b.dataset.doe]?.(b); } catch (err) { if (fout) fout.textContent = err.message; else console.error(err); } finally { b.disabled = false; }
  };
}
const knoppen = (doe, tekst, soort = "eerst") => `<p class="fout" role="alert"></p><div class="onder"><button type="button" data-doe="dicht">Annuleren</button><button type="button" class="${soort}" data-doe="${doe}">${tekst}</button></div>`;

const uitlegHier = () => `<h2>Hoe werkt dit?</h2>
<p>Wat je in de gekozen map op deze computer zet, wijzigt of weggooit, gebeurt ook in je cloud. En andersom. Wat op deze computer staat kun je ook zonder internet gebruiken. Zodra er weer verbinding is, wordt het gelijk.</p>
${laatste?.kanLicht ? `<h3>Pas ophalen als je iets opent</h3><p>Je ziet dan al je bestanden, maar ze nemen nog geen ruimte in. Windows zet er een wolkje bij. Open je er een, dan komt hij binnen. Daar is internet voor nodig, en dit programma moet draaien. Klik in Verkenner met rechts op een map of bestand voor Altijd behouden op dit apparaat of Ruimte vrijmaken.</p>` : ""}
<h3>Aan twee kanten gewijzigd</h3><p>Dan blijven beide versies staan. Die van deze computer krijgt een naam met "andere versie van" erin. Kies zelf welke je houdt.</p>
<h3>Iets weggegooid</h3><p>In je cloud gaat het naar de prullenbak. Haalt het programma hier iets weg omdat het in je cloud weg is, dan bewaart het dat nog een tijd bij Weggehaald. Gaat er veel tegelijk weg, dan vraagt het eerst of dat klopt.</p>
<h3>Wat blijft hier</h3><p>Tijdelijke bestanden, zoals een document dat je open hebt, gaan niet mee. Snelkoppelingen ook niet.</p>
<h3>Je wachtwoord</h3><p>Dat vul je alleen in je cloud zelf in. Deze computer heeft een eigen sleutel die alleen bij je bestanden kan. Kwijt? Haal hem weg in je cloud bij Bestanden, Op je computer.</p>
<div class="onder"><button type="button" data-doe="dicht">Sluiten</button></div>`;
$("#uitleg").onclick = () => open(uitlegHier());

// ───────── Koppelen ─────────

function koppelScherm(s) {
  const van = new URLSearchParams(location.search), adres = van.get("cloud") ?? s?.cloud ?? "", fout = van.get("fout");
  const via = location.pathname === "/koppel" && adres;
  zet(`<section class="vel"><h2>${s?.staat === "opnieuw" ? "Koppel deze computer opnieuw" : "Koppel deze computer aan je cloud"}</h2>
    <p>${s?.staat === "opnieuw" ? "Je cloud kent deze computer niet meer. Je bestanden staan er nog." : via ? "Klopt dit adres? Je geeft daarna in je cloud akkoord." : "Vul het adres van je cloud in. Je geeft daarna in de browser akkoord."}</p>
    <form><label>Adres van je cloud<input name="cloud" required autocomplete="url" spellcheck="false" placeholder="Bijvoorbeeld cloud.jansen.nl" value="${esc(adres.replace(/^https:\/\//, ""))}"></label>
    <p class="fout" role="alert">${fout ? esc(uitleg({ fout })) : ""}</p><div class="rij"><button class="eerst">Verder</button></div></form></section>`);
  const f = $("form", inhoud);
  f.onsubmit = async (e) => {
    e.preventDefault(); const b = $("button", f); b.disabled = true; $(".fout", f).textContent = "";
    try { location.href = (await api("koppel", { cloud: f.elements.cloud.value })).url; } catch (err) { $(".fout", f).textContent = err.message; b.disabled = false; }
  };
}

// ───────── Mappen kiezen ─────────

/** Hoe de inhoud hier komt. Alleen op Windows is er een keuze. */
const keuzeHoe = (hoe) => `<div class="keus" role="radiogroup" aria-label="Hoe komen ze op deze computer?">
  <label><input type="radio" name="hoe" value="openen" ${hoe === "openen" ? "checked" : ""}><span><b>Pas ophalen als je iets opent</b><small>Je ziet alles meteen, en het neemt bijna geen ruimte in. Voor het openen is internet nodig.</small></span></label>
  <label><input type="radio" name="hoe" value="hier" ${hoe === "hier" ? "checked" : ""}><span><b>Alles meteen hier</b><small>Je kunt er altijd bij, ook zonder internet. Het kost evenveel ruimte als in je cloud.</small></span></label></div>`;
const hoeNu = (p) => (p.licht && !p.vast?.includes(p.map) ? "openen" : "hier");

/** De mappen in de cloud met een vinkje. `zonder` zijn de nummers die niet op deze computer hoeven, `vast` die altijd hier horen te staan. */
async function boom(plek, id, zonder, vast) {
  const { mappen } = await api(`mappen?in=${id}`);
  plek.innerHTML = mappen.length ? `<ul>${mappen.map((m) => `<li data-id="${m.id}"><div><label class="vink"><input type="checkbox" ${zonder.has(m.id) ? "" : "checked"}> ${esc(m.naam)}</label>${vast ? `<button type="button" data-vast aria-pressed="${vast.has(m.id)}">Altijd hier</button>` : ""}${m.dieper ? `<button type="button" data-dieper aria-expanded="false">Meer</button>` : ""}</div></li>`).join("")}</ul>` : `<p class="muted">Er staan nog geen mappen in je cloud.</p>`;
  for (const li of plek.querySelectorAll(":scope > ul > li")) {
    const nr = Number(li.dataset.id), vink = $("input", li), meer = $("[data-dieper]", li), hier = $("[data-vast]", li);
    const stand = () => { if (hier) hier.hidden = !vink.checked; if (meer) meer.hidden = !vink.checked; const o = $(".onderliggend", li); if (o) o.hidden = !vink.checked || meer.getAttribute("aria-expanded") !== "true"; };
    vink.onchange = () => { if (vink.checked) zonder.delete(nr); else zonder.add(nr); stand(); };
    if (hier) hier.onclick = () => { // geldt ook voor alles eronder
      if (vast.has(nr)) vast.delete(nr); else vast.add(nr);
      hier.setAttribute("aria-pressed", String(vast.has(nr))); $(".onderliggend", li)?.remove(); meer?.setAttribute("aria-expanded", "false");
    };
    if (meer) meer.onclick = async () => {
      const uit = meer.getAttribute("aria-expanded") === "true"; meer.setAttribute("aria-expanded", String(!uit));
      if (!$(".onderliggend", li)) { const o = document.createElement("div"); o.className = "onderliggend"; li.append(o); await boom(o, nr, zonder, vast?.has(nr) ? undefined : vast); }
      stand();
    };
    stand();
  }
}

function eersteKeer(s) {
  const zonder = new Set(); let pad = s.thuis + s.teken + "Eigen Cloud";
  zet(`<section class="vel"><h2>Welke mappen wil je op deze computer?</h2><p>Je kunt dit later altijd veranderen.</p><div class="boom" id="boom"><p class="muted">Even kijken wat er staat</p></div>
    <h2>Waar komen ze te staan?</h2><p class="pad" id="pad">${esc(pad)}</p>${s.kanLicht ? `<h2>Hoe komen ze op deze computer?</h2>${keuzeHoe("openen")}` : ""}<p class="fout" role="alert"></p>
    <div class="rij"><button type="button" class="eerst" id="begin">Beginnen</button><button type="button" id="anders">Andere plek</button></div></section>`);
  boom($("#boom"), 0, zonder).catch((err) => { $("#boom").innerHTML = `<p class="fout">${esc(err.message)}</p>`; });
  $("#anders").onclick = () => kiesHier("Waar moet de map Eigen Cloud komen?", (p) => { pad = p.replace(/[\\/]$/, "") + s.teken + "Eigen Cloud"; $("#pad").textContent = pad; });
  $("#begin").onclick = async (e) => { e.target.disabled = true; try { await api("erbij", { map: 0, pad, zonder: [...zonder], licht: $("[name=hoe]:checked", inhoud)?.value === "openen" }); nu(); } catch (err) { $(".fout", inhoud).textContent = err.message; e.target.disabled = false; } };
}

/** Een map op deze computer aanwijzen. */
async function kiesHier(titel, klaar, begin = "") {
  let hier = await api(`hier?pad=${encodeURIComponent(begin)}`);
  const teken = () => {
    open(`<h2>${titel}</h2><p class="pad">${esc(hier.pad)}</p><div class="boom kiezer"><ul>${hier.boven ? `<li><button type="button" data-doe="boven">${icoon("terug")} Een map hoger</button></li>` : ""}${hier.mappen.map((m) => `<li><button type="button" data-doe="in" data-naam="${esc(m)}">${icoon("map")} ${esc(m)}</button></li>`).join("")}</ul></div>${knoppen("kies", "Deze map")}`, {
      boven: async () => { hier = await api(`hier?pad=${encodeURIComponent(hier.boven)}`); teken(); },
      in: async (b) => { hier = await api(`hier?pad=${encodeURIComponent(hier.pad.replace(/[\\/]$/, "") + laatste.teken + b.dataset.naam)}`); teken(); },
      kies: () => { dlg.close(); klaar(hier.pad); },
    });
  };
  teken();
}

const naamVan = (pad) => pad.split(/[\\/]/).filter(Boolean).at(-1) ?? pad;
async function erbij() {
  const { gedeeld } = await api("mappen?in=0"), al = new Set(laatste.paren.map((p) => p.map)), delen = gedeeld.filter((g) => !al.has(g.id));
  open(`<h2>Nog een map erbij</h2><p>Kies een map die al op deze computer staat, zoals Documenten. Hij komt dan ook in je cloud, en blijft staan waar hij staat.</p>
    <div class="rij"><button type="button" class="eerst" data-doe="hier">Map van deze computer</button></div>
    ${delen.length ? `<h3>Met je gedeeld</h3><p class="muted">Een gedeelde map komt in je eigen map met de naam Gedeeld in Eigen Cloud.</p><ul class="mappen">${delen.map((g) => `<li><div class="naam"><b>${esc(g.naam)}</b><small>${g.schrijven ? `Van ${esc(g.van)}` : `Van ${esc(g.van)}, alleen kijken`}</small></div><button type="button" class="klein" data-doe="deel" data-id="${g.id}" data-naam="${esc(g.naam)}">Erbij</button></li>`).join("")}</ul>` : ""}
    <p class="fout" role="alert"></p><div class="onder"><button type="button" data-doe="dicht">Sluiten</button></div>`, {
    hier: () => kiesHier("Welke map van deze computer?", (pad) => zekerErbij(pad)),
    deel: async (b) => { const t = laatste.teken; await api("erbij", { map: Number(b.dataset.id), pad: `${laatste.thuis}${t}Gedeeld in Eigen Cloud${t}${b.dataset.naam.replace(/[\\/:*?"<>|]/g, "_")}`, licht: laatste.paren.some((p) => p.licht) }); dlg.close(); nu(); },
  });
}
function zekerErbij(pad) {
  open(`<h2>${esc(naamVan(pad))} ook in je cloud</h2><p class="pad">${esc(pad)}</p><p>In je cloud komt een map met deze naam. Wat er al in staat gaat erheen, en daarna blijven ze gelijk.</p><label>Naam in je cloud<input name="naam" value="${esc(naamVan(pad))}" maxlength="200"></label>${knoppen("maak", "Gelijk houden")}`, {
    maak: async () => { await api("erbij", { nieuw: $("input", dlg).value.trim() || naamVan(pad), pad }); dlg.close(); nu(); },
  });
}
async function kiesMappen(p) {
  const zonder = new Set(p.zonder ?? []), vast = hoeNu(p) === "openen" ? new Set(p.vast ?? []) : undefined, was = [...vast ?? []];
  open(`<h2>Welke mappen wil je hier?</h2><p>Haal je een vinkje weg, dan verdwijnt die map van deze computer. In je cloud blijft hij staan.</p>${vast ? "<p>Een map met Altijd hier kun je ook zonder internet openen. De andere komen binnen als je iets opent.</p>" : ""}<div class="boom" id="keuze"></div>${knoppen("bewaar", "Bewaren")}`, {
    bewaar: async () => {
      await api("zonder", { paar: p.id, zonder: [...zonder] });
      for (const map of was) if (!vast.has(map)) await api("ruimte", { paar: p.id, map, hoe: "openen" });
      for (const map of vast ?? []) if (!was.includes(map)) await api("ruimte", { paar: p.id, map, hoe: "hier" });
      dlg.close(); nu();
    },
  });
  await boom($("#keuze"), p.map, zonder, vast);
}
/** Hoeveel een map hier inneemt, en wat daaraan te doen is. */
function ruimte(p) {
  const hoe = hoeNu(p), na = [[0, "Nooit"], [7, "Na een week niet gebruikt"], [30, "Na een maand niet gebruikt"], [90, "Na drie maanden niet gebruikt"], [365, "Na een jaar niet gebruikt"]];
  open(`<h2>Ruimte op deze computer</h2><p class="pad">${esc(p.pad)}</p>${keuzeHoe(hoe)}
    <div id="vrij" ${hoe === "openen" ? "" : "hidden"}>${p.licht ? `<p>${p.leeg ? `Van de ${bestanden(p.bestanden)} staan er ${getal(p.leeg)} alleen in je cloud. Dat scheelt hier ${grootte(p.leegBytes)}.` : "Al je bestanden zijn hier al opgehaald."}</p>
      ${hoe === "openen" ? '<div class="rij"><button type="button" data-doe="vrij">Nu ruimte vrijmaken</button></div>' : ""}` : "<p>Wat hier al staat, maakt daarna ook ruimte. Het blijft in je cloud en komt terug als je het opent.</p>"}
      <label>Vanzelf ruimte vrijmaken<select name="na">${na.map(([d, t]) => `<option value="${d}" ${d === (p.leegNa ?? 0) ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <p class="muted">Mappen met Altijd hier blijven staan. Die kies je bij Kiezen.</p></div>${knoppen("bewaar", "Bewaren")}`, {
    vrij: async (b) => { await api("ruimte", { paar: p.id, hoe: "vrij" }); b.textContent = "Het programma maakt ruimte vrij"; await new Promise((r) => setTimeout(r, 1500)); dlg.close(); nu(); },
    bewaar: async () => {
      const wil = $("[name=hoe]:checked", dlg).value, dagen = Number($("[name=na]", dlg).value);
      if (wil !== hoe) await api("ruimte", { paar: p.id, hoe: wil });
      if (wil === "openen" && dagen !== (p.leegNa ?? 0)) await api("ruimte", { paar: p.id, leegNa: dagen });
      dlg.close(); nu();
    },
  });
  $(".keus", dlg).onchange = (e) => { $("#vrij").hidden = e.target.value !== "openen"; };
}
const verdwijnt = (n) => (n ? `<p>${bestanden(n)} staan alleen in je cloud. Die verdwijnen hier en blijven in je cloud staan. Wil je ze hier houden? Kies dan eerst Ruimte, Alles meteen hier.</p>` : "");
function eraf(p) {
  open(`<h2>Stoppen met deze map?</h2><p class="pad">${esc(p.pad)}</p><p>De map wordt dan een gewone map. Wat erin staat blijft staan, hier en in je cloud. Het blijft alleen niet meer gelijk.</p>${verdwijnt(p.leeg)}${knoppen("eraf", "Stoppen met deze map")}`, { eraf: async () => { await api("eraf", { paar: p.id }); dlg.close(); nu(); } });
}

// ───────── Instellingen ─────────

function instellen() {
  const licht = laatste.paren.some((p) => p.licht), i = laatste.instellingen, keuze = (lijst, nu) => lijst.map(([w, t]) => `<option value="${w}" ${String(w) === String(nu) ? "selected" : ""}>${t}</option>`).join("");
  open(`<h2>Instellingen</h2>
    <label>Eerst vragen als er veel tegelijk weggaat of verandert<select name="vraag">${keuze([[10, "Vanaf 10 bestanden"], [50, "Vanaf 50 bestanden"], [200, "Vanaf 200 bestanden"], [1000, "Vanaf 1000 bestanden"], [0, "Nooit vragen"]], i.vraag)}</select></label>
    <label>Hoelang blijft hier staan wat het programma weghaalde<select name="bewaar">${keuze([[7, "Een week"], [30, "Een maand"], [90, "Drie maanden"], [365, "Een jaar"]], i.bewaar)}</select></label>
    <label>Taal<select name="taal">${keuze([["", "Zoals deze computer"], ["nl", "Nederlands"], ["en", "English"]], i.taal)}</select></label>
    <label class="vink"><input type="checkbox" name="mee" ${i.mee ? "checked" : ""}> Begin vanzelf als ik mijn computer aanzet</label>${licht ? '<p class="muted">Bestanden die nog in je cloud staan, gaan alleen open als dit programma draait.</p>' : ""}
    <label class="vink"><input type="checkbox" name="bijwerk" ${i.bijwerken ? "checked" : ""}> Werk het programma vanzelf bij</label>
    <p class="muted">Versie ${esc(laatste.versie)}. <a href="/licenties.txt" target="_blank">Licenties</a></p><p class="fout" role="alert"></p>
    <div class="rij">${laatste.bijwerkbaar ? '<button type="button" data-doe="kijk">Nu bijwerken</button>' : ""}<button type="button" data-doe="los">Computer loskoppelen</button><button type="button" data-doe="stop">Programma stoppen</button></div><div class="onder"><button type="button" class="eerst" data-doe="dicht">Klaar</button></div>`, {
    kijk: async (b) => { const r = await api("bijwerken", {}); b.textContent = r.versie ? "De nieuwe versie begint zo" : "Je hebt de nieuwste versie"; },
    los: () => open(`<h2>Deze computer loskoppelen?</h2><p>Je bestanden blijven staan, hier en in je cloud. Ze blijven alleen niet meer gelijk, en deze computer kan niet meer bij je cloud.</p>${verdwijnt(laatste.paren.reduce((n, p) => n + (p.leeg ?? 0), 0))}${knoppen("ja", "Loskoppelen")}`, { ja: async () => { await api("los", {}); dlg.close(); nu(); } }),
    stop: async () => { await api("stop", {}); dlg.close(); clearTimeout(klok); zet(`<section class="vel"><h2>Het programma is gestopt</h2><p>Open Eigen Cloud weer als je verder wilt. Je mappen worden dan vanzelf gelijk.</p>${licht ? "<p>Tot dan gaan bestanden die nog in je cloud staan niet open.</p>" : ""}</section>`); $("#instellen").hidden = true; },
  });
  dlg.onchange = async (e) => {
    const el = e.target; if (!el.name) return;
    const w = el.type === "checkbox" ? el.checked : el.name === "taal" ? el.value : Number(el.value);
    try { await api("instellen", { [el.name]: w }); if (el.name === "taal") location.reload(); } catch (err) { $(".fout", dlg).textContent = err.message; }
  };
}
dlg.addEventListener("close", () => { dlg.onchange = null; });
$("#instellen").onclick = instellen;

// ───────── Hoe staat het ervoor ─────────

const PROBLEEM = {
  mapweg: ["De map is er niet meer", "Is de schijf losgeraakt of de map verplaatst? Zet hem terug, dan gaat het vanzelf verder. Er is niets weggegooid."],
  anderemap: ["Hier staat een andere map", "Op deze plek staat niet de map die we kennen. We blijven eraf."],
  cloudweg: ["De map is weg in je cloud", "Hij is weggegooid of wordt niet meer met je gedeeld. Hier blijft alles staan."],
  geentoegang: ["Het programma mag er niet bij", "Geef Eigen Cloud toegang tot deze map in de instellingen van je computer."],
  schijfvol: ["Je schijf is vol", "Maak ruimte, of kies minder mappen voor deze computer."],
  leegkanniet: ["Ophalen bij openen lukt hier niet", "Deze schijf of deze Windows kan dat niet. Kies Stoppen, en voeg de map weer toe op de schijf van Windows zelf."],
  anderbaas: ["Een ander programma houdt deze map bij", "Dat kan bijvoorbeeld OneDrive zijn. Haal de map daar weg, of kies hier Stoppen en neem een andere plek."],
  tegen: ["Je cloud houdt deze computer tegen", "Er worden ineens veel bestanden onleesbaar. Was jij dat niet, haal deze computer dan van het internet. Open je cloud op een ander toestel, ga naar Instellingen, Beveiliging, en kies wat er moet gebeuren."],
};
const MISSER = {
  open: "is open in een ander programma", geentoegang: "mag het programma niet lezen of schrijven", nietlezen: "is niet te lezen", schijfvol: "past niet meer op deze schijf",
  cloudvol: "past niet meer in je cloud", tegroot: "is te groot voor je cloud", naam: "heeft een naam die hier niet kan", schijf: "lukt niet op deze schijf",
  leeg: "was hier nog niet opgehaald en is in je cloud weggegooid. Zet het daar terug uit de prullenbak",
};
const GEBEURD = { "gehaald": "Uit je cloud", "gestuurd": "Naar je cloud", "weg-hier": "Hier weggehaald", "weg-cloud": "Naar de prullenbak in je cloud", "verplaatst": "Verplaatst", "versies": "Twee versies bewaard" };
const tijd = (ms) => { const d = new Date(ms), v = new Date(); return d.toDateString() === v.toDateString() ? d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" }); };

function hoeGaatHet(s) {
  const som = (k) => s.paren.reduce((n, p) => n + (p[k] ?? 0), 0), wachten = som("wachten"), alle = som("bestanden");
  if (s.gepauzeerd) return ["pauze", "wacht", "Pauze", s.pauze > 0 ? `Gaat om ${tijd(s.pauze * 1000)} vanzelf verder` : "Tot je verder gaat"];
  if (s.staat === "offline") return ["offline", "wacht", "Geen verbinding met je cloud", som("leeg") ? "Wat op deze computer staat kun je gebruiken. De rest gaat weer open zodra er verbinding is." : "Werk gewoon door. Het wordt gelijk zodra er weer verbinding is."];
  if (s.paren.some((p) => p.fout || p.probleem)) return ["let-op", "waarschuwing", "Er is iets mis met een map", "Kijk hieronder wat je kunt doen."];
  if (s.paren.some((p) => p.vragen?.length)) return ["let-op", "waarschuwing", "Er is een vraag voor je", "De rest gaat gewoon door."];
  if (wachten) return ["ververs", "wacht", "Bezig met gelijk maken", `Nog ${bestanden(wachten)}, ${grootte(som("bytes"))}`];
  if (s.paren.some((p) => p.missers?.length)) return ["let-op", "waarschuwing", "Bijna alles is gelijk", "Een paar bestanden lukken nog niet."];
  if (!s.paren.every((p) => p.gelijk)) return ["ververs", "wacht", "Even kijken", "Het programma vergelijkt je mappen."];
  return ["vink", "", "Alles is gelijk", som("leeg") ? `${bestanden(alle)}, waarvan ${getal(som("leeg"))} alleen in je cloud` : bestanden(alle)];
}

/** Per richting (computer/gelijk/paar.go): wat er gebeurde, wat er anders gebeurt, en de twee antwoorden. */
const VRAAG = [
  [(n) => `Hier zijn ${n} weggegooid`, "Moeten ze ook uit je cloud? Ze gaan dan naar de prullenbak.", "Zet ze terug", "Ook uit mijn cloud"],
  [(n) => `In je cloud zijn ${n} weggegooid`, "Moeten ze ook van deze computer? Ze blijven dan nog een tijd bij Weggehaald staan.", "Zet ze terug", "Ook van deze computer"],
  [(n) => `Hier zijn ${n} ineens veranderd`, "Kun je ze nog gewoon openen? Zo niet, haal deze computer dan van het internet en zet ze terug.", "Zet ze terug", "Ze kloppen"],
  [(n) => `In je cloud zijn ${n} ineens veranderd`, "Hier staat nog hoe ze waren. Kijk in je cloud of ze daar kloppen.", "Houd die van hier", "Neem die uit mijn cloud"],
];
const vraagKaart = (p, v) => { const [titel, uitleg, nee, ja] = VRAAG[v.richting]; return `<section class="vel let-op"><h2>${titel(bestanden(v.aantal))}</h2>
  <p>${uitleg}</p>
  <ul class="net">${v.voorbeelden.map((x) => `<li><span>${esc(x)}</span></li>`).join("")}</ul>
  <div class="onder"><button type="button" data-doe="terug" data-paar="${esc(p.id)}" data-r="${v.richting}">${nee}</button><button type="button" class="eerst" data-doe="ookweg" data-paar="${esc(p.id)}" data-r="${v.richting}">${ja}</button></div></section>`; };

function hoofd(s) {
  const [plaat, soort, titel, onder] = hoeGaatHet(s), paren = s.paren;
  const missers = paren.flatMap((p) => (p.missers ?? []).map((m) => ({ ...m, paar: p.id }))), nu = paren.flatMap((p) => p.nu ?? []).slice(0, 3);
  const net = paren.flatMap((p) => (p.net ?? []).map((g) => ({ ...g, paar: p.id }))).sort((a, b) => b.tijd - a.tijd).slice(0, 8);
  zet(`<section class="vel"><div class="stand"><span class="teken ${soort}">${icoon(plaat)}</span><div><h2>${titel}</h2><span class="muted">${onder}</span></div>
      <button type="button" data-doe="${s.gepauzeerd ? "verder" : "pauze"}">${s.gepauzeerd ? "Verder gaan" : "Pauze"}</button></div>
      ${nu.length ? `<ul class="nu">${nu.map((x) => `<li><b>${esc(naamVan(x.pad))}</b><small>${x.heen ? "Naar je cloud" : "Uit je cloud"}, ${grootte(x.gedaan)} van ${grootte(x.grootte)}</small><div class="balk"><i data-deel="${x.grootte ? Math.round(100 * x.gedaan / x.grootte) : 100}"></i></div></li>`).join("")}</ul>` : ""}</section>
    ${paren.flatMap((p) => (p.vragen ?? []).map((v) => vraagKaart(p, v))).join("")}
    ${paren.filter((p) => p.fout || p.probleem).map((p) => { const [t, u] = PROBLEEM[p.probleem || p.fout.split("\n")[0]] ?? ["Deze map lukt niet", p.fout]; return `<section class="vel let-op"><h2>${t}</h2><p class="pad">${esc(p.pad)}</p><p>${esc(u)}</p></section>`; }).join("")}
    ${missers.length ? `<section class="vel"><h2>Lukt nog niet</h2><p class="muted">Het programma probeert het vanzelf opnieuw.</p><ul class="net">${missers.slice(0, 6).map((m) => `<li><span>${esc(m.pad)}<small> ${esc(MISSER[m.code] ?? m.bericht)}</small></span><button type="button" class="klein" data-doe="toon" data-paar="${esc(m.paar)}" data-pad="${esc(m.pad)}">Tonen</button></li>`).join("")}</ul>${missers.length > 6 ? `<p class="muted">En nog ${getal(missers.length - 6)}</p>` : ""}</section>` : ""}
    <section class="vel"><ul class="mappen">${paren.map((p) => `<li>${icoon("map")}<div class="naam"><b>${esc(p.pad)}</b><small>${p.map === 0 ? (p.zonder?.length ? "Een deel van je cloud" : "Alles uit je cloud") : `Map ${esc(p.naam || naamVan(p.pad))} in je cloud`}${p.lezen && p.loopt ? ", alleen kijken" : ""}${p.alleenHier ? `, ${bestanden(p.alleenHier)} alleen hier` : ""}${p.leeg ? `, ${bestanden(p.leeg)} (${grootte(p.leegBytes)}) alleen in je cloud` : ""}</small></div>
      <button type="button" class="klein" data-doe="open" data-paar="${esc(p.id)}">Openen</button><button type="button" class="klein" data-doe="kiezen" data-paar="${esc(p.id)}">Kiezen</button>${s.kanLicht && p.loopt ? `<button type="button" class="klein" data-doe="ruimte" data-paar="${esc(p.id)}">Ruimte</button>` : ""}<button type="button" class="klein" data-doe="eraf" data-paar="${esc(p.id)}">Stoppen</button></li>`).join("")}</ul>
      <div class="rij"><button type="button" data-doe="erbij">Nog een map erbij</button></div></section>
    ${net.length ? `<section class="vel"><h2>Net gebeurd</h2><ul class="net">${net.map((g) => `<li><span>${esc(naamVan(g.pad))}<small> ${GEBEURD[g.wat] ?? ""}</small></span><time>${tijd(g.tijd)}</time></li>`).join("")}</ul><div class="rij"><button type="button" class="klein" data-doe="weg" data-paar="${esc(paren[0].id)}">Weggehaald bekijken</button></div></section>` : ""}
    <p class="muted">Gekoppeld met ${esc(s.cloud.replace(/^https?:\/\//, ""))} als ${esc(s.wie)}. Deze computer heet daar ${esc(s.computer)}.</p>`);
  for (const i of inhoud.querySelectorAll("[data-deel]")) i.style.width = `${i.dataset.deel}%`;
}
inhoud.onclick = async (e) => {
  const b = e.target.closest("[data-doe]"); if (!b) return; const { doe, paar } = b.dataset, p = laatste.paren.find((x) => x.id === paar);
  b.disabled = true;
  try {
    if (doe === "pauze") open(`<h2>Pauze</h2><p>Je mappen blijven zo lang zoals ze zijn.</p><div class="rij"><button type="button" class="eerst" data-doe="p" data-m="60">Een uur</button><button type="button" data-doe="p" data-m="1440">Een dag</button><button type="button" data-doe="p" data-m="-1">Tot ik verder ga</button></div>`, { p: async (k) => { await api("pauze", { minuten: Number(k.dataset.m) }); dlg.close(); nu(); } });
    else if (doe === "verder") await api("pauze", { minuten: 0 });
    else if (doe === "terug" || doe === "ookweg") await api("beslis", { paar, richting: Number(b.dataset.r), weg: doe === "ookweg" });
    else if (doe === "open" || doe === "weg") await api("open", { paar, wat: doe });
    else if (doe === "toon") await api("open", { paar, pad: b.dataset.pad });
    else if (doe === "erbij") await erbij();
    else if (doe === "kiezen") await kiesMappen(p);
    else if (doe === "ruimte") ruimte(p);
    else if (doe === "eraf") eraf(p);
  } catch (err) { open(`<h2>Dat lukte niet</h2><p>${esc(err.message)}</p><div class="onder"><button type="button" data-doe="dicht">Sluiten</button></div>`); }
  b.disabled = false; if (["verder", "terug", "ookweg"].includes(doe)) nu();
};

let getekend = "", laatste, klok, scherm = "";
/** Alleen opnieuw tekenen als er iets anders staat: anders raakt een knop onder je vinger weg. */
function zet(html) { if (html === getekend) return; const waar = document.activeElement?.dataset; getekend = html; inhoud.innerHTML = html; if (waar?.doe) inhoud.querySelector(`[data-doe="${waar.doe}"]${waar.paar ? `[data-paar="${waar.paar}"]` : ""}`)?.focus(); }

async function nu() {
  clearTimeout(klok);
  try {
    const s = laatste = await api("stand"), wat = s.staat === "los" || s.staat === "opnieuw" ? s.staat : s.paren.length ? "hoofd" : "eerst";
    $("#instellen").hidden = s.staat === "los";
    if (wat === "hoofd") hoofd(s); else if (scherm !== wat) { if (wat === "eerst") eersteKeer(s); else koppelScherm(s); }
    if (wat !== "los" && wat !== "opnieuw" && location.search + location.pathname !== "/") history.replaceState(null, "", "/");
    scherm = wat;
  } catch (err) {
    if (err.buiten) {
      const v = await api("vrij").catch(() => null);
      if (v?.los && location.pathname === "/koppel") { koppelScherm(null); return; }
      zet(`<section class="vel"><h2>Open dit venster bij de klok</h2><p>Klik op het icoon van Eigen Cloud bij de klok, of start het programma nog een keer. Dan weet het dat jij het bent.</p></section>`); return;
    }
    zet(`<section class="vel"><h2>Het programma antwoordt niet</h2><p>Is het gestopt? Open Eigen Cloud dan opnieuw.</p></section>`); scherm = "";
  }
  klok = setTimeout(nu, document.hidden ? 15000 : 2000);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) nu(); });
nu();
