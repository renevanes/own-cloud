import { icoon } from "/shared/iconen.js";
import { haal as uitLade, lees, zet } from "/shared/lade.js";
import { overzicht } from "/shared/schrijfhulp.js";
import { tijd } from "/shared/weergave.js";
import { melding } from "./melding.js";

const BEWAAR = "ochtendoverzicht", HALF_UUR = 30 * 6e4;
/** Zo vaak schrijft hij het op één dag hooguit uit zichzelf opnieuw. Daarna, en tussendoor, zie je de feiten. */
const KEREN = 4;
/** Zoveel mails tegelijk in het venster; de rest komt met een tik. */
const PER_KEER = 4;

/**
 * Het ochtendoverzicht op Vandaag: een paar zinnen over je dag, en welke mail op je antwoord wacht. De feiten komen van je cloud
 * (src/assistent/ochtend.ts) en kloppen altijd. Kies je dat (assistentgedrag.js), dan maakt de assistent er een verhaaltje van; wat hij schrijft staat alleen op dit
 * toestel, op slot, en verandert er iets aan je dag of schrijft hij iets wat niet klopt, dan zie je weer de feiten.
 */
function createOchtend({ api, esc, post, metTerugknop, me }, delen) {
  const dlg = document.createElement("dialog"); dlg.id = "wachtDlg"; dlg.className = "dlg"; document.body.append(dlg);
  const gedrag = () => delen.assistentgedrag, naam = () => `${BEWAAR}:${me()?.id}`, blok = () => document.querySelector("#dagOchtend");
  let nu = null, rust = 0, bezig = false;

  const sleutel = (f) => JSON.stringify([f.zinnen, f.wacht.map((w) => w.id)]);
  const stand = () => { const s = lees(naam(), {}); return s.dag === nu?.dag ? s : {}; };
  const bij = (w) => zet(naam(), { ...stand(), ...w, dag: nu.dag });
  const opTijd = () => { const uur = new Date().getHours(); return uur >= 4 && uur < Number(gedrag().alles().tot); };

  /** De feiten van nu. Loopt mee met de rest van Vandaag (vandaag.js), en zet zo nodig de assistent aan het werk. */
  async function haal() {
    const vraag = new URLSearchParams({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone, zonder: delen.gezin.verborgen().join(",") });
    const [f] = await Promise.all([api(`/api/assistent/ochtend?${vraag}`), uitLade(naam(), {})]);
    nu = f; void vanzelf(); return f;
  }

  async function vanzelf() {
    const s = stand(); if (!nu.zinnen.length || !gedrag().is("ochtend", "schrijft") || !opTijd() || s.weg || s.sleutel === sleutel(nu)) return;
    if (document.hidden || Date.now() < rust || (s.keer ?? 0) >= KEREN || Date.now() - (s.om ?? 0) < HALF_UUR) return;
    try { await schrijf(true); } catch { rust = Date.now() + 5 * 6e4; /* geen model, geen verbinding of iets anders ging voor: straks weer */ }
  }
  async function schrijf(zelf = false) {
    if (bezig) return; bezig = true; const van = nu, k = sleutel(van); teken();
    try {
      const o = await delen.assistent.schrijf({ soort: "ochtend", zonder: delen.gezin.verborgen().slice(0, 200) }, { vanzelf: zelf });
      if (!o) { rust = Date.now() + 5 * 6e4; return; }
      // Niet te vertrouwen? Dan blijft de tekst leeg en staan de feiten er.
      await bij({ sleutel: k, tekst: overzicht(o.tekst, o.bron, van.zinnen), om: Date.now(), keer: (stand().keer ?? 0) + 1 });
    } finally { bezig = false; teken(); delen.vandaag.teken(); }
  }

  /** Tekent het blok; false als er niets te vertellen is. */
  function teken() {
    const el = blok(), f = nu; if (!el || !f) return false;
    const s = stand(), vol = f.zinnen.length && opTijd() && !s.weg && !gedrag().is("ochtend", "uit"), af = vol && gedrag().is("ochtend", "schrijft") && s.sleutel === sleutel(f), eigen = af && s.tekst, n = f.wacht.length;
    if (!vol && !n) { el.replaceChildren(); return false; }
    el.innerHTML = `${vol ? `<p class="ochtend-tekst">${esc(eigen || f.zinnen.join(" "))}</p>` : ""}<div class="ochtend-onder">${n ? `<button type="button" class="ghost" data-wacht>${icoon("antwoord")}${n === 1 ? "1 wacht op antwoord" : `${n} wachten op antwoord`}</button>` : ""}
      ${vol ? `<small class="muted">${bezig ? "De assistent schrijft…" : eigen ? `Geschreven om ${tijd(s.om)}` : af ? "Zijn tekst klopte niet helemaal, dus dit zijn de vaste zinnen." : ""}</small><span>${gedrag().is("ochtend", "schrijft") ? `<button type="button" class="ghost icoonknop" data-opnieuw aria-label="Opnieuw schrijven" ${bezig ? "disabled" : ""}>${icoon("ververs")}</button>` : ""}<button type="button" class="ghost icoonknop" data-weg aria-label="Vandaag niet meer tonen">${icoon("sluit")}</button></span>` : ""}</div>`;
    return true;
  }
  async function tik(e) {
    const b = e.target.closest("button"); if (!b) return;
    if ("wacht" in b.dataset) return toonLijst();
    if ("weg" in b.dataset) { await bij({ weg: true }); delen.vandaag.teken(); return melding("Het overzicht is weg tot morgen.", async () => { await bij({ weg: false }); delen.vandaag.teken(); }); }
    try { if (await delen.assistent.kan()) await schrijf(); else await delen.zwevend.open(); } catch (err) { melding(err.message); }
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

  return { haal, teken, tik };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createOchtend };
