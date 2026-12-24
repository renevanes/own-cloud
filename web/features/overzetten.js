import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/** Wat je zelf bijhoudt: de titel, waar het heen gaat en wat je daar doet. Postvakken, plannen en de back-up staan in `regel`. */
const VAST = {
  agenda: { titel: "Agenda", naar: "instellingen/importeren", knop: "Agenda ophalen", een: "afspraak hier", meer: "afspraken hier" },
  contacten: { titel: "Contacten", naar: "instellingen/importeren", knop: "Contacten ophalen", een: "contact hier", meer: "contacten hier" },
  fotos: { titel: "Foto's en video's", naar: "instellingen/importeren", knop: "Foto's ophalen", een: "foto hier", meer: "foto's hier" },
  lijstjes: { titel: "Notities en taken", naar: "instellingen/importeren", knop: "Uit Google halen", een: "notitie of taak hier", meer: "notities en taken hier" },
  bestanden: { titel: "Bestanden", naar: "bestanden", knop: "Bestanden toevoegen", een: "bestand hier", meer: "bestanden hier" },
};
const JAREN = 5, ELKE = 4000;

/**
 * Wat mist er nog? Per gekoppeld postvak wat er binnen is en wat nog alleen daar staat, met één lijst van wat nog te doen is.
 * De telling en de lijst komen van de server (src/overzetten.ts); koppelen en verhuizen doen de gewone onderdelen.
 */
