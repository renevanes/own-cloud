import { icoon } from "/shared/iconen.js";
import { eenVraag, schuifKnoppen, SOORT, vraagBij, vraagVelden } from "/shared/vraagvelden.js";
import { euro, leesEuro } from "/shared/werkgetallen.js";
import { zonderToetsenbord } from "./ruimte.js";

const EENHEID = { stuk: "Stuk", uur: "Uur", dag: "Dag", maand: "Maand", km: "Kilometer" }, BTW = { hoog: "21% btw", laag: "9% btw", nul: "0% btw", vrij: "Vrijgesteld van btw" }, PCT = { hoog: 21, laag: 9 };
const VELD = { niet: "Niet vragen", mag: "Mag leeg blijven", moet: "Moet ingevuld worden" }, MAX = { dingen: 60, vragen: 10, leveren: 5 };
const SOORTEN = {
  bestelling: { naam: "Bestellen", uitleg: "Producten of diensten met een vaste prijs. Daarna maak je met één tik de factuur.", icoon: "koop" },
  aanvraag: { naam: "Offerte aanvragen", uitleg: "Je klant schrijft wat hij zoekt. Jij stuurt een offerte.", icoon: "vraag" },
};
const metBtw = (p, btw) => Math.round((p * (100 + (PCT[btw] ?? 0))) / 100), zonderBtw = (p, btw) => Math.round((p * 100) / (100 + (PCT[btw] ?? 0)));
const nieuwId = () => crypto.randomUUID().slice(0, 8);

