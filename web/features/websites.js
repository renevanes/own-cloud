// Facturen ophalen bij websites waar je moet inloggen (src/inkoop/websites.ts). Het inloggen en downloaden doet de Android-app; je
// gebruikersnaam en wachtwoord typ je in een venster van de app en komen nooit in deze pagina.
import { icoon } from "/shared/iconen.js";
import { zonderToetsenbord } from "./ruimte.js";
import { dagTekst, dagVan } from "./taken.js";

const app = window.EigenPhone?.websites ? window.EigenPhone : null;
const opTelefoon = () => { try { return JSON.parse(app?.websites() ?? "null"); } catch { return null; } };
const WAAROM = {
  gegevens: "Vul je gebruikersnaam en wachtwoord in.", geweigerd: "De website neemt je gebruikersnaam of wachtwoord niet aan. Kijk mee om te zien wat er staat.", code: "De website vraagt een code. Kijk mee en vul hem in.",
  domein: "Het inloggen gaat via een ander adres. Hoort dat bij deze leverancier, zet het dan bij Wijzigen, Meer.", menu: "We vinden de facturen niet. Zet bij Wijzigen, Meer het adres van de pagina met facturen.",
  lijst: "De lijst met facturen laadde niet goed. We proberen het later nog eens.", maximum: "Er zijn meer facturen dan het maximum. Ophalen gaat de volgende keer verder.", "geen-pdf": "De knoppen gaven geen pdf. Kijk mee om te zien wat er gebeurt.",
  deels: "Niet alle facturen kwamen binnen. We proberen de rest later nog eens.", tijd: "Het duurde te lang. We proberen het later nog eens.", website: "De website reageerde niet. We proberen het later nog eens.", gestopt: "Het ophalen is gestopt. We proberen het later nog eens.",
};
/** Wat je bij deze websites vooraf wilt weten. {@code zelf}: hier log je liever zelf in dan met een wachtwoord. */
const CODE = "De website stuurt je een code. Laat het vinkje om dit apparaat te onthouden aan staan, dan vraagt hij er minder vaak om.";
const TIPS = { "mijn.kpn.com": { tekst: CODE }, "www.ziggo.nl": { tekst: CODE }, "factuurinzicht.ziggo.nl": { tekst: CODE },
  "mijnkpnzakelijk.kpn.com": { tekst: "KPN kan zakelijke facturen ook mailen. Vraag je dat aan, dan komen ze hier vanzelf binnen en is de website niet nodig." },
  "cursor.com": { zelf: true, tekst: "Log in met de code die je per mail krijgt. De knop van Google werkt meestal niet in een app." } };
const ANDERS = { naam: "", adres: "", domeinen: [], facturen: "", menu: "facturen|factuur|invoices", knoppen: "download|\\bpdf\\b|\\.pdf|invoice\\.stripe|pay\\.stripe" };
const WANNEER = { maand: "Elke maand", week: "Elke week", uit: "Alleen als ik het vraag" }, WEEK = ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"];