export function createOverzetten({ api, esc, section, metTerugknop }, { mailstart }) {
  const root = section("overzetten", "Wat mist er nog?"), fold = { open: "Nog te doen" }, dlg = document.createElement("dialog");
  dlg.className = "dlg overzetten-dlg"; dlg.id = "overzettenDlg"; document.body.append(dlg);
  let info = null, vorige = "", timer = null, open = null, wacht = false;
  const nf = (n) => Number(n).toLocaleString("nl-NL"), mails = (n) => `${nf(n)} ${n === 1 ? "mail" : "mails"}`;
  const bronVan = (id) => info.bronnen.find((s) => s.id === id);
  const bezig = (s) => s.on && !s.complete && !s.error;
  /** Tijdens het ophalen loopt de telling achter; bij Gmail weten we hoeveel er al langs is. */
  const hier = (s) => Math.min(s.telling.totaal, Math.max(s.telling.hier, s.id === "gmail" && bezig(s) ? s.progress?.done ?? 0 : 0));
  const mist = (s) => s.telling.totaal - hier(s);
  const balk = (n, totaal) => `<span class="over-balk"><i style="width:${totaal ? Math.floor((n / totaal) * 100) : 100}%"></i></span>`;

  function stand(s) {
    if (s.telling) return mist(s) ? `${nf(hier(s))} van ${mails(s.telling.totaal)} hier${bezig(s) ? ", bezig met ophalen" : ""}` : `Alles is hier, ${mails(s.telling.totaal)}`;
    if (s.telt) return `${mails(s.imported)} hier, bezig met tellen`;
    return s.telFout ? "Tellen lukt nu niet" : `${mails(s.imported)} opgehaald`;
  }
  const postvak = (s) => `<li><button type="button" class="meer-row" data-bron="${esc(s.id)}">${icoon("mail")}<span class="grow">${esc(s.address)}<small>${esc(stand(s))}</small>${s.telling ? balk(hier(s), s.telling.totaal) : ""}</span>${icoon("rechts", "chev")}</button></li>`;

  /** Eén regel van de lijst: titel, uitleg en een knop. */
  function regel(p) {
    const s = p.bron && bronVan(p.bron), doe = (tekst, wat, waarde) => ` <button type="button" class="linkknop" data-geen-icoon data-${wat}="${esc(waarde)}">${tekst}</button>`;
    const v = VAST[p.soort];
    if (v) return { titel: v.titel, tekst: `${nf(p.aantal)} ${p.aantal === 1 ? v.een : v.meer}.`, knop: p.af ? "" : doe(v.knop, "naar", p.soort === "agenda" && info.bronnen.some((x) => x.id === "gmail") ? "instellingen/gmail" : v.naar) };
    if (p.soort === "mail") {
      const tekst = !s.telling ? `${stand(s)}.` : !mist(s) ? "Alles is hier." : bezig(s) ? `Bezig, nog ${mails(mist(s))}.` : `${mails(mist(s))} ${mist(s) === 1 ? "staat" : "staan"} nog alleen daar.`;
      return { titel: `Mail van ${s.address}`, tekst, knop: p.af ? "" : doe("Bekijken", "bron", s.id) };
    }
    if (p.soort === "fout") return { titel: `${s.address} werkt niet`, tekst: s.error, knop: doe("Oplossen", "naar", s.id === "gmail" ? "instellingen/gmail" : "instellingen/mailkopie") };
    if (p.soort === "plan") return { titel: "Verhuisplan", tekst: `${s.address}.`, knop: doe("Openen", "plan", s.id) };
    if (p.soort === "accounts") return { titel: "Al je e-mailaccounts koppelen", tekst: p.aantal === 1 ? "1 account gekoppeld." : `${nf(p.aantal)} accounts gekoppeld.`, knop: p.af ? "" : doe("Account koppelen", "erbij", "mail") };
    return { titel: "Extra back-up", tekst: p.af ? "Er is een aparte back-up." : "Er is nog geen aparte back-up.", knop: p.af ? "" : doe("Mijn clouds", "naar", "instellingen/clouds") };
  }
  function punt(p) {
    const r = regel(p);
    return `<li class="${p.af ? "af" : ""}">${p.zelf ? `<input type="checkbox" data-af="${esc(p.id)}" aria-label="${esc(r.titel)}" ${p.af ? "checked" : ""}>` : `<span class="glyph">${p.af ? icoon("vink", "klein") : ""}</span>`}<span><b>${esc(r.titel)}</b><small>${esc(r.tekst)}${r.knop}</small></span></li>`;
  }

  function teken() {
    const nog = info.punten.filter((p) => !p.af), klaar = info.punten.filter((p) => p.af);
    const lijst = (kop, l, onder = "") => (l.length ? `<h3 data-state="${l.length}">${kop}</h3><ul class="start-plan">${l.map(punt).join("")}</ul>${onder}` : "");
    root.innerHTML = `<h2>Wat mist er nog?</h2>
      ${info.bronnen.length ? `<ul class="meer-group">${info.bronnen.map(postvak).join("")}</ul>` : ""}
      ${nog.length ? "" : '<p class="muted">Alles is klaar.</p>'}
      ${lijst("Nog te doen", nog, '<p class="muted">Vink af wat klaar is, of wat je niet nodig hebt.</p>')}
      ${lijst("Klaar", klaar)}
      ${info.owner ? `<h3>Erbij koppelen</h3><ul class="meer-group">
        <li><button type="button" class="meer-row" data-erbij="mail">${icoon("mail")}<span class="grow">E-mailaccount<small>Gmail, Outlook, iCloud, KPN en meer</small></span>${icoon("rechts", "chev")}</button></li>
        <li><button type="button" class="meer-row" data-naar="instellingen/clouds">${icoon("opslag")}<span class="grow">Opslag of server<small>Welke aanbieders je hebt en hoe je er een instelt</small></span>${icoon("rechts", "chev")}</button></li>
        <li><button type="button" class="meer-row" data-naar="instellingen/importeren">${icoon("ophalen")}<span class="grow">Gegevens uit Google<small>Agenda, contacten en foto's uit een bestand</small></span>${icoon("rechts", "chev")}</button></li></ul>` : ""}`;
    foldSections(root, fold);
  }

  // ───────── Eén postvak: per jaar ─────────
  const jaarRij = (naam, h, t) => `<li><span>${esc(naam)}</span>${balk(h, t)}<small>${nf(h)} van ${nf(t)}</small></li>`;
  function tekenPostvak() {
    const s = bronVan(open); if (!s) return dlg.close();
    const t = s.telling, eerste = t?.jaren.slice(0, JAREN) ?? [], rest = t?.jaren.slice(JAREN) ?? [], som = (k) => rest.reduce((n, j) => n + j[k], 0);
    const past = t && t.bytes * 1.2 < info.vrij, kan = t && mist(s) > 0 && !bezig(s) && !s.finished;
    dlg.innerHTML = `<div class="row"><h2 class="grow">${esc(s.address)}</h2><button type="button" class="ghost" data-dicht>Sluiten</button></div>
      <p role="status">${esc(stand(s))}.</p>
      ${t ? `<ul class="over-jaren">${eerste.map((j) => jaarRij(String(j.jaar), j.hier, j.totaal)).join("")}${rest.length ? jaarRij(`Tot en met ${rest[0].jaar}`, som("hier"), som("totaal")) : ""}</ul>` : s.telFout ? `<p class="error">${esc(s.telFout)}</p>` : ""}
      ${kan ? `<p class="${past ? "muted" : "note"}">Alles ophalen kost ongeveer ${bytes(Math.max(t.bytes, 1000))}. Je hebt ${bytes(info.vrij)} vrij.${past ? "" : " Dat past niet."}</p>` : ""}
      ${bezig(s) ? '<p class="muted">Je kunt dit sluiten. Het gaat vanzelf door.</p>' : ""}
      ${s.failed ? `<p class="muted">${s.failed === 1 ? "1 mail was niet te lezen en is overgeslagen." : `${nf(s.failed)} mails waren niet te lezen en zijn overgeslagen.`}</p>` : ""}
      <p class="muted">Prullenbak en ongewenste mail tellen niet mee.</p><p class="error" role="alert"></p>
      <div class="row-actions">${kan && past ? '<button type="button" class="primary" data-haal="0">Alles ophalen</button>' : ""}${kan && s.days && s.days < 365 ? '<button type="button" class="ghost" data-haal="365">Laatste jaar ophalen</button>' : ""}<button type="button" class="ghost" data-instel>Instellingen</button></div>`;
  }
  async function haal(knop) {
    const s = bronVan(open), days = Number(knop.dataset.haal);
    dlg.querySelectorAll("button").forEach((b) => (b.disabled = true)); wacht = true;
    let fout = "";
    try {
      if (s.id === "gmail") await api("/api/gmail", { method: "PUT", body: { scope: { days, label: "" } } });
      else await api(`/api/mail-kopie/${s.id}`, { method: "PATCH", body: { on: true, days, folder: "" } });
    } catch (e) { fout = e.message; }
    wacht = false; await laad().catch(() => {});
    if (!dlg.open) return;
    tekenPostvak(); dlg.querySelector(".error[role=alert]").textContent = fout;
  }
  const toon = (id) => { open = id; tekenPostvak(); dlg.showModal(); metTerugknop(dlg); };
  dlg.addEventListener("close", () => { open = null; dlg.innerHTML = ""; });
  dlg.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.haal) return haal(b);
    if ("instel" in b.dataset) { const hash = open === "gmail" ? "instellingen/gmail" : "instellingen/mailkopie"; addEventListener("popstate", () => setTimeout(() => { location.hash = hash; }), { once: true }); }
    dlg.close();
  };

  root.onclick = (e) => {
    const d = e.target.closest("[data-bron], [data-plan], [data-erbij], [data-naar]")?.dataset; if (!d) return;
    if (d.bron) toon(d.bron); else if (d.naar) location.hash = d.naar;
    else (d.plan ? mailstart.verhuisplan(d.plan) : mailstart.erbij()).catch((err) => melding(err.message));
  };
  root.onchange = async (e) => {
    const id = e.target.dataset.af; if (!id) return;
    wacht = true;
    try { info = await api("/api/overzetten/af", { method: "PUT", body: { id, af: e.target.checked } }); } catch (err) { melding(err.message); }
    wacht = false; vorige = ""; teken();
  };

  async function laad() {
    const nieuw = await api("/api/overzetten/stand", { method: "POST", body: {} });
    if (wacht) return;
    info = nieuw;
    // Alleen opnieuw tekenen als er iets anders staat; de vrije ruimte schommelt altijd een beetje.
    const nu = JSON.stringify({ ...info, vrij: 0 }); if (nu === vorige) return;
    vorige = nu; teken(); if (dlg.open) tekenPostvak();
  }
  return { show: async (naam) => {
    clearInterval(timer);
    if (naam !== "overzetten") return;
    vorige = ""; if (!info) root.innerHTML = '<h2>Wat mist er nog?</h2><p class="muted">Ophalen…</p>';
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Wat mist er nog?</h2><p class="error">${esc(e.message)}</p>`; }
    clearInterval(timer);
    timer = setInterval(() => { if (root.hidden || root.closest("[hidden]")) return clearInterval(timer); if (!document.hidden) laad().catch(() => {}); }, ELKE);
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createOverzetten, instellingen: (d, naam) => d.show(naam) };
