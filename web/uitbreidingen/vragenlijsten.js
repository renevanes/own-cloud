import { leeg } from "/shared/deelscherm.js";
import { icoon } from "/shared/iconen.js";
import { maakBouwen } from "./vragenlijsten/bouwen.js";
import { maakDelen } from "./vragenlijsten/delen.js";
import { maakInvullen } from "./vragenlijsten/invullen.js";
import { maakUitslag } from "./vragenlijsten/uitslag.js";

/**
 * Vragenlijsten en peilingen (src/vragenlijsten). Adressen onder #deel/vragenlijsten:
 *   (leeg) en /mij         wat je zelf vroeg, en wat aan jou gevraagd is
 *   /<id>/vragen           de vragen opstellen; elke wijziging is meteen bewaard
 *   /<id>/uitslag/<nr>     de uitslag, één vraag tegelijk
 *   /<id>/antwoorden       de antwoorden één voor één
 *   /invullen/<id>         zelf antwoorden
 */
const HIER = "#deel/vragenlijsten", PER = 10;

function maak(kit) {
  const { api, esc, root } = kit;
  root.innerHTML = `<div class="vl-vak"></div>`;
  const vak = root.querySelector(".vl-vak"), dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "vragenVenster"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-dicht]")) dialog.close(); });
  let pad = "", beurt = 0, alles = false;

  /** Een venster met een formulier. `doe` krijgt het formulier; geeft het true terug, dan blijft het venster open. */
  function venster(titel, inhoud, knop, doe, uitleg = "") {
    dialog.innerHTML = `<div class="row"><h3 class="grow">${titel}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>${uitleg ? `<p class="muted">${uitleg}</p>` : ""}
      <form class="form">${inhoud}<p class="error" role="alert"></p>${knop ? `<div class="row"><span class="grow"></span><button class="primary">${knop}</button></div>` : ""}</form>`;
    const form = dialog.querySelector("form");
    form.onsubmit = async (e) => { e.preventDefault(); await probeer(form, () => doe?.(form)); };
    if (!dialog.open) dialog.showModal();
    return form;
  }
  async function probeer(form, werk) {
    const knoppen = [...form.querySelectorAll("button")], fout = form.querySelector(".error"); if (knoppen.some((k) => k.disabled)) return; fout.textContent = "";
    knoppen.forEach((k) => { k.disabled = true; });
    try { if (await werk() !== true) dialog.close(); } catch (err) { fout.textContent = err.message; } finally { knoppen.forEach((k) => { k.disabled = false; }); }
  }
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });
  const ga = (naar) => { const adres = `${HIER}${naar ? `/${naar}` : ""}`; if (location.hash === adres) void teken(); else location.hash = adres; };
  const samen = { ...kit, vak, venster, probeer, dialog, dag, ga, HIER, opnieuw: () => teken() };
  const delen = maakDelen(samen), bouwen = maakBouwen({ ...samen, deel: delen.toon }), uitslag = maakUitslag(samen), invullen = maakInvullen(samen);

  const stand = (l) => (l.status === "concept" ? "Nog niet gedeeld" : `${l.gevraagd ? `${l.aantal} van de ${l.gevraagd} antwoorden` : l.aantal === 1 ? "1 antwoord" : `${l.aantal} antwoorden`}${l.status === "dicht" ? " · gesloten" : l.tot ? ` · tot ${dag(l.tot)}` : ""}`);
  // Met een link kunnen er meer antwoorden zijn dan gevraagde mensen: dan alleen het aantal.
  const rijVanMij = (l) => `<li><a class="meer-row" href="${HIER}/${l.id}">${icoon("vraag")}<span class="grow"><b>${esc(l.titel)}</b><small>${stand(l.link || l.aantal > l.gevraagd ? { ...l, gevraagd: 0 } : l)}</small></span>${icoon("rechts", "chev")}</a></li>`;
  const rijVoorMij = (l) => `<li><a class="meer-row" href="${HIER}/invullen/${l.id}">${icoon(l.klaar ? "vink" : "vraag")}<span class="grow"><b>${esc(l.titel)}</b><small>${l.ik ? "Van jezelf" : esc(l.van)} · ${l.klaar ? "ingevuld" : !l.open ? "gesloten" : l.tot ? `invullen voor ${dag(l.tot)}` : "nog invullen"}</small></span>${icoon("rechts", "chev")}</a></li>`;
  async function lijst(mij, nog) {
    const r = await api("/api/vragenlijsten"); if (!nog()) return;
    const doen = r.voorMij.filter((l) => l.open && !l.klaar), rijen = mij ? [...doen, ...r.voorMij.filter((l) => !doen.includes(l))] : r.mijn, toon = alles ? rijen : rijen.slice(0, PER);
    vak.innerHTML = `<div class="files-head"><h2>Vragenlijsten</h2><button type="button" class="primary" data-nieuw>${icoon("plus")}Nieuw</button></div>
      ${r.voorMij.length || mij ? `<div class="chips"><a href="${HIER}" class="${mij ? "" : "active"}" ${mij ? "" : 'aria-current="page"'}>Van mij</a><a href="${HIER}/mij" class="${mij ? "active" : ""}" ${mij ? 'aria-current="page"' : ""}>Aan mij gevraagd${doen.length ? ` <b>${doen.length}</b>` : ""}</a></div>` : ""}
      ${rijen.length ? `<ul class="vl-lijst">${toon.map(mij ? rijVoorMij : rijVanMij).join("")}</ul>${rijen.length > toon.length ? `<button type="button" class="ghost" data-alles>${`Nog ${rijen.length - toon.length} tonen`}</button>` : ""}`
        : leeg("vraag", mij ? "Er is nu niets om in te vullen." : "Prik een datum, vraag wie er mee-eet of verzamel aanmeldingen. Begin met Nieuw.")}`;
    vak.querySelector("[data-nieuw]").onclick = bouwen.nieuw;
    vak.querySelector("[data-alles]")?.addEventListener("click", () => { alles = true; void teken(); });
  }

  /** Eén lijst van jezelf: de vragen, de uitslag of de antwoorden. */
  async function een(id, deel, rest, nog) {
    const l = await api(`/api/vragenlijsten/${encodeURIComponent(id)}${deel === "vragen" ? "" : "/uitslag"}`); if (!nog()) return;
    const tab = deel || (l.aantal ? "uitslag" : "vragen"), tabs = [["vragen", "Vragen"], ["uitslag", "Uitslag"], ["antwoorden", "Antwoorden"]];
    vak.innerHTML = `<p class="vl-terug"><a href="${HIER}">${icoon("links", "klein")}Alle vragenlijsten</a></p>
      <div class="files-head"><h2>${esc(l.titel)}</h2><button type="button" class="ghost icoonknop" data-meer aria-label="Meer keuzes">${icoon("puntjes")}</button><button type="button" class="primary" data-delen>${icoon("delen")}Delen</button></div>
      <p class="muted">${stand(l.link || l.aantal > l.gevraagd ? { ...l, gevraagd: 0 } : l)}${l.anoniem ? " · anoniem" : ""}</p>${l.wegOp && l.aantal ? `<p class="muted">${`De antwoorden gaan op ${new Date(l.wegOp).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" })} weg. Wil je ze houden, download ze dan eerst.`}</p>` : ""}
      <div class="chips">${tabs.map(([t, naam]) => `<a href="${HIER}/${l.id}/${t}" class="${t === tab ? "active" : ""}" ${t === tab ? 'aria-current="page"' : ""}>${naam}</a>`).join("")}</div><div class="vl-inhoud"></div>`;
    vak.querySelector("[data-delen]").onclick = () => delen.toon(l.id);
    vak.querySelector("[data-meer]").onclick = () => bouwen.meer(l);
    const inhoud = vak.querySelector(".vl-inhoud");
    if (tab === "vragen") bouwen.teken(inhoud, l); else if (tab === "antwoorden") await uitslag.perPersoon(inhoud, l, nog); else uitslag.perVraag(inhoud, l, Number(rest) || 1);
  }

  async function teken() {
    const mijn = ++beurt, nog = () => mijn === beurt, [a = "", b = "", c = ""] = pad.split("/");
    try { if (a === "invullen") await invullen.teken(b, nog); else if (a === "" || a === "mij") await lijst(a === "mij", nog); else await een(a, b, c, nog); }
    catch (err) { if (nog()) vak.innerHTML = `<p class="error" role="alert">${esc(navigator.onLine ? err.message : "Geen verbinding. Probeer het straks opnieuw.")}</p><p><a href="${HIER}">Alle vragenlijsten</a></p>`; }
  }
  return {
    async show(sub = "") { pad = sub; alles = false; if (dialog.open) dialog.close(); await teken(); },
    leave() { beurt++; if (dialog.open) dialog.close(); },
    /** Niet onder je handen vandaan terwijl je zelf invult. */
    ververs: () => (pad.startsWith("invullen/") ? undefined : teken()),
  };
}

/** Hoe dit onderdeel in de app komt: zie web/features/uitbreidingen.js. */
export const onderdeel = { maak, stijl: true };
