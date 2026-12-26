import { icoon } from "/shared/iconen.js";
import { euro, leesEuro } from "/shared/werkgetallen.js";
import { phoneScreen } from "./fold.js";
import { zonderToetsenbord } from "./ruimte.js";
import { dagTekst, dagVan } from "./taken.js";
import { createOverzetten } from "./inkoopverhuis.js";
import { createWebsites } from "./websites.js";

const SOORT = { "": "Nog niet gekozen", inkoop: "Inkoop en materiaal", kantoor: "Kantoor", software: "Software", telefoon: "Telefoon en internet", vervoer: "Vervoer", reizen: "Reizen", eten: "Eten en drinken", opleiding: "Opleiding", reclame: "Reclame", verzekering: "Verzekering", huur: "Huur", pand: "Koop of verbouwing van een pand", advies: "Advies", anders: "Anders" };
const BETALEN = { zelf: "Ik maak het zelf over", vanzelf: "Gaat vanzelf, of is al betaald" };
const vandaag = () => dagVan(new Date());
const bedrag = (centen, munt = "EUR") => (centen === null ? "" : munt === "EUR" ? euro(centen) : (centen / 100).toLocaleString("nl-NL", { style: "currency", currency: munt }));
/** Een creditfactuur heeft een bedrag onder nul. */
const leesBedrag = (s) => { const t = s.trim(); return !t ? null : t.startsWith("-") ? -leesEuro(t.slice(1)) : leesEuro(t); };

