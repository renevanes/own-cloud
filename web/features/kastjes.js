import { onderdeelLink } from "/shared/onderdeellink.js";
import { haal, lees, zet } from "/shared/lade.js";
import { bytes } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/**
 * Kastjes thuis (src/kastjes, kastje/LEESMIJ.md): een kleine computer in huis die iets doet voor deze cloud. De app op je telefoon vindt hem en meldt hem aan
 * (Kastje.java), wat hij doet kies je hier, ook als je niet thuis bent. Een taak erbij: een regel in TAAK, en in src/kastjes/rollen.ts.
 */
const app = window.EigenPhone ?? null, kan = typeof app?.thuisKastjes === "function";
const TAAK = { kopie: { naam: "Een kopie van je cloud bewaren", sub: "Versleuteld, op een schijf in het kastje" } };
const MINUUT = 60_000, STIL = 15 * MINUUT, NEE = "kastje-nee";
const moment = (t) => new Date(t).toLocaleString("nl-NL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
/** Wat het kastje zei toen de app het wilde aanmelden (kastje/host/koppeling.py). */
const FOUT = {
  code: "De code was verlopen. Probeer het nog een keer.",
  bezet: "Dit kastje hoort al bij een andere cloud. Diegene kan niet bij jouw gegevens.",
  bezig: "Iemand is dit kastje net aan het aanmelden. Wacht een minuut en zoek opnieuw.",
  cloud: "Het kastje kan je cloud niet bereiken. Doet je internet het, en zit de netwerkkabel goed vast?",
};
const GEEN = "Het kastje geeft geen antwoord. Staat het nog aan? Zoek het dan opnieuw.";
const WEER = "Is het toch van jou? Zet het bestand voor het kastje dan opnieuw op de stick. Daarna is het weer van niemand.";

function maak({ api, esc, section, me, metTerugknop, houdBij }) {
  const root = section("kastjes", "Kastjes thuis"), fold = {}, dlg = document.createElement("dialog");
  dlg.className = "dlg"; dlg.id = "kastjeDlg"; document.body.append(dlg);
  let d = null, gevonden = [], zoekt = false, mag = true, gezocht = false, wacht = null, vraagt = null;
  const open = (html) => { dlg.innerHTML = html; if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); } };
  dlg.addEventListener("click", (e) => { if (e.target.closest("[data-dicht]")) dlg.close(); });
  dlg.addEventListener("close", () => { vraagt = null; });

  // ───────── Hoe het gaat ─────────
  function stand(k) {
    const c = k.stand.kopie, weg = k.gezien && Date.now() - k.gezien > STIL, let_ = k.check?.status === "warn";
    if (!k.rol) return ["", "Dit kastje heeft nog geen taak", weg ? `Het is er nu even niet. Je zag het voor het laatst op ${moment(k.gezien)}.` : "Kies wat het voor je cloud gaat doen."];
    if (let_) return ["warn", c?.fase === "vol" ? "Er past niets meer bij" : weg ? "Je kastje laat niets horen" : "De kopie loopt niet goed", k.check.detail];
    if (weg) return ["", "Je kastje is er even niet", `Je zag het voor het laatst op ${moment(k.gezien)}. Staat het aan, dan gaat het vanzelf verder.`];
    if (!c || ["wacht", "schijf"].includes(c.fase)) return ["", "Je kastje gaat aan de slag", "Dat duurt hooguit een paar minuten."];
    if (c.fase === "wissen") return ["", "De schijf wordt klaargemaakt", "Laat het kastje aan staan."];
    const tot = c.heel ? `Compleet tot ${moment(c.heel)}.` : "";
    if (c.fase === "halen") return ["", c.heel ? "De kopie wordt bijgewerkt" : "De kopie wordt opgehaald", `${bytes(c.bytes)} van ${bytes(c.totaalBytes)}. ${c.heel ? tot : "De eerste keer kan dat een paar dagen duren. Je kunt intussen gewoon verder."}`];
    return c.heel ? ["ok", "De kopie is bij", `${tot} ${bytes(c.bytes)} op ${k.schijf?.naam ?? "de schijf"}.`] : ["", "Je kastje kijkt wat er opgehaald moet worden", ""];
  }
  function kastje(k) {
    const [soort, kop, zin] = stand(k), c = k.stand.kopie, deel = k.rol && c?.fase === "halen" && c.totaalBytes ? c.bytes / c.totaalBytes : null, s = k.stand;
    const feit = (naam, w) => (w ? `<li><span class="grow">${naam}</span><b class="ond-waarde">${esc(w)}</b></li>` : "");
    return `<div class="kastje-een" data-nofold><h3 data-nofold data-teken="huis">${esc(k.naam)}</h3>
      <div class="meer-status ${soort}"><i></i><span class="grow">${kop}<small>${esc(zin)}</small></span></div>
      ${deel === null ? "" : `<progress max="1" value="${deel}" aria-label="Zoveel is er opgehaald"></progress>`}
      <div class="row-actions">${k.rol ? `<button type="button" class="ghost" data-nu="${k.id}" ${k.nu || !["klaar", "vol", "mis"].includes(c?.fase) ? "disabled" : ""}>Nu bijwerken</button>` : ""}<button type="button" class="${k.rol ? "ghost" : "primary"}" data-kies="${k.id}">${k.rol ? "Andere schijf" : "Taak kiezen"}</button></div></div>
      <h3 data-teken="computer">Over ${esc(k.naam)}</h3><div><ul class="feature-list ond-feiten">${feit("Laatst gezien", k.gezien ? moment(k.gezien) : "")}${feit("Controlecode", k.code)}${feit("Computer", s.apparaat)}${feit("Processor", s.processor)}${feit("Geheugen", s.geheugen ? bytes(s.geheugen) : "")}${feit("Adres thuis", s.adres)}${feit("Versie", s.versie)}${s.schijven.map((x) => feit(x.zelf ? "Hier draait het op" : "Schijf", `${x.naam}, ${bytes(x.bytes)}`)).join("")}${c?.oud?.bestanden ? feit("Bewaard, maar weg uit je cloud", `${c.oud.bestanden.toLocaleString("nl-NL")} bestanden, ${bytes(c.oud.bytes)}`) : ""}</ul>
        ${k.rol ? `<p class="muted">${s.start ? "Na een stroomstoring start het kastje vanzelf van de goede schijf. Laat de stick erin zitten." : "Laat de stick in het kastje zitten: daar start het van."}</p>` : ""}
        <div class="row-actions"><button type="button" class="ghost" data-naam="${k.id}">Andere naam</button>${k.rol ? `<a class="btn ghost" href="${esc(onderdeelLink(k.id))}">Gegevens</a>` : ""}<button type="button" class="ghost danger" data-weg="${k.id}">Weghalen</button></div></div>`;
  }

  // ───────── Zoeken op je netwerk ─────────
  const eigen = (g) => d?.kastjes.find((k) => k.vinger === g.vinger);
  const past = (g) => (g.stand?.rollen ?? []).some((r) => d.rollen.includes(r));
  function rij(g) {
    const vrij = g.stand?.vrij && !eigen(g), naam = g.stand?.apparaat || "Kastje", lid = g.stand?.fase === "lid";
    const zin = eigen(g) ? "Dit kastje hoort bij je cloud." : !g.stand?.vrij ? (lid ? `Dit kastje hoort al bij een andere cloud. ${WEER}` : "Op dit kastje staat een eigen cloud.") : past(g) ? "Dit kastje is nog van niemand." : "Dit kastje is te oud of te klein om iets voor je cloud te doen.";
    return `<li><div class="meer-row"><span class="grow">${esc(naam)}<small>Controlecode ${esc(g.code)}. ${zin}</small></span>${vrij && past(g) ? `<button type="button" class="primary" data-mijn="${esc(g.vinger)}">Van mij</button>` : ""}</div></li>`;
  }
  function erbij() {
    if (!kan) return `<p>${app ? "Werk eerst de app op deze telefoon bij. Daarna vindt hij je kastje vanzelf." : "Open de app op je Android-telefoon als je thuis bent. Die vindt het kastje op je eigen netwerk en vraagt of het van jou is. Daarna regel je alles hier, ook als je niet thuis bent."}</p>`;
    const zoek = gevonden.filter((g) => !eigen(g));
    return `<p role="status">${zoekt ? "Bezig met zoeken op je netwerk…" : !mag ? "De app mag niet in je thuisnetwerk kijken. Tik op zoeken, dan vraagt hij het." : zoek.length ? "Dit staat er op je netwerk:" : gezocht ? "Geen nieuw kastje gevonden. Zit deze telefoon op de wifi van thuis, en staat het kastje een paar minuten aan met de netwerkkabel erin?" : ""}</p>
      ${zoek.length ? `<ul class="meer-group kastje-schijven">${zoek.map(rij).join("")}</ul>` : ""}<div class="row-actions"><button type="button" class="ghost" data-zoek ${zoekt ? "disabled" : ""}>Zoeken</button></div>`;
  }
  function zoek(zelf) {
    if (!kan || zoekt || !zelf && gezocht) return; // vanzelf zoeken we één keer; het scherm en het openen van de app vragen het allebei
    zoekt = true; gezocht = true; gevonden = []; app.thuisKastjes(zelf);
    clearTimeout(wacht); wacht = setTimeout(() => { zoekt = false; teken(); }, 45_000); // een app die niets meer laat horen
  }
  if (kan) window.addEventListener("eigenphone", (e) => {
    const g = e.detail; if (g?.type !== "thuiskastje") return;
    if (g.kastje) { if (!gevonden.some((x) => x.vinger === g.kastje.vinger)) gevonden.push(g.kastje); if (!root.hidden) teken(); void nieuw(g.kastje); }
    else if (g.klaar) { clearTimeout(wacht); zoekt = false; mag = g.mag; if (!root.hidden) teken(); }
    else if (g.aangemeld) void klaar(g);
  });

  /** De app zag een kastje dat nog van niemand is. Vraag het één keer; zei je nee, dan staat het nog wel op dit scherm. */
  async function nieuw(g) {
    if (!g.stand?.vrij || !d?.kan || eigen(g) || !past(g) || lees(NEE, []).includes(g.vinger) || document.querySelector("dialog:modal")) return;
    vraag(g);
  }
  function vraag(g) {
    vraagt = g;
    open(`<h2>Is dit van jou?</h2><p>Er staat een kastje op je netwerk dat nog van niemand is.</p>
      <ul class="feature-list ond-feiten"><li><span class="grow">Computer</span><b class="ond-waarde">${esc(g.stand.apparaat || "Onbekend")}</b></li><li><span class="grow">Controlecode</span><b class="ond-waarde kastje-code">${esc(g.code)}</b></li></ul>
      <p class="muted">Zit er een scherm aan het kastje, dan staat daar dezelfde code. Bij ja hoort het kastje bij deze cloud. Je wachtwoord gaat er niet heen.</p>
      ${g.stand.eigen ? `<p class="muted">Wil je er juist een nieuwe cloud op beginnen, kies dan nee en scan de code op het scherm van het kastje.</p>` : ""}
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-nee>Nee</button><span class="grow"></span><button type="button" class="primary" data-ja>Ja, van mij</button></div>`);
    dlg.querySelector("[data-nee]").onclick = () => { void zet(NEE, [...new Set([...lees(NEE, []), g.vinger])].slice(-20)); dlg.close(); };
    dlg.querySelector("[data-ja]").onclick = async (e) => {
      const knop = e.target, fout = dlg.querySelector(".error"); knop.disabled = true; knop.textContent = "Bezig met aanmelden…"; fout.textContent = "";
      try { const { code } = await api("/api/kastjes/code", { method: "POST", body: { vinger: g.vinger } }); app.thuisKastje(g.adres, g.vinger, code); } catch (err) { mislukt(err.message); }
    };
  }
  function mislukt(tekst) { const knop = dlg.querySelector("[data-ja]"); if (!knop) return melding(tekst); dlg.querySelector(".error").textContent = tekst; knop.disabled = false; knop.textContent = "Probeer opnieuw"; }
  /** Iemand was net eerder: opnieuw proberen heeft geen zin. */
  function vergeven() { const nee = dlg.querySelector("[data-nee]"); if (!nee) return melding(FOUT.bezet); dlg.querySelector(".error").textContent = `${FOUT.bezet} ${WEER}`; dlg.querySelector("[data-ja]").remove(); nee.textContent = "Sluiten"; nee.onclick = () => dlg.close(); }
  async function klaar({ aangemeld, fout }) {
    const g = vraagt?.vinger === aangemeld ? vraagt : null;
    try { d = await api("/api/kastjes"); } catch { /* het scherm haalt het zo zelf op */ }
    const k = d?.kastjes.find((x) => x.vinger === aangemeld); // het kan gelukt zijn terwijl het antwoord onderweg zoekraakte
    if (fout && !k) { if (fout === "bezet") { const x = gevonden.find((y) => y.vinger === aangemeld); if (x) x.stand = { ...x.stand, vrij: false, fase: "lid" }; } teken(); return fout === "bezet" ? vergeven() : mislukt(FOUT[fout] ?? GEEN); }
    if (g) dlg.close();
    melding("Je kastje hoort nu bij je cloud."); location.hash = "instellingen/kastjes"; teken();
    if (k && !k.rol) void kies(k);
  }

  // ───────── Een taak kiezen ─────────
  async function kies(k, was = {}) {
    const schijven = k.stand.schijven.filter((s) => !s.zelf), taken = k.stand.kan.filter((r) => d.rollen.includes(r));
    const zin = (s) => [bytes(s.bytes), s.slecht ? "Deze schijf geeft fouten" : s.van === "deze" ? "Hier staat al een kopie van deze cloud. Die gaat verder." : s.van === "ander" ? "Hier staat een kopie van een andere cloud. Die blijft staan." : s.inhoud ? `Nu staat erop: ${s.inhoud}` : "Het kastje herkent er niets op"].join(" · ");
    open(`<h2>Wat gaat dit kastje doen?</h2><form class="form">
      <ul class="bronnen" data-geen-icoon>${taken.map((r, i) => `<li><label class="check"><input type="radio" name="rol" value="${r}" ${i ? "" : "checked"}><span class="grow"><b>${TAAK[r].naam}</b><small>${TAAK[r].sub}</small></span></label></li>`).join("")}</ul>
      <p><b>Op welke schijf?</b></p>
      ${schijven.length ? `<ul class="bronnen" data-geen-icoon>${schijven.map((s) => `<li><label class="check"><input type="radio" name="schijf" value="${esc(s.id)}" required ${(was.schijf ?? (schijven.length === 1 && !s.slecht ? s.id : "")) === s.id ? "checked" : ""}><span class="grow"><b>${esc(s.naam)}</b><small>${esc(zin(s))}</small></span></label></li>`).join("")}</ul>` : `<p class="note">Er zit geen andere schijf in dit kastje. Zet er een in, of sluit een USB-schijf aan. Hij staat dan binnen een minuut hier.</p>`}
      <p class="note" data-ruim role="status" hidden></p>
      <label>Je eigen wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password" value="${esc(was.password ?? "")}"></label>
      <label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>
      <p class="error" role="alert">${esc(was.fout ?? "")}</p><div class="row"><button type="button" class="ghost" data-dicht>Annuleren</button><span class="grow"></span><button class="primary" ${schijven.length ? "" : "disabled"}>Verder</button></div></form>`);
    const f = dlg.querySelector("form"), ruim = f.querySelector("[data-ruim]"), welke = () => schijven.find((s) => s.id === f.elements.schijf?.value);
    let nodig = null;
    const reken = () => { const s = welke(), krap = nodig && s && s.bytes < nodig.ruim; ruim.hidden = !krap; if (krap) ruim.textContent = s.bytes < nodig.bytes ? `Deze schijf is te klein. Een kopie van je cloud is nu ${bytes(nodig.bytes)}.` : `Deze schijf is krap. Een kopie van je cloud is nu ${bytes(nodig.bytes)}, en er komt nog bij.`; f.querySelector("button.primary").disabled = !s || !!nodig && s.bytes < nodig.bytes; };
    f.onchange = reken; reken();
    f.onsubmit = (e) => {
      e.preventDefault(); const s = welke(), keuze = { rol: f.elements.rol.value, schijf: s.id, bytes: s.bytes, password: f.elements.password.value, code: f.elements.code.value };
      if (s.van) void geef(k, keuze); else wis(k, s, keuze);
    };
    try { nodig = await api("/api/kastjes/ruimte"); if (f.isConnected) reken(); } catch { /* dan kijkt het kastje zelf of het past */ }
  }
  /** Wissen is een eigen vraag, met precies welke schijf het is. */
  function wis(k, s, keuze) {
    open(`<h2>Mag deze schijf leeg?</h2><div class="kastje-schijf"><b>${esc(s.naam)}</b><span>${bytes(s.bytes)}</span><small>${s.inhoud ? `Nu staat erop: ${esc(s.inhoud)}` : "Het kastje herkent er niets op. Dat betekent niet dat hij leeg is."}</small></div>
      <p>Je kastje wist deze schijf helemaal. Wat erop staat is daarna niet terug te halen. Andere schijven blijven zoals ze zijn.</p>
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-terug>Terug</button><span class="grow"></span><button type="button" class="ghost danger" data-wis>Ja, wis deze schijf</button></div>`);
    dlg.querySelector("[data-terug]").onclick = () => void kies(k, keuze);
    dlg.querySelector("[data-wis]").onclick = (e) => { e.target.disabled = true; void geef(k, { ...keuze, wissen: true }); };
  }
  async function geef(k, keuze) {
    try { await api(`/api/security/kastjes/${k.id}/rol`, { method: "POST", body: keuze }); dlg.close(); melding("Je kastje gaat aan de slag."); await laad(); }
    catch (err) { d = await api("/api/kastjes").catch(() => d); void kies(d.kastjes.find((x) => x.id === k.id) ?? k, { schijf: keuze.schijf, fout: err.message }); }
  }
  function hernoem(k) {
    open(`<h2>Andere naam</h2><form class="form"><label>Naam<input name="naam" required maxlength="60" value="${esc(k.naam)}"></label><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-dicht>Annuleren</button><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    const f = dlg.querySelector("form");
    f.onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/kastjes/${k.id}`, { method: "PATCH", body: { naam: f.elements.naam.value } }); dlg.close(); await laad(); } catch (err) { f.querySelector(".error").textContent = err.message; } };
  }

  // ───────── Het scherm ─────────
  function teken() {
    if (!d) return;
    const l = d.kastjes;
    root.innerHTML = `<h2>Kastjes thuis</h2><p>Een kleine computer bij jou thuis die iets doet voor je cloud. Je hoeft er geen poort voor open te zetten: het kastje belt zelf je cloud.</p>
      ${d.kan ? "" : `<p class="note" data-nofold>Deze cloud heeft nog geen back-up buiten de server. Regel dat eerst; daarna kan een kastje er een kopie van bewaren.</p>`}
      ${l.map(kastje).join("")}
      <h3 ${l.length ? "" : "data-nofold"}>Een kastje erbij</h3><div ${l.length ? "" : "data-nofold"}>${erbij()}</div>
      <h3>Zo maak je een kastje</h3><ol><li>Zet het bestand voor het kastje op een USB-stick of een geheugenkaartje. Hoe dat gaat staat op <a href="https://renevanes.github.io/own-cloud/kastje.html" target="_blank" rel="noopener">de pagina over het kastje</a>.</li><li>Sluit het aan op je router met een netwerkkabel, en zet het aan.</li><li>Open de app als je thuis bent. Die vraagt of het kastje van jou is.</li></ol>
      <h3>Is dat veilig?</h3><ul><li>Het kastje krijgt alleen de versleutelde kopie. Zonder je herstelsleutel kan niemand die lezen.</li><li>Haal je het kastje hier weg, dan kan het meteen niet meer bij je cloud. De kopie op de schijf blijft staan.</li><li>Verdwijnt er iets uit je cloud, dan houdt het kastje dat nog minstens dertig dagen. Ook als iemand anders de baas is in je cloud. Langer kiezen kan bij <a href="#instellingen/afspraken">Regels</a>.</li></ul>`;
    foldSections(root, fold);
    const van = (b, naam) => d.kastjes.find((k) => k.id === b.dataset[naam]), bij = (naam, doe) => { for (const b of root.querySelectorAll(`[data-${naam}]`)) b.onclick = () => doe(van(b, naam), b); };
    bij("kies", (k) => void kies(k)); bij("naam", hernoem); bij("mijn", (_, b) => vraag(gevonden.find((g) => g.vinger === b.dataset.mijn))); bij("zoek", () => { zoek(true); teken(); });
    bij("nu", async (k, b) => { b.disabled = true; try { await api(`/api/kastjes/${k.id}/nu`, { method: "POST" }); melding("Je kastje begint binnen een minuut."); await laad(); } catch (err) { melding(err.message); b.disabled = false; } });
    bij("weg", async (k) => {
      if (!confirm(`${k.naam} weghalen?\n\nHet kan dan meteen niet meer bij je cloud. De versleutelde kopie blijft op de schijf staan.`)) return;
      try { await api(`/api/kastjes/${k.id}`, { method: "DELETE" }); melding("Weggehaald."); await laad(); } catch (err) { melding(err.message); }
    });
  }
  const kijkMee = houdBij("kastjes", async (knop) => {
    const was = JSON.stringify(d); d = await api("/api/kastjes");
    if (knop || JSON.stringify(d) !== was) teken();
    return d.kastjes.some((k) => k.nu || !k.rol || k.stand.kopie && !["klaar", "vol", "mis"].includes(k.stand.kopie.fase) || k.rol && !k.stand.kopie);
  });
  async function laad() { d = await api("/api/kastjes"); teken(); kijkMee(); }
  async function show() {
    if (!d) root.innerHTML = `<h2>Kastjes thuis</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); if (d.kan && !gezocht) { await haal(NEE, []); zoek(false); teken(); } } catch (err) { root.innerHTML = `<h2>Kastjes thuis</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  return {
    show,
    /** Na het openen van de app: staat er thuis een kastje dat nog van niemand is? Vraagt Android nergens om. */
    async kijk() {
      if (!kan || !me()?.owner || me()?.kastje) return;
      try { [d] = await Promise.all([api("/api/kastjes"), haal(NEE, [])]); if (d.kan) zoek(false); } catch { /* de volgende keer weer */ }
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (deel, naam) => { if (naam === "kastjes") return deel.show(); } };
