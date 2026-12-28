import { icoon } from "/shared/iconen.js";
import { maakAkkoord } from "./team/akkoord.js";
import { maakLijstjes } from "./team/lijstjes.js";
import { maakMededelingen } from "./team/mededelingen.js";
import { maakVerlof } from "./team/verlof.js";

/**
 * Het team (src/team): wie er vandaag is, akkoord vragen, mededelingen en verlof. Elk tabblad is een eigen bestand in ./team/ en geeft
 * { teken(vak, sub), … }. Het adres is #deel/team/<tabblad>/<iets daarvan>.
 */
const TABS = [["", "Vandaag"], ["akkoord", "Akkoord"], ["mededelingen", "Mededelingen"], ["verlof", "Verlof"]];
const PER = 8, zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Kalenderdagen ("2027-01-11") in gewone taal. */
const dag = (d, jaar = false) => new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short", ...(jaar ? { year: "numeric" } : {}) });
const vandaag = (plus = 0) => { const d = new Date(); d.setDate(d.getDate() + plus); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-"); };
const klok = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });

function maak(kit) {
  const { api, esc, root } = kit;
  root.innerHTML = `<div class="files-head"><h2>Team</h2><span class="team-knop"></span></div><nav class="team-tabs" aria-label="Team"></nav><div class="team-vak"></div>`;
  const $ = (s) => root.querySelector(s), vak = $(".team-vak");
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "teamVenster"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-dicht]")) dialog.close(); });
  let stand = null, tab = "", sub = "", beurt = 0, groep = 0, alles = false, post = [];

  /** Een venster met een formulier. `doe` krijgt de velden; lukt het, dan gaat het venster dicht. */
  function vraag(titel, inhoud, knop, doe, uitleg = "") {
    dialog.innerHTML = `<div class="row"><h3 class="grow">${titel}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>${uitleg ? `<p class="muted">${uitleg}</p>` : ""}
      <form class="form">${inhoud}<p class="error" role="alert"></p>${knop ? `<div class="row"><span class="grow"></span><button class="primary">${knop}</button></div>` : ""}</form>`;
    const form = dialog.querySelector("form");
    form.onsubmit = async (e) => {
      e.preventDefault(); const k = form.querySelector("button.primary"); if (!k || k.disabled) return; k.disabled = true;
      try { await doe(form.elements, form); dialog.close(); await opnieuw(); } catch (err) { form.querySelector(".error").textContent = err.message; } finally { k.disabled = false; }
    };
    if (!dialog.open) dialog.showModal();
    return form;
  }
  /** Vinkjes voor mensen; een groep vinkt iedereen erin aan. */
  const kiesMensen = (mensen, kop = "Wie") => `<fieldset class="team-wie"><legend>${kop}</legend>${stand.groepen.length ? `<div class="chips">${stand.groepen.map((g) => `<button type="button" data-groep="${g.id}">${esc(g.naam)}</button>`).join("")}</div>` : ""}
    <div class="team-vinkjes">${mensen.map((m) => `<label class="check"><input type="checkbox" name="wie" value="${m.id}"><span>${esc(m.naam)}</span></label>`).join("") || `<p class="muted">Er is nog niemand anders in deze cloud.</p>`}</div></fieldset>`;
  dialog.addEventListener("click", (e) => {
    const g = Number(e.target.closest("[data-groep]")?.dataset.groep); if (!g) return;
    const erin = new Set(stand.mensen.filter((m) => m.groepen.includes(g)).map((m) => String(m.id)));
    for (const i of dialog.querySelectorAll("[name=wie]")) if (erin.has(i.value)) i.checked = true;
  });
  const gekozen = (form) => [...form.querySelectorAll("[name=wie]:checked")].map((i) => Number(i.value));

  const haal = async () => (stand = await api(`/api/team?tz=${encodeURIComponent(zone())}`));
  const samen = { ...kit, vraag, kiesMensen, gekozen, dialog, dag, vandaag, stand: () => stand, haal, opnieuw, knop: (html) => { $(".team-knop").innerHTML = html; } };
  const tabs = { akkoord: maakAkkoord(samen), mededelingen: maakMededelingen(samen), verlof: maakVerlof(samen), "": { teken: tekenVandaag } }, lijstjes = maakLijstjes(samen);

  function tekenTabs() {
    $(".team-tabs").innerHTML = TABS.map(([id, naam]) => { const n = stand?.open[id] ?? 0; return `<a href="#deel/team${id ? `/${id}` : ""}" ${id === tab ? 'aria-current="page"' : ""}>${naam}${n ? `<b>${n}</b>` : ""}</a>`; }).join("");
    $(".team-tabs [aria-current]").scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  /** Eerst afwezig, dan bezet: dat wil je weten. Een lange lijst komt in stukken. */
  function tekenVandaag() {
    samen.knop(stand.leidt ? `<button type="button" class="ghost" data-lijstjes>${icoon("persoon-erbij")}In of uit dienst</button>` : "");
    const waar = (m) => [m.weg ? `${m.weg.soort === "ziek" ? "Ziek" : m.weg.soort === "verlof" ? "Vrij" : "Afwezig"}${m.weg.half ? ", halve dag" : m.weg.tot > vandaag() ? ` tot en met ${dag(m.weg.tot)}` : ""}` : "",
      m.werkt && !(m.weg && !m.weg.half) ? `Werkt van ${uur(m.werkt.begin)} tot ${uur(m.werkt.eind)}` : "", m.bezetTot ? `Bezet tot ${klok(m.bezetTot)}` : "", m.taken ? `${m.taken.open === 1 ? "1 taak" : `${m.taken.open} taken`} van jou${m.taken.laat ? `, ${m.taken.laat} te laat` : ""}` : ""].filter(Boolean).join(" · ");
    const uur = (n) => `${Math.floor(n / 60) % 24}:${String(n % 60).padStart(2, "0")}`, rang = (m) => (m.weg ? 0 : m.bezetTot ? 1 : 2), rij = stand.mensen.filter((m) => !groep || m.groepen.includes(groep)).sort((a, b) => rang(a) - rang(b) || a.naam.localeCompare(b.naam, "nl")), weg = rij.filter((m) => m.weg && !m.weg.half).length;
    vak.innerHTML = `${stand.groepen.length ? `<div class="chips">${[{ id: 0, naam: "Iedereen" }, ...stand.groepen].map((g) => `<button type="button" data-alleen="${g.id}" class="${g.id === groep ? "active" : ""}" aria-pressed="${g.id === groep}">${esc(g.naam)}</button>`).join("")}</div>` : ""}
      <p class="muted">${weg ? `${rij.length - weg} van de ${rij.length} zijn er vandaag.` : "Niemand heeft vrij of is ziek gemeld."}</p>
      <ul class="team-lijst">${(alles ? rij : rij.slice(0, PER)).map((m) => `<li class="deel-rij"><i class="team-stip" data-staat="${rang(m)}" aria-hidden="true"></i><span class="grow"><b>${esc(m.naam)}</b>${waar(m) ? `<small>${waar(m)}</small>` : ""}</span></li>`).join("")}</ul>
      ${!alles && rij.length > PER ? `<button type="button" class="ghost" data-alles>${`Nog ${rij.length - PER} tonen`}</button>` : ""}
      ${tekenPost()}
      ${stand.mensen.length < 2 ? `<p class="muted">Voeg eerst collega's toe bij <a href="#instellingen/gebruikers">Gebruikers</a>.</p>` : ""}`;
  }
  vak.addEventListener("click", (e) => {
    const p = e.target.closest("[data-post]"); if (p) return kit.delen.postvakken.open(Number(p.dataset.post));
    if (tab) return; const a = e.target.closest("[data-alleen]");
    if (a) { groep = Number(a.dataset.alleen); alles = false; tekenVandaag(); } else if (e.target.closest("[data-alles]")) { alles = true; tekenVandaag(); }
  });
  $(".team-knop").addEventListener("click", (e) => { if (e.target.closest("[data-lijstjes]")) lijstjes.open(); });

  /** Een regel per gedeeld postvak waar iets op antwoord wacht. */
  const dagenOud = (ms) => { const n = Math.floor((Date.now() - ms) / 864e5); return n < 1 ? "de oudste is van vandaag" : n === 1 ? "de oudste is van gisteren" : `de oudste is ${n} dagen oud`; };
  const tekenPost = () => { const rij = post.filter((p) => p.open); return rij.length ? `<h3>Gedeelde post</h3><ul class="team-lijst">${rij.slice(0, 5).map((p) => `<li><button type="button" class="meer-row" data-post="${p.id}">${icoon("mail")}<span class="grow"><b>${esc(p.naam)}</b><small>${[p.open === 1 ? "1 gesprek wacht op antwoord" : `${p.open} gesprekken wachten op antwoord`, p.niemand ? `${p.niemand} van niemand` : "", p.mij ? `${p.mij} van jou` : "", dagenOud(p.oudste)].filter(Boolean).join(" · ")}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>` : ""; };

  async function opnieuw() {
    const mijn = ++beurt;
    try { const [, p] = await Promise.all([haal(), tab ? null : api("/api/postvakken/stand").catch(() => null)]); post = p?.vakken ?? post; if (mijn !== beurt) return; tekenTabs(); await tabs[tab].teken(vak, sub, () => mijn === beurt); }
    catch (err) { if (mijn === beurt) vak.innerHTML = `<p class="error" role="alert">${esc(navigator.onLine ? err.message : "Geen verbinding. Probeer het straks opnieuw.")}</p>`; }
  }
  return {
    async show(pad = "") {
      const [t, ...rest] = pad.split("/"), nieuw = tabs[t] ? t : "";
      if (nieuw !== tab) { vak.innerHTML = ""; samen.knop(""); } tab = nieuw; sub = rest.join("/"); tekenTabs(); await opnieuw();
    },
    leave() { beurt++; if (dialog.open) dialog.close(); },
    /** Vanuit Bestanden. */
    vraagAkkoord: async (f) => { await haal(); tabs.akkoord.nieuw(f); },
  };
}

/** Hoe dit onderdeel in de app komt: zie web/features/uitbreidingen.js. */
export const onderdeel = { maak, stijl: true };