/** Facturen van leveranciers binnen Werk (src/inkoop): nakijken, bewaren en terugvinden. */
export function createInkoop({ api, esc, st, stip, bedrijfVeld, klantKeuze, naam, zeg, leeg, rij, venster, dlg, ga, teken, perBlad, probeer, titel, openers }, delen) {
  const $ = (s, el = document) => el.querySelector(s), vak = $("#werkVak");
  const mijn = { blad: 0, over: false, r: null, vuil: false };

  async function lijst() {
    mijn.r = null; mijn.vuil = false;
    const n = Math.max(3, perBlad() - 1), wat = mijn.over ? "over" : "goed", [l, w] = await Promise.all([api(`/api/inkoop?wat=${wat}&aantal=${n}&vanaf=${mijn.blad * n}`), api("/api/inkoop?wat=nieuw&aantal=1")]), s = l.stand, totaal = mijn.over ? s.over : s.goed, bladen = Math.max(1, Math.ceil(totaal / n));
    if (!l.items.length && mijn.blad) { mijn.blad = 0; return lijst(); }
    const regel = (r) => rij(`data-inkoop="${r.id}"`, stip(r.bedrijf) + (esc(r.leverancier) || "Onbekend"), [r.datum ? dagTekst(r.datum) : "", esc(r.nummer)].filter(Boolean).join(" · "), bedrag(r.incl, r.valuta));
    const pager = bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-iblad="-1" ${mijn.blad ? "" : "disabled"}>Vorige</button><span class="muted">${mijn.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-iblad="1" ${mijn.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : "";
    if (mijn.over) return `<p class="muted werk-kort">Dit leek ons geen factuur, of jij zei dat. Tik erop als het er toch een is.</p><ul class="file-list">${l.items.map(regel).join("") || `<li class="files-empty">Niets overgeslagen.</li>`}</ul>${pager}<div class="row-actions"><button type="button" class="ghost" data-idoe="lijst">Terug naar je facturen</button></div>`;
    const kijk = s.nieuw ? rij(`data-inkoop="${w.items[0].id}"`, s.nieuw === 1 ? "Eén factuur nakijken" : `${s.nieuw} facturen nakijken`, "Klopt het, dan bewaren we hem voor je administratie", "", "let-op") : "", lezen = s.lezen ? `<p class="muted werk-kort">${s.lezen === 1 ? "Eén bestand wordt nog gelezen." : `${s.lezen} bestanden worden nog gelezen.`}</p>` : "";
    if (!s.goed && !s.nieuw) return `${lezen}${leeg("bon", l.keuzes.mail ? "Nog geen facturen van leveranciers. Komt er een in je mail, dan zie je hem hier." : "Laat Eigen Cloud de facturen uit je mail halen, of maak een foto van een bon.", `${l.keuzes.mail ? "" : '<button type="button" class="primary" data-idoe="mailaan">Uit mijn mail halen</button>'}<button type="button" class="${l.keuzes.mail ? "primary" : "ghost"}" data-idoe="erbij">Factuur of bon toevoegen</button>`)}${s.over ? '<div class="row-actions"><button type="button" class="ghost" data-idoe="over">Overgeslagen</button></div>' : ""}`;
    return `${lezen}<ul class="file-list" id="inkoopLijst">${kijk}${l.items.map(regel).join("")}</ul>${pager}
      <div class="row-actions">${s.over ? `<button type="button" class="ghost" data-idoe="over">Overgeslagen</button>` : ""}${s.goed ? `<button type="button" class="ghost" data-idoe="mee">Downloaden</button><button type="button" class="ghost" data-idoe="abonnementen">Abonnementen</button>` : ""}</div>`;
  }

  // ───────── Nakijken ─────────
  const adres = (r) => `/api/inkoop/${r.id}/document/${encodeURIComponent(r.naam)}`;
  const veldenHtml = (r) => `<label>Leverancier<input name="leverancier" required maxlength="200" autocomplete="off" value="${esc(r.leverancier)}"></label>${bedrijfVeld(r.bedrijf)}
    <div class="row taak-rij"><label>Factuurdatum<input type="date" name="datum" required value="${r.datum ?? ""}"></label><label>Totaal met btw<input name="incl" inputmode="decimal" required value="${r.incl === null ? "" : euro(r.incl, false)}"></label></div>
    <div class="row taak-rij"><label>Factuurnummer<input name="nummer" maxlength="60" autocomplete="off" value="${esc(r.nummer)}"></label><label>Waarvan btw<input name="btw" inputmode="decimal" value="${r.btw === null ? "" : euro(r.btw, false)}"></label></div>
    <label>Soort kosten<select name="categorie">${Object.entries(SOORT).map(([id, l]) => `<option value="${id}" ${id === r.categorie ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>Betalen<select name="betalen">${Object.entries(BETALEN).map(([id, l]) => `<option value="${id}" ${id === r.betalen ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <details><summary>Meer gegevens</summary><div class="row taak-rij"><label>Betalen voor<input type="date" name="vervalt" value="${r.vervalt ?? ""}"></label><label>Munt<input name="valuta" maxlength="3" pattern="[A-Za-z]{3}" required value="${esc(r.valuta)}"></label></div><label>IBAN<input name="iban" maxlength="50" autocomplete="off" value="${esc(r.iban)}"></label><label>Notitie<textarea name="notitie" rows="2" maxlength="5000">${esc(r.notitie)}</textarea></label></details>`;
  /** Bij welk bedrijf hij hoort, als er meer zijn. */
  const bedrijfUit = (f) => (f.bedrijf ? { bedrijf: Number(f.bedrijf.value) } : {});
  const uit = (f) => ({ leverancier: f.leverancier.value, datum: f.datum.value || null, vervalt: f.vervalt.value || null, nummer: f.nummer.value, incl: leesBedrag(f.incl.value), btw: leesBedrag(f.btw.value), valuta: f.valuta.value.toUpperCase(), iban: f.iban.value, categorie: f.categorie.value, betalen: f.betalen.value, notitie: f.notitie.value });
  const websites = createWebsites({ api, esc, zeg, leeg, rij, venster, dlg, teken, probeer, titel });
  const overzetten = createOverzetten({ api, esc, zeg, leeg, rij, venster, dlg, ga, teken, probeer, titel, bedrag, website: websites.erbij });
  async function scherm(id) {
    if (id === "websites") { mijn.r = null; mijn.vuil = false; return websites.scherm(); }
    if (id === "overzetten") { mijn.r = null; mijn.vuil = false; return overzetten.scherm(); }
    if (mijn.r?.id !== id) mijn.vuil = false;
    const r = (mijn.r = await api(`/api/inkoop/${id}`)), klaar = r.status === "goed", soort = r.naam.split(".").pop().toLowerCase(), naast = !klaar && !phoneScreen() && innerWidth > 1000 && soort === "pdf" && navigator.pdfViewerEnabled;
    titel.textContent = klaar ? r.leverancier : "Nakijken";
    if (klaar) return `<p class="factuur-stand"><b>${bedrag(r.incl, r.valuta)}</b><span>${r.betaald ? `Betaald ${dagTekst(r.betaald)}` : r.betalen === "vanzelf" ? "Gaat vanzelf" : r.vervalt ? `Betalen voor ${dagTekst(r.vervalt)}` : dagTekst(r.datum)}</span></p>
      <div class="werk-acties">${soort === "xml" ? "" : `<button type="button" class="ghost" data-idoe="bekijk">${icoon("oog")}Bekijken</button>`}<button type="button" class="ghost" data-idoe="wijzig">${icoon("schrijf")}Wijzigen</button><button type="button" class="${r.betaald ? "ghost" : "primary"}" data-idoe="betaald">${icoon("vink")}${r.betaald ? "Niet betaald" : "Betaald"}</button></div>
      <ul class="werk-velden">${[["Bedrijf", esc(st.bedrijven.find((b) => b.id === r.bedrijf)?.naam ?? "")], ["Factuurnummer", esc(r.nummer)], ["Factuurdatum", dagTekst(r.datum)], ["Btw", bedrag(r.btw, r.valuta)], ["Soort kosten", r.categorie ? SOORT[r.categorie] : ""], ["IBAN", esc(r.iban)], ["Notitie", esc(r.notitie).replace(/\n/g, "<br>")]].filter(([, w]) => w).map(([l, w]) => `<li class="werk-veld"><small>${l}</small><span>${w}</span></li>`).join("")}</ul>
      ${r.tot ? `<p class="note">${icoon("slot")} Ligt vast in je bewaarmap tot en met ${r.tot.slice(0, 4)}.</p>` : ""}
      ${r.door ? `<ul class="file-list">${rij(r.door.factuur ? `data-factuur="${r.door.factuur}"` : 'data-idoe="door"', `Voor ${esc(naam(r.door.klant)) || "een klant"}`, r.door.factuur ? "Staat op een factuur" : "Komt op de volgende factuur", euro(r.door.bedrag), "bedrijf")}</ul>` : ""}
      <div class="row-actions">${r.door ? "" : '<button type="button" class="ghost" data-idoe="door">Doorberekenen</button>'}${r.bericht ? '<button type="button" class="ghost" data-idoe="mail">Naar de mail</button>' : ""}<button type="button" class="ghost danger" data-idoe="weg">Weghalen</button></div>`;
    const op = [r.anderIban ? "Dit rekeningnummer is anders dan op eerdere facturen van deze leverancier. Bel ze op een nummer dat je al kende voordat je betaalt." : "", r.dubbel ? `Je hebt al zo'n factuur van ${dagTekst(r.dubbel.datum)}. Waarschijnlijk is deze dubbel.` : "", r.geschat ? "De datum stond er niet duidelijk op. We namen de dag waarop hij binnenkwam." : ""].filter(Boolean);
    return `<div class="${naast ? "inkoop-naast" : ""}"><form id="inkoopForm">${op.map((t, i) => `<p class="inkoop-let${i || r.geschat && op.length === 1 ? "" : " erg"}">${icoon("let-op")}<span>${t}</span></p>`).join("")}
      ${naast || soort === "xml" ? "" : `<button type="button" class="ghost inkoop-kijk" data-idoe="bekijk">${icoon("oog")}<span class="grow">${esc(r.naam)}</span></button>`}${veldenHtml(r)}<p class="error" role="alert"></p>
      <div class="row-actions factuur-klaar"><button type="button" class="ghost" data-idoe="geen">${r.dubbel ? "Dubbel, overslaan" : "Geen factuur"}</button><button class="primary">${icoon("vink")}Klopt, bewaren</button></div></form>${naast ? `<iframe src="${esc(adres(r))}" title="${esc(r.naam)}"></iframe>` : ""}</div>`;
  }
  /** Naar de volgende om na te kijken, of terug naar de lijst als dit de laatste was. */
  const verder = (r) => { mijn.vuil = false; mijn.r = null; ga(r.volgende ? `inkoop/${r.volgende}` : "inkoop"); };
  vak.addEventListener("input", (e) => { if (e.target.form?.id === "inkoopForm") mijn.vuil = true; });
  vak.addEventListener("submit", async (e) => {
    if (e.target.id !== "inkoopForm") return; e.preventDefault(); const f = e.target, r = mijn.r, knop = $("button.primary", f); knop.disabled = true;
    try { const w = bedrijfUit(f.elements); if (w.bedrijf && w.bedrijf !== r.bedrijf) await api(`/api/inkoop/${r.id}`, { method: "PATCH", body: w }); await api(`/api/inkoop/${r.id}/goed`, { method: "POST", body: uit(f.elements) }); zeg("Bewaard voor je administratie.", async () => { await api(`/api/inkoop/${r.id}/terug`, { method: "POST", body: {} }); ga(`inkoop/${r.id}`); }); verder(r); }
    catch (err) { $(".error", f).textContent = err.message; knop.disabled = false; }
  });

  // ───────── Toevoegen ─────────
  const map = async () => (await api("/api/inkoop/binnen", { method: "POST", body: {} })).map;
  const gelukt = () => { zeg("We lezen hem nu. Hij staat zo in de lijst."); ga("inkoop"); teken(); };
  async function stuur(files) {
    const naar = await map();
    for (const f of files) {
      const beeld = /^image\//.test(f.type), fd = new FormData(); if (beeld) fd.append("kleur", f, f.name); else { fd.append("lastModified", String(f.lastModified)); fd.append("file", f, f.name); }
      const r = await fetch(beeld ? `/api/bestanden/scan?${new URLSearchParams({ naam: f.name.replace(/\.\w+$/, "") || "Bon", map: naar })}` : `/api/bestanden/upload?map=${naar}`, { method: "POST", body: fd }), uitslag = await r.json().catch(() => ({}));
      if (!r.ok || uitslag[0]?.fout) throw new Error(uitslag[0]?.fout ?? uitslag.error ?? "Uploaden lukte niet");
    }
    gelukt();
  }
  function erbij() {
    venster(`<h3>Factuur of bon toevoegen</h3><ul class="file-list">${rij('data-bij="scan"', "Foto maken", "Van een bon of een brief op papier", "", "scan")}${rij('data-bij="bestand"', "Bestand kiezen", "Een pdf, een e-factuur of een foto", "", "bestand")}${rij('data-bij="website"', "Ophalen bij een website", "Facturen waarvoor je ergens moet inloggen", "", "download")}${rij('data-bij="map"', "Map Binnen openen", "Alles wat je daarin zet, ook vanaf je computer, lezen we vanzelf", "", "map")}</ul><input type="file" multiple hidden accept=".pdf,.xml,image/*">`);
    const kies = $("input[type=file]", dlg); kies.onchange = () => { const f = [...kies.files]; if (!f.length) return; dlg.close(); probeer(() => stuur(f)); };
    $("ul", dlg).onclick = (e) => { const d = e.target.closest("[data-bij]")?.dataset.bij; if (!d) return; if (d === "bestand") return kies.click(); dlg.close(); if (d === "website") return ga("inkoop/websites"); probeer(async () => { const m = await map(); if (d === "map") location.hash = `bestanden/${m}`; else delen.bestanden.scan(m, gelukt); }); };
  }
  async function instellen() {
    const { keuzes: k } = await api("/api/inkoop?aantal=1");
    venster(`<h3>Facturen van leveranciers</h3><label class="check"><input type="checkbox" name="mail" ${k.mail ? "checked" : ""}>Facturen uit mijn mail halen</label><label>Mail vanaf<input type="date" name="vanaf" required value="${k.vanaf}"><small>Met een eerdere dag halen we ook oudere facturen op.</small></label><p class="muted">Het lezen gebeurt op je eigen server. We betalen of versturen nooit iets.</p><button type="button" class="link" data-verhuis>Facturen verhuizen uit René Tools</button>`, { bewaar: async (f) => { await api("/api/inkoop/keuzes", { method: "PUT", body: { mail: f.mail.checked, vanaf: f.vanaf.value } }); } });
    $("[data-verhuis]", dlg).onclick = () => { dlg.close(); ga("inkoop/overzetten"); };
    zonderToetsenbord(dlg);
  }
  function mee() {
    const nu = new Date(), kw = Math.floor(nu.getMonth() / 3) + 1, vorig = kw === 1 ? [nu.getFullYear() - 1, 4] : [nu.getFullYear(), kw - 1], knop = (j, k, l) => `<li><a class="file-row" href="/api/inkoop/export.csv?jaar=${j}${k ? `&kwartaal=${k}` : ""}" download><span class="tegel">${icoon("download")}</span><span class="grow"><b>${l}</b><small>${k ? `Kwartaal ${k} van ${j}` : j}</small></span></a></li>`;
    venster(`<h3>Downloaden voor je boekhouding</h3><ul class="file-list">${knop(vorig[0], vorig[1], "Vorig kwartaal")}${knop(nu.getFullYear(), kw, "Dit kwartaal")}${knop(nu.getFullYear(), 0, "Dit jaar")}</ul><p class="muted">Een lijst voor Excel. De facturen zelf staan in Bestanden, in de map Administratie.</p>`);
  }

  async function abonnementen() {
    const { items, perJaar } = await api(`/api/abonnementen?vandaag=${vandaag()}`), per = { maand: "per maand", kwartaal: "per kwartaal", jaar: "per jaar" };
    if (!items.length) return venster(`<h3>Abonnementen</h3><p>Nog geen vaste facturen gevonden. Stuurt een leverancier er drie met steeds dezelfde tussenpoos, dan staat hij hier vanzelf.</p>`);
    venster(`<h3>Abonnementen</h3><p class="werk-som"><b>${euro(perJaar)}</b><span>per jaar</span></p><ul class="file-list werk-voorstel">${items.map((a, i) => `<li><button type="button" class="file-row" data-ab="${i}"><span class="grow"><b>${esc(a.naam)}</b><small>${a.mist ? "Laatste factuur ontbreekt" : a.duurder ? `Duurder, was ${bedrag(a.vorige, a.valuta)}` : `Volgende rond ${dagTekst(a.volgende)}`}</small></span><span class="werk-getal">${bedrag(a.bedrag, a.valuta)}<small>${per[a.ritme]}</small></span></button><button type="button" class="ghost icoonknop" data-los="${i}" aria-label="Geen abonnement meer">${icoon("sluit")}</button></li>`).join("")}</ul>`, { vol: items.length > 6 });
    $(".werk-voorstel", dlg).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.ab) { dlg.close(); return ga(`inkoop/${items[b.dataset.ab].factuur}`); } const a = items[b.dataset.los], zet = (los) => api(`/api/abonnementen/${a.leverancier}`, { method: "PUT", body: { los } }); dlg.close(); probeer(async () => { await zet(true); zeg(`${a.naam} staat niet meer bij je abonnementen.`, () => zet(false)); }); };
  }
  const DOE = {
    erbij, mee, abonnementen, over: () => { mijn.over = true; mijn.blad = 0; return teken(); }, lijst: () => { mijn.over = false; mijn.blad = 0; return teken(); }, mailaan: async () => { await api("/api/inkoop/keuzes", { method: "PUT", body: { mail: true } }); zeg("We zoeken in je mail. Dat duurt even."); await teken(); },
    bekijk: () => { const r = mijn.r, s = r.naam.split(".").pop().toLowerCase(); return delen.bestanden.view({ id: adres(r), naam: r.naam, soort: s === "pdf" ? "application/pdf" : s === "png" ? "image/png" : /^jpe?g$/.test(s) ? "image/jpeg" : "", grootte: 0, isMap: false, adres: adres(r) }); },
    geen: async () => { const r = mijn.r; await api(`/api/inkoop/${r.id}/geen`, { method: "POST", body: { leer: !r.dubbel } }); zeg("Overgeslagen.", async () => { await api(`/api/inkoop/${r.id}/terug`, { method: "POST", body: {} }); ga(`inkoop/${r.id}`); }); verder(r); },
    betaald: async () => { await api(`/api/inkoop/${mijn.r.id}`, { method: "PATCH", body: { betaald: mijn.r.betaald ? null : vandaag() } }); await teken(); },
    wijzig: () => { const r = mijn.r; venster(`<h3>Factuur wijzigen</h3>${veldenHtml(r)}`, { vol: true, bewaar: async (f) => { await api(`/api/inkoop/${r.id}`, { method: "PATCH", body: { ...uit(f), ...bedrijfUit(f) } }); } }); zonderToetsenbord(dlg); },
    door: () => {
      const r = mijn.r, d = r.door, pad = `/api/inkoop/${r.id}/doorberekenen`, bedragNu = d?.bedrag ?? (r.valuta === "EUR" && r.incl > 0 ? r.incl - (r.btw ?? 0) : null);
      venster(`<h3>Doorberekenen</h3><label>Klant<select name="klant" required>${klantKeuze(d?.klant, "Kies een klant")}</select></label><label>Op de factuur<input name="tekst" required maxlength="500" value="${esc(d?.tekst ?? r.leverancier)}"></label><label>Bedrag zonder btw<input name="bedrag" inputmode="decimal" required value="${bedragNu === null ? "" : euro(bedragNu, false)}"></label><p class="muted">Hij komt vanzelf op de volgende factuur voor deze klant.</p>`, {
        weg: d ? async () => { await api(pad, { method: "DELETE" }); } : null, wegTekst: "Niet doorberekenen", bewaar: async (e) => { await api(pad, { method: "PUT", body: { klant: e.klant.value, tekst: e.tekst.value, bedrag: leesEuro(e.bedrag.value) } }); },
      }); zonderToetsenbord(dlg);
    },
    mail: () => openers.mail({ id: mijn.r.bericht }),
    weg: () => { const r = mijn.r; venster(`<h3>Factuur weghalen?</h3><p>Een factuur van je bedrijf moet je zeven jaar bewaren, en een van een pand tien jaar. Haal hem alleen weg als hij hier niet hoort.</p><p class="muted">Het bestand gaat naar de prullenbak.</p>`, { wegTekst: "Toch weghalen", daarna: async () => {}, weg: async () => { await api(`/api/inkoop/${r.id}`, { method: "DELETE" }); return () => { zeg("Weggehaald."); ga("inkoop"); }; } }); },
  };
  return {
    lijst, scherm, erbij, instellen, abonnementen,
    /** Ben je iets aan het invullen, dan tekenen we het scherm niet vanzelf opnieuw. */
    bezig: () => mijn.vuil && !!$("#inkoopForm"),
    tik(d) { if (websites.tik(d) || overzetten.tik(d)) return true; if (d.idoe) probeer(() => DOE[d.idoe]()); else if (d.inkoop) ga(`inkoop/${d.inkoop}`); else if (d.iblad) { mijn.blad += Number(d.iblad); teken(); } else return false; return true; },
  };
}
