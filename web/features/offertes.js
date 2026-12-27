import { icoon } from "/shared/iconen.js";
import { euro } from "/shared/werkgetallen.js";
import { zonderToetsenbord } from "./ruimte.js";
import { dagTekst, dagVan } from "./taken.js";

const ELKE = { maand: "Elke maand", kwartaal: "Elk kwartaal", jaar: "Elk jaar" };
const vandaag = () => dagVan(new Date());

/** Offertes (src/offertes) en facturen die zich herhalen (src/facturen/herhalen.ts), binnen het deel Facturen van Werk. */
export function createOffertes({ api, esc, st, stip, naam, zeg, leeg, rij, venster, dlg, klantKeuze, ga, teken, perBlad, probeer, titel, klantVenster, facturen }, delen) {
  const $ = (s, el = document) => el.querySelector(s);
  const mijn = { blad: 0, o: null, h: null };
  const { regelRijen, somHtml, regelVenster, klantGegevens, mailMet, bekijk } = facturen;

  // ───────── De lijst ─────────
  function toestand(o) {
    if (o.status === "concept") return "Nog niet klaar";
    if (o.factuur) return "Factuur gemaakt";
    if (o.status !== "open") return o.status === "akkoord" ? "Akkoord" : "Afgewezen";
    return o.geldigTot < vandaag() ? `Verlopen op ${dagTekst(o.geldigTot)}` : `Wacht op antwoord, geldig tot en met ${dagTekst(o.geldigTot)}`;
  }
  async function lijst() {
    titel.textContent = "Offertes"; const n = perBlad(), r = await api(`/api/offertes?aantal=${n}&vanaf=${mijn.blad * n}`), bladen = Math.max(1, Math.ceil(r.stand.alles / n));
    if (!r.items.length && mijn.blad) { mijn.blad = 0; return lijst(); }
    if (!r.stand.alles) return leeg("tekst", "Nog geen offertes. Je klant kan met een link akkoord gaan, en daarna maak je er met één tik een factuur van.", '<button type="button" class="primary" data-odoe="nieuw">Offerte maken</button>');
    return `${r.stand.open ? `<p class="muted werk-kort">${r.stand.open === 1 ? "Eén offerte wacht op antwoord" : `${r.stand.open} offertes wachten op antwoord`}, samen ${euro(r.stand.bedrag)}.</p>` : ""}
      <ul class="file-list" id="offerteLijst">${r.items.map((o) => rij(`data-offerte="${o.id}"`, stip(o.bedrijf) + (esc(naam(o.klant)) || "Klant"), [o.nummer, toestand(o)].filter(Boolean).join(" · "), euro(o.incl), o.status === "concept" ? "schrijf" : o.status === "akkoord" ? "vink" : "")).join("")}</ul>
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-oblad="-1" ${mijn.blad ? "" : "disabled"}>Vorige</button><span class="muted">${mijn.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-oblad="1" ${mijn.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
      <div class="row-actions"><button type="button" class="ghost" data-odoe="nieuw">Offerte maken</button></div>`;
  }
  /** Zonder klant vragen we er eerst een. */
  function kiesKlant(daarna) {
    if (st.klant) return daarna(st.klant);
    if (!st.klanten.some((k) => k.status !== "archief")) { zeg("Maak eerst een klant."); return klantVenster(); }
    venster(`<h3>Voor welke klant?</h3><label>Klant<select name="klant" required>${klantKeuze("", "Kies een klant")}</select></label>`, { knop: "Verder", bewaar: async (e) => { const k = e.klant.value; return () => probeer(() => daarna(k)); } });
  }
  const nieuw = () => kiesKlant(async (klant) => { const o = await api("/api/offertes", { method: "POST", body: { klant } }); ga(`offerte/${o.id}`); });

  // ───────── Eén offerte ─────────
  const wijzig = async (body) => { mijn.o = await api(`/api/offertes/${mijn.o.id}`, { method: "PATCH", body }); };
  const doel = () => ({ regels: mijn.o.regels, kor: mijn.o.kor, bewaar: (regels) => wijzig({ regels }) });
  async function scherm(id) {
    const o = (mijn.o = await api(`/api/offertes/${id}`)), vast = o.status !== "concept"; st.van = o.bedrijf; titel.textContent = o.nummer ?? "Nieuwe offerte";
    const wie = `<ul class="file-list factuur-kop">${rij(vast ? `data-klant="${o.klant}"` : 'data-odoe="klant"', esc(o.aan.naam), esc([o.aan.straat, o.aan.plaats].filter(Boolean).join(", ")) || "Adres invullen", "", "bedrijf")}${vast ? "" : rij('data-odoe="gegevens"', o.geldig === 1 ? "Eén dag geldig" : `${o.geldig} dagen geldig`, esc(o.kenmerk), "", "agenda")}</ul>`;
    if (!vast) return `${wie}<ul class="file-list" id="offerteRegels">${regelRijen(o, "data-oregel")}</ul><div class="row-actions"><button type="button" class="ghost" data-odoe="regel">Regel erbij</button></div>${somHtml(o)}
      ${o.mist.length && o.regels.length ? `<ul class="file-list factuur-mis">${o.mist.map((m) => rij(m.waar === "bedrijf" ? 'data-fdoe="bedrijf"' : 'data-odoe="regel"', esc(m.tekst), "", "", "let-op")).join("")}</ul>` : ""}
      <div class="row-actions factuur-klaar"><button type="button" class="ghost danger icoonknop" data-odoe="weg" aria-label="Weggooien">${icoon("prullenbak")}</button><button type="button" class="ghost" data-odoe="bekijk">Voorbeeld</button><button type="button" class="primary" data-odoe="klaar" ${o.mist.length ? "disabled" : ""}>${icoon("vink")}Klaar</button></div>`;
    const open = o.status === "open";
    return `<p class="factuur-stand"><b>${euro(o.incl)}</b><span>${toestand(o)}</span></p>${o.door ? `<p class="note">${esc(o.door)}, ${dagTekst(dagVan(new Date(o.antwoord)))}${o.bericht ? `<br>${esc(o.bericht).replace(/\n/g, "<br>")}` : ""}</p>` : ""}
      <div class="werk-acties"><button type="button" class="ghost" data-odoe="bekijk">${icoon("oog")}Bekijken</button>${open ? `<button type="button" class="ghost" data-odoe="mail">${icoon("mail")}Mailen</button><button type="button" class="primary" data-odoe="antwoord">${icoon("vink")}Antwoord</button>` : ""}${o.factuur ? `<button type="button" class="ghost" data-factuur="${o.factuur}">${icoon("bon")}Factuur</button>` : o.status === "akkoord" ? `<button type="button" class="primary" data-odoe="factuur">${icoon("bon")}Factuur maken</button>` : ""}</div>
      ${wie}<ul class="file-list">${regelRijen(o)}</ul>${somHtml(o)}
      <div class="row-actions">${open && o.link ? '<button type="button" class="ghost" data-odoe="link">Link kopiëren</button>' : ""}<button type="button" class="ghost" data-opklantpagina="${o.klant} offerte ${o.id}">Op klantpagina zetten</button>${o.status === "akkoord" ? '<button type="button" class="ghost" data-odoe="project">Project maken</button>' : ""}${o.factuur ? "" : '<button type="button" class="ghost" data-odoe="weeropen">Wijzigen</button>'}</div>
      ${open && !o.linksAan ? '<p class="note">Delen met een link staat uit. Je klant kan dan niet zelf akkoord geven; noteer het antwoord hier.</p>' : ""}`;
  }
  function gegevens() {
    const o = mijn.o;
    venster(`<h3>Gegevens van de offerte</h3><label>Hoeveel dagen geldig<input type="number" name="geldig" min="1" max="365" required value="${o.geldig}"></label><label>Kenmerk van je klant<input name="kenmerk" maxlength="200" value="${esc(o.kenmerk)}"></label><label>Tekst onder de offerte<textarea name="tekst" rows="3" maxlength="4000">${esc(o.tekst)}</textarea></label>`, { bewaar: async (e) => { await wijzig({ geldig: Number(e.geldig.value), kenmerk: e.kenmerk.value, tekst: e.tekst.value }); } });
    zonderToetsenbord(dlg);
  }
  const post = (wat, body = {}) => api(`/api/offertes/${mijn.o.id}/${wat}`, { method: "POST", body });
  function antwoord() {
    venster(`<h3>Wat zei je klant?</h3><ul class="file-list">${rij('data-zei="ja"', "Akkoord", "Daarna maak je er een factuur of project van", "", "vink")}${rij('data-zei="nee"', "Nee", "De offerte blijft bewaard", "", "sluit")}</ul>`);
    $("ul", dlg).onclick = (e) => { const d = e.target.closest("[data-zei]")?.dataset.zei; if (!d) return; dlg.close(); probeer(async () => { await post("antwoord", { akkoord: d === "ja" }); zeg("Genoteerd.", () => post("antwoord", { akkoord: null })); await teken(); }); };
  }
  const DOE = {
    lijst: () => ga("offertes"), herhalen: () => ga("herhalen"), nieuw, klant: () => klantGegevens(mijn.o.klant, (taal) => wijzig({ taal })), gegevens, antwoord, regel: () => regelVenster(doel()),
    bekijk: () => bekijk(`/api/offertes/${mijn.o.id}/pdf`, `${mijn.o.nummer ?? "offerte"}.pdf`),
    klaar: async () => { const o = await post("klaar", { vandaag: vandaag() }); zeg(`${o.nummer} is klaar.`, () => post("open")); await teken(); },
    mail: () => mailMet(mijn.o.mail, mijn.o.nummer, `/api/offertes/${mijn.o.id}/pdf`),
    link: async () => { await navigator.clipboard.writeText(mijn.o.link); zeg("De link is gekopieerd."); },
    factuur: async () => { const r = await post("factuur"); ga(`factuur/${r.factuur}`); },
    project: async () => { const r = await post("project"); zeg(`Project ${r.naam} staat bij je klant.`); },
    weeropen: () => (mijn.o.status === "open" ? venster(`<h3>Offerte wijzigen?</h3><p>De link die je klant heeft, werkt dan niet meer. Stuur daarna de nieuwe.</p>`, { knop: "Wijzigen", bewaar: async () => { await post("open"); } }) : venster(`<h3>Offerte wijzigen?</h3><p>Het antwoord van je klant vervalt dan. Vraag daarna opnieuw of het goed is.</p>`, { knop: "Wijzigen", bewaar: async () => { await post("open"); } })),
    weg: () => venster(`<h3>Offerte weggooien?</h3>`, { wegTekst: "Weggooien", daarna: async () => {}, weg: async () => { await api(`/api/offertes/${mijn.o.id}`, { method: "DELETE" }); return () => ga("offertes"); } }),
    hregel: () => regelVenster(hdoel()), hgegevens: () => herhaalVenster(mijn.h),
    haan: async () => { await hwijzig({ aan: !mijn.h.aan }); await teken(); },
    hweg: () => venster(`<h3>Niet meer herhalen?</h3><p>De facturen die er al zijn, blijven staan.</p>`, { wegTekst: "Weghalen", daarna: async () => {}, weg: async () => { await api(`/api/facturen-herhalen/${mijn.h.id}`, { method: "DELETE" }); return () => ga("herhalen"); } }),
  };

  // ───────── Herhalen ─────────
  const hwijzig = async (body) => { mijn.h = await api(`/api/facturen-herhalen/${mijn.h.id}`, { method: "PATCH", body }); };
  const hdoel = () => ({ regels: mijn.h.regels, bewaar: (regels) => hwijzig({ regels }), hulp: "{maand}, {kwartaal} en {jaar} vullen we elke keer in." });
  async function herhalen() {
    titel.textContent = "Herhalen"; const { items } = await api("/api/facturen-herhalen");
    if (!items.length) return leeg("herhaal", "Stuur je iemand steeds dezelfde factuur? Open die factuur en tik op Herhalen. Op de dag zelf staat er dan een klaar om na te kijken.");
    return `<ul class="file-list" id="herhaalLijst">${items.map((h) => rij(`data-herhaal="${h.id}"`, esc(naam(h.klant)) || "Klant", h.aan ? `${ELKE[h.elke]}, volgende op ${dagTekst(h.volgende)}` : "Staat stil", h.regels.length ? euro(h.excl) : "", "herhaal")).join("")}</ul>`;
  }
  async function herhaling(id) {
    const h = (mijn.h = (await api("/api/facturen-herhalen")).items.find((x) => x.id === id)); if (!h) throw new Error("Deze herhaling bestaat niet meer"); titel.textContent = naam(h.klant);
    return `<ul class="file-list factuur-kop">${rij('data-odoe="hgegevens"', ELKE[h.elke], [h.aan ? `Volgende op ${dagTekst(h.volgende)}` : "Staat stil", h.uren ? "met je open uren" : ""].filter(Boolean).join(", "), "", "herhaal")}</ul><ul class="file-list">${regelRijen(h, "data-hregel")}</ul>
      <div class="row-actions"><button type="button" class="ghost" data-odoe="hregel">Regel erbij</button></div><p class="muted werk-kort">Op de dag zelf staat er een factuur klaar en krijg je een melding. Je kijkt hem na en verstuurt hem zelf.</p>
      <div class="row-actions factuur-klaar"><button type="button" class="ghost danger icoonknop" data-odoe="hweg" aria-label="Weghalen">${icoon("prullenbak")}</button><button type="button" class="ghost" data-odoe="haan">${h.aan ? "Stilzetten" : "Weer aanzetten"}</button></div>`;
  }
  /** `h` is een herhaling, of een nieuwe op basis van factuur `f`. */
  function herhaalVenster(h, f) {
    const [j, m, d] = vandaag().split("-").map(Number), volgende = h?.volgende ?? dagVan(new Date(j, m, Math.min(d, new Date(j, m + 1, 0).getDate()), 12));
    venster(`<h3>${h ? "Herhalen wijzigen" : "Deze factuur herhalen"}</h3><div class="row taak-rij"><label>Hoe vaak<select name="elke">${Object.entries(ELKE).map(([id, l]) => `<option value="${id}" ${id === h?.elke ? "selected" : ""}>${l}</option>`).join("")}</select></label><label>Volgende keer<input type="date" name="volgende" required value="${volgende}"></label></div>
      <label class="check"><input type="checkbox" name="uren" ${h?.uren ? "checked" : ""}>Ook de uren die dan openstaan</label><p class="muted">Er staat dan een factuur klaar om na te kijken. We versturen niets vanzelf.</p>`, {
      bewaar: async (e) => {
        const body = { elke: e.elke.value, volgende: e.volgende.value, uren: e.uren.checked }; if (h) { await hwijzig(body); return; }
        const r = await api("/api/facturen-herhalen", { method: "POST", body: { ...body, klant: f.klant, regels: f.regels.filter((x) => !x.bron), kenmerk: f.kenmerk, tekst: f.tekst } }); return () => ga(`herhaal/${r.id}`);
      },
    });
    zonderToetsenbord(dlg);
  }

  return {
    herhaalVenster, nieuw,
    /** De paden die hier horen: offertes, offerte/<id>, herhalen en herhaal/<id>. */
    hoort: (a, id) => a === "offertes" || a === "herhalen" || ((a === "offerte" || a === "herhaal") && !!id),
    scherm: (pad) => { const [a, id] = pad.split("/"); return { offertes: lijst, offerte: () => scherm(id), herhalen, herhaal: () => herhaling(id) }[a](); },
    terug: (pad) => (pad.startsWith("offerte/") ? "offertes" : pad.startsWith("herhaal/") ? "herhalen" : "facturen"),
    tik(d) { if (d.odoe) probeer(() => DOE[d.odoe]()); else if (d.offerte) ga(`offerte/${d.offerte}`); else if (d.herhaal) ga(`herhaal/${d.herhaal}`); else if (d.oregel) regelVenster(doel(), Number(d.oregel)); else if (d.hregel) regelVenster(hdoel(), Number(d.hregel)); else if (d.oblad) { mijn.blad += Number(d.oblad); teken(); } else return false; return true; },
  };
}
