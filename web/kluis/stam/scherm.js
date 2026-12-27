/**
 * Stamgegevens: jij, je mensen, documenten, adressen, organisaties en reizen. Staat helemaal in de kluis; de server ziet er niets van.
 * Adressen: #stamgegevens, …/lees (foto van een document), …/tools (overzetten), …/nieuw/<type>/<persoon>, …/<id> en …/<id>/bewerk.
 */
import { NEDERLAND } from "../lezen/mrz.js";
import { lezen } from "./lezen.js";
import { overzetten } from "../overzetten/scherm.js";
import { DOCUMENTEN, GESLACHT, naamVan, RELATIES, relatieTussen, schoonmaken, SOORTEN, STATUS, statussen, VELDEN, veldenVan, veldNaam, verlopend, verloopTekst, volledig, dagenTot, LANG_VOORAF, wekkers } from "./schema.js";
import { schermHoogte } from "/shared/schermhoogte.js";

const LIJSTEN = [["persoon", "Mensen"], ["identiteit", "Documenten"], ["adres", "Adressen"], ["organisatie", "Organisaties"], ["reis", "Reizen"]];
export const stam = (k, type) => k.items().filter((i) => i.soort === "stam" && (!type || i.type === type));
export const ik = (k) => stam(k, "persoon").find((p) => p.velden.ik === "ja") ?? null;
const seintjes = (k) => k.wekkers(wekkers(stam(k, "identiteit")));