/** Een bestelformulier maken en delen (src/bestellen), binnen het deel Facturen van Werk. */
export function createBestelformulier({ api, esc, me, st, stip, zeg, leeg, rij, venster, dlg, ga, teken, probeer, titel }) {
  const $ = (s, el = document) => el.querySelector(s), mijn = { f: null }, pad = (wat = "") => `/api/bestelformulieren/${mijn.f.id}${wat}`;
  const wijzig = async (body) => { mijn.f = await api(pad(), { method: "PATCH", body }); };
  const keuze = (lijst, nu) => Object.entries(lijst).map(([id, l]) => `<option value="${id}" ${id === nu ? "selected" : ""}>${l}</option>`).join("");
  /** Een lijstje in een venster waar je iets in opent of aan toevoegt. */
  const opent = (doe) => { $("form", dlg).addEventListener("click", (e) => { const d = e.target.closest("[data-i]")?.dataset.i; if (d !== undefined) void probeer(() => doe(Number(d))); }); };
  /** Bewaart een rij van een lijst: gewijzigd, een plek omhoog of omlaag, of weg. */
  const zetRij = (wat, i) => async (nu, plek = i) => { const l = mijn.f[wat].filter((_, n) => n !== i); if (nu) l.splice(plek, 0, nu); await wijzig({ [wat]: l }); };
  function schuift(form, lees, zet, i, terug) {
    form.addEventListener("click", (e) => {
      const s = e.target.closest("[data-schuif]"), weg = e.target.closest(".vl-schuif [data-weg]"); if ((!s && !weg) || (s && !form.reportValidity())) return;
      void (async () => { try { await (weg ? zet(null) : zet(lees(), i + Number(s.dataset.schuif))); terug(); } catch (err) { $(".error", form).textContent = err.message; } })();
    });
  }

  // ───────── De lijst ─────────
  const stand = (f) => (f.werkt ? (f.aantal === 1 ? "Staat aan, 1 keer ingevuld" : `Staat aan, ${f.aantal} keer ingevuld`) : f.aan ? "Staat aan, maar werkt nog niet" : "Staat uit");
  const uitleg = () => leeg("koop", "Laat klanten bestellen of iets aanvragen via je website. Je maakt hier een formulier en zet alleen de link op je site. Wat er binnenkomt, staat meteen bij je klanten en facturen.", '<button type="button" class="primary" data-bdoe="nieuw">Formulier maken</button>');
  async function lijst() {
    titel.textContent = "Bestelformulieren"; const { items } = await api("/api/bestelformulieren"); if (!items.length) return uitleg();
    return `<ul class="file-list" id="formulierLijst">${items.map((f) => rij(`data-formulier="${f.id}"`, stip(f.bedrijf) + esc(f.titel), stand(f), "", SOORTEN[f.soort].icoon)).join("")}</ul><div class="row-actions"><button type="button" class="ghost" data-bdoe="nieuw">Formulier erbij</button></div>`;
  }
  function nieuw() {
    const form = venster(`<h3>Wat mag je klant doen?</h3><ul class="file-list hele-regels">${Object.entries(SOORTEN).map(([id, s]) => rij(`data-soort-formulier="${id}"`, s.naam, s.uitleg, "", s.icoon)).join("")}</ul>`);
    $("ul", form).onclick = (e) => {
      const soort = e.target.closest("[data-soort-formulier]")?.dataset.soortFormulier; if (!soort) return;
      venster(`<h3>Hoe heet het formulier?</h3><label>Naam<input name="titel" required maxlength="100" autocomplete="off" value="${SOORTEN[soort].naam}"><small>Dit ziet je klant bovenaan. Je kunt het later wijzigen.</small></label>`, { knop: "Verder", daarna: async () => {}, bewaar: async (f) => { const r = await api("/api/bestelformulieren", { method: "POST", body: { soort, titel: f.titel.value } }); return () => ga(`bestelformulier/${r.id}`); } }).elements.titel.select();
    };
  }

  // ───────── Eén formulier ─────────
  const telt = (n, een, meer) => (n === 1 ? een : meer);
  async function scherm(id) {
    const f = (mijn.f = await api(`/api/bestelformulieren/${id}`)), koop = f.soort === "bestelling"; st.van = f.bedrijf; titel.textContent = f.titel;
    const velden = ["Naam", "Mail", f.velden.telefoon !== "niet" && "Telefoon", f.velden.adres !== "niet" && "Adres", (f.velden.bedrijf !== "niet" || f.wie === "bedrijven") && "Bedrijf"].filter(Boolean).join(", "), n = f.dingen.length;
    const wie = f.wie === "bedrijven" ? ["Alleen voor bedrijven", f.kor ? "" : "Prijzen zonder btw"] : ["Voor iedereen", f.kor ? "" : "Prijzen met btw"];
    const kop = !f.linksAan ? `<p class="klant-link"><b>${f.linksRegel ? "Links staan niet aan" : "Zet eerst links aan"}</b><span>${f.linksRegel ? "Een regel van je cloud of je groep staat links naar buiten niet toe." : me().owner ? "Links naar buiten staan in je cloud nog uit. Zonder link kan niemand het formulier openen." : "De eigenaar van de cloud kan het aanzetten."}</span></p>`
      : f.werkt ? '<p class="klant-link"><b>Staat aan</b><span>Iedereen met de link kan het invullen. Zet de link op je website, in je mail of op een kaartje.</span></p>'
      : f.aan ? '<p class="klant-link"><b>Staat aan, maar werkt nog niet</b><span>Er mist nog iets. Tot dan ziet je klant dat het formulier gesloten is.</span></p>'
      : `<p class="klant-link"><b>Staat uit</b><span>${f.mist.length ? "Vul eerst aan wat er mist. Daarna kun je het aanzetten." : "Klaar om aan te zetten. Bekijk het eerst zoals je klant het ziet."}</span></p>`;
    return `${kop}<div class="werk-acties">${f.linksAan ? `<a class="btn ghost" href="${esc(new URL(f.url).pathname)}">${icoon("oog")}Bekijken</a>` : ""}${!f.linksAan ? (me().owner && !f.linksRegel ? '<button type="button" class="primary" data-bdoe="linksaan">Links aanzetten</button>' : "") : f.werkt ? `<button type="button" class="primary" data-bdoe="deel">${icoon("delen")}Delen</button>` : f.aan ? "" : `<button type="button" class="primary" data-bdoe="aan" ${f.mist.length ? "disabled" : ""}>${icoon("aanuit")}Aanzetten</button>`}</div>
      ${f.mist.length ? `<ul class="file-list factuur-mis">${f.mist.map((m) => rij(m.waar === "bedrijf" ? 'data-fdoe="bedrijf"' : 'data-bdoe="dingen"', esc(m.tekst), "", "", "let-op")).join("")}</ul>` : ""}
      <ul class="file-list" id="formulierDelen">${rij('data-bdoe="dingen"', "Producten en diensten", n ? telt(n, "Eén in de lijst", `${n} in de lijst`) : koop ? "Nog leeg" : "Leeg, je klant schrijft zelf wat hij zoekt", "", "pakket")}
      ${rij('data-bdoe="wie"', wie[0], [wie[1], koop && f.wie === "iedereen" ? (f.bedenktijd ? "14 dagen bedenktijd" : "zonder bedenktijd") : ""].filter(Boolean).join(", "), "", "personen")}
      ${rij('data-bdoe="velden"', "Wat je klant invult", [velden, f.vragen.length ? telt(f.vragen.length, "1 eigen vraag", `${f.vragen.length} eigen vragen`) : ""].filter(Boolean).join(", "), "", "lijst")}
      ${koop ? rij('data-bdoe="leveren"', "Leveren", f.leveren.length ? esc(f.leveren.map((l) => l.naam).join(", ")) : "Je klant kiest niets", "", "verhuis") : ""}
      ${rij('data-bdoe="teksten"', "Teksten", f.voorwaarden ? "Met je voorwaarden" : "Uitleg, bedankje en voorwaarden", "", "tekst")}
      ${rij('data-bdoe="meer"', "Naam en grens", telt(f.perDag, "Hooguit één per dag", `Hooguit ${f.perDag} per dag`), "", "instellingen")}</ul>
      <div class="row-actions"><button type="button" class="ghost" data-bdoe="lijst">Bestellingen</button>${f.aan ? '<button type="button" class="ghost" data-bdoe="uit">Uitzetten</button>' : ""}</div>`;
  }

  // ───────── Aanzetten en delen ─────────
  function linksaan() {
    venster(`<h3>Links aanzetten</h3><p>Dit staat nog uit, zodat er nooit per ongeluk iets openbaar wordt. Zet het één keer aan met je wachtwoord.</p><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>`, {
      knop: "Aanzetten", bewaar: async (f) => { await api("/api/security/file-links", { method: "POST", body: { open: true, password: f.password.value, code: f.code.value } }); },
    });
  }
  const kopie = async () => { await navigator.clipboard.writeText(mijn.f.url); };
  function deel() {
    const f = mijn.f, form = venster(`<h3>Formulier delen</h3><p class="kopieer-link">${esc(f.url)}</p><div class="row-actions"><button type="button" class="ghost" data-kopie>${icoon("kopieer")}Link kopiëren</button>${navigator.share ? `<button type="button" class="ghost" data-stuur>${icoon("delen")}Versturen</button>` : ""}</div>
      <details class="geld-uitleg" open><summary>Op je website zetten</summary><p>Maak op je website een knop, bijvoorbeeld met de tekst Bestellen, en plak deze link als het adres van de knop. Dat kan bij elke websitebouwer. Meer is er niet nodig.</p></details>
      <details class="geld-uitleg"><summary>Op papier of in je winkel</summary><p>Laat je klant deze code scannen met de camera van zijn telefoon.</p><img class="bestel-qr" src="${pad("/qr.svg")}" alt="Code om te scannen" width="180" height="180"><p><a class="btn ghost" href="${pad("/qr.svg")}" download="bestelformulier.svg">${icoon("download")}Code opslaan</a></p></details>`);
    $("[data-kopie]", form).onclick = async (e) => { const knop = e.currentTarget; try { await kopie(); knop.lastChild.textContent = "Gekopieerd"; } catch { $(".error", form).textContent = "Kopiëren lukte niet. Houd de link hierboven ingedrukt om hem te kopiëren."; } };
    if ($("[data-stuur]", form)) $("[data-stuur]", form).onclick = () => navigator.share({ title: f.titel, url: f.url }).catch(() => {});
  }

  // ───────── Producten en diensten ─────────
  const metPrijs = () => mijn.f.wie === "iedereen" && !mijn.f.kor;
  const prijsVan = (d) => (d.prijs === null ? "Op aanvraag" : euro(d.prijs)), vastAls = (p) => { const btw = BTW[p.btw] ? p.btw : "hoog"; return { id: nieuwId(), naam: p.naam.slice(0, 120), uitleg: "", prijs: metPrijs() ? metBtw(p.prijs, btw) : p.prijs, btw, eenheid: p.eenheid, max: 100, op: false }; };
  async function dingen() {
    const f = mijn.f, vast = (await api("/api/producten")).items.filter((p) => !f.dingen.some((d) => d.naam === p.naam.slice(0, 120))).slice(0, MAX.dingen - f.dingen.length);
    venster(`<h3>Producten en diensten</h3>${f.dingen.length ? `<ul class="file-list">${f.dingen.map((d, i) => rij(`data-i="${i}"`, esc(d.naam), [d.op ? "Even niet te krijgen" : "", `Per ${EENHEID[d.eenheid].toLowerCase()}`, esc(d.uitleg)].filter(Boolean).join(" · "), prijsVan(d))).join("")}</ul>` : `<p class="muted">${f.soort === "bestelling" ? "Zet hier waar je klant uit kan kiezen." : "Laat dit leeg als je klant zelf mag schrijven wat hij zoekt. Of zet hier waar hij uit kan kiezen."}</p>`}
      <div class="row-actions">${f.dingen.length < MAX.dingen ? `<button type="button" class="ghost" data-i="${f.dingen.length}">Toevoegen</button>${vast.length ? `<button type="button" class="ghost" data-vast>${telt(vast.length, "Je vaste product overnemen", `Je ${vast.length} vaste producten overnemen`)}</button>` : ""}` : ""}</div>`, { vol: f.dingen.length > 6 });
    opent(ding); const v = $("[data-vast]", dlg); if (v) v.onclick = () => probeer(async () => { await wijzig({ dingen: [...f.dingen, ...vast.map(vastAls)] }); await terugNaar(dingen); });
  }
  /** Het scherm eronder bijwerken en het lijstje weer openen. */
  const terugNaar = async (wat) => { dlg.close(); await teken(); await probeer(wat); };
  function ding(i) {
    const f = mijn.f, oud = f.dingen[i], d = oud ?? { id: nieuwId(), naam: "", uitleg: "", prijs: null, btw: f.dingen.at(-1)?.btw ?? f.standaardBtw, eenheid: "stuk", max: 100, op: false }, koop = f.soort === "bestelling", zet = zetRij("dingen", i), terug = () => void terugNaar(dingen);
    const lees = () => { const e = form.elements, p = e.prijs.value.trim(); if (!p && koop) throw new Error("Vul een prijs in. Is het gratis, vul dan 0 in."); return { ...d, naam: e.naam.value, uitleg: e.uitleg.value, prijs: p ? leesEuro(p) : null, eenheid: e.eenheid.value, btw: e.btw?.value ?? d.btw, max: Number(e.max.value), op: e.op.checked }; };
    const form = venster(`<h3>${oud ? "Wijzigen" : "Product of dienst"}</h3><label>Naam<input name="naam" required maxlength="120" autocomplete="off" value="${esc(d.naam)}"></label><label>Uitleg (mag leeg blijven)<input name="uitleg" maxlength="300" autocomplete="off" value="${esc(d.uitleg)}"></label>
      <div class="row taak-rij"><label>${f.kor ? "Prijs" : metPrijs() ? "Prijs met btw" : "Prijs zonder btw"}<input name="prijs" inputmode="decimal" ${koop ? "required" : ""} value="${d.prijs === null ? "" : euro(d.prijs, false)}">${koop ? "" : "<small>Leeg is op aanvraag</small>"}</label><label>Per<select name="eenheid">${keuze(EENHEID, d.eenheid)}</select></label></div>
      <div class="row taak-rij">${f.kor ? "" : `<label>Btw<select name="btw">${keuze(BTW, d.btw)}</select></label>`}<label>Hooguit per keer<input type="number" name="max" min="1" max="9999" required value="${d.max}"></label></div><label class="check"><input type="checkbox" name="op" ${d.op ? "checked" : ""}>Even niet te krijgen</label>${oud ? schuifKnoppen(i, f.dingen.length - 1) : ""}`, { bewaar: async () => { await zet(lees()); return () => void probeer(dingen); } });
    if (oud) schuift(form, lees, zet, i, terug); else form.elements.naam.focus();
  }

  // ───────── Voor wie ─────────
  function wie() {
    const f = mijn.f, koop = f.soort === "bestelling";
    const form = venster(`<h3>Voor wie is het?</h3><label>Wie mag het invullen<select name="wie">${keuze({ iedereen: "Iedereen", bedrijven: "Alleen bedrijven" }, f.wie)}</select></label>${f.kor ? "" : `<p class="muted" data-uitleg></p>`}
      ${koop ? `<div data-bedenk><label class="check"><input type="checkbox" name="bedenktijd" ${f.bedenktijd ? "checked" : ""}>Je klant heeft 14 dagen bedenktijd</label><p class="muted">Dat is de wet voor wie als consument via internet koopt. Zet dit alleen uit voor maatwerk, iets dat snel bederft of iets op een vaste dag, zoals een workshop.</p></div>` : ""}`, {
      bewaar: async (e) => {
        const nu = e.wie.value, om = nu === f.wie || f.kor ? null : nu === "bedrijven" ? zonderBtw : metBtw;
        await wijzig({ wie: nu, ...(koop ? { bedenktijd: e.bedenktijd.checked } : {}), ...(om ? { dingen: f.dingen.map((d) => ({ ...d, prijs: d.prijs === null ? null : om(d.prijs, d.btw) })), leveren: f.leveren.map((l) => ({ ...l, prijs: om(l.prijs, "hoog") })) } : {}) });
        if (om && f.dingen.length) return () => zeg("Je prijzen zijn omgerekend. Kijk ze even na.");
      },
    });
    const pas = () => { const alle = form.elements.wie.value === "iedereen", u = $("[data-uitleg]", form); if (u) u.textContent = `${alle ? "Je klant ziet prijzen met btw." : "Je klant ziet prijzen zonder btw en vult de naam van zijn bedrijf in."}${alle === (f.wie === "iedereen") || !f.dingen.length ? "" : " We rekenen je prijzen om."}`; if (koop) $("[data-bedenk]", form).hidden = !alle; };
    form.elements.wie.onchange = pas; pas(); zonderToetsenbord(dlg);
  }

  // ───────── Wat je klant invult ─────────
  function velden() {
    const f = mijn.f, veld = (naam, tekst, lijst = VELD) => `<label>${tekst}<select name="${naam}">${keuze(lijst, f.velden[naam])}</select></label>`, uit = (e) => ({ telefoon: e.telefoon.value, adres: e.adres.value, bedrijf: e.bedrijf?.value ?? f.velden.bedrijf });
    const form = venster(`<h3>Wat je klant invult</h3><p class="muted">Naam en mailadres vragen we altijd.</p>${veld("telefoon", "Telefoonnummer")}${veld("adres", "Adres")}${f.wie === "bedrijven" ? "" : veld("bedrijf", "Bedrijf")}
      ${f.vragen.length ? `<ul class="file-list">${f.vragen.map((q, i) => rij(`data-i="${i}"`, esc(q.tekst), SOORT[q.soort] + (q.verplicht ? "" : " · mag leeg blijven"), "", "vraag")).join("")}</ul>` : ""}${f.vragen.length < MAX.vragen ? `<div class="row-actions"><button type="button" class="ghost" data-i="${f.vragen.length}">Eigen vraag erbij</button></div>` : ""}`, { bewaar: async (e) => { await wijzig({ velden: uit(e) }); } });
    zonderToetsenbord(dlg); opent(async (i) => { await wijzig({ velden: uit(form.elements) }); vraag(i); }); // wat je al koos, blijft staan
  }
  function vraag(i) {
    const l = mijn.f.vragen, oud = l[i], zet = zetRij("vragen", i), form = venster(`<h3>${oud ? "Vraag wijzigen" : "Eigen vraag"}</h3>${vraagVelden(esc, oud ?? eenVraag("tekst", "", false))}${oud ? schuifKnoppen(i, l.length - 1) : ""}`, { bewaar: async () => { await zet(lees()); return () => velden(); } }), lees = vraagBij(form);
    if (oud) schuift(form, lees, zet, i, () => void terugNaar(velden)); else form.elements.tekst.focus();
  }

  // ───────── Leveren ─────────
  function leveren() {
    const f = mijn.f;
    venster(`<h3>Leveren</h3>${f.leveren.length ? `<ul class="file-list">${f.leveren.map((l, i) => rij(`data-i="${i}"`, esc(l.naam), l.adres ? "Je klant vult een adres in" : "Zonder adres", l.prijs ? euro(l.prijs) : "Gratis")).join("")}</ul>` : '<p class="muted">Laat je klant kiezen tussen bijvoorbeeld ophalen en bezorgen. Leeg laten kan ook.</p>'}${f.leveren.length < MAX.leveren ? `<div class="row-actions"><button type="button" class="ghost" data-i="${f.leveren.length}">Toevoegen</button></div>` : ""}`);
    opent(levering);
  }
  function levering(i) {
    const f = mijn.f, oud = f.leveren[i], d = oud ?? { naam: "", prijs: 0, adres: true }, zet = zetRij("leveren", i), lees = () => { const e = form.elements; return { naam: e.naam.value, prijs: e.prijs.value.trim() ? leesEuro(e.prijs.value) : 0, adres: e.adres.checked }; };
    const form = venster(`<h3>${oud ? "Wijzigen" : "Manier van leveren"}</h3><label>Naam<input name="naam" required maxlength="120" autocomplete="off" placeholder="Bijvoorbeeld Bezorgen in Utrecht" value="${esc(d.naam)}"></label><label>${f.kor ? "Kosten" : f.wie === "iedereen" ? "Kosten met btw" : "Kosten zonder btw"}<input name="prijs" inputmode="decimal" value="${d.prijs ? euro(d.prijs, false) : ""}"><small>Leeg is gratis</small></label><label class="check"><input type="checkbox" name="adres" ${d.adres ? "checked" : ""}>Hiervoor is een adres nodig</label>${oud ? schuifKnoppen(i, f.leveren.length - 1) : ""}`, { bewaar: async () => { await zet(lees()); return () => leveren(); } });
    if (oud) schuift(form, lees, zet, i, () => void terugNaar(leveren)); else form.elements.naam.focus();
  }

  // ───────── Teksten, naam en grens ─────────
  function teksten() {
    const f = mijn.f, koop = f.soort === "bestelling";
    venster(`<h3>Teksten</h3><p class="muted">Alles mag leeg blijven.</p><label>Uitleg bovenaan<textarea name="uitleg" rows="2" maxlength="2000">${esc(f.uitleg)}</textarea></label><label>Hoe het daarna gaat<textarea name="daarna" rows="2" maxlength="500" placeholder="${koop ? "Bijvoorbeeld Je bestelling staat vrijdag voor je klaar." : "Bijvoorbeeld Je krijgt binnen twee dagen een voorstel."}">${esc(f.daarna)}</textarea></label>
      <label>Je voorwaarden<textarea name="voorwaarden" rows="3" maxlength="20000">${esc(f.voorwaarden)}</textarea><small>Je klant vinkt aan dat hij akkoord is voordat hij verstuurt.</small></label>`, { bewaar: async (e) => { await wijzig({ uitleg: e.uitleg.value, daarna: e.daarna.value, voorwaarden: e.voorwaarden.value }); } });
    zonderToetsenbord(dlg);
  }
  function meer() {
    const f = mijn.f, form = venster(`<h3>Naam en grens</h3><label>Naam<input name="titel" required maxlength="100" value="${esc(f.titel)}"></label><label>Hooguit per dag<input type="number" name="perDag" min="1" max="500" required value="${f.perDag}"><small>Zo loopt je lijst niet vol als iemand er misbruik van maakt.</small></label><div class="row-actions"><button type="button" class="ghost" data-adres>${icoon("link")}Een nieuwe link</button></div>`, {
      wegTekst: "Weggooien", daarna: async () => { if (mijn.f) await teken(); }, bewaar: async (e) => { await wijzig({ titel: e.titel.value, perDag: Number(e.perDag.value) }); },
      weg: async () => { if (!confirm("Dit formulier weggooien? De link werkt dan niet meer. Wat er al binnenkwam, blijft staan.")) return false; await api(pad(), { method: "DELETE" }); mijn.f = null; return () => ga("bestelformulieren"); },
    });
    $("[data-adres]", form).onclick = () => { if (!confirm("De link krijgt een ander adres. De oude werkt dan meteen niet meer, ook niet op je website. Doorgaan?")) return; dlg.close(); void probeer(async () => { await api(pad("/adres"), { method: "POST", body: {} }); await teken(); zeg("De nieuwe link is klaar. Zet hem ook op je website."); }); };
    zonderToetsenbord(dlg);
  }

  const DOE = {
    nieuw, linksaan, deel, dingen, wie, velden, leveren, teksten, meer,
    aan: async () => { await wijzig({ aan: true }); await teken(); deel(); },
    uit: async () => { await wijzig({ aan: false }); await teken(); zeg("Het formulier staat uit. Je klant ziet dat het gesloten is.", () => wijzig({ aan: true })); },
  };
  return { lijst, scherm, nieuw, uitleg, tik(d) { if (d.formulier) ga(`bestelformulier/${d.formulier}`); else if (DOE[d.bdoe]) void probeer(() => DOE[d.bdoe]()); else return false; return true; } };
}
