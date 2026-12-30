/**
 * Een probleem doorgeven: het scherm bij Hulp, en wat er gebeurt als je ergens op "Probleem kopiëren" tikt. Het rapport zelf en de knop naast een
 * foutmelding staan in web/shared/probleem.js; wat er in de cloud misging komt van src/problemen.ts.
 * Een knop op een ander scherm: <button type="button" class="ghost" data-probleem>Probleem kopiëren</button>, meer is niet nodig.
 */
import { icoon } from "/shared/iconen.js";
import { bijKnop, gebeurd, kopieer, rapport, volgSchermen } from "/shared/probleem.js";
import { tijd } from "/shared/weergave.js";

const WACHT_MS = 3000, NET_MS = 10 * 60_000;

function maak({ api, esc, section, gezond, naarScherm, melding }, delen) {
  const root = section("probleem", "Probleem doorgeven"), app = window.EigenPhone ?? null;
  const $ = (s) => root.querySelector(s);
  /** Waar het over gaat (null: iets zonder foutmelding), wat iemand erbij typte, en wat we van de cloud en de telefoon weten. */
  let gekozen = null, notitie = "", weet = null, beurt = 0, doorKnop = false;

  const info = () => { try { return JSON.parse(app?.info?.() ?? "null"); } catch { return null; } };
  /** Wat er op de telefoon zelf niet lukt: back-up, agenda, contacten, bijwerken. */
  function vanTelefoon(i) {
    if (!i) return [];
    const uit = [["Ophalen", i.sync?.error], ["Foto's", i.backup?.failed ? `${i.backup.failed} mislukt, ${i.backup.state ?? ""}` : ""], ["Agenda", i.calendar?.error], ["Agenda naar je cloud", i.calendarIn?.error], ["Contacten", i.contacts?.error], ["Contacten naar je cloud", i.contactsIn?.error], ["Bijwerken", i.updates?.status?.error]];
    try { uit.push(["Foutlogboek", app.foutlog?.()]); } catch { /* oude app */ }
    return uit.filter(([, w]) => w);
  }
  async function haal(p) {
    let cloud = null, cloudMis = "";
    // Ligt de cloud eruit, dan is het rapport zonder zijn uitleg ook goed. Langer wachten mag niet: dan staat de browser kopiëren niet meer toe.
    try { cloud = await Promise.race([api(`/api/probleem${p?.kenmerk ? `?kenmerk=${encodeURIComponent(p.kenmerk)}` : ""}`), new Promise((_ok, mis) => setTimeout(() => mis(new Error("Geen antwoord binnen drie seconden")), WACHT_MS))]); } catch (e) { cloudMis = `${e.status ?? ""} ${e.message}`.trim(); }
    const i = info(), g = gezond(), browser = navigator.userAgent.replace(/^Mozilla\/5\.0 /, "");
    return { cloud, cloudMis, telefoon: vanTelefoon(i),
      controles: (g?.checks ?? []).filter((c) => c.status === "fail" || c.status === "warn"),
      versies: [["Cloud", cloud?.versie && `versie ${cloud.versie}${cloud.gestart ? `, aan sinds ${new Date(cloud.gestart).toISOString().slice(0, 16)}Z` : ""}`], ["App", i && `versie ${i.version}, ${i.device}, Android ${i.android}`], ["Browser", browser], ["Scherm is", `${innerWidth} bij ${innerHeight}${navigator.onLine === false ? ", zonder internet" : ""}`], ["Wie", cloud && (cloud.eigenaar ? "de eigenaar" : "een andere gebruiker")]] };
  }
  const tekst = () => rapport({ ...weet, p: gekozen, notitie });

  /** Meteen op het klembord. `b`: de knop waar je op tikte, die zegt dan zelf of het lukte. */
  async function kopieerNu(p, b) {
    const naam = b?.textContent;
    if (b) { b.disabled = true; b.textContent = "Even wachten…"; }
    gekozen = p; notitie = ""; beurt++; weet = await haal(p);
    const goed = await kopieer(tekst(), app), bekijk = () => { doorKnop = true; naarScherm("instellingen/probleem"); };
    if (b) { b.disabled = false; b.textContent = goed ? "Gekopieerd" : naam; }
    // Lukt kopiëren hier niet, dan staat de tekst klaar op het scherm; daar kan het met de hand.
    if (!goed) return bekijk();
    melding("Gekopieerd. Plak het in je gesprek met Claude, of stuur het aan wie je helpt.", bekijk, 8000, "Bekijken");
  }

  const toon = () => { const pre = $("pre"); if (pre && weet) pre.textContent = tekst(); for (const b of root.querySelectorAll("[data-doe]")) b.disabled = !weet; };
  async function bij() {
    const nu = ++beurt; weet = null; toon();
    const w = await haal(gekozen);
    if (nu === beurt) { weet = w; toon(); }
  }
  function teken() {
    const deel = typeof app?.deel === "function" || !!navigator.share, lijst = [...new Set([gekozen, ...gebeurd].filter(Boolean))].slice(0, 6);
    root.innerHTML = `<h2>Probleem doorgeven</h2>
      <p class="muted">Kopieer dit en plak het in je gesprek met Claude, of stuur het aan wie je helpt. Dan is meteen duidelijk wat er is.</p>
      <form class="form">
        ${lijst.length ? `<label>Waar gaat het over?<select name="over">${lijst.map((p, i) => `<option value="${i}" ${p === gekozen ? "selected" : ""}>${esc(tijd(p.at))} ${esc(p.tekst.slice(0, 90))}</option>`).join("")}<option value="" ${gekozen ? "" : "selected"}>Iets anders</option></select></label>` : ""}
        <label>Wat ging er mis?<textarea name="notitie" rows="3" maxlength="2000" placeholder="Bijvoorbeeld: ik tik op een foto en hij opent niet">${esc(notitie)}</textarea></label>
        <div class="row-actions"><button type="button" class="primary" data-doe="kopie" disabled>${icoon("kopieer")}<span>Kopiëren</span></button>${deel ? `<button type="button" class="ghost" data-doe="deel" disabled>${icoon("delen")}<span>Delen</span></button>` : ""}${delen.tickets.aan() ? `<button type="button" class="ghost" data-doe="ticket" disabled>${icoon("hulp")}<span>Ticket maken</span></button>` : ""}</div>
        <p class="form-msg" role="status"></p>
      </form>
      <details class="fold"><summary>Bekijk wat erin staat</summary><pre class="fout-tekst rapport" tabindex="0">Bezig met laden…</pre></details>
      <p class="muted"><small>Wachtwoorden, sleutels en wat er in je mail en bestanden staat gaan niet mee. Namen en adressen van je servers wel. Er wordt niets vanzelf verstuurd.</small></p>`;
    const f = $("form");
    f.onsubmit = (e) => e.preventDefault();
    f.notitie.oninput = () => { notitie = f.notitie.value; toon(); };
    if (f.over) f.over.onchange = () => { gekozen = f.over.value === "" ? null : lijst[Number(f.over.value)]; bij(); };
    root.onclick = async (e) => {
      const doe = e.target.closest("[data-doe]")?.dataset.doe; if (!doe) return;
      if (doe === "deel") return typeof app?.deel === "function" ? app.deel(tekst()) : navigator.share({ text: tekst() }).catch(() => {});
      if (doe === "ticket") return delen.tickets.nieuw({ titel: (notitie || gekozen?.tekst || "").replace(/\s+/g, " ").trim().slice(0, 200), tekst: tekst().slice(0, 20_000), soort: "storing", bron: "probleem" });
      const goed = await kopieer(tekst(), app), m = $(".form-msg");
      m.className = `form-msg ${goed ? "ok" : "err"}`; m.textContent = goed ? "Gekopieerd. Je kunt het nu plakken." : "Kopiëren lukt hier niet. Open hieronder de tekst en houd je vinger erop.";
    };
    bij();
  }

  volgSchermen();
  bijKnop.doe = kopieerNu;
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-probleem]"); if (b) kopieerNu(null, b); });

  return {
    kopieer: kopieerNu,
    show(naam) {
      if (naam !== "probleem") return;
      // Net iets misgegaan? Dan gaat het daar vast over.
      if (!doorKnop) { notitie = ""; gekozen = gebeurd.find((p) => Date.now() - p.at < NET_MS) ?? null; }
      doorKnop = false; teken();
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (p, naam) => p.show(naam) };
