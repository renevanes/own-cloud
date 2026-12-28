import { icoon } from "/shared/iconen.js";
import { euro, kilometers, leesEuro, uurTekst } from "/shared/werkgetallen.js";
import { createBetaallink } from "./betaallink.js";
import { zonderToetsenbord } from "./ruimte.js";
import { createOudeFacturen } from "./oudefacturen.js";
import { dagTekst, dagVan } from "./taken.js";

const HEEL = 10_000, EENHEID = { uur: "Uur", stuk: "Stuk", dag: "Dag", maand: "Maand", km: "Kilometer" };
const BTW = { hoog: "21% btw", laag: "9% btw", nul: "0% btw", verlegd: "Btw verlegd", eu: "Naar een ander EU-land, 0%", export: "Buiten de EU, 0%", vrij: "Vrijgesteld van btw" };
const LANDEN = ["NL", "BE", "DE", "FR", "LU", "AT", "BG", "CY", "CZ", "DK", "EE", "ES", "FI", "GR", "HR", "HU", "IE", "IT", "LT", "LV", "MT", "PL", "PT", "RO", "SE", "SI", "SK", "GB", "CH", "NO", "US"];
const vandaag = () => dagVan(new Date());

/** 2,5 of 2:30 naar tienduizendsten. */
function leesAantal(s) {
  const t = String(s).trim(), klok = /^(-?)(\d{1,5}):([0-5]\d)$/.exec(t);
  if (klok) return (klok[1] ? -1 : 1) * Math.round((Number(klok[2]) + Number(klok[3]) / 60) * HEEL);
  const n = Number(t.replace(",", ".")); if (!t || !Number.isFinite(n) || !n || Math.abs(n) > 1e5) throw new Error("Vul een aantal in, zoals 3 of 2,5");
  return Math.round(n * HEEL);
}
const aantalTekst = (r) => (r.eenheid === "uur" && r.aantal % 100 ? `${r.aantal < 0 ? "-" : ""}${uurTekst(Math.round((Math.abs(r.aantal) * 60) / HEEL))}` : (r.aantal / HEEL).toLocaleString("nl-NL", { maximumFractionDigits: 2, useGrouping: false }));
const regelBedrag = (r) => Math.sign(r.aantal) * Math.round((Math.abs(r.aantal) * r.prijs) / HEEL);

