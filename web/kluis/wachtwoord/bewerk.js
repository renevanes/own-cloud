/** Een login maken of wijzigen, in drie korte bladen, met een wachtwoordmaker erbij. */
import { logins, namenVan } from "./gedeeld.js";
import { MAX, mapPad, mappenVan, schoon, wijzig } from "./login.js";
import { leesPlaatje } from "./qr.js";
import { maak, MAX_LENGTE, MIN_LENGTE, score, STERKTE } from "./sterkte.js";
import { bewaarvorm, leesQr, leesSleutel } from "./totp.js";

const BLADEN = [["login", "Login"], ["meer", "Notitie en map"], ["codes", "Codes"]];

export function maakBewerk(k, s) {
  const { main, $, esc, knop, icoon } = k, { naar, kop, zeg } = s;
  /** vorm = het formulier dat open staat: { i, begin, lees() }. klad = wat je had ingevuld toen je het scherm per ongeluk verliet. */
  let vorm = null, klad = null;
  const gewijzigd = () => !!vorm && JSON.stringify(vorm.lees()) !== vorm.begin;
  const meter = (w) => { const n = score(w); return `<span class="ww-meter s${w ? n : ""}" aria-hidden="true"></span><small>${w ? STERKTE[n] : ""}</small>`; };

  /** Wat er in het formulier staat, als velden van een login. Een sleutel die niet klopt geeft een fout, of telt niet mee (`streng` = false). */
  function velden(v, i, streng = true) {
    const totp = v.totp ? bewaarvorm(leesSleutel(v.totp)) : i?.totp && !v.codeWeg ? i.totp : ""; if (v.totp && !totp && streng) throw new Error("Deze sleutel voor de inlogcode klopt niet. Kopieer hem nog eens van de website.");
    return { ...schoon({ ...v, sites: v.sites.split("\n"), totp: totp || (streng ? "" : i?.totp ?? "") }), map: mapPad(v.map), favoriet: v.favoriet };
  }

  function toon(i, { map = "" } = {}) {
    const alle = logins(k), namen = namenVan(alle), mappen = mappenVan(alle), van = i?.id ?? "nieuw";
    // Een nieuwe login begint met de naam die je bijna overal gebruikt.
    const nu = klad?.van === van ? klad.v : { naam: i?.naam ?? "", gebruiker: i ? i.gebruiker ?? "" : namen[0]?.[1] >= 3 ? namen[0][0] : "", wachtwoord: i?.wachtwoord ?? "", sites: (i?.sites ?? []).join("\n"), map: i ? i.map ?? "" : map, favoriet: !!i?.favoriet, notitie: i?.notitie ?? "", totp: "", codeWeg: false, codes: i?.codes ?? "" };
    main.innerHTML = `${kop(i ? i.naam : "Nieuwe login")}${s.chips(BLADEN, "login", "Blad")}<form class="invul" novalidate autocomplete="off">
      <section data-blad="login"><label>Naam<input name="naam" maxlength="${MAX.naam}" autocomplete="off" placeholder="Bijvoorbeeld Bibliotheek" value="${esc(nu.naam)}"></label>
        <label>Gebruikersnaam of mailadres<input name="gebruiker" maxlength="${MAX.gebruiker}" list="wnamen" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(nu.gebruiker)}"></label><datalist id="wnamen">${namen.slice(0, 12).map(([n]) => `<option value="${esc(n)}">`).join("")}</datalist>
        <div><label for="wpw">Wachtwoord</label><div class="rij"><input name="wachtwoord" id="wpw" class="ww-geheim grow" type="password" maxlength="${MAX.wachtwoord}" autocomplete="new-password" autocapitalize="none" spellcheck="false" value="${esc(nu.wachtwoord)}">${knop("oog", "oog", "Wachtwoord laten zien", "")}${knop("maak", "ververs", "Wachtwoord maken", "")}</div><div class="ww-sterk" id="sterk">${meter(nu.wachtwoord)}</div></div>
        <label>Websites, één per regel<textarea name="sites" rows="2" autocapitalize="none" spellcheck="false" placeholder="Bijvoorbeeld bibliotheek.nl">${esc(nu.sites)}</textarea></label></section>
      <section data-blad="meer" hidden><label>Map<input name="map" maxlength="${MAX.map}" list="wmap" autocomplete="off" placeholder="Bijvoorbeeld Werk/Servers" value="${esc(nu.map)}"></label><datalist id="wmap">${mappen.map(([m]) => `<option value="${esc(m)}">`).join("")}</datalist>
        <label class="vink"><input type="checkbox" name="favoriet" ${nu.favoriet ? "checked" : ""}>Favoriet</label><label>Notitie<textarea name="notitie" rows="9" maxlength="${MAX.notitie}">${esc(nu.notitie)}</textarea></label></section>
      <section data-blad="codes" hidden>${i?.totp ? `<label class="vink"><input type="checkbox" name="codeWeg" ${nu.codeWeg ? "checked" : ""}>De inlogcode weghalen</label>` : ""}
        <label>${i?.totp ? "Een andere sleutel voor de inlogcode" : "Sleutel voor de inlogcode"}<input name="totp" maxlength="4000" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Bijvoorbeeld JBSW Y3DP EHPK 3PXP" value="${esc(nu.totp)}"></label><button type="button" id="foto">${icoon("scan")}Uit een foto van de QR-code</button>
        <label>Herstelcodes, één per regel<textarea name="codes" class="ww-geheim" rows="6" maxlength="${MAX.codes}" autocapitalize="none" spellcheck="false">${esc(nu.codes)}</textarea></label></section>
      <p class="fout" role="alert"></p><div class="onder"><button class="primary">Opslaan</button></div></form>`;
    const f = $("form"), e = f.elements, open = (b) => { main.querySelectorAll("section").forEach((x) => (x.hidden = x.dataset.blad !== b)); main.querySelectorAll("[data-chip]").forEach((c) => c.setAttribute("aria-selected", c.dataset.chip === b)); };
    const lees = () => ({ naam: e.naam.value, gebruiker: e.gebruiker.value, wachtwoord: e.wachtwoord.value, sites: e.sites.value, map: e.map.value, favoriet: e.favoriet.checked, notitie: e.notitie.value, totp: e.totp.value.trim(), codeWeg: !!e.codeWeg?.checked, codes: e.codes.value });
    vorm = { i, van, lees, begin: "" }; vorm.begin = JSON.stringify(lees()); if (klad?.van === van) { vorm.begin = klad.begin; zeg("Wat je net had ingevuld staat er nog. Het is nog niet opgeslagen."); } klad = null;
    s.klikChips(open); $("#terug").onclick = () => { if (!terug()) naar(i?.id ?? ""); };
    const sterk = () => { $("#sterk").innerHTML = meter(e.wachtwoord.value); }; e.wachtwoord.oninput = sterk;
    const laatZien = (aan) => { e.wachtwoord.type = aan ? "text" : "password"; $("#oog").setAttribute("aria-pressed", aan); }; $("#oog").onclick = () => laatZien(e.wachtwoord.type === "password");
    $("#maak").onclick = () => maker((w) => { e.wachtwoord.value = w; sterk(); laatZien(true); });
    $("#foto").onclick = async () => {
      const b = $("#foto"), melding = $(".fout"); melding.textContent = ""; const [p] = await k.kiesBestand({ soorten: "image/*", camera: k.inApp }); if (!p || !b.isConnected) return; b.disabled = true;
      try { const g = (await leesPlaatje(p)).map(leesQr).find(Boolean); if (!b.isConnected) return; if (!g?.accounts.length) throw new Error("Hier staat geen QR-code voor inlogcodes in. Maak de foto recht van voren, met de hele code in beeld."); const [a] = g.accounts; e.totp.value = a.totp; if (!e.naam.value) e.naam.value = a.naam; if (!e.gebruiker.value) e.gebruiker.value = a.gebruiker; if (e.codeWeg) e.codeWeg.checked = false; }
      catch (err) { if (melding.isConnected) melding.textContent = err.message; } finally { b.disabled = false; }
    };
    k.formulier(f, async () => {
      const nieuw = velden(lees(), i), bewaard = await k.schrijf(i, wijzig(i, nieuw, { max: Number(s.keus().versies) })); vorm = null; k.vervang(`wachtwoorden/${bewaard.id}`); zeg("Opgeslagen");
    });
    if (!i && !k.inApp) e.naam.focus();
  }

  /** Een nieuw wachtwoord maken. Wat je hier kiest geldt de volgende keer ook. */
  function maker(klaar) {
    const keus = s.keus(); let w = "";
    k.venster(`<form><h2>Nieuw wachtwoord</h2><p class="geheim ww-nieuw" id="w" aria-live="polite"></p><div class="ww-sterk" id="wsterk"></div><label><span>Lengte: <b id="hoelang">${keus.lengte}</b></span><input type="range" name="lengte" min="${MIN_LENGTE}" max="${MAX_LENGTE}" value="${keus.lengte}"></label>
      <label>Leestekens<select name="tekens">${s.opties([["alle", "Alle leestekens"], ["simpel", "Alleen - _ . !"], ["geen", "Geen leestekens"]], keus.tekens)}</select></label><label class="vink"><input type="checkbox" name="cijfers" ${keus.cijfers === "ja" ? "checked" : ""}>Met cijfers</label><label class="vink"><input type="checkbox" name="lijkend" ${keus.lijkend === "ja" ? "checked" : ""}>Ook tekens die op elkaar lijken</label>
      <p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" id="nog">${icoon("ververs")}Een ander</button><button class="primary grow">Gebruiken</button></div></form>`);
    const d = k.dialoog, f = $("form", d), e = f.elements, nieuw = () => { w = maak({ lengte: Number(e.lengte.value), tekens: e.tekens.value, cijfers: e.cijfers.checked, lijkend: e.lijkend.checked }); $("#w", d).textContent = w; $("#hoelang", d).textContent = e.lengte.value; $("#wsterk", d).innerHTML = meter(w); };
    nieuw(); f.oninput = nieuw; $("#nog", d).onclick = nieuw;
    k.formulier(f, async () => {
      const nu = { lengte: Number(e.lengte.value), tekens: e.tekens.value, cijfers: e.cijfers.checked ? "ja" : "nee", lijkend: e.lijkend.checked ? "ja" : "nee" }; klaar(w); k.sluitVenster();
      if (Object.keys(nu).some((x) => String(nu[x]) !== String(keus[x]))) s.opslag.zet(nu).catch(() => {});
    });
  }

  /** Weg terwijl er iets niet is opgeslagen: eerst vragen. True = afgehandeld. */
  function terug() {
    if (!gewijzigd()) { vorm = null; return false; }
    k.venster(`<h2>Nog niet opgeslagen</h2><p class="muted">Wat je hebt gewijzigd staat nog niet in je kluis.</p><div class="rij"><button type="button" class="grow danger" id="laat">Weggooien</button><button type="button" class="primary grow" data-dicht>Verder gaan</button></div>`);
    $("#laat", k.dialoog).onclick = () => { const { i } = vorm; vorm = null; k.sluitVenster(); naar(i?.id ?? ""); }; return true;
  }
  /**
   * De kluis gaat op slot terwijl je bezig bent, bijvoorbeeld omdat je het nieuwe wachtwoord op de website invult. Dat wachtwoord mag niet weg zijn: we
   * slaan op wat er staat. Hoe het was blijft bij Eerder staan.
   */
  function dicht() {
    if (gewijzigd()) try {
      const { i, lees } = vorm, id = i?.id ?? crypto.randomUUID(); k.schrijf(i, wijzig(i, velden(lees(), i, false), { max: Math.max(1, Number(s.keus().versies)) }), id).catch(() => {}); history.replaceState(null, "", `#wachtwoorden/${id}`);
    } catch { /* er was nog niets te bewaren */ }
    vorm = null; klad = null;
  }
  return { toon, terug, dicht, weg: () => { if (gewijzigd()) klad = { van: vorm.van, v: vorm.lees(), begin: vorm.begin }; vorm = null; } };
}
