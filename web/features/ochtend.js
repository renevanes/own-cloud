import { icoon } from "/shared/iconen.js";
import { haal as uitLade, lees, zet } from "/shared/lade.js";
import { melding } from "./melding.js";

const BEWAAR = "ochtendoverzicht";
/** Zoveel mails tegelijk in het venster; de rest komt met een tik. */
const PER_KEER = 4;

/**
 * Het ochtendoverzicht op Vandaag: een paar zinnen over je dag, en welke mail op je antwoord wacht. Alles komt van je cloud, met vaste regels
 * (src/assistent/ochtend.ts en wachtend.ts). Of je het voor vandaag wegtikte, onthoudt alleen dit toestel.
 */
function createOchtend({ api, esc, post, metTerugknop, me }, delen) {
  const dlg = document.createElement("dialog"); dlg.id = "wachtDlg"; dlg.className = "dlg"; document.body.append(dlg);
  const gedrag = () => delen.assistentgedrag, naam = () => `${BEWAAR}:${me()?.id}`, blok = () => document.querySelector("#dagOchtend");
  let nu = null;

  const weggetikt = () => { const s = lees(naam(), {}); return !!s.weg && s.dag === nu?.dag; };
  const opTijd = () => { const uur = new Date().getHours(); return uur >= 4 && uur < Number(gedrag().alles().tot); };

  /** Het overzicht van nu. Loopt mee met de rest van Vandaag (vandaag.js). */
  async function haal() {
    const vraag = new URLSearchParams({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone, zonder: delen.gezin.verborgen().join(",") });
    [nu] = await Promise.all([api(`/api/assistent/ochtend?${vraag}`), uitLade(naam(), {})]);
  }

  /** Tekent het blok; false als er niets te vertellen is. */
  function teken() {
    const el = blok(), f = nu; if (!el || !f) return false;
    const vol = f.zinnen.length && opTijd() && !weggetikt(), n = f.wacht.length;
    if (!vol && !n) { el.replaceChildren(); return false; }
    el.innerHTML = `${vol ? `<p class="ochtend-tekst">${esc(f.zinnen.join(" "))}</p><button type="button" class="ghost icoonknop" data-weg aria-label="Vandaag niet meer tonen">${icoon("sluit")}</button>` : ""}${n ? `<button type="button" class="ghost" data-wacht>${icoon("antwoord")}${n === 1 ? "1 wacht op antwoord" : `${n} wachten op antwoord`}</button>` : ""}`;
    return true;
  }
  async function tik(e) {
    if (e.target.closest(".ochtend-tekst")) return void blok().classList.toggle("alles"); // op de telefoon past niet altijd alles: een tik laat de rest lezen
    const b = e.target.closest("button"); if (!b) return;
    if ("wacht" in b.dataset) return toonLijst();
    const zetWeg = async (weg) => { await zet(naam(), { dag: nu.dag, weg }); delen.vandaag.teken(); };
    await zetWeg(true); melding("Het overzicht is weg tot morgen.", () => zetWeg(false));
  }

  // ───────── Mail die op je antwoord wacht ─────────
  /** Wat er in het venster staat: de lijst van toen je hem opende, met wat je intussen weghaalde. */
  let lijst = [], weg = new Set(), meer = false;
  function vul() {
    const toon = meer ? lijst : lijst.slice(0, PER_KEER), kan = gedrag().is("antwoord", "ja");
    const doen = (w) => (weg.has(w.id) ? `<button type="button" class="ghost" data-terug="${w.id}">Toch laten staan</button>` : `${kan ? `<button type="button" class="ghost" data-voorstel="${w.id}">Voorstel</button>` : ""}<button type="button" class="ghost" data-hoeft="${w.id}">Hoeft niet</button>`);
    dlg.innerHTML = `<div class="row"><h2 class="grow">Wacht op je antwoord</h2><button type="button" class="ghost" data-dicht>Sluiten</button></div>
      <ul class="file-list wacht-lijst">${toon.map((w) => `<li class="${weg.has(w.id) ? "weg" : ""}"><button type="button" class="file-row" data-open="${w.id}">${post.rondje({ from_name: w.wie })}<span class="grow"><b>${esc(w.wie)}</b><small>${esc(w.vraag)}</small></span></button><div class="row-actions">${doen(w)}</div></li>`).join("")}</ul>
      ${lijst.length > toon.length ? `<p><button type="button" class="ghost" data-meer>Nog ${lijst.length - toon.length}</button></p>` : ""}<p class="error" role="alert"></p><p class="muted"><small>Iemand vroeg je iets in de laatste twee weken, en je schreef nog niet terug.</small></p>`;
  }
  function toonLijst() { lijst = nu.wacht; weg = new Set(); meer = false; vul(); dlg.showModal(); metTerugknop(dlg); }
  /** Sluiten en de stap van dit venster uit de geschiedenis halen; pas daarna mag er een ander scherm open. */
  const dicht = () => new Promise((klaar) => { if (!dlg.open) return klaar(); addEventListener("popstate", () => klaar(), { once: true }); dlg.close(); });
  dlg.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return; const d = b.dataset, id = Number(d.hoeft ?? d.terug);
    if ("dicht" in d) return dlg.close();
    if ("meer" in d) { meer = true; return vul(); }
    try {
      if (!id) { await dicht(); const m = await post.open({ id: Number(d.open ?? d.voorstel) }); if (d.voorstel && m) await delen.voorstel.open(m); return; }
      b.disabled = true; await api(`/api/assistent/wacht/${id}`, { method: "PUT", body: { weg: !!d.hoeft } });
      if (d.hoeft) weg.add(id); else weg.delete(id);
      vul(); void delen.vandaag.refresh();
    } catch (err) { b.disabled = false; if (dlg.open) dlg.querySelector(".error").textContent = err.message; else melding(err.message); }
  });

  return {
    haal, teken, tik,
    /** De mails zelf, voor een stijl die ze in een eigen lijst zet (web/stukken/wacht.js). */
    wacht: () => nu?.wacht ?? [],
    async hoeftNiet(w) {
      const zet = async (weg) => { await api(`/api/assistent/wacht/${w.id}`, { method: "PUT", body: { weg } }); await haal(); delen.opbouw.berichten(); await delen.vandaag.refresh(); };
      try { await zet(true); melding(`${w.wie} is van de lijst.`, () => zet(false)); } catch (err) { melding(err.message); }
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createOchtend };
