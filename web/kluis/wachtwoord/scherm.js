/**
 * De Wachtwoordkluis: logins, notities en herstelcodes, met je inlogcodes erbij. Alles staat versleuteld in de kluis; de server ziet er niets van.
 * Adressen: #wachtwoorden, …/nieuw, …/<id>, …/<id>/bewerk, …/nakijken, …/keuzes, …/binnenhalen en …/bewaren.
 * De Authenticator (authenticator.js) laat dezelfde logins zien, maar dan alleen de codes.
 */
import { bewaren } from "./bewaren.js";
import { maakBewerk } from "./bewerk.js";
import { binnenhalen } from "./binnenhalen.js";
import { logins, schil } from "./gedeeld.js";
import { maakItem } from "./item.js";
import { keuzes } from "./keuzes.js";
import { inMap, isNotitie, mapPad, mappenVan, past, siteNaam, SOORT, VOLGORDE } from "./login.js";
import { nakijken } from "./sterkte.js";
import { vergeetSleutels } from "./totp.js";

const FILTERS = { favoriet: ["Favorieten", (i) => i.favoriet], code: ["Met code", (i) => i.totp], notitie: ["Notities", isNotitie] };

function maak(k) {
  const { main, $, esc, knop, icoon } = k, s = schil(k, "wachtwoorden"), { naar, kop, zeg } = s, item = maakItem(k, s), bewerk = maakBewerk(k, s);
  let zoek = "", filter = "alles", map = "", blad = 0, kies = null, bezig = null; // kies = de aangevinkte logins, of null
  const klein = (i) => i.gebruiker || (i.sites?.[0] ? siteNaam(i.sites[0]) : isNotitie(i) ? "Notitie" : i.totp ? "Inlogcode" : "");
  const controle = () => { const n = s.keus(); return nakijken(logins(k), { oudDagen: Number(n.oud), dubbel: n.dubbel === "ja" }); };

  function lijst() {
    const alles = logins(k), keus = s.keus(), mappen = mappenVan(alles), n = controle(), letOp = new Set([...n.zwak, ...n.dubbel, ...n.oud]).size;
    if (map && !mappen.some(([m]) => m === map)) map = ""; if (filter !== "alles" && !alles.some(FILTERS[filter][1])) filter = "alles";
    const chips = [["alles", "Alles"], ...Object.entries(FILTERS).filter(([, [, f]]) => alles.some(f)).map(([id, [naam]]) => [id, naam])];
    main.innerHTML = `${kies ? `<div class="kop">${knop("terug", "sluit", "Stoppen met kiezen")}<h1 id="hoeveel"></h1><button type="button" class="link" id="alle">Alles</button></div>` : kop("Wachtwoordkluis", alles.length ? knop("nakijken", "beveiligd", letOp ? `Nakijken, ${letOp} vragen aandacht` : "Nakijken", letOp ? "kaal ww-stip" : "kaal") + knop("meer", "puntjes", "Meer") : "")}
      ${alles.length ? `<input type="search" id="wzoek" placeholder="Zoeken in je logins" aria-label="Zoeken in je logins" autocomplete="off" value="${esc(zoek)}">${chips.length > 1 || mappen.length ? s.chips(chips, filter, "Welke logins", mappen.length ? `<button type="button" id="map" aria-pressed="${!!map}">${icoon("map")}<span>${map ? esc(map) : "Mappen"}</span></button>` : "") : ""}` : ""}
      <ul class="lijst"></ul><div id="bladen"></div>
      ${kies ? `<div class="onder ww-plakt"><button type="button" id="kmap">${icoon("map")}Map</button><button type="button" id="kster">${icoon("ster")}Favoriet</button><button type="button" class="danger" id="kweg">${icoon("prullenbak")}Weg</button></div>`
      : alles.length ? `<div class="onder ww-plakt"><button type="button" id="codes">${icoon("klok")}Authenticator</button><button type="button" class="primary" id="nieuw">${icoon("plus")}Toevoegen</button></div>`
      : `<div class="onder ww-plakt"><button type="button" id="nieuw">${icoon("plus")}Zelf toevoegen</button><button type="button" class="primary" id="haal">${icoon("download")}Binnenhalen</button></div>`}`;
    const deze = () => alles.filter((i) => (filter === "alles" || FILTERS[filter][1](i)) && (!map || inMap(i, map)) && (!zoek || past(i, zoek))).sort(VOLGORDE[keus.volgorde] ?? VOLGORDE.naam);
    const snel = (i) => { const wat = keus.knop === "code" && i.totp ? "code" : keus.knop === "gebruiker" && i.gebruiker ? "gebruiker" : keus.knop === "geen" ? "" : i.wachtwoord ? "wachtwoord" : i.totp ? "code" : ""; return wat && `<button type="button" class="kaal icoonknop" data-snel="${wat}" data-id="${i.id}" aria-label="${esc({ code: `Code van ${i.naam} kopiëren`, gebruiker: `Gebruikersnaam van ${i.naam} kopiëren`, wachtwoord: `Wachtwoord van ${i.naam} kopiëren` }[wat])}">${icoon(wat === "code" ? "klok" : "kopieer")}</button>`; };
    const tel = () => { if (kies) { $("#hoeveel").textContent = kies.size === 1 ? "1 gekozen" : `${kies.size} gekozen`; for (const b of ["kmap", "kster", "kweg"]) $(`#${b}`).disabled = !kies.size; } };
    function teken() {
      const l = deze(), per = k.perBlad(), bladen = Math.max(1, Math.ceil(l.length / per)); blad = Math.min(blad, bladen - 1);
      const tekst = (i) => `${s.letter(i)}<span><b>${esc(i.naam)}</b><small>${esc(klein(i))}</small></span>`;
      $(".lijst").innerHTML = l.slice(blad * per, (blad + 1) * per).map((i) => (kies ? `<li><label class="regel"><input type="checkbox" data-kies="${i.id}" ${kies.has(i.id) ? "checked" : ""}>${tekst(i)}</label></li>` : `<li><button type="button" class="regel" data-login="${i.id}">${tekst(i)}</button>${i.favoriet ? `<span class="ww-ster" aria-label="Favoriet">${icoon("ster")}</span>` : ""}${snel(i)}</li>`)).join("")
        || `<li class="leeg">${icoon(alles.length ? "zoek" : "sleutel")}${alles.length ? "Niets gevonden." : "Haal je wachtwoorden binnen uit René Tools, je browser of een ander programma. Of zet er zelf een neer."}</li>`;
      $("#bladen").innerHTML = s.bladeren(blad, bladen); if (bladen > 1) { $("#vorige").onclick = () => { blad--; teken(); }; $("#volgende").onclick = () => { blad++; teken(); }; }
      main.querySelectorAll("[data-login]").forEach((b) => (b.onclick = () => { const i = k.item(b.dataset.login); if (keus.tik === "kopieren" && i.wachtwoord) s.kopieer(i.wachtwoord, "Wachtwoord"); else naar(i.id); }));
      main.querySelectorAll("[data-snel]").forEach((b) => (b.onclick = () => { const i = k.item(b.dataset.id), wat = b.dataset.snel; if (wat === "code") s.kopieerCode(i); else s.kopieer(i[wat], wat === "gebruiker" ? "Gebruikersnaam" : "Wachtwoord"); }));
      main.querySelectorAll("[data-kies]").forEach((b) => (b.onchange = () => { if (b.checked) kies.add(b.dataset.kies); else kies.delete(b.dataset.kies); tel(); })); tel();
    }
    teken(); $("#terug").onclick = () => { if (kies) { kies = null; lijst(); } else k.naar(""); };
    s.klikChips((c) => { filter = c; blad = 0; lijst(); }); if ($("#map")) $("#map").onclick = () => kiesMap(mappen, alles.length);
    if ($("#wzoek")) $("#wzoek").oninput = (e) => { zoek = e.target.value.trim(); blad = 0; teken(); };
    if (kies) { $("#alle").onclick = () => { const l = deze(); if (l.every((i) => kies.has(i.id))) kies.clear(); else l.forEach((i) => kies.add(i.id)); teken(); }; $("#kmap").onclick = () => naarMap(mappen); $("#kster").onclick = sterren; $("#kweg").onclick = weggooien; return; }
    $("#nieuw").onclick = () => naar("nieuw"); if ($("#haal")) { $("#haal").onclick = () => naar("binnenhalen"); return; }
    $("#codes").onclick = () => k.naar("authenticator"); $("#nakijken").onclick = () => naar("nakijken"); $("#meer").onclick = meer;
  }

  const actie = (id, icon, label) => `<button type="button" class="keuze" data-doe="${id}">${icoon(icon)}${label}</button>`;
  const dicht = `<div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`;
  function meer() {
    k.venster(`<h2>Wachtwoordkluis</h2>${actie("binnenhalen", "download", "Binnenhalen uit een ander programma")}${actie("kiezen", "vink", "Meer tegelijk kiezen")}${actie("bewaren", "upload", "Buiten de kluis bewaren")}${actie("keuzes", "instellingen", "Hoe het werkt")}${dicht}`);
    k.dialoog.querySelectorAll("[data-doe]").forEach((b) => (b.onclick = () => { k.sluitVenster(); if (b.dataset.doe === "kiezen") { kies = new Set(); lijst(); } else naar(b.dataset.doe); }));
  }
  function kiesMap(mappen, totaal) {
    const rij = (m, naam, n, diep = 0) => `<button type="button" class="keuze" data-m="${esc(m)}" style="padding-left:${14 + diep * 18}px">${icoon("map")}<span class="grow">${esc(naam)}</span><span class="muted">${n}</span></button>`;
    k.venster(`<h2>Mappen</h2><div class="ww-schuif">${rij("", "Alle mappen", totaal)}${mappen.map(([m, n]) => rij(m, m.split("/").at(-1), n, m.split("/").length - 1)).join("")}</div>${dicht}`);
    k.dialoog.querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => { map = b.dataset.m; blad = 0; k.sluitVenster(); lijst(); }));
  }

  // ───────── Meer tegelijk ─────────
  const gekozen = () => [...kies].map((id) => k.item(id)).filter(Boolean), kaal = ({ id, versie, delen, weg, ...inhoud }) => inhoud;
  async function samen(doe, klaar) {
    const l = gekozen(), melding = $(".fout", k.dialoog); try { const mis = await doe(l); k.sluitVenster(); kies = null; lijst(); zeg(mis ? "Niet alles lukte: er was iets intussen gewijzigd. Probeer het nog eens." : klaar(l.length)); } catch (err) { if (melding?.isConnected) melding.textContent = err.message; else zeg(err.message); }
  }
  function naarMap(mappen) {
    k.venster(`<form><h2>Naar een map</h2><label>Map<input name="m" list="wmappen" maxlength="240" autocomplete="off" placeholder="Bijvoorbeeld Werk/Servers"></label><datalist id="wmappen">${mappen.map(([m]) => `<option value="${esc(m)}">`).join("")}</datalist><p class="muted">Laat leeg om ze uit hun map te halen.</p><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button><button class="primary grow">Verplaatsen</button></div></form>`);
    k.formulier($("form", k.dialoog), async ({ m }) => { const pad = mapPad(m.value); await samen((l) => k.schrijfVeel(l.map((i) => { const inhoud = kaal(i); if (pad) inhoud.map = pad; else delete inhoud.map; return { oud: i, inhoud }; })), (n) => (n === 1 ? "1 login verplaatst" : `${n} logins verplaatst`)); });
  }
  function sterren() { const aan = !gekozen().every((i) => i.favoriet); samen((l) => k.schrijfVeel(l.map((i) => { const inhoud = kaal(i); if (aan) inhoud.favoriet = true; else delete inhoud.favoriet; return { oud: i, inhoud }; })), () => (aan ? "Bij je favorieten gezet" : "Uit je favorieten gehaald")); }
  function weggooien() {
    k.venster(`<h2>${kies.size === 1 ? "1 login weggooien?" : `${kies.size} logins weggooien?`}</h2><p class="muted">Ze blijven nog een tijd in de prullenbak van je kluis.</p><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button><button type="button" class="grow danger" id="ja">Weggooien</button></div>`);
    $("#ja", k.dialoog).onclick = () => samen((l) => k.wisVeel(l), (n) => (n === 1 ? "1 login weggegooid" : `${n} logins weggegooid`));
  }

  // ───────── Nakijken ─────────
  let soort = "";
  function gezond() {
    const n = controle(), keus = s.keus(), namen = { zwak: "Zwak", dubbel: "Dubbel", oud: "Oud" }, er = Object.keys(namen).filter((x) => n[x].length); if (!n[soort]?.length) { soort = er[0] ?? ""; blad = 0; }
    const uitleg = { zwak: "Deze zijn makkelijk te raden. Maak er een nieuw wachtwoord voor.", dubbel: "Dit wachtwoord gebruik je op meer plekken. Lekt het op de ene plek uit, dan is de andere ook open.", oud: `Deze heb je al meer dan ${keus.oud} dagen niet gewijzigd.` };
    const groep = new Map(); if (soort === "dubbel") for (const i of n.dubbel) groep.set(i.wachtwoord, [...(groep.get(i.wachtwoord) ?? []), i]);
    const l = soort === "dubbel" ? [...groep.values()].flat() : soort ? [...n[soort]].sort(VOLGORDE.naam) : [], ander = (i) => groep.get(i.wachtwoord).filter((x) => x.id !== i.id).map((x) => x.naam).join(", ");
    main.innerHTML = `${kop("Nakijken")}${er.length ? s.chips(er.map((x) => [x, `${namen[x]} ${n[x].length}`]), soort, "Wat er opvalt") : ""}<p class="muted">${soort ? uitleg[soort] : ""}</p><ul class="lijst"></ul><div id="bladen"></div><p class="muted ww-voet">Dit rekent je eigen apparaat uit. Je wachtwoorden gaan nergens heen.</p>`;
    const teken = () => {
      const per = Math.max(4, k.perBlad() - 1), bladen = Math.max(1, Math.ceil(l.length / per)); blad = Math.min(blad, bladen - 1);
      $(".lijst").innerHTML = l.slice(blad * per, (blad + 1) * per).map((i) => `<li><button type="button" class="regel" data-login="${i.id}">${s.letter(i)}<span><b>${esc(i.naam)}</b><small>${esc(soort === "dubbel" ? `Ook bij ${ander(i)}` : soort === "oud" ? `Sinds ${k.dag(i.wwSinds)}` : klein(i))}</small></span></button></li>`).join("") || `<li class="leeg">${icoon("vink")}Er valt niets op. Je wachtwoorden zijn sterk, en overal anders.</li>`;
      $("#bladen").innerHTML = s.bladeren(blad, bladen); if (bladen > 1) { $("#vorige").onclick = () => { blad--; teken(); }; $("#volgende").onclick = () => { blad++; teken(); }; }
      main.querySelectorAll("[data-login]").forEach((b) => (b.onclick = () => naar(b.dataset.login)));
    };
    teken(); $("#terug").onclick = () => { blad = 0; naar(); }; s.klikChips((c) => { soort = c; blad = 0; gezond(); });
  }

  let vorige = "";
  function toon([a, b]) {
    s.stop(); bezig?.(); bezig = null; if (a !== "nakijken" && vorige === "nakijken" && !a) blad = 0; vorige = a ?? "";
    if (a) kies = null;
    if (a === "nieuw") return bewerk.toon(null, { map });
    if (a === "nakijken") return gezond();
    if (a === "keuzes") return keuzes(k, s);
    if (a === "bewaren") return bewaren(k, s);
    if (a === "binnenhalen") { bezig = binnenhalen(k, s); return; }
    const i = a && k.item(a); if (!i || i.soort !== SOORT) return lijst();
    return b === "bewerk" ? bewerk.toon(i) : item.toon(i);
  }
  return {
    toon, weg: () => { s.stop(); bezig?.(); bezig = null; item.weg(); bewerk.weg(); },
    terug: () => { if (kies) { kies = null; lijst(); return true; } return bewerk.terug(); },
    dicht: () => { s.stop(); bezig?.(); bezig = null; bewerk.dicht(); item.weg(); vergeetSleutels(); zoek = ""; map = ""; kies = null; },
  };
}

export const deel = { id: "wachtwoorden", naam: "Wachtwoorden", icoon: "sleutel", soorten: ["login", "loginkeuze"], onderdeel: "wachtwoorden", maak };
