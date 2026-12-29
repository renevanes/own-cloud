import { icoon } from "/shared/iconen.js";
import { bytes, tijd } from "/shared/weergave.js";
import { euro, uurTekst } from "/shared/werkgetallen.js";
import { zonderToetsenbord } from "./ruimte.js";
import { dagTekst, dagVan } from "./taken.js";

const DUUR = [[7, "7 dagen"], [30, "30 dagen"], [90, "90 dagen"]];
const TEKEN = { offerte: "tekst", tekenen: "schrijf", factuur: "bon", uren: "klok", vragen: "vraag", afspraak: "agenda", bestand: "bestand" };
const GROEP = { offerte: "Offertes", tekenen: "Om te ondertekenen", factuur: "Facturen", uren: "Urenbriefjes", afspraak: "Afspraken", vragen: "Vragenlijsten met een link" };
const VANZELF = { offerte: "Nieuwe offertes", tekenen: "Wat je klaarzet om te ondertekenen", factuur: "Nieuwe facturen", uren: "Nieuwe urenbriefjes" };
const STAND = { offerte: { open: "Wacht op antwoord", akkoord: "Akkoord", nee: "Afgewezen", verlopen: "Verlopen" }, uren: { open: "Wacht op antwoord", akkoord: "Goedgekeurd", nee: "Afgewezen", verlopen: "Verlopen" }, tekenen: { open: "Nog te ondertekenen", akkoord: "Door je klant ondertekend", klaar: "Door iedereen ondertekend", nee: "Niet ondertekend", verlopen: "De link is verlopen" }, factuur: { open: "Nog te betalen", betaald: "Betaald", vervallen: "Vervallen", credit: "Creditfactuur" }, vragen: { open: "Vragenlijst", dicht: "Deze vragenlijst is gesloten" } };
const dag = (ms) => dagTekst(dagVan(new Date(ms)));