/** Het deel Facturen van Werk (src/facturen): de lijst, een factuur, en de vensters erbij. */
export function createFacturen({ api, esc, st, stip, naarBedrijf, naam, zeg, leeg, rij, venster, dlg, klantKeuze, ga, teken, perBlad, probeer, titel, afrekenen, klantVenster }, delen) {
  const $ = (s, el = document) => el.querySelector(s);
  const mijn = { wat: "alles", blad: 0, f: null, b: null };
  let offertes; const oud = createOudeFacturen({ api, esc, zeg, venster, dlg, ga, teken });
  const betaal = createBetaallink({ api, esc, zeg, venster, dlg, teken, probeer });
  const land = (c) => new Intl.DisplayNames(["nl-NL"], { type: "region" }).of(c);
  const keuze = (lijst, nu) => Object.entries(lijst).map(([id, l]) => `<option value="${id}" ${id === String(nu) ? "selected" : ""}>${l}</option>`).join("");
  const datum = (d) => dagTekst(d);

  // ───────── De lijst ─────────
  function toestand(f) {
    if (!f.definitief) return f.soort === "credit" ? "Creditfactuur, nog niet definitief" : "Nog niet definitief";
    if (f.soort === "credit") return "Creditfactuur";
    if (f.gecrediteerd >= f.incl && f.incl) return "Gecrediteerd";
    if (f.open <= 0) return "Betaald";
    return f.vervalt < vandaag() ? `Te laat, moest ${datum(f.vervalt)} betaald zijn` : f.betaald ? `Deels betaald, nog ${euro(f.open)}` : `Uiterlijk ${datum(f.vervalt)}`;
  }
  const factuurRij = (f, metKlant) => rij(`data-factuur="${f.id}"`, stip(f.bedrijf) + esc(metKlant ? naam(f.klant) || "Klant" : f.nummer ?? "Concept"), [metKlant ? esc(f.nummer ?? "") : f.datum ? datum(f.datum) : "", toestand(f)].filter(Boolean).join(" · "), euro(f.soort === "credit" ? -f.incl : f.incl), f.definitief ? "" : "schrijf");
  async function lijst(klant) {
    const n = Math.max(3, perBlad() - (klant ? 2 : 1)), vraag = (wat) => api(`/api/facturen?wat=${wat}&vandaag=${vandaag()}&aantal=${n}&vanaf=${mijn.blad * n}${klant ? `&klant=${klant}` : ""}`);
    const [r, b] = await Promise.all([vraag(klant ? "alles" : mijn.wat), st.bedrijven.length && !st.bedrijf ? { compleet: true } : api("/api/facturen/bedrijf")]); mijn.b = b; // in Alles hoort elke factuur bij zijn eigen bedrijf
    if (!r.items.length && mijn.blad) { mijn.blad = 0; return lijst(klant); }
    const s = r.stand, bladen = Math.max(1, Math.ceil(r.totaal / n)), eerst = b.compleet ? "" : rij('data-fdoe="bedrijf"', "Vul eerst je bedrijf in", "Adres, KVK-nummer, btw-nummer en IBAN", "", "bedrijf");
    if (!s.alles) return `${klant || b.compleet ? "" : `<ul class="file-list">${eerst}</ul>`}${leeg("bon", klant ? "Nog geen facturen voor deze klant." : "Nog geen facturen. Je uren en ritten zet je er met één tik op.", `<button type="button" class="primary" data-fdoe="nieuw">Factuur maken</button><button type="button" class="ghost" data-odoe="${klant ? "nieuw" : "lijst"}">${klant ? "Offerte maken" : "Offertes"}</button>${klant ? "" : '<button type="button" class="ghost" data-bdoe="lijst">Bestellingen</button>'}`)}`;
    const tegel = (wat, getal, sub) => `<button type="button" class="werk-tegel" data-fwat="${wat}" aria-pressed="${mijn.wat === wat}"><b>${getal}</b><small>${sub}</small></button>`;
    return `${klant ? "" : `<div class="werk-tegels">${tegel("open", euro(s.open), s.aantalTelaat ? `Open, waarvan ${euro(s.telaat)} te laat` : "Nog te ontvangen")}${tegel("concept", s.concepten, "Nog niet definitief")}</div>`}
      <ul class="file-list" id="factuurLijst">${klant ? "" : eerst}${r.items.map((f) => factuurRij(f, !klant)).join("") || `<li class="files-empty">Niets in deze lijst.</li>`}</ul>
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-fblad="-1" ${mijn.blad ? "" : "disabled"}>Vorige</button><span class="muted">${mijn.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-fblad="1" ${mijn.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
      ${klant ? `<div class="row-actions"><button type="button" class="ghost" data-fdoe="nieuw">Factuur maken</button><button type="button" class="ghost" data-odoe="nieuw">Offerte maken</button></div>` : `<div class="row-actions">${mijn.wat !== "alles" ? `<button type="button" class="ghost" data-fwat="alles">Alle facturen</button>` : ""}<button type="button" class="ghost" data-odoe="lijst">Offertes</button><button type="button" class="ghost" data-bdoe="lijst">Bestellingen</button><button type="button" class="ghost" data-odoe="herhalen">Herhalen</button></div>`}`;
  }

  // ───────── Eén factuur ─────────
  /** De regels, ook van een offerte of een herhaling. Met `data` kun je erop tikken. */
  const regelRijen = (f, data = "", min = 1) => f.regels.map((r, i) => `<li>${data ? `<button type="button" class="file-row" ${data}="${i}">` : '<div class="file-row">'}<span class="grow"><b>${esc(r.tekst) || "Zonder omschrijving"}</b><small>${aantalTekst(r)} × ${euro(r.met ?? r.prijs)}${f.kor ? "" : ` · ${r.met === undefined ? BTW[r.btw] : `met ${BTW[r.btw]}`}`}</small></span><span class="werk-getal">${euro(min * (f.bedragen?.[i] ?? regelBedrag(r)))}</span>${data ? "</button>" : "</div>"}</li>`).join("");
  const somHtml = (f, min = 1) => `<dl class="factuur-som">${f.kor ? "" : `<div><dt>Zonder btw</dt><dd>${euro(min * f.excl)}</dd></div><div><dt>Btw</dt><dd>${euro(min * f.btw)}</dd></div>`}<div><dt>Totaal</dt><dd>${euro(min * f.incl)}</dd></div></dl>`;
  async function scherm(id) {
    const f = (mijn.f = await api(`/api/facturen/${id}`)), credit = f.soort === "credit", vast = !!f.definitief, min = credit ? -1 : 1;
    st.van = f.bedrijf; titel.textContent = f.nummer ?? (credit ? "Creditfactuur" : "Nieuwe factuur");
    const regels = regelRijen(f, vast ? "" : "data-regel", min), som = somHtml(f, min);
    const wie = `<ul class="file-list factuur-kop">${rij(vast ? `data-klant="${f.klant}"` : 'data-fdoe="klant"', esc(f.aan.naam), esc([f.aan.straat, f.aan.plaats].filter(Boolean).join(", ")) || "Adres invullen", "", "bedrijf")}
      ${vast ? "" : rij('data-fdoe="gegevens"', f.datum ? datum(f.datum) : "Datum van vandaag", [credit ? `Bij factuur ${esc(f.creditVan?.nummer ?? "")}` : f.dagen === 1 ? "Binnen één dag betalen" : `Binnen ${f.dagen} dagen betalen`, f.kenmerk && esc(f.kenmerk)].filter(Boolean).join(" · "), "", "agenda")}</ul>`;
    if (vast) betaal.kijk(f);
    if (vast) return `<p class="factuur-stand${f.open > 0 && f.vervalt < vandaag() ? " laat" : ""}"><b>${euro(min * f.incl)}</b><span>${toestand(f)}</span></p>${f.herinnerd.length ? `<p class="muted werk-kort">${f.herinnerd.length === 1 ? "Eén herinnering gestuurd" : `${f.herinnerd.length} herinneringen gestuurd`}, de laatste ${datum(f.herinnerd.at(-1))}.</p>` : ""}
      <div class="werk-acties"><button type="button" class="ghost" data-fdoe="bekijk" ${f.oud && !f.oud.pdf ? "hidden" : ""}>${icoon("oog")}Bekijken</button><button type="button" class="ghost" data-fdoe="${f.open > 0 && f.vervalt < vandaag() ? "herinner" : "mail"}">${icoon("mail")}${f.open > 0 && f.vervalt < vandaag() ? "Herinneren" : "Mailen"}</button>${f.open > 0 ? `<button type="button" class="primary" data-fdoe="betaald">${icoon("vink")}Betaald</button>` : ""}</div>
      ${wie}<ul class="file-list">${regels}</ul>${som}
      <ul class="file-list">${f.creditVan ? rij(`data-factuur="${f.creditVan.id}"`, `Bij factuur ${esc(f.creditVan.nummer)}`, datum(f.creditVan.datum), "", "bon") : ""}${f.credits.map((c) => rij(`data-factuur="${c.id}"`, c.nummer ? `Creditfactuur ${esc(c.nummer)}` : "Creditfactuur, nog niet definitief", "", euro(-c.incl), "terugdraai")).join("")}${f.betalingen.map((b) => rij(`data-betaling="${b.id}"`, "Ontvangen", datum(b.dag), euro(b.bedrag), "vink")).join("")}</ul>
      <div class="row-actions"><a class="btn ghost" href="/api/facturen/${f.id}/pdf?download=1" download="${esc(f.nummer)}.pdf" ${f.oud && !f.oud.pdf ? "hidden" : ""}>Pdf</a>${f.oud ? `<button type="button" class="ghost" data-fdoe="oudweg">Weghalen</button>` : `<a class="btn ghost" href="/api/facturen/${f.id}/efactuur" download="${esc(f.nummer)}.xml">E-factuur</a>`}${f.open > 0 && !f.oud ? `<button type="button" class="ghost" data-fdoe="link">Betaallink</button>` : ""}<button type="button" class="ghost" data-opklantpagina="${f.klant} factuur ${f.id}">Op klantpagina zetten</button>${credit || f.gecrediteerd >= f.incl ? "" : `<button type="button" class="ghost" data-fdoe="credit">Crediteren</button>`}${credit ? "" : `<button type="button" class="ghost" data-fdoe="herhalen">Herhalen</button>`}</div>`;
    const c = f.controle;
    return `${wie}<ul class="file-list" id="factuurRegels">${regels}</ul>
      <div class="row-actions"><button type="button" class="ghost" data-fdoe="regel">Regel erbij</button>${credit ? "" : `<button type="button" class="ghost" data-fdoe="uren">Uren erbij</button>`}</div>${som}
      ${c.fouten.length ? `<ul class="file-list factuur-mis">${c.fouten.filter((x) => x.waar !== "factuur" || f.regels.length).map((x) => rij(`data-fdoe="${x.waar === "factuur" ? "gegevens" : x.waar}"`, esc(x.tekst), "", "", "let-op")).join("")}</ul>` : c.let.map((t) => `<p class="note">${esc(t)}</p>`).join("")}
      <div class="row-actions factuur-klaar"><button type="button" class="ghost danger icoonknop" data-fdoe="weg" aria-label="Weggooien">${icoon("prullenbak")}</button><button type="button" class="ghost" data-fdoe="bekijk">Voorbeeld</button><button type="button" class="primary" data-fdoe="definitief" ${c.fouten.length ? "disabled" : ""}>${icoon("vink")}Definitief maken</button></div>`;
  }
  /** Meteen met het antwoord verder: wie snel een tweede regel toevoegt, is de eerste dan niet kwijt. */
  const wijzig = async (body) => { mijn.f = await api(`/api/facturen/${mijn.f.id}`, { method: "PATCH", body }); };

  const factuurDoel = () => ({ regels: mijn.f.regels, kor: mijn.f.kor, bewaar: (regels) => wijzig({ regels }) });
  /** Een regel van een factuur, een offerte of een herhaling: `f` zegt welke regels er zijn en hoe je ze bewaart. */
  async function regelVenster(f, i) {
    const nieuw = i === undefined, producten = nieuw ? (await api("/api/producten")).items : [], r = nieuw ? { tekst: "", aantal: HEEL, eenheid: "stuk", prijs: 0, btw: f.regels.at(-1)?.btw ?? mijn.b?.standaardBtw ?? "hoog" } : f.regels[i];
    const form = venster(`<h3>${nieuw ? "Regel erbij" : "Regel wijzigen"}</h3>${producten.length ? `<label>Vast product of dienst<select name="product"><option value="">Zelf invullen</option>${producten.map((p, n) => `<option value="${n}">${esc(p.naam)}, ${euro(p.prijs)}</option>`).join("")}</select></label>` : ""}<label>Omschrijving<textarea name="tekst" rows="2" maxlength="2000" required>${esc(r.tekst)}</textarea>${f.hulp ? `<small>${f.hulp}</small>` : ""}</label>
      <div class="row taak-rij"><label>Aantal<input name="aantal" inputmode="decimal" required value="${aantalTekst(r)}"></label><label>Eenheid<select name="eenheid">${keuze(EENHEID, r.eenheid)}</select></label></div>
      <div class="row taak-rij"><label><span id="regelPrijs">${r.met === undefined ? "Prijs zonder btw" : "Prijs met btw"}</span><input name="prijs" inputmode="decimal" required value="${r.prijs ? euro(r.met ?? r.prijs, false) : ""}"></label>${f.kor ? "" : `<label>Btw<select name="btw">${keuze(BTW, r.btw)}</select></label>`}</div>${f.kor ? "" : `<label class="check"><input type="checkbox" name="met" ${r.met === undefined ? "" : "checked"}>De prijs is met btw</label>`}${r.bron ? `<p class="muted">Haal je deze regel weg, dan staan de uren, ritten of bonnen weer open.</p>` : ""}${nieuw ? `<label class="check"><input type="checkbox" name="vast">Bewaren als vast product of dienst</label>` : ""}`, {
      weg: nieuw ? null : async () => { await f.bewaar(f.regels.filter((_, n) => n !== i)); }, wegTekst: "Weghalen",
      bewaar: async (e) => { const { met: _, ...oud } = r, prijs = leesEuro(e.prijs.value), n = { ...oud, tekst: e.tekst.value, aantal: e.aantal.value === aantalTekst(r) ? r.aantal : leesAantal(e.aantal.value), eenheid: e.eenheid.value, prijs, btw: e.btw?.value ?? r.btw, ...((e.met ? e.met.checked : r.met !== undefined) ? { met: prijs } : {}) }; await f.bewaar(nieuw ? [...f.regels, n] : f.regels.map((x, k) => (k === i ? n : x))); if (e.vast?.checked) await api(`/api/producten/${crypto.randomUUID()}`, { method: "PUT", body: { naam: n.tekst.trim().slice(0, 200), eenheid: n.eenheid, prijs: n.met === undefined ? n.prijs : Math.round((n.met * 100) / (100 + ({ hoog: 21, laag: 9 }[n.btw] ?? 0))), btw: n.btw } }); },
    });
    const p = form.elements.product, met = form.elements.met; if (met) met.onchange = () => { $("#regelPrijs", form).textContent = met.checked ? "Prijs met btw" : "Prijs zonder btw"; };
    if (p) p.onchange = () => { const x = producten[p.value], e = form.elements; e.vast.closest("label").hidden = !!x; if (!x) return; e.vast.checked = false; e.tekst.value = x.naam; e.eenheid.value = x.eenheid; e.prijs.value = euro(x.prijs, false); if (e.btw) e.btw.value = x.btw; if (e.met?.checked) e.met.click(); };
    if (nieuw && !p) form.elements.tekst.focus(); else zonderToetsenbord(dlg);
  }
  function gegevens() {
    const f = mijn.f, credit = f.soort === "credit";
    venster(`<h3>Gegevens van de factuur</h3><div class="row taak-rij"><label>Factuurdatum<input type="date" name="datum" value="${f.datum ?? ""}"><small>Leeg is de dag waarop je hem definitief maakt.</small></label>${credit ? "" : `<label>Dagen om te betalen<input type="number" name="dagen" min="0" max="365" required value="${f.dagen}"></label>`}</div>
      <div class="row taak-rij"><label>Geleverd van<input type="date" name="van" value="${f.van ?? ""}"></label><label>Tot en met<input type="date" name="tot" value="${f.tot ?? ""}"></label></div>
      <label>Kenmerk van je klant<input name="kenmerk" maxlength="200" value="${esc(f.kenmerk)}" placeholder="Bijvoorbeeld een inkoopnummer"></label>
      <label>Tekst onder de factuur<textarea name="tekst" rows="2" maxlength="4000">${esc(f.tekst)}</textarea></label>
      ${credit ? `<label class="check"><input type="checkbox" name="heropen" ${f.heropen ? "checked" : ""}>Uren en ritten weer openzetten</label>` : ""}`, {
      bewaar: async (e) => { await wijzig({ datum: e.datum.value || null, ...(credit ? { heropen: e.heropen.checked } : { dagen: Number(e.dagen.value) }), van: e.van.value || null, tot: e.tot.value || null, kenmerk: e.kenmerk.value, tekst: e.tekst.value }); },
    });
    zonderToetsenbord(dlg);
  }
  const adresVelden = (x) => `<label>Straat en huisnummer<input name="straat" maxlength="200" autocomplete="off" value="${esc(x.straat)}"></label><div class="row taak-rij"><label>Postcode<input name="postcode" maxlength="20" value="${esc(x.postcode)}"></label><label>Plaats<input name="plaats" maxlength="100" value="${esc(x.plaats)}"></label></div>`;
  const landVeld = (nu) => `<label>Land<select name="land">${LANDEN.map((c) => `<option value="${c}" ${c === nu ? "selected" : ""}>${land(c)}</option>`).join("")}</select></label>`;
  const adresUit = (e) => ({ straat: e.straat.value, postcode: e.postcode.value, plaats: e.plaats.value });
  /** `taal`: zet de taal van je klant ook op wat er nu open staat. */
  async function klantGegevens(id, taal) {
    const x = await api(`/api/klanten/${id}/factuur`);
    venster(`<h3>${esc(naam(id))} op de factuur</h3>${adresVelden(x)}<div class="row taak-rij">${landVeld(x.land)}<label>Btw-nummer<input name="btw" maxlength="40" value="${esc(x.btw)}"></label></div>
      <details><summary>Meer keuzes</summary><div class="row taak-rij"><label>Ter attentie van<input name="tav" maxlength="200" value="${esc(x.tav)}"></label><label>KVK-nummer<input name="kvk" maxlength="40" value="${esc(x.kvk)}"></label></div>
      <label>Mailadres voor facturen<input name="mail" type="email" maxlength="320" value="${esc(x.mail)}"></label>
      <div class="row taak-rij"><label>Btw<select name="btwSoort">${keuze({ "": "Zoals altijd", ...BTW }, x.btwSoort ?? "")}</select></label><label>Taal<select name="taal">${keuze({ nl: "Nederlands", en: "Engels" }, x.taal)}</select></label></div>
      <div class="row taak-rij"><label>Dagen om te betalen<input name="dagen" type="number" min="0" max="365" placeholder="Zoals altijd" value="${x.dagen ?? ""}"></label><label>Vast kenmerk<input name="kenmerk" maxlength="200" value="${esc(x.kenmerk)}"></label></div></details>`, {
      vol: true, bewaar: async (e) => { await api(`/api/klanten/${id}/factuur`, { method: "PUT", body: { ...adresUit(e), land: e.land.value, btw: e.btw.value, tav: e.tav.value, kvk: e.kvk.value, mail: e.mail.value, btwSoort: e.btwSoort.value || null, taal: e.taal.value, dagen: e.dagen.value ? Number(e.dagen.value) : null, kenmerk: e.kenmerk.value } }); await taal(e.taal.value); },
    });
    zonderToetsenbord(dlg);
  }

  // ───────── Beginnen ─────────
  /** Met open uren of ritten: kies tot wanneer. Zonder: meteen een lege factuur. `alleenOpen`: laat bij het kiezen alleen klanten met open uren zien. */
  async function nieuw(id, alleenOpen) {
    const open = st.klanten.filter((k) => k.openMinuten), anders = st.klanten.filter((k) => k.status !== "archief");
    if (!id && alleenOpen && open.length === 1) id = open[0].id;
    if (!id && alleenOpen && !open.length) return zeg("Er staan geen open uren.");
    if (!id) {
      if (!anders.length) { zeg("Maak eerst een klant."); return klantVenster(); }
      const keus = alleenOpen ? open : [...open, ...anders.filter((k) => !k.openMinuten)];
      if (keus.length > 6) return venster(`<h3>Voor welke klant?</h3><label>Klant<select name="klant" required>${klantKeuze("", "Kies een klant")}</select></label>`, { knop: "Verder", bewaar: async (e) => { const k = e.klant.value; return () => probeer(() => nieuw(k)); } });
      venster(`<h3>Voor welke klant?</h3><ul class="file-list">${keus.map((k) => rij(`data-voor="${k.id}"`, esc(k.naam), k.openMinuten ? "Uren die nog op een factuur moeten" : "", k.openMinuten ? uurTekst(k.openMinuten) : "")).join("")}</ul>`);
      $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-voor]"); if (b) { dlg.close(); probeer(() => nieuw(b.dataset.voor)); } };
      return;
    }
    const o = await api(`/api/facturen/open?klant=${id}`), maak = async (body) => { const f = await api("/api/facturen", { method: "POST", body: { klant: id, ...body } }); return () => ga(`factuur/${f.id}`); };
    if (!o.items.length) { if (o.concept) return ga(`factuur/${o.concept}`); return (await maak({}))(); }
    const nu = vandaag(), vorige = dagVan(new Date(new Date().getFullYear(), new Date().getMonth(), 0, 12)), heeft = (soort) => o.items.some((x) => x.soort === soort);
    const som = (tot, ritten) => o.items.filter((x) => x.dag <= tot && (ritten || x.soort !== "rit")).reduce((s, x) => ({ bonnen: s.bonnen + (x.soort === "bon" ? 1 : 0), minuten: s.minuten + x.minuten, meters: s.meters + x.meters, bedrag: s.bedrag + x.bedrag }), { bonnen: 0, minuten: 0, meters: 0, bedrag: 0 });
    const form = venster(`<h3>Factuur voor ${esc(naam(id))}</h3><label>Uren tot en met<input type="date" name="tot" required value="${som(vorige, false).bedrag || som(vorige, false).minuten ? vorige : nu}"></label>${heeft("rit") ? `<label class="check"><input type="checkbox" name="ritten" ${o.ritten || !heeft("uur") ? "checked" : ""}>Ook de ritten</label>` : ""}<p class="werk-som"></p>
      <div class="row-actions"><button type="button" class="ghost" data-leeg>Lege factuur</button><button type="button" class="ghost" data-lijst ${heeft("uur") ? "" : "hidden"}>Alleen een lijst</button></div>`, { knop: "Factuur maken", bewaar: (e) => maak({ tot: e.tot.value, ...(e.ritten ? { ritten: e.ritten.checked } : {}) }) });
    const bij = () => { const s = som(form.elements.tot.value, form.elements.ritten?.checked); $(".werk-som", form).innerHTML = `<b>${[s.minuten ? `${uurTekst(s.minuten)} uur` : "", s.meters ? `${kilometers(s.meters)} km` : "", s.bonnen === 1 ? "1 bon" : s.bonnen ? `${s.bonnen} bonnen` : ""].filter(Boolean).join(", ") || "Niets"}</b><span>${euro(s.bedrag)} zonder btw</span>`; };
    form.oninput = bij; bij();
    $("[data-leeg]", form).onclick = () => probeer(async () => { const na = await maak({}); dlg.close(); na(); });
    $("[data-lijst]", form).onclick = () => { dlg.close(); probeer(() => afrekenen(id)); };
  }
  async function urenErbij() {
    const f = mijn.f, o = await api(`/api/facturen/open?klant=${f.klant}`); if (!o.items.length) return zeg("Er staan geen open uren.");
    venster(`<h3>Uren erbij</h3><label>Tot en met<input type="date" name="tot" required value="${vandaag()}"></label><label class="check"><input type="checkbox" name="ritten" ${o.ritten ? "checked" : ""}>Ook de ritten</label>`, { knop: "Toevoegen", bewaar: async (e) => { await api(`/api/facturen/${f.id}/uren`, { method: "POST", body: { tot: e.tot.value, ritten: e.ritten.checked } }); } });
  }

  // ───────── Klaar ─────────
  function definitief() {
    const f = mijn.f, credit = f.soort === "credit";
    venster(`<h3>Definitief maken?</h3><p>${credit ? "De creditfactuur" : "De factuur"} krijgt een nummer en verandert daarna niet meer. ${credit ? "" : "Een fout herstel je dan met een creditfactuur."}</p><p class="werk-som"><b>${esc(f.wordt)}</b><span>${euro(f.incl)}</span></p>`, { knop: "Definitief maken", bewaar: async () => { const r = await api(`/api/facturen/${f.id}/definitief`, { method: "POST", body: { vandaag: vandaag() } }); return () => zeg(`${r.nummer} is klaar.`); } });
  }
  function betaald() {
    const f = mijn.f;
    venster(`<h3>Betaald</h3><div class="row taak-rij"><label>Ontvangen op<input type="date" name="dag" required value="${vandaag()}"></label><label>Bedrag<input name="bedrag" inputmode="decimal" required value="${euro(f.open, false)}"></label></div>`, { bewaar: async (e) => { const r = await api(`/api/facturen/${f.id}/betaald`, { method: "POST", body: { dag: e.dag.value, bedrag: leesEuro(e.bedrag.value) } }); return () => zeg(r.open > 0 ? `Genoteerd. Er staat nog ${euro(r.open)} open.` : `${r.nummer} is betaald.`); } });
    zonderToetsenbord(dlg);
  }
  const betaling = (id) => { const b = mijn.f.betalingen.find((x) => x.id === id); venster(`<h3>Ontvangen</h3><p>${euro(b.bedrag)}, ${datum(b.dag)}</p>`, { weg: async () => { await api(`/api/factuur-betalingen/${id}`, { method: "DELETE" }); return () => zeg("De betaling is verwijderd.", () => api(`/api/facturen/${mijn.f.id}/betaald`, { method: "POST", body: { dag: b.dag, bedrag: b.bedrag } })); } }); };
  const alsBasis = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error("De factuur kon niet worden opgehaald."); const blob = await r.blob(); return new Promise((goed, mis) => { const l = new FileReader(); l.onload = () => goed(l.result.split(",")[1]); l.onerror = () => mis(l.error); l.readAsDataURL(blob); }); };
  /** Een gewoon bericht met de pdf en de e-factuur eraan; je leest het na en verstuurt het zelf. */
  async function mail(herinnering = false) {
    const f = (mijn.f = mijn.f.oud ? mijn.f : await betaal.bijMail(mijn.f)), m = herinnering ? f.herinnering : f.mail, [pdf, xml] = await Promise.all([f.oud && !f.oud.pdf ? null : alsBasis(`/api/facturen/${f.id}/pdf`), f.oud ? null : alsBasis(`/api/facturen/${f.id}/efactuur`)]);
    await delen.mail.open({ to: m.aan, subject: m.onderwerp, text: m.tekst, na: () => api(`/api/facturen/${f.id}/verstuurd`, { method: "POST", body: { dag: vandaag(), herinnering } }).then(() => teken()), attachments: [{ filename: `${f.nummer.replace(/[^\w.-]/g, "-")}.pdf`, contentType: "application/pdf", base64: pdf }, { filename: `${f.nummer.replace(/[^\w.-]/g, "-")}.xml`, contentType: "application/xml", base64: xml }].filter((x) => x.base64) });
  }
  /** Een vriendelijk begin, bij elke volgende keer iets dringender. */
  function herinner() {
    const f = mijn.f;
    venster(`<h3>Herinnering sturen</h3><p class="werk-tekst">${esc(f.herinnering.tekst)}</p><div class="row-actions"><button type="button" class="ghost" data-zelf>Ik deed het zelf al</button><button type="button" class="ghost" data-eerste>De factuur mailen</button></div>`, { knop: "Mail maken", daarna: async () => {}, bewaar: async () => () => probeer(() => mail(true)) });
    $("[data-zelf]", dlg).onclick = () => { dlg.close(); probeer(async () => { await api(`/api/facturen/${f.id}/verstuurd`, { method: "POST", body: { dag: vandaag(), herinnering: true } }); zeg("Genoteerd."); await teken(); }); };
    $("[data-eerste]", dlg).onclick = () => { dlg.close(); probeer(() => mail()); };
  }
  /** Een mail met één pdf eraan, zonder dat we bijhouden of hij verstuurd is. */
  const mailMet = async (m, nummer, pdf) => delen.mail.open({ to: m.aan, subject: m.onderwerp, text: m.tekst, attachments: [{ filename: `${nummer.replace(/[^\w.-]/g, "-")}.pdf`, contentType: "application/pdf", base64: await alsBasis(pdf) }] });
  const bekijk = (adres, bestand) => delen.bestanden.view({ id: adres, naam: bestand, soort: "application/pdf", grootte: 0, isMap: false, adres });

  // ───────── Jouw bedrijf ─────────
  async function instellen() {
    await naarBedrijf(st.van);
    const b = (mijn.b = await api("/api/facturen/bedrijf"));
    venster(`<h3>Facturen instellen</h3><ul class="file-list">${rij('data-in="bedrijf"', "Je bedrijf", esc([b.naam, b.plaats].filter(Boolean).join(", ")), "", "bedrijf")}${rij('data-in="geld"', "Nummer, btw en betalen", esc(b.volgende), "", "euro")}${rij('data-in="producten"', "Producten en diensten", "Vaste prijzen om snel te kiezen", "", "lijst")}${rij('data-in="uiterlijk"', "Logo en kleur", b.logo ? "Met je eigen logo" : "Nog zonder logo", "", "palet")}${rij('data-in="voorbeeld"', "Voorbeeld bekijken", "", "", "oog")}${rij('data-in="oud"', "Oude facturen inlezen", "Uit een ander programma", "", "download")}</ul>`);
    $("ul", dlg).onclick = (e) => { const d = e.target.closest("[data-in]")?.dataset.in; if (!d) return; if (d === "oud") { dlg.close(); return oud.open(); } if (d === "voorbeeld") { dlg.close(); return probeer(() => bekijk("/api/facturen/voorbeeld.pdf", "voorbeeld.pdf")); } probeer(() => ({ bedrijf, geld, uiterlijk, producten })[d](b)); };
  }
  const bewaarB = async (body) => { mijn.b = await api("/api/facturen/bedrijf", { method: "PUT", body: { ...body, jaar: vandaag().slice(0, 4) } }); };
  async function bedrijf(b) {
    b ??= await api("/api/facturen/bedrijf");
    venster(`<h3>Je bedrijf</h3><label>Naam<input name="naam" required maxlength="200" value="${esc(b.naam)}"></label>${adresVelden(b)}
      <div class="row taak-rij"><label>KVK-nummer<input name="kvk" inputmode="numeric" maxlength="20" value="${esc(b.kvk)}"></label><label>Btw-nummer<input name="btw" maxlength="30" placeholder="Bijv. NL123456789B01" value="${esc(b.btw)}"></label></div>
      <label>IBAN<input name="iban" maxlength="50" value="${esc(b.iban)}"></label><label class="check"><input type="checkbox" name="kor" ${b.kor ? "checked" : ""}>Ik doe mee aan de kleineondernemersregeling</label>
      <details><summary>Meer gegevens</summary>${landVeld(b.land)}<label>Naam bij je rekening<input name="tenaamstelling" maxlength="70" placeholder="${esc(b.naam)}" value="${esc(b.tenaamstelling)}"></label><label>Mail<input name="mail" type="email" maxlength="320" value="${esc(b.mail)}"></label><div class="row taak-rij"><label>Telefoon<input name="telefoon" type="tel" maxlength="50" value="${esc(b.telefoon)}"></label><label>Website<input name="site" maxlength="200" value="${esc(b.site)}"></label></div></details>`, {
      vol: true, bewaar: async (e) => { await bewaarB({ naam: e.naam.value, ...adresUit(e), land: e.land.value, kvk: e.kvk.value, btw: e.btw.value, iban: e.iban.value, kor: e.kor.checked, tenaamstelling: e.tenaamstelling.value, mail: e.mail.value, telefoon: e.telefoon.value, site: e.site.value }); },
    });
    zonderToetsenbord(dlg);
  }
  function geld(b) {
    venster(`<h3>Nummer, btw en betalen</h3><label>Volgende factuurnummer<input name="volgende" required maxlength="40" autocomplete="off" value="${esc(b.volgende)}"><small>Maakte je al facturen? Vul dan het nummer in dat nu aan de beurt is.</small></label>
      <div class="row taak-rij"><label>Dagen om te betalen<input type="number" name="dagen" min="0" max="365" required value="${b.dagen}"></label><label>Gewone btw<select name="standaardBtw">${keuze(BTW, b.standaardBtw)}</select></label></div>
      <label>Uren op de factuur<select name="samen">${keuze({ tekst: "Samen per omschrijving", regel: "Elke keer een eigen regel", totaal: "Eén regel per project" }, b.samen)}</select></label><label>Tekst onderaan elke bladzijde<input name="voet" maxlength="300" value="${esc(b.voet)}"></label>`, {
      bewaar: async (e) => { await bewaarB({ volgende: e.volgende.value, dagen: Number(e.dagen.value), standaardBtw: e.standaardBtw.value, samen: e.samen.value, voet: e.voet.value }); },
    });
    zonderToetsenbord(dlg);
  }
  async function producten() {
    const { items } = await api("/api/producten");
    venster(`<h3>Producten en diensten</h3>${items.length ? `<ul class="file-list">${items.map((p, i) => rij(`data-p="${i}"`, esc(p.naam), `Per ${EENHEID[p.eenheid].toLowerCase()}`, euro(p.prijs))).join("")}</ul>` : `<p class="muted">Zet hier wat je vaker verkoopt. Je kiest het dan zo op een factuur of offerte.</p>`}<div class="row-actions"><button type="button" class="ghost" data-p="nieuw">Toevoegen</button></div>`, { vol: items.length > 6 });
    $("form", dlg).onclick = (e) => { const d = e.target.closest("[data-p]")?.dataset.p; if (d) product(items[d]); };
  }
  function product(p) {
    const pad = `/api/producten/${p?.id ?? crypto.randomUUID()}`, terug = () => probeer(producten);
    venster(`<h3>${p ? "Wijzigen" : "Product of dienst"}</h3><label>Naam<input name="naam" required maxlength="200" autocomplete="off" value="${esc(p?.naam ?? "")}"></label><div class="row taak-rij"><label>Prijs zonder btw<input name="prijs" inputmode="decimal" required value="${p ? euro(p.prijs, false) : ""}"></label><label>Per<select name="eenheid">${keuze(EENHEID, p?.eenheid ?? "stuk")}</select></label></div><label>Btw<select name="btw">${keuze(BTW, p?.btw ?? mijn.b.standaardBtw)}</select></label>`, {
      weg: p ? async () => { await api(pad, { method: "DELETE" }); return terug; } : null, bewaar: async (e) => { await api(pad, { method: "PUT", body: { naam: e.naam.value, prijs: leesEuro(e.prijs.value), eenheid: e.eenheid.value, btw: e.btw.value } }); return terug; },
    });
    if (p) zonderToetsenbord(dlg);
  }
  function uiterlijk(b) {
    const form = venster(`<h3>Logo en kleur</h3>${b.logo ? `<img class="factuur-logo" src="/api/facturen/logo?${b.logo.slice(0, 8)}" alt="Je logo">` : ""}<label>${b.logo ? "Ander logo" : "Logo"}<input type="file" name="logo" accept="image/png,image/jpeg,image/webp"></label><label>Kleur<input type="color" name="kleur" value="${b.kleur}"></label>`, {
      weg: b.logo ? async () => { await api("/api/facturen/logo", { method: "DELETE" }); } : null, wegTekst: "Logo weghalen",
      bewaar: async (e) => {
        const f = e.logo.files[0];
        if (f) { const r = await fetch("/api/facturen/logo", { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: f }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Het logo kon niet worden bewaard."); }
        await bewaarB({ kleur: e.kleur.value });
      },
    });
    zonderToetsenbord(dlg); return form;
  }

  const oudWeg = () => venster(`<h3>Factuur weghalen?</h3><p>Hij gaat uit je overzichten. De pdf blijft in Bestanden staan.</p>`, { weg: async () => { await api(`/api/facturen-inlezen/${mijn.f.id}`, { method: "DELETE" }); return () => ga("facturen"); }, wegTekst: "Weghalen", daarna: async () => {} });
  const DOE = {
    oudweg: oudWeg,
    nieuw: () => nieuw(st.klant), bedrijf: async () => { await naarBedrijf(st.van); return bedrijf(); }, klant: () => klantGegevens(mijn.f.klant, (taal) => wijzig({ taal })), gegevens, regel: () => regelVenster(factuurDoel()), herhalen: () => offertes.herhaalVenster(null, mijn.f), uren: urenErbij, definitief, betaald, link: () => betaal.open(mijn.f), mail: () => mail(), herinner,
    bekijk: () => bekijk(`/api/facturen/${mijn.f.id}/pdf`, `${mijn.f.nummer ?? "concept"}.pdf`),
    weg: () => venster(`<h3>Concept weggooien?</h3><p>${mijn.f.regels.some((r) => r.bron) ? "De uren en ritten die erop stonden, staan daarna weer open." : "Er gaat verder niets weg."}</p>`, { weg: async () => { await api(`/api/facturen/${mijn.f.id}`, { method: "DELETE" }); return () => ga("facturen"); }, wegTekst: "Weggooien", daarna: async () => {} }),
    credit: async () => { const c = await api(`/api/facturen/${mijn.f.id}/credit`, { method: "POST", body: {} }); ga(`factuur/${c.id}`); },
  };
  return {
    lijst, scherm, nieuw, instellen, regelRijen, somHtml, regelVenster, klantGegevens, mailMet, bekijk, metOffertes: (o) => { offertes = o; }, toon: (wat) => { if (["open", "concept"].includes(wat)) { mijn.wat = wat; mijn.blad = 0; } },
    /** Hoort deze tik bij facturen? Dan is hij hier afgehandeld. */
    tik(d) {
      if (d.fdoe) probeer(() => DOE[d.fdoe]()); else if (d.factuur) ga(`factuur/${d.factuur}`); else if (d.regel) probeer(() => regelVenster(factuurDoel(), Number(d.regel))); else if (d.betaling) betaling(d.betaling);
      else if (d.fwat) { mijn.wat = d.fwat === mijn.wat ? "alles" : d.fwat; mijn.blad = 0; teken(); } else if (d.fblad) { mijn.blad += Number(d.fblad); teken(); } else return false;
      return true;
    },
  };
}
