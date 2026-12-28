import { icoon } from "/shared/iconen.js";
import { euro } from "/shared/werkgetallen.js";
import { createBestelformulier } from "./bestelformulier.js";
import { zonderToetsenbord } from "./ruimte.js";
import { dagTekst, dagVan } from "./taken.js";

const STAND = { verdacht: "Lijkt op spam", nieuw: "Nieuw", bezig: "Aangenomen", klaar: "Klaar", nee: "Afgewezen", herroepen: "Herroepen", terug: "Herroepen en afgehandeld" };
const TEKEN = { verdacht: "spam", herroepen: "let-op", terug: "terug", bezig: "klok", klaar: "vink", nee: "sluit" };

/** Bestellingen en aanvragen die met een formulier binnenkwamen (src/bestellen), binnen het deel Facturen van Werk. */
export function createBestellingen(kit, delen) {
  const { api, esc, st, stip, zeg, leeg, rij, venster, dlg, klantKeuze, ga, teken, perBlad, probeer, titel, facturen } = kit, $ = (s, el = document) => el.querySelector(s);
  const mijn = { wat: null, blad: 0, r: null }, formulier = createBestelformulier(kit), { somHtml, bekijk } = facturen;
  const dag = (ms) => dagTekst(dagVan(new Date(ms))), datum = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" }), pad = (wat = "") => `/api/bestellingen/${mijn.r.id}${wat}`;
  const stand = (r) => (r.status === "herroepen" && r.soort === "aanvraag" ? "Ingetrokken" : r.status === "terug" && r.soort === "aanvraag" ? "Ingetrokken en afgehandeld" : STAND[r.status]);

  // ───────── De lijst ─────────
  async function lijst() {
    titel.textContent = "Bestellingen"; const n = perBlad(), vraag = (wat) => api(`/api/bestellingen?wat=${wat}&aantal=${n}&vanaf=${mijn.blad * n}`);
    let r = await vraag(mijn.wat ?? "doen"); const s = r.stand;
    if (!s.alles && !s.spam) return s.formulieren ? leeg("koop", "Nog geen bestellingen. Zet de link van je formulier op je website, dan komen ze hier binnen.", '<button type="button" class="primary" data-bdoe="formulieren">Naar je formulieren</button>') : formulier.uitleg();
    // Is er niets te doen, dan begin je bij alles. Een blad dat er niet meer is, wordt het eerste.
    if (!mijn.wat && !s.doen) r = await vraag("alles"); if (mijn.blad && !r.items.length) { mijn.blad = 0; return lijst(); }
    const nu = mijn.wat ?? (s.doen ? "doen" : "alles"), bladen = Math.max(1, Math.ceil(r.totaal / n)), knop = (id, tekst, aantal) => `<button type="button" data-bwat="${id}" aria-pressed="${nu === id}">${tekst}${aantal ? ` (${aantal})` : ""}</button>`;
    return `<nav class="werk-delen" data-geen-icoon aria-label="Welke bestellingen">${knop("doen", "Te doen", s.doen)}${knop("alles", "Alles", 0)}${s.spam || nu === "spam" ? knop("spam", "Lijkt op spam", s.spam) : ""}</nav>
      <ul class="file-list" id="bestelLijst">${r.items.map((b) => rij(`data-bestelling="${b.id}"`, stip(b.bedrijf) + esc(b.bedrijfsnaam || b.naam), [stand(b), dag(b.gemaakt), esc(b.titel)].join(" · "), b.incl ? euro(b.incl) : "", TEKEN[b.status] ?? (b.soort === "aanvraag" ? "vraag" : "koop"))).join("") || `<li class="files-empty">${nu === "doen" ? "Je hebt alles afgehandeld." : "Niets in deze lijst."}</li>`}</ul>
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-bblad="-1" ${mijn.blad ? "" : "disabled"}>Vorige</button><span class="muted">${mijn.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-bblad="1" ${mijn.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
      <div class="row-actions"><button type="button" class="ghost" data-bdoe="formulieren">${icoon("lijst")}Formulieren</button></div>`;
  }

  // ───────── Eén bestelling ─────────
  const knop = (doe, ic, tekst, eerst = false) => `<button type="button" class="${eerst ? "primary" : "ghost"}" data-bdoe="${doe}">${icoon(ic)}${tekst}</button>`;
  function knoppen(r) {
    const stuk = r.factuur ? `<button type="button" class="ghost" data-factuur="${r.factuur}">${icoon("bon")}Factuur</button>` : r.offerte ? `<button type="button" class="ghost" data-offerte="${r.offerte}">${icoon("tekst")}Offerte</button>` : "";
    if (r.status === "verdacht") return knop("echt", "vink", "Toch echt", true) + knop("weg", "prullenbak", "Weggooien");
    if (r.status === "herroepen") return knop("terug", "vink", "Afgehandeld", true) + stuk;
    if (r.status === "terug" || r.status === "nee") return stuk;
    const maak = stuk || (r.soort === "aanvraag" || r.open ? knop("offerte", "tekst", "Offerte maken", r.status === "bezig") : knop("factuur", "bon", "Factuur maken", r.status === "bezig"));
    return r.status === "nieuw" ? knop("aannemen", "vink", "Aannemen", true) + maak : r.status === "bezig" ? maak + knop("klaar", "vink", "Klaar", !!stuk) : maak;
  }
  const veld = (label, waarde) => (waarde ? `<li class="werk-veld"><small>${label}</small><span>${waarde}</span></li>` : "");
  const antwoord = (q, a) => (a === null || a === undefined || a === "" ? "" : q.soort === "keuze" ? esc(q.opties[a]) : q.soort === "meer" ? a.map((n) => esc(q.opties[n])).join("<br>") : q.soort === "datum" ? dagTekst(a) : esc(String(a)).replace(/\n/g, "<br>"));
  const regel = (x) => `<li><div class="file-row"><span class="grow"><b>${esc(x.tekst)}</b>${x.tekst === mijn.r.lever ? "" : `<small>${x.aantal / 1e4} × ${x.open ? "prijs op aanvraag" : euro(x.met ?? x.prijs)}</small>`}</span>${x.open ? "" : `<span class="werk-getal">${euro(Math.round(((x.met ?? x.prijs) * x.aantal) / 1e4))}</span>`}</div></li>`;
  async function scherm(id) {
    const r = (mijn.r = await api(`/api/bestellingen/${id}`)), koop = r.soort === "bestelling", dicht = ["nee", "terug", "verdacht"].includes(r.status); st.van = r.bedrijf; titel.textContent = r.nummer;
    const les = r.status === "verdacht" ? "<p class=\"note\">Dit is heel snel ingevuld of staat vol links. Daarom kreeg je geen melding. Is het echt, dan staat het daarna tussen je andere bestellingen.</p>"
      : r.herroepen ? `<p class="note"><b>${koop ? `Herroepen op ${datum(r.herroepen)}.` : `Ingetrokken op ${datum(r.herroepen)}.`}</b>${r.herroepTekst ? `<br>${esc(r.herroepTekst).replace(/\n/g, "<br>")}` : ""}${koop && r.status === "herroepen" ? "<br>Heeft je klant al betaald? Betaal het dan binnen 14 dagen terug. Is er een factuur, maak dan ook een creditfactuur." : ""}</p>` : "";
    const wie = r.klant ? rij(`data-klant="${r.klant}"`, esc(r.klantnaam), "Staat bij je klanten", "", "bedrijf") : dicht ? "" : rij('data-bdoe="klant"', r.lijktOp ? `Is dit ${esc(r.lijktOp.naam)}?` : esc(r.bedrijfsnaam || r.naam), r.lijktOp ? "Hetzelfde mailadres als een klant van je" : "Nog niet bij je klanten", "", r.lijktOp ? "vraag" : "persoon-erbij");
    return `<p class="factuur-stand${r.status === "herroepen" ? " laat" : ""}"><b>${r.incl ? euro(r.incl) : koop ? "Gratis" : "Aanvraag"}</b><span>${stand(r)} · ${esc(r.titel)}, ${dag(r.gemaakt)}</span></p>${les}<div class="werk-acties">${knoppen(r)}</div>
      ${r.opmerking ? `<p class="werk-tekst werk-regels">${esc(r.opmerking)}</p>` : ""}<ul class="file-list">${wie}${dicht ? "" : rij('data-bdoe="bericht"', "Wat je klant ziet", r.bericht ? esc(r.bericht) : "Nog geen bericht van jou", "", "oog")}</ul>
      ${r.regels.length ? `<ul class="file-list">${r.regels.map(regel).join("")}</ul>${r.incl ? somHtml({ ...r, ...r.totaal }) : ""}` : ""}
      <details class="geld-uitleg"><summary>Gegevens en antwoorden</summary><ul class="werk-velden">${veld("Naam", esc(r.naam))}${veld("Bedrijf", esc(r.bedrijfsnaam))}<li class="werk-veld"><small>Mail</small><span><button type="button" class="link" data-bdoe="mail" data-geen-icoon>${esc(r.mail)}</button></span></li>${veld("Telefoon", r.telefoon && `<a href="tel:${esc(r.telefoon.replace(/[^\d+]/g, ""))}">${esc(r.telefoon)}</a>`)}${veld("Adres", r.straat && `${esc(r.straat)}<br>${esc(`${r.postcode} ${r.plaats}`)}`)}${veld("Levering", esc(r.lever))}${veld("Kenmerk", esc(r.kenmerk))}${r.vragen.map((q, i) => veld(esc(q.tekst), antwoord(q, r.antwoorden[i]))).join("")}</ul></details>
      <div class="row-actions">${r.status === "verdacht" ? "" : `<button type="button" class="ghost danger icoonknop" data-bdoe="weg" aria-label="Weggooien">${icoon("prullenbak")}</button>`}${koop ? '<button type="button" class="ghost" data-bdoe="pdf">Bekijken als pdf</button>' : ""}${r.status === "nieuw" ? '<button type="button" class="ghost" data-bdoe="nee">Afwijzen</button>' : ["nee", "klaar"].includes(r.status) ? '<button type="button" class="ghost" data-bdoe="heropen">Weer openzetten</button>' : ""}</div>`;
  }
  const wijzig = async (body) => { mijn.r = await api(pad(), { method: "PATCH", body }); }, post = (wat, body) => api(pad(`/${wat}`), { method: "POST", body });
  /** Zet hem in een andere stand, met een knop om dat terug te draaien. */
  async function zet(status, tekst) { const oud = mijn.r.status, id = mijn.r.id; await wijzig({ status }); await teken(); zeg(tekst, ["nieuw", "bezig", "klaar", "nee"].includes(oud) ? () => api(`/api/bestellingen/${id}`, { method: "PATCH", body: { status: oud } }) : null); }
  /** Een mailadres kan iedereen invullen. Is het al van een klant, dan kies jij of het om diezelfde klant gaat. */
  function metKlant(doe) {
    const r = mijn.r; if (r.klant || !r.lijktOp) return doe({});
    venster(`<h3>Is dit een klant van je?</h3><p>${esc(r.naam)} vulde het mailadres van ${esc(r.lijktOp.naam)} in. Iedereen kan elk mailadres invullen, dus kijk even of het klopt.</p><label>Klant<select name="klant">${klantKeuze(r.lijktOp.id, "Een nieuwe klant maken")}</select></label>`, { knop: "Verder", daarna: async () => {}, bewaar: async (e) => { const klant = e.klant.value || null; return () => probeer(() => doe({ klant })); } }); zonderToetsenbord(dlg);
  }
  function bericht() {
    const r = mijn.r, form = venster(`<h3>Wat je klant ziet</h3><p class="muted">Je klant volgt het op zijn eigen pagina. We sturen geen mail.</p><label>Bericht aan je klant<textarea name="bericht" rows="3" maxlength="2000" placeholder="Bijvoorbeeld Je bestelling staat vrijdag voor je klaar.">${esc(r.bericht)}</textarea></label>
      <label class="check"><input type="checkbox" name="toon" ${r.toon ? "checked" : ""}>Offerte en factuur ook laten zien</label><p class="muted">${r.klant && !r.toon ? "Dit staat uit omdat het een klant was die je al had. Zet het alleen aan als je zeker weet dat hij het is." : "Zodra ze klaar zijn, kan je klant ze daar openen en betalen."}</p>${r.url ? `<div class="row-actions"><button type="button" class="ghost" data-kopie>${icoon("kopieer")}Link kopiëren</button></div>` : ""}`, { bewaar: async (e) => { await wijzig({ bericht: e.bericht.value, toon: e.toon.checked }); } });
    const k = $("[data-kopie]", form); if (k) k.onclick = async () => { try { await navigator.clipboard.writeText(r.url); k.lastChild.textContent = "Gekopieerd"; } catch { $(".error", form).textContent = "Kopiëren lukte niet. Probeer het nog eens."; } };
    zonderToetsenbord(dlg);
  }

  const DOE = {
    lijst: () => ga("bestellingen"), formulieren: () => ga("bestelformulieren"), bericht,
    klant: () => metKlant(async (k) => { await post("klant", k); await teken(); zeg("Staat bij je klanten."); }),
    aannemen: () => metKlant(async (k) => { if (!mijn.r.klant) await post("klant", k); await zet("bezig", "Aangenomen. Je klant ziet dat op zijn pagina."); }),
    factuur: () => metKlant(async (k) => { const r = await post("factuur", k); ga(`factuur/${r.factuur}`); }), offerte: () => metKlant(async (k) => { const r = await post("offerte", k); ga(`offerte/${r.offerte}`); }),
    klaar: () => zet("klaar", "Klaar. Je klant ziet dat op zijn pagina."), terug: () => zet("terug", "Afgehandeld."), echt: () => zet("nieuw", "Staat nu tussen je bestellingen."), heropen: () => zet("nieuw", "Staat weer open."),
    nee: () => { const form = venster(`<h3>Afwijzen?</h3><p>Je klant ziet dat het niet doorgaat.</p><label>Waarom (mag leeg blijven)<textarea name="bericht" rows="2" maxlength="2000">${esc(mijn.r.bericht)}</textarea></label>`, { knop: "Afwijzen", bewaar: async (e) => { await wijzig({ status: "nee", bericht: e.bericht.value }); } }); return form; },
    weg: () => venster(`<h3>Weggooien?</h3><p>De pagina van je klant werkt dan niet meer. Een factuur of offerte die je ervan maakte, blijft staan.</p>`, { wegTekst: "Weggooien", daarna: async () => {}, weg: async () => { await api(pad(), { method: "DELETE" }); return () => ga("bestellingen"); } }),
    pdf: () => bekijk(pad("/pdf"), `${mijn.r.nummer}.pdf`), mail: () => delen.mail.open({ to: mijn.r.mail }),
  };
  return {
    nieuw: formulier.nieuw,
    /** De paden die hier horen: bestellingen, bestelling/<id>, bestelformulieren en bestelformulier/<id>. */
    hoort: (a, id) => a === "bestellingen" || a === "bestelformulieren" || ((a === "bestelling" || a === "bestelformulier") && !!id),
    scherm: (waar) => { const [a, id] = waar.split("/"); return { bestellingen: lijst, bestelling: () => scherm(id), bestelformulieren: formulier.lijst, bestelformulier: () => formulier.scherm(id) }[a](); },
    terug: (waar) => ({ bestelling: "bestellingen", bestelformulier: "bestelformulieren", bestelformulieren: "bestellingen" })[waar.split("/")[0]] ?? "facturen",
    /** De regel op het overzicht: alleen als er iets op je wacht. Kan dit niet worden opgehaald (geen verbinding, of een server die nog wordt bijgewerkt), dan staat de rest er wel. */
    regel: async () => { const n = (await api("/api/bestellingen?wat=doen&aantal=1").catch(() => null))?.stand.doen; return n ? rij('data-bdoe="lijst"', "Bestellingen", n === 1 ? "Er wacht er één op je" : `Er wachten er ${n} op je`, "", "koop") : ""; },
    tik(d) { if (DOE[d.bdoe]) void probeer(() => DOE[d.bdoe]()); else if (d.bestelling) ga(`bestelling/${d.bestelling}`); else if (d.bwat) { mijn.wat = d.bwat; mijn.blad = 0; void teken(); } else if (d.bblad) { mijn.blad += Number(d.bblad); void teken(); } else return formulier.tik(d); return true; },
  };
}