/** De klantpagina (src/klantpagina), een deel van het dossier van een klant: wat erop staat, de link, en vragen van je klant beantwoorden. */
export function createKlantpagina({ api, esc, me, st, zeg, leeg, rij, venster, dlg, ga, teken, perBlad, probeer, openers }, delen) {
  const $ = (s, el = document) => el.querySelector(s);
  const mijn = { r: null, blad: 0, klant: null };
  const pad = (rest = "", klant = st.klant) => `/api/klanten/${klant}/pagina${rest}`;
  const dingen = (erop, eraf = [], klant = st.klant) => api(pad("/dingen", klant), { method: "PUT", body: { erop, eraf } });
  const kaal = ({ soort, id }) => ({ soort, id });

  const naamVan = (d) => (d.soort === "offerte" ? `Offerte ${esc(d.naam)}` : d.soort === "factuur" ? `Factuur ${esc(d.naam)}` : d.soort === "uren" ? `Uren van ${dagTekst(d.dag)} tot en met ${dagTekst(d.tot)}` : esc(d.naam));
  const onder = (d) => (d.soort === "afspraak" ? [`${dag(d.begin)}${d.heleDag ? "" : ` ${tijd(d.begin)}`}`, esc(d.plek)].filter(Boolean).join(" · ") : d.dicht ? "Vertrouwelijk, dus je klant ziet dit nu niet" : d.soort === "bestand" ? (d.map ? "Map, met alles wat erin zit" : bytes(d.grootte)) : STAND[d.soort][d.status]);
  const getal = (d) => (d.minuten ? uurTekst(d.minuten) : d.bedrag === undefined ? "" : euro(d.bedrag));

  // ───────── In het dossier ─────────
  async function scherm() {
    if (mijn.klant !== st.klant) { mijn.klant = st.klant; mijn.blad = 0; }
    const r = (mijn.r = await api(pad())), p = r.pagina;
    if (!r.linksAan) return leeg("link", r.linksRegel ? "Een regel van je cloud of je groep staat links naar buiten niet toe." : "Je klant opent één link en ziet wat jij klaarzet: offertes, facturen, bestanden en afspraken. Links naar buiten staan in je cloud nog uit.", r.linksRegel ? "" : me().owner ? '<button type="button" class="primary" data-kdoe="aanzetten">Links aanzetten</button>' : "<span>De eigenaar van de cloud kan het aanzetten.</span>");
    if (!p || (!p.tot && !r.erop.length)) return leeg("link", "Je klant opent één link en ziet wat jij klaarzet: offertes, facturen, bestanden en afspraken. De rest van dit dossier blijft van jou.", '<button type="button" class="primary" data-kdoe="maak">Klantpagina maken</button>');
    const n = Math.max(3, perBlad() - 3), bladen = Math.max(1, Math.ceil(r.erop.length / n)); mijn.blad = Math.min(mijn.blad, bladen - 1);
    const open = r.vragen.filter((v) => !v.antwoord), klaar = r.vragen.length - open.length, geopend = !p.geopend ? "Nog niet geopend" : p.geopend === 1 ? `1 keer geopend, ${dag(p.laatst)}` : `${p.geopend} keer geopend, laatst ${dag(p.laatst)}`;
    return `<p class="klant-link"><b>${p.werkt ? `Werkt tot en met ${dag(p.tot)}` : p.tot ? `De link is verlopen op ${dag(p.tot)}` : "Er is geen link"}</b><span>${p.werkt ? [geopend, p.wachtwoord ? "met wachtwoord" : ""].filter(Boolean).join(", ") : "Je klant kan nu niets zien. Wat hieronder staat, blijft klaarstaan."}</span></p>
      <div class="werk-acties">${p.werkt ? `${p.link ? `<button type="button" class="ghost" data-kdoe="kopie">${icoon("kopieer")}Kopiëren</button>${navigator.share ? `<button type="button" class="ghost" data-kdoe="stuur">${icoon("delen")}Versturen</button>` : ""}<a class="btn ghost" href="${esc(p.link)}" target="_blank" rel="noopener">${icoon("oog")}Bekijken</a>` : ""}<button type="button" class="ghost" data-kdoe="link">${icoon("link")}Link</button>` : `<button type="button" class="primary" data-kdoe="maak">${icoon("link")}${p.tot ? "Weer laten werken" : "Link maken"}</button>`}</div>
      ${open.length ? `<ul class="file-list" id="klantVragen">${open.slice(0, 3).map((v) => rij(`data-kvraag="${v.id}"`, esc(v.tekst.split("\n")[0]), `Vraag van ${esc(v.naam)}, ${dag(v.gemaakt)}`, "", "vraag")).join("")}</ul>` : ""}${open.length > 3 || klaar ? `<p class="werk-kort"><button type="button" class="link" data-kdoe="vragen">Alle vragen (${r.vragen.length})</button></p>` : ""}
      <ul class="file-list" id="klantErop">${r.erop.slice(mijn.blad * n, (mijn.blad + 1) * n).map((d, i) => rij(`data-kding="${mijn.blad * n + i}"`, naamVan(d), onder(d), getal(d), d.map ? "map" : TEKEN[d.soort])).join("") || '<li class="files-empty">Er staat nog niets op de pagina.</li>'}</ul>
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-kblad="-1" ${mijn.blad ? "" : "disabled"}>Vorige</button><span class="muted">${mijn.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-kblad="1" ${mijn.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
      <div class="row-actions"><button type="button" class="ghost" data-kdoe="erbij">Iets erop zetten</button><button type="button" class="ghost" data-kdoe="instellen">Pagina instellen</button></div>`;
  }

  // ───────── De link ─────────
  const duur = (r, tekst, leegTekst = "") => { const l = DUUR.filter(([n]) => n <= r.hooguit), keuzes = l.length ? l : [[r.hooguit, r.hooguit === 1 ? "1 dag" : `${r.hooguit} dagen`]]; return `<label>${tekst}<select name="dagen">${leegTekst ? `<option value="">${leegTekst}</option>` : ""}${keuzes.map(([n, t], i) => `<option value="${n}" ${!leegTekst && i === keuzes.length - 1 ? "selected" : ""}>${t}</option>`).join("")}</select></label>`; };
  const vink = (naam, waarde, tekst, sub, aan) => `<li><label><input type="checkbox" name="${naam}" value="${esc(waarde)}" ${aan ? "checked" : ""}><span class="grow"><b>${tekst}</b>${sub ? `<small>${sub}</small>` : ""}</span></label></li>`;
  const zetLink = (body) => api(pad("/link"), { method: "POST", body });
  async function maak() {
    const r = mijn.r, { items } = await api(pad("/keuze")), nieuw = !r.erop.length ? items.filter((d) => !d.erop && (d.status === "open" || d.soort === "afspraak") && d.soort !== "vragen").slice(0, 12) : [];
    const form = venster(`<h3>${r.pagina?.tot ? "Weer laten werken" : "Klantpagina maken"}</h3>${nieuw.length ? `<p class="muted">Wat mag ${esc(r.klant)} zien? Je kunt later altijd iets toevoegen of weghalen.</p><ul class="werk-kies">${nieuw.map((d, i) => vink("kies", i, naamVan(d), [onder(d), getal(d)].filter(Boolean).join(" · "), d.soort !== "afspraak")).join("")}${r.boekpaginas.length ? vink("boeken", r.boekpaginas[0].id, "Zelf een afspraak maken", `Via je boekingspagina ${esc(r.boekpaginas[0].titel)}`, true) : ""}</ul>` : r.erop.length ? "" : `<p class="muted">Er staat nu niets open voor ${esc(r.klant)}. Zet er straks zelf iets op, zoals een bestand.</p>`}
      ${duur(r, "Hoe lang werkt de link?")}<label>Wachtwoord (mag leeg blijven)<input name="wachtwoord" maxlength="200" autocomplete="off" autocapitalize="none"><small>Iedereen met de link kan de pagina openen. Met een wachtwoord is dat niet genoeg.</small></label>`, {
      knop: r.pagina?.tot ? "Laten werken" : "Link maken", vol: nieuw.length > 4, bewaar: async (f) => {
        const kies = [...form.querySelectorAll("[name=kies]:checked")].map((el) => kaal(nieuw[el.value]));
        if (kies.length) await dingen(kies);
        if (f.boeken?.checked) await api(pad(), { method: "PUT", body: { boeken: f.boeken.value } });
        const kon = r.pagina?.link; await zetLink({ dagen: Number(f.dagen.value), ...(f.wachtwoord.value || !kon ? { wachtwoord: f.wachtwoord.value } : {}) });
        return () => zeg(kon ? "De link werkt weer. Het is dezelfde als eerst." : "De link is klaar. Kopieer hem of verstuur hem zelf; wij mailen niets.");
      },
    });
    zonderToetsenbord(dlg);
  }
  function link() {
    const r = mijn.r, p = r.pagina;
    venster(`<h3>De link</h3><p class="muted">Werkt tot en met ${dag(p.tot)}. Verleng je hem, dan blijft het dezelfde link.</p>${duur(r, "Langer laten werken, vanaf vandaag", "Laten zoals het is")}<label>${p.wachtwoord ? "Ander wachtwoord (mag leeg blijven)" : "Wachtwoord (mag leeg blijven)"}<input name="wachtwoord" maxlength="200" autocomplete="off" autocapitalize="none"></label>${p.wachtwoord ? '<label class="check"><input type="checkbox" name="zonder">Geen wachtwoord meer</label>' : ""}
      <div class="row-actions"><button type="button" class="ghost" data-nieuw>Ander adres</button></div>`, {
      weg: async () => { if (!confirm("Je klant kan de pagina dan niet meer openen. Wat erop staat, blijft klaarstaan. Doorgaan?")) return false; await api(pad("/link"), { method: "DELETE" }); return () => zeg("De link is ingetrokken."); }, wegTekst: "Intrekken",
      bewaar: async (f) => {
        const body = { ...(f.dagen.value ? { dagen: Number(f.dagen.value) } : {}), ...(f.zonder?.checked ? { wachtwoord: "" } : f.wachtwoord.value ? { wachtwoord: f.wachtwoord.value } : {}) };
        if (Object.keys(body).length) await zetLink(body);
      },
    });
    $("[data-nieuw]", dlg).onclick = () => { if (!confirm("De link krijgt een ander adres. De oude werkt dan meteen niet meer. Doorgaan?")) return; dlg.close(); void probeer(async () => { await zetLink({ nieuw: true }); zeg("De nieuwe link is klaar. Kopieer hem of verstuur hem zelf; wij mailen niets."); await teken(); }); };
    zonderToetsenbord(dlg);
  }
  function aanzetten() {
    venster(`<h3>Links aanzetten</h3><p>Dit staat nog uit, zodat er nooit per ongeluk iets openbaar wordt. Zet het één keer aan met je wachtwoord.</p><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>`, {
      knop: "Aanzetten", bewaar: async (f) => { await api("/api/security/file-links", { method: "POST", body: { open: true, password: f.password.value, code: f.code.value } }); },
    });
  }

  // ───────── Wat erop staat ─────────
  /** Er zijn maar een paar soorten: per soort een blok, zodat het venster kort blijft. */
  async function erbij() {
    const { items } = await api(pad("/keuze")), los = items.filter((d) => !d.erop), per = Object.keys(GROEP).map((s) => [s, los.map((d, i) => [d, i]).filter(([d]) => d.soort === s)]).filter(([, l]) => l.length);
    const form = venster(`<h3>Iets erop zetten</h3><ul class="file-list">${rij('data-uit="bestand"', "Bestanden", "Kies ze in Bestanden", "", "bestand")}${rij('data-uit="map"', "Een hele map", "Je klant ziet ook wat je er later in zet", "", "map")}</ul>
      ${per.map(([s, l]) => `<details class="klant-kies" ${per.length === 1 || l.length <= 3 ? "open" : ""}><summary>${GROEP[s]} (${l.length})</summary><ul class="werk-kies">${l.map(([d, i]) => vink("kies", i, naamVan(d), [onder(d), getal(d)].filter(Boolean).join(" · "), false)).join("")}</ul></details>`).join("") || '<p class="muted">Offertes, facturen, urenbriefjes en afspraken van deze klant staan hier zodra ze er zijn.</p>'}${per.some(([s]) => s === "afspraak") ? '<p class="muted">Van een afspraak ziet je klant de titel, de tijd en de plek.</p>' : ""}`, per.length ? {
      knop: "Erop zetten", vol: los.length > 4, bewaar: async () => { const kies = [...form.querySelectorAll("[name=kies]:checked")].map((el) => kaal(los[el.value])); if (!kies.length) throw new Error("Kies minstens één ding"); await dingen(kies); return () => zeg("Staat op de klantpagina."); },
    } : {});
    const klant = st.klant, naBestand = (ids) => probeer(async () => { await dingen(ids.map((id) => ({ soort: "bestand", id: String(id) })), [], klant); zeg("Staat op de klantpagina."); await teken(); });
    $("ul", form).onclick = (e) => {
      const uit = e.target.closest("[data-uit]")?.dataset.uit; if (!uit) return; dlg.close();
      if (uit === "bestand") delen.bijlagen.uitBestanden("Op de klantpagina zetten", (l) => naBestand(l.map((f) => f.id)));
      else delen.bijlagen.kiesMap({ titel: "Welke map?", knop: "Deze map", klaar: async (map) => { if (!Number(map)) throw new Error("Open eerst een map"); await dingen([{ soort: "bestand", id: String(map) }], [], klant); zeg("Staat op de klantpagina."); await teken(); } });
    };
  }
  const NAAR = { offerte: (d) => ga(`offerte/${d.id}`), factuur: (d) => ga(`factuur/${d.id}`), vragen: (d) => { location.hash = `deel/vragenlijsten/${d.id}`; }, tekenen: (d) => { location.hash = `deel/tekenen/${d.id}`; }, bestand: (d) => { if (d.map) location.hash = `bestanden/${d.id}`; else return openers.bestanden({ id: Number(d.id) }); } };
  function ding(d) {
    venster(`<h3>${naamVan(d)}</h3><p class="muted">${onder(d)}</p>${NAAR[d.soort] ? '<div class="row-actions"><button type="button" class="ghost" data-open>Openen</button></div>' : ""}`, {
      wegTekst: "Van de pagina halen", weg: async () => { await dingen([], [kaal(d)]); return () => zeg("Staat niet meer op de klantpagina.", () => dingen([kaal(d)])); },
    });
    const b = $("[data-open]", dlg); if (b) b.onclick = () => { dlg.close(); void probeer(async () => NAAR[d.soort](d)); };
  }
  /** De knop bij een offerte of een factuur. */
  async function zetErop(klant, soort, id) {
    const was = await api(pad("", klant)); if (was.erop.some((d) => d.soort === soort && d.id === id)) return zeg("Dit staat al op de klantpagina.");
    const r = await dingen([{ soort, id }], [], klant);
    zeg(r.pagina.werkt ? "Staat op de klantpagina." : "Staat klaar. Je klant ziet het zodra je bij Klantpagina een link maakt.", () => dingen([], [{ soort, id }], klant));
  }

  // ───────── Vragen en instellingen ─────────
  function vraag(v) {
    const form = venster(`<h3>Vraag van ${esc(v.naam)}</h3><p class="werk-tekst">${esc(v.tekst)}</p><label>Je antwoord<textarea name="antwoord" rows="4" maxlength="5000">${esc(v.antwoord)}</textarea><small>Je klant leest het op de klantpagina. Wij mailen niets.</small></label>`, {
      knop: "Antwoord opslaan", bewaar: async (f) => { await api(`/api/klant-vragen/${v.id}`, { method: "PUT", body: { antwoord: f.antwoord.value } }); return () => zeg("Je antwoord staat op de klantpagina."); },
      weg: async () => { if (!confirm("De vraag en je antwoord verdwijnen van de klantpagina. Doorgaan?")) return false; await api(`/api/klant-vragen/${v.id}`, { method: "DELETE" }); },
    });
    form.elements.antwoord.focus();
  }
  function vragen() {
    const l = mijn.r.vragen;
    venster(`<h3>Vragen van je klant</h3><ul class="file-list">${l.map((v) => rij(`data-v="${v.id}"`, esc(v.tekst.split("\n")[0]), `${esc(v.naam)}, ${dag(v.gemaakt)}`, "", v.antwoord ? "vink" : "vraag")).join("")}</ul>`, { vol: l.length > 6 });
    $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-v]"); if (b) vraag(l.find((v) => v.id === b.dataset.v)); };
  }
  function instellen() {
    const r = mijn.r, p = r.pagina;
    const form = venster(`<h3>Pagina instellen</h3><label>Tekst bovenaan (mag leeg blijven)<textarea name="tekst" rows="2" maxlength="2000" placeholder="Bijvoorbeeld Fijn dat je er bent. Hier staat alles over je verbouwing.">${esc(p.tekst)}</textarea></label>
      <label class="check"><input type="checkbox" name="vragen" ${p.vragen ? "checked" : ""}>Je klant mag een vraag stellen</label>
      ${r.boekpaginas.length ? `<label>Zelf een afspraak maken<select name="boeken"><option value="">Niet op de pagina</option>${r.boekpaginas.map((b) => `<option value="${b.id}" ${b.id === p.boeken ? "selected" : ""}>${esc(b.titel)}</option>`).join("")}</select></label>` : ""}
      <fieldset class="klant-vanzelf"><legend>Vanzelf op de pagina</legend>${Object.entries(VANZELF).map(([id, l]) => `<label class="check"><input type="checkbox" name="vanzelf" value="${id}" ${p.vanzelf.includes(id) ? "checked" : ""}>${l}</label>`).join("")}<small>Zodra je ze klaar hebt gezet of definitief maakt. Wat er al was, zet je er zelf op.</small></fieldset>`, {
      bewaar: async (f) => { await api(pad(), { method: "PUT", body: { tekst: f.tekst.value, vragen: f.vragen.checked, ...(f.boeken ? { boeken: f.boeken.value || null } : {}), vanzelf: [...form.querySelectorAll("[name=vanzelf]:checked")].map((el) => el.value) } }); },
    });
    zonderToetsenbord(dlg);
  }

  const DOE = {
    maak, link, aanzetten, erbij, instellen, vragen,
    kopie: async () => { await navigator.clipboard.writeText(mijn.r.pagina.link); zeg("De link is gekopieerd."); },
    stuur: () => navigator.share({ title: mijn.r.klant, url: mijn.r.pagina.link }).catch(() => {}),
  };
  return {
    scherm, zetErop,
    tik(d) { if (d.kdoe) probeer(async () => DOE[d.kdoe]()); else if (d.kding) ding(mijn.r.erop[d.kding]); else if (d.kvraag) vraag(mijn.r.vragen.find((v) => v.id === d.kvraag)); else if (d.kblad) { mijn.blad += Number(d.kblad); teken(); } else return false; return true; },
  };
}