export function createWebsites({ api, esc, zeg, leeg, rij, venster, dlg, teken, probeer, titel }) {
  const $ = (s, el = document) => el.querySelector(s);
  let items = [], voorbeelden = [], telefoon = null, daarna = null, klok;
  const heeft = (w) => telefoon?.bekend.includes(w.id), zonder = (w) => telefoon?.zonder?.includes(w.id), loopt = (w) => telefoon?.bezig?.id === w.id;
  const wanneer = (ms) => dagTekst(dagVan(new Date(ms)));
  const kort = (w) => (loopt(w) ? esc(telefoon.bezig.stand) : app && !heeft(w) ? "Log nog één keer in op deze telefoon" : w.reden ? (w.zelf ? "Je moet zelf even inloggen" : "De vorige keer lukte niet helemaal") : w.gelukt ? `Opgehaald ${wanneer(w.gelukt)}` : "Nog niet opgehaald");

  async function scherm() {
    ({ items, voorbeelden } = await api("/api/inkoop-websites")); telefoon = opTelefoon(); titel.textContent = "Websites"; clearTimeout(klok);
    // Zolang er iets loopt, laten we zien hoe ver het is.
    if (telefoon?.bezig) klok = setTimeout(() => { if ($("#websiteLijst") && !dlg.open) teken(); }, 3000);
    const uitleg = app ? "" : `<p class="muted werk-kort">Het ophalen doet de Eigen Cloud-app op je Android-telefoon.</p>`;
    if (!items.length) return `${leeg("download", "Staan je facturen alleen op een website waar je moet inloggen? Dan haalt je telefoon ze daar op.", '<button type="button" class="primary" data-website-doe="erbij">Website toevoegen</button>')}${uitleg}`;
    return `${uitleg}<ul class="file-list" id="websiteLijst">${items.map((w) => rij(`data-website="${w.id}"`, esc(w.naam), kort(w), "", w.zelf || (app && !heeft(w)) ? "let-op" : "download")).join("")}</ul><div class="row-actions"><button type="button" class="ghost" data-website-doe="erbij">Website toevoegen</button></div>`;
  }

  function een(w) {
    const knop = (doe, tekst, ic, soort = "ghost") => `<button type="button" class="${soort}" data-w="${doe}">${icoon(ic)}${tekst}</button>`, eerst = !w.gelukt || w.zelf, tip = TIPS[new URL(w.adres).hostname] ?? {}, hier = app && heeft(w);
    const waarom = w.reden === "gegevens" && zonder(w) ? "De website heeft je uitgelogd. Kies Meekijken en log weer in." : WAAROM[w.reden];
    const inloggen = [knop("gegevens", "Wachtwoord invullen", "sleutel", tip.zelf ? "ghost" : "primary"), knop("kijk", "Inloggen op de website", "oog", tip.zelf ? "primary" : "ghost")];
    venster(`<h3>${esc(w.naam)}</h3>${loopt(w) ? `<p>${esc(telefoon.bezig.stand)}</p>` : w.reden ? `<p>${waarom}</p>` : w.gelukt ? `<p>Opgehaald ${wanneer(w.gelukt)}, ${w.nieuw === 1 ? "één nieuwe factuur" : `${w.nieuw} nieuwe facturen`}.</p>` : app && !hier && tip.zelf ? "<p>Je logt één keer zelf in. Daarna haalt de app je facturen op, zolang de website je ingelogd houdt.</p>" : app && !hier ? "<p>Met je wachtwoord logt de app elke keer zelf in. Log je liever zelf in, dan werkt het zolang de website je ingelogd houdt.</p>" : "<p>Kijk de eerste keer mee. Je ziet dan of het inloggen goed gaat.</p>"}
      ${tip.tekst && !w.gelukt ? `<p>${tip.tekst}</p>` : ""}${hier && ["domein", "menu", "lijst", "geen-pdf", "deels"].includes(w.reden) ? `<p class="muted">Lukt het steeds niet? Kijk dan mee en tik daarna op Verslag bekijken. Dat kun je doorgeven.</p>` : ""}
      ${app ? `<div class="werk-acties">${hier ? `${knop("kijk", "Meekijken", "oog", eerst ? "primary" : "ghost")}${knop("nu", "Nu ophalen", "download", eerst ? "ghost" : "primary")}` : (tip.zelf ? inloggen.reverse() : inloggen).join("")}</div>` : `<p class="muted">Open dit scherm in de Eigen Cloud-app op je telefoon om op te halen.</p>`}
      <div class="row-actions">${hier ? `<button type="button" class="link" data-w="gegevens">${zonder(w) ? "Wachtwoord invullen" : "Ander wachtwoord"}</button>` : ""}<button type="button" class="link" data-w="wijzig">Wijzigen</button></div>`);
    const doe = {
      kijk: () => { dlg.close(); app.websiteOphalen(w.id, true); }, nu: () => { dlg.close(); app.websiteOphalen(w.id, false); zeg("Het ophalen begint. Je kunt gewoon verder."); setTimeout(teken, 2500); }, gegevens: () => { dlg.close(); gegevens(w, () => een(w)); }, wijzig: () => wijzig(w),
    };
    for (const b of dlg.querySelectorAll("[data-w]")) b.onclick = () => doe[b.dataset.w]();
  }
  /** De app laat zijn eigen venster zien en zegt daarna alleen dat het klaar is. */
  function gegevens(w, verder) { daarna = { id: w.id, verder }; app.websiteGegevens(w.id, w.naam, JSON.stringify(w.alleDomeinen)); }
  window.addEventListener("eigenphone", (e) => {
    if (e.detail?.type !== "website") return;
    if (daarna?.id !== e.detail.id) { if ($("#websiteLijst") && !dlg.open) teken(); return; } // terug van meekijken
    const v = daarna.verder; daarna = null; telefoon = opTelefoon(); teken().then(v);
  });

  function kies() {
    venster(`<h3>Website toevoegen</h3><ul class="file-list">${voorbeelden.map((v, i) => rij(`data-v="${i}"`, esc(v.naam), esc(new URL(v.adres).hostname), "", "download")).join("")}${rij('data-v="-1"', "Een andere website", "Je vult zelf het adres in", "", "schrijf")}</ul>`);
    $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-v]"); if (b) { const v = voorbeelden[b.dataset.v]; if (v) probeer(() => neem(v)); else wijzig({ ...voorbeelden[0], ...ANDERS }); } };
  }
  /** Een website die we kennen hoeft niets meer te weten: meteen erbij, en dan alleen nog inloggen. Wijzigen kan altijd. */
  async function neem({ naam, adres, facturen, domeinen, menu, knoppen }) {
    const w = items.find((x) => x.naam === naam && x.adres === new URL(adres).href) ?? await api("/api/inkoop-websites", { method: "POST", body: { naam, adres, facturen, domeinen, menu, knoppen } });
    dlg.close(); await teken(); een(items.find((x) => x.id === w.id) ?? w);
  }
  function wijzig(w) {
    const nieuw = !w.id, dagen = (s, d) => (s === "week" ? WEEK.map((l, i) => `<option value="${i + 1}" ${i + 1 === d ? "selected" : ""}>Op ${l}</option>`) : Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${i + 1 === d ? "selected" : ""}>Op dag ${i + 1}</option>`)).join("");
    const form = venster(`<h3>${nieuw ? "Website toevoegen" : "Website wijzigen"}</h3><label>Van wie<input name="naam" required maxlength="100" autocomplete="off" value="${esc(w.naam)}"></label>
      <label>Adres van de inlogpagina<input name="adres" required maxlength="500" inputmode="url" autocapitalize="none" autocomplete="off" placeholder="Bijvoorbeeld https://mijn.leverancier.nl" value="${esc(w.adres)}"></label>
      <div class="row taak-rij"><label>Ophalen<select name="schema">${Object.entries(WANNEER).map(([id, l]) => `<option value="${id}" ${id === (w.schema ?? "maand") ? "selected" : ""}>${l}</option>`).join("")}</select></label><label data-dag>Wanneer<select name="dag"></select></label></div>
      <label>Als de website een code vraagt<select name="code"><option value="zelf">Ik vul hem zelf in</option><option value="mail" ${w.code === "mail" ? "selected" : ""}>Hij komt in mijn mail hier</option></select></label>
      <details><summary>Meer</summary><label>Facturen vanaf<input type="date" name="vanaf" required value="${w.vanaf ?? `${new Date().getFullYear()}-01-01`}"></label>
      <label>Adres van de pagina met facturen<input name="facturen" maxlength="500" inputmode="url" autocapitalize="none" autocomplete="off" value="${esc(w.facturen)}"><small>Leeg: we zoeken hem zelf in het menu.</small></label>
      <label>Andere adressen van deze leverancier<input name="domeinen" maxlength="400" autocapitalize="none" autocomplete="off" placeholder="Bijvoorbeeld leverancier.nl" value="${esc(w.domeinen.join(", "))}"><small>Alleen als het inloggen via een ander adres gaat. Ook daar vult de app je wachtwoord in.</small></label>
      <label>Woorden op de downloadknop<input name="knoppen" required maxlength="300" autocapitalize="none" autocomplete="off" value="${esc(w.knoppen)}"></label></details>`, {
      vol: true, knop: nieuw ? "Verder" : "Opslaan", wegTekst: "Weghalen", weg: nieuw ? null : async () => { if (!confirm(`${w.naam} weghalen? De facturen die er al zijn blijven staan.`)) return false; await api(`/api/inkoop-websites/${w.id}`, { method: "DELETE" }); app?.websiteVergeet(w.id); },
      bewaar: async (f) => {
        const body = { naam: f.naam.value, adres: f.adres.value.trim(), schema: f.schema.value, dag: Number(f.dag.value), code: f.code.value, vanaf: f.vanaf.value, facturen: f.facturen.value.trim(), domeinen: f.domeinen.value.split(/[\s,;]+/).filter(Boolean), knoppen: f.knoppen.value, ...(nieuw ? { menu: w.menu } : {}) };
        const r = await api(nieuw ? "/api/inkoop-websites" : `/api/inkoop-websites/${w.id}`, { method: nieuw ? "POST" : "PATCH", body });
        // Een nieuw adres mag je wachtwoord pas krijgen als je dat zelf in de app goedkeurt.
        const vraag = app && (nieuw || JSON.stringify(r.alleDomeinen) !== JSON.stringify(w.alleDomeinen)); return () => (vraag ? gegevens(r, () => een(r)) : nieuw ? een(r) : undefined);
      },
    });
    const bij = () => { const s = form.elements.schema.value; $("[data-dag]", form).hidden = s === "uit"; form.elements.dag.innerHTML = dagen(s, s === "week" ? Math.min(w.dag ?? 1, 7) : w.dag ?? 5); }; form.elements.schema.onchange = bij; bij();
    if (!nieuw || w.naam) zonderToetsenbord(dlg);
  }
  /** Een website met alvast de naam, en het voorbeeld dat erbij past. */
  async function erbij(naam) {
    if (!voorbeelden.length) ({ items, voorbeelden } = await api("/api/inkoop-websites"));
    const n = naam.toLowerCase(), v = voorbeelden.find((x) => x.naam.toLowerCase() === n) ?? voorbeelden.find((x) => x.naam.toLowerCase().split(" ")[0] === n.split(" ")[0]);
    wijzig(v ? { ...v, naam } : { ...voorbeelden[0], ...ANDERS, naam });
  }
  return { scherm, erbij, tik(d) { if (d.websiteDoe) { probeer(async () => { if (!voorbeelden.length) await scherm(); kies(); }); return true; } if (d.website) { const w = items.find((x) => x.id === d.website); if (w) een(w); return true; } return false; } };
}