function maak(k) {
  const { main, $, esc, knop, icoon } = k, naar = (h = "") => k.naar(`stamgegevens${h ? `/${h}` : ""}`), naam = (i) => naamVan(i, k.item);
  let lijst = "persoon", blad = 0, tab = "gegevens", tabVan = null, scan = null;
  const datum = (d) => { const [j, m, dag] = d.split("-"); return new Date(+j, m - 1, +dag).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }); };
  const toonWaarde = (veld, v) => (VELDEN[veld]?.soort === "datum" ? datum(v) : VELDEN[veld]?.keuzes?.[v] ?? v);
  const kop = (titel, rechts = "") => `<div class="kop">${knop("terug", "links", "Terug")}<h1>${esc(titel)}</h1>${rechts}</div>`;
  const chips = (l, aan, label) => `<div class="chips" role="tablist" aria-label="${label}">${l.map(([id, n]) => `<button type="button" role="tab" data-chip="${id}" aria-selected="${id === aan}">${n}</button>`).join("")}</div>`;
  const rij = (id, icon, titel, klein = "", let_op = false) => `<li><button type="button" class="regel" data-naar="${id}"><span class="tegel">${icoon(icon)}</span><span><b>${esc(titel)}</b>${klein ? `<small class="${let_op ? "danger" : ""}">${esc(klein)}</small>` : ""}</span></button></li>`;
  const leeg = (tekst, icon) => `<li class="leeg">${icoon(icon)}${tekst}</li>`;
  const klik = (doe) => { main.querySelectorAll("[data-naar]").forEach((b) => (b.onclick = () => naar(b.dataset.naar))); main.querySelectorAll("[data-chip]").forEach((b) => (b.onclick = () => doe(b.dataset.chip))); };

  const relatie = (p) => { const m = ik(k); return p.velden.ik === "ja" ? "Dit ben jij" : m ? RELATIES[relatieTussen(stam(k, "relatie"), m.id, p.id)] ?? "" : ""; };
  const klein = (i) => {
    const v = i.velden;
    if (i.type === "persoon") return [relatie(i), v.geboortedatum && datum(v.geboortedatum)].filter(Boolean).join(" · ");
    if (i.type === "identiteit") return v.geldig ? (dagenTot(v.geldig) <= LANG_VOORAF ? verloopTekst(v.geldig) : `Geldig tot ${datum(v.geldig)}`) : "Geen einddatum";
    if (i.type === "reis") return [v.van, v.tot].filter(Boolean).map(datum).join(" tot ");
    return [v.adres, v.postcode, v.plaats].filter(Boolean).join(", ");
  };
  const opNaam = (a, b) => (b.velden.ik === "ja") - (a.velden.ik === "ja") || naam(a).localeCompare(naam(b), "nl");
  const opDatum = (a, b) => (a.velden.geldig ?? "9").localeCompare(b.velden.geldig ?? "9");
  const regel = (i) => rij(i.id, SOORTEN[i.type].icoon, naam(i), klein(i), i.type === "identiteit" && i.velden.geldig && dagenTot(i.velden.geldig) <= LANG_VOORAF);

  function overzicht() {
    const alle = stam(k, lijst).sort(lijst === "identiteit" ? opDatum : lijst === "reis" ? (a, b) => (b.velden.van ?? "").localeCompare(a.velden.van ?? "") : opNaam), letOp = verlopend(stam(k));
    const per = matchMedia("(max-width: 900px)").matches ? Math.min(12, Math.max(4, Math.floor((schermHoogte() - 300) / 58))) : 50, bladen = Math.max(1, Math.ceil(alle.length / per)); blad = Math.min(blad, bladen - 1);
    main.innerHTML = `${kop("Stamgegevens")}${letOp.length ? `<button type="button" class="bezig let-op" id="letop">${icoon("let-op")}<span>${letOp.length === 1 ? `${esc(naam(letOp[0]))}: ${esc(klein(letOp[0]).toLowerCase())}` : `${letOp.length} documenten verlopen binnenkort of zijn verlopen`}</span></button>` : ""}
      ${chips(LIJSTEN, lijst, "Soort")}<ul class="lijst">${alle.slice(blad * per, (blad + 1) * per).map(regel).join("") || leeg({ persoon: "Zet hier eerst jezelf neer. Met een foto van je paspoort of ID-kaart is het zo gebeurd.", identiteit: "Nog geen documenten. Maak een foto van je paspoort, ID-kaart of rijbewijs.", adres: "Nog geen adressen.", organisatie: "Nog geen organisaties, zoals een school of huisarts.", reis: "Nog geen reizen." }[lijst], SOORTEN[lijst].icoon)}</ul>
      ${bladen > 1 ? `<div class="bladen"><button type="button" id="vorige" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${bladen}</span><button type="button" id="volgende" ${blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
      <div class="onder"><button type="button" id="nieuw">${icoon("plus")}Toevoegen</button><button type="button" class="primary" id="lees">${icoon("camera")}Foto lezen</button></div>`;
    klik((c) => { lijst = c; blad = 0; overzicht(); }); $("#terug").onclick = () => k.naar("");
    if ($("#letop")) $("#letop").onclick = () => { if (letOp.length === 1) return naar(letOp[0].id); lijst = "identiteit"; blad = 0; overzicht(); };
    if (bladen > 1) { $("#vorige").onclick = () => { blad--; overzicht(); }; $("#volgende").onclick = () => { blad++; overzicht(); }; }
    $("#nieuw").onclick = () => naar(`nieuw/${lijst}`); $("#lees").onclick = () => naar("lees");
  }

  /** Eén gegeven bekijken. Tikken op een regel kopieert de waarde. */
  function bekijk(i) {
    if (tabVan !== i.id) { tabVan = i.id; tab = "gegevens"; }
    const v = i.velden, persoon = i.type === "persoon", velden = veldenVan(i.type).filter((x) => v[x]), docs = persoon ? stam(k, "identiteit").filter((d) => d.velden.persoon === i.id).sort(opDatum) : [], fotos = k.items().filter((f) => f.bij === i.id);
    const relaties = persoon ? stam(k, "relatie").filter((r) => [r.velden.vanPersoon, r.velden.naarPersoon].includes(i.id)) : [], eigenaar = i.type === "identiteit" ? k.item(v.persoon) : null;
    const feit = (n, w) => `<li><button type="button" class="feit" data-kopie="${esc(w)}"><small>${esc(n)}</small><span>${esc(w)}</span></button></li>`;
    const feiten = velden.map((x) => feit(veldNaam(i.type, x), toonWaarde(x, v[x]))).join("");
    let inhoud = "", onder = "";
    if (persoon && tab === "documenten") { inhoud = docs.map(regel).join("") || leeg("Nog geen document van deze persoon.", "kaartje"); onder = `<button type="button" id="docbij">${icoon("plus")}Zelf invullen</button><button type="button" class="primary" id="docfoto">${icoon("camera")}Foto lezen</button>`; }
    else if (persoon && tab === "relaties") { inhoud = relaties.map((r) => { const ander = r.velden.vanPersoon === i.id ? r.velden.naarPersoon : r.velden.vanPersoon, a = k.item(ander), wat = relatieTussen([r], i.id, ander); return a ? `<li><button type="button" class="regel" data-relatie="${r.id}"><span class="tegel">${icoon("persoon")}</span><span><b>${esc(naam(a))}</b><small>${esc([RELATIES[wat], STATUS[r.velden.status]].filter(Boolean).join(" · "))}</small></span></button></li>` : ""; }).join("") || leeg("Nog geen relaties.", "personen"); onder = `<button type="button" class="primary" id="relbij">${icoon("plus")}Relatie toevoegen</button>`; }
    else { inhoud = (eigenaar ? rij(eigenaar.id, "persoon", naam(eigenaar), "Van") : "") + feiten + fotos.map((f) => `<li><button type="button" class="regel" data-foto="${f.id}"><span class="tegel">${icoon("foto")}</span><span><b>${f.kant === "achter" ? "Foto van de achterkant" : "Foto van de voorkant"}</b></span></button></li>`).join("") || leeg("Nog niets ingevuld.", SOORTEN[i.type].icoon); onder = i.type === "identiteit" ? `<button type="button" id="fotobij">${icoon("camera")}Foto toevoegen</button>` : ""; }
    main.innerHTML = `${kop(naam(i), knop("bewerk", "schrijf", "Bewerken") + knop("weg", "prullenbak", "Naar de prullenbak"))}
      ${persoon ? chips([["gegevens", "Gegevens"], ["documenten", `Documenten${docs.length ? ` ${docs.length}` : ""}`], ["relaties", "Relaties"]], tab, "Onderdeel") : ""}${i.type === "identiteit" && v.geldig && dagenTot(v.geldig) <= LANG_VOORAF ? `<p class="bezig let-op">${icoon("let-op")}${verloopTekst(v.geldig)}</p>` : ""}
      <ul class="lijst feiten">${inhoud}</ul><p class="muted" id="zeg" role="status"></p>${onder ? `<div class="onder">${onder}</div>` : ""}`;
    klik((c) => { tab = c; bekijk(i); }); const zeg = (t) => { $("#zeg").textContent = t; };
    main.querySelectorAll("[data-kopie]").forEach((b) => (b.onclick = async () => { try { await k.kopieer(b.dataset.kopie); zeg("Gekopieerd"); } catch { zeg("Kopiëren lukte niet"); } }));
    main.querySelectorAll("[data-foto]").forEach((b) => (b.onclick = () => k.bekijk(k.item(b.dataset.foto)))); main.querySelectorAll("[data-relatie]").forEach((b) => (b.onclick = () => relatieVenster(i, k.item(b.dataset.relatie))));
    $("#terug").onclick = () => (eigenaar ? naar(eigenaar.id) : naar()); $("#bewerk").onclick = () => naar(`${i.id}/bewerk`); $("#weg").onclick = () => weggooien(i, docs, relaties);
    if ($("#docbij")) { $("#docbij").onclick = () => naar(`nieuw/identiteit/${i.id}`); $("#docfoto").onclick = () => naar(`lees/${i.id}`); }
    if ($("#relbij")) $("#relbij").onclick = () => relatieVenster(i);
    if ($("#fotobij")) $("#fotobij").onclick = async () => {
      const [f] = await k.kiesBestand({ soorten: "image/*", camera: k.inApp }); if (!f) return; zeg("Foto versleutelen…");
      try { const { doekVan, jpeg } = await import("../ocr/lezer.js"), kant = fotos.some((x) => x.kant !== "achter") ? "achter" : "voor"; await k.bewaarBestand(await jpeg(await doekVan(f, 2400)), `${naam(i)}.jpg`, { bij: i.id, kant }); if (location.hash === `#stamgegevens/${i.id}`) bekijk(i); } catch (err) { if ($("#zeg")) zeg(err.message); }
    };
  }

  function weggooien(i, docs, relaties) {
    const mee = [...k.items().filter((f) => f.bij === i.id), ...docs.flatMap((d) => [d, ...k.items().filter((f) => f.bij === d.id)]), ...relaties];
    k.venster(`<h2>${esc(naam(i))} weggooien?</h2><p class="muted">${mee.length ? "Ook de foto’s, documenten en relaties die erbij horen gaan mee. " : ""}Alles blijft nog een tijd in de prullenbak.</p><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button><button type="button" class="grow danger" id="ja">Weggooien</button></div>`);
    $("#ja", k.dialoog).onclick = async () => { try { for (const x of [...mee, i]) await k.wis(x); seintjes(k); k.sluitVenster(); lijst = i.type === "relatie" ? lijst : i.type; const p = i.velden.persoon; naar(p && k.item(p) ? p : ""); } catch (err) { $(".fout", k.dialoog).textContent = err.message; } };
  }

  const opties = (l, nu, leeg) => (leeg === undefined ? "" : `<option value="">${leeg}</option>`) + l.map(([w, n]) => `<option value="${esc(w)}" ${w === nu ? "selected" : ""}>${esc(n)}</option>`).join("");
  function relatieVenster(p, r = null) {
    const anderen = stam(k, "persoon").filter((x) => x.id !== p.id).sort(opNaam), ander = r && (r.velden.vanPersoon === p.id ? r.velden.naarPersoon : r.velden.vanPersoon); let wat = r ? relatieTussen([r], p.id, ander) || "anders" : "kind";
    if (!anderen.length) return k.venster(`<h2>Relatie toevoegen</h2><p class="muted">Voeg eerst de andere persoon toe bij Mensen.</p><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`);
    k.venster(`<form><h2>${r ? "Relatie wijzigen" : "Relatie toevoegen"}</h2><label>Wie<select name="ander">${opties(anderen.map((x) => [x.id, naam(x)]), ander)}</select></label><label>Is van ${esc(naam(p))}<select name="wat">${opties(Object.entries(RELATIES), wat)}</select></label><label id="st">Status<select name="status"></select></label>
      <p class="fout" role="alert"></p><div class="rij">${r ? `<button type="button" class="danger" id="los">Verwijderen</button>` : `<button type="button" class="grow" data-dicht>Annuleren</button>`}<button class="primary grow">Opslaan</button></div></form>`);
    const f = $("form", k.dialoog), st = () => { wat = f.elements.wat.value; const l = statussen(wat); $("#st", k.dialoog).hidden = !l.length; f.elements.status.innerHTML = opties(l.map((x) => [x, STATUS[x]]), r?.velden.status, "Niet ingevuld"); }; f.elements.wat.onchange = st; st();
    if (r) $("#los", k.dialoog).onclick = async () => { try { await k.wis(r); k.sluitVenster(); bekijk(p); } catch (err) { $(".fout", k.dialoog).textContent = err.message; } };
    k.formulier(f, async (e) => {
      const velden = { vanPersoon: p.id, naarPersoon: e.ander.value, relatie: e.wat.value, ...(e.status.value ? { status: e.status.value } : {}) };
      if (stam(k, "relatie").some((x) => x.id !== r?.id && [x.velden.vanPersoon, x.velden.naarPersoon].sort().join() === [p.id, e.ander.value].sort().join())) throw new Error("Deze twee mensen hebben al een relatie. Wijzig die.");
      await k.schrijf(r, { ...kaal(r), soort: "stam", type: "relatie", naam: "", velden: { ...r?.velden, ...velden, ...(e.status.value ? {} : { status: undefined }) } }); k.sluitVenster(); bekijk(k.item(p.id));
    });
  }

  /** Invullen in korte bladen. Alles blijft staan als je van blad wisselt. */
  function bewerk(i, type, persoonId) {
    const S = SOORTEN[type], mensen = stam(k, "persoon").sort(opNaam), mij = ik(k), eerste = type === "persoon" && !i && !mij, vooraf = i ? i.velden : { ...(["persoon", "adres", "organisatie"].includes(type) ? { land: NEDERLAND } : {}), ...(type === "identiteit" ? { documentsoort: "paspoort", uitgifteland: NEDERLAND } : {}) };
    const adressen = [...new Map(stam(k).filter((x) => x.velden.adres && x.id !== i?.id).map((x) => [`${x.velden.adres}|${x.velden.postcode ?? ""}`.toLowerCase(), x])).values()].slice(0, 8);
    const invoer = (x) => {
      const V = VELDEN[x], n = veldNaam(type, x), w = vooraf[x] ?? "";
      if (V.keuzes) return `<label>${n}<select name="${x}">${opties(Object.entries(V.keuzes), w, x === "documentsoort" ? undefined : "Niet ingevuld")}</select></label>`;
      if (V.lang) return `<label>${n}<textarea name="${x}" rows="3" maxlength="2000">${esc(w)}</textarea></label>`;
      return `<label>${n}<input name="${x}" value="${esc(w)}" maxlength="240" autocomplete="off" ${V.soort ? `type="${V.soort === "datum" ? "date" : V.soort}"` : ""} ${V.cijfers ? 'inputmode="numeric"' : ""} ${V.gevoelig ? 'autocapitalize="characters" spellcheck="false"' : ""}></label>`;
    };
    const extra = type === "identiteit" ? `<label>Van<select name="persoon" required>${opties(mensen.map((p) => [p.id, naam(p)]), i?.velden.persoon ?? persoonId ?? mij?.id, mensen.length ? undefined : "Voeg eerst een persoon toe")}</select></label>`
      : type !== "persoon" ? "" : eerste ? `<label class="vink"><input type="checkbox" name="ik" checked>Dit ben ik</label>` : !i && mij ? `<label>Wie is dit voor jou?<select name="relatie">${opties(Object.entries(RELATIES), "", "Geen relatie met mij")}</select></label>` : !mij ? `<label class="vink"><input type="checkbox" name="ik">Dit ben ik</label>` : "";
    main.innerHTML = `${kop(i ? naam(i) : S.naam)}${S.bladen.length > 1 ? chips(S.bladen.map(([n], b) => [String(b), n]), "0", "Blad") : ""}
      <form class="invul" novalidate>${S.bladen.map(([, velden], b) => `<section data-blad="${b}" ${b ? "hidden" : ""}>${b ? "" : extra}${velden.map(invoer).join("")}${velden.includes("adres") && adressen.length ? `<button type="button" class="link" data-adres>Adres overnemen</button>` : ""}</section>`).join("")}
      <p class="fout" role="alert"></p><div class="onder"><button class="primary">Opslaan</button></div></form>`;
    const f = $("form"), open = (b) => { main.querySelectorAll("section").forEach((s) => (s.hidden = s.dataset.blad !== b)); main.querySelectorAll("[data-chip]").forEach((c) => c.setAttribute("aria-selected", c.dataset.chip === b)); };
    klik(open); $("#terug").onclick = () => naar(i?.id ?? persoonId ?? "");
    main.querySelectorAll("[data-adres]").forEach((b) => (b.onclick = () => {
      k.venster(`<h2>Adres overnemen</h2>${adressen.map((x, n) => `<button type="button" class="keuze" data-n="${n}">${icoon("plek")}<span>${esc([x.velden.adres, x.velden.plaats].filter(Boolean).join(", "))}</span></button>`).join("")}<div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`);
      k.dialoog.querySelectorAll("[data-n]").forEach((c) => (c.onclick = () => { for (const x of ["adres", "postcode", "plaats", "land"]) f.elements[x].value = adressen[c.dataset.n].velden[x] ?? ""; k.sluitVenster(); }));
    }));
    k.formulier(f, async (e) => {
      const velden = { ...i?.velden }; for (const x of veldenVan(type)) velden[x] = e[x].value; if (e.persoon) velden.persoon = e.persoon.value; if (e.ik?.checked) velden.ik = "ja";
      if (type === "identiteit" && !velden.persoon) throw new Error("Kies van wie dit document is");
      const schoon = schoonmaken(type, velden), vast = Object.keys(schoon).filter((x) => !["land", "ik", "persoon", "documentsoort", "uitgifteland"].includes(x)); if (!vast.length) throw new Error("Vul minstens één gegeven in");
      const nieuw = await k.schrijf(i, { ...kaal(i), soort: "stam", type, naam: i?.naam ?? "", velden: schoon });
      if (e.relatie?.value) await k.schrijf(null, { soort: "stam", type: "relatie", naam: "", velden: { vanPersoon: mij.id, naarPersoon: nieuw.id, relatie: e.relatie.value } });
      if (type === "identiteit") seintjes(k); lijst = persoonId ? "persoon" : type; history.replaceState(null, "", `#stamgegevens/${nieuw.id}`); toon([nieuw.id]);
    });
  }
  const kaal = (i) => { if (!i) return {}; const { id, versie, delen, weg, ...rest } = i; return rest; };

  function toon(pad) {
    scan?.stop(); scan = null; const [a, b, c] = pad;
    if (!a) return overzicht();
    if (a === "lees") { scan = lezen(k, { persoonId: b, kop, naam, terug: () => naar(b ?? ""), klaar: (id) => { seintjes(k); history.replaceState(null, "", `#stamgegevens/${id}`); toon([id]); } }); return; }
    // Nog zonder knop: René Tools kan het bestand nog niet maken.
    if (a === "tools") { scan = overzetten(k, { kop, terug: () => naar(), klaar: () => { seintjes(k); naar(); } }); return; }
    if (a === "nieuw" && Object.hasOwn(SOORTEN, b ?? "")) return bewerk(null, b, c);
    const i = k.item(a); if (!i || i.soort !== "stam" || !SOORTEN[i.type].bladen.length) return overzicht();
    return b === "bewerk" ? bewerk(i, i.type) : bekijk(i);
  }
  return { toon, weg: () => { scan?.stop(); scan = null; }, dicht: () => { scan?.stop(); scan = null; tabVan = null; } };
}

export const deel = { id: "stamgegevens", naam: "Stamgegevens", icoon: "contacten", soorten: ["stam"], onderdeel: "stamgegevens", maak, titel: (i) => naamVan(i), open: seintjes };
export { DOCUMENTEN, GESLACHT, volledig };
