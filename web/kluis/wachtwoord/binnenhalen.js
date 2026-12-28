/**
 * Wachtwoorden en inlogcodes binnenhalen (#wachtwoorden/binnenhalen): een bestand kiezen, kijken wat erin zit, overnemen en natellen. Staat er al een
 * back-up van René Tools in je cloud, dan is alleen het wachtwoord daarvan nodig. Er verandert niets in het programma waar het uit komt.
 */
import { lees, vanBestand } from "./binnen/lees.js";
import { maakPlan } from "./binnen/plan.js";

const DEEL = 4 * 1024 * 1024, VOL = 5000; // zelfde grenzen als src/appbackups/routes.ts en src/kluis/routes.ts
const HULP = [
  ["René Tools", "Staat je back-up van Tools in je cloud, dan zie je hem hierboven. Anders kies je het bestand dat Tools bij Back-up maakt. Het herstelbestand van de authenticator werkt ook."],
  ["Chrome, Edge of Firefox", "Open in je browser de instellingen voor wachtwoorden en kies Exporteren. Je krijgt een csv-bestand."],
  ["Bitwarden of Proton Pass", "Kies in de instellingen voor een export als json. Van Bitwarden kan dat ook met een eigen wachtwoord erop."],
  ["1Password", "Kies Bestand, Exporteren, en dan 1PUX."],
  ["KeePass", "Kies je kdbx-bestand zelf. Dat gaat open met je eigen wachtwoord, en als je dat gebruikt je sleutelbestand."],
  ["Google Authenticator", "Kies daar Accounts overzetten en maak een schermafbeelding of foto van de QR-code. Die lees je in de Authenticator hier."],
  ["Aegis, 2FAS of Ente", "Kies in de instellingen voor een back-up of export, en open dat bestand hier."],
];

export function binnenhalen(k, s) {
  const { main, $, esc, icoon } = k, { kop } = s; let gestopt = false, bezig = false, bron = null, gelezen = null;
  /** Een back-up die al in je cloud staat; alleen de stukken die nodig zijn komen hierheen. */
  const vanCloud = (b) => { const klaar = new Map(), deel = async (n) => { if (!klaar.has(n)) { klaar.set(n, await k.cloud("GET", `/api/kluis/tools/${b.id}/${n}`)); if (klaar.size > 3) klaar.delete(klaar.keys().next().value); } return klaar.get(n); };
    return { naam: b.naam, grootte: b.grootte, async stuk(van, tot) { const uit = new Uint8Array(tot - van); for (let p = van; p < tot;) { const d = await deel(Math.floor(p / DEEL)), hier = d.subarray(p % DEEL, p % DEEL + tot - p); if (!hier.length) throw new Error("Deze back-up is niet compleet"); uit.set(hier, p - van); p += hier.length; } return uit; } }; };
  const cijfers = (l) => `<ul class="lijst telling">${l.map(([naam, n, extra, goed = true]) => `<li><span class="tegel">${icoon(goed ? "vink" : "let-op")}</span><span><b>${naam}</b><small>${esc(extra)}</small></span><b>${n}</b></li>`).join("")}</ul>`;

  async function begin(fout = "") {
    bron = gelezen = null;
    main.innerHTML = `${kop("Binnenhalen")}<div id="cloud"></div><p class="muted">Kies een export of een kluisbestand. Je ziet eerst wat erin zit; pas daarna komt het in je kluis.</p>
      <ul class="lijst">${HULP.map(([naam], n) => `<li><button type="button" class="regel ww-laag" data-hulp="${n}"><span><b>${esc(naam)}</b></span>${icoon("rechts")}</button></li>`).join("")}</ul><p class="fout" role="alert">${esc(fout)}</p>
      <div class="onder"><button type="button" class="primary" id="kies">${icoon("bestand")}Bestand kiezen</button></div>`;
    $("#terug").onclick = () => s.naar(); $("#kies").onclick = async () => { const [f] = await k.kiesBestand(); if (f && !gestopt) open(vanBestand(f)); };
    main.querySelectorAll("[data-hulp]").forEach((b) => (b.onclick = () => { const [naam, tekst] = HULP[b.dataset.hulp]; k.venster(`<h2>${esc(naam)}</h2><p>${esc(tekst)}</p><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`); }));
    const { backups = [] } = await k.cloud("GET", "/api/kluis/tools", undefined, 1).catch(() => ({})), [b] = backups; if (gestopt || !b || !$("#cloud")) return;
    $("#cloud").innerHTML = `<button type="button" class="bezig let-op" id="tools">${icoon("download")}<span class="grow">Je back-up van René Tools van ${k.dag(b.gewijzigd)} staat al in je cloud.</span>Openen</button>`; $("#tools").onclick = () => open(vanCloud(b));
  }

  /** Openen; is er een wachtwoord, code of sleutelbestand nodig, dan vragen we dat eerst. */
  async function open(b, met = {}) {
    bron = b; if (!met.wachtwoord && !met.sleutelbestand) main.innerHTML = `${kop("Binnenhalen")}<p class="muted">Bestand lezen…</p>`; k.actief();
    try { gelezen = await lees(bron, met); } catch (err) { if (gestopt) return; if (["wachtwoord", "herstelcode", "sleutelbestand"].includes(err.reden)) { if (main.querySelector("[data-vraag]") && err.message) throw err; return vraag(err.reden, err.message); } if (main.querySelector("[data-vraag]")) throw err; return begin(err.message); }
    if (gestopt) return; k.actief(); await vooraf();
  }
  function vraag(reden, fout = "") {
    const herstel = reden === "herstelcode"; let bestand = null;
    main.innerHTML = `${kop(herstel ? "Herstelcode" : "Wachtwoord")}<form class="invul" data-vraag novalidate><p class="muted ww-naam">${esc(bron.naam)}</p><label>${herstel ? "De herstelcode van 24 tekens" : "Het wachtwoord van dit bestand"}<input name="w" type="${herstel ? "text" : "password"}" maxlength="1000" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      ${/\.kdbx?$/i.test(bron.naam) || reden === "sleutelbestand" ? `<button type="button" id="sleutel">${icoon("sleutel")}<span>Sleutelbestand erbij, als je dat gebruikt</span></button>` : ""}<p class="muted">Het openen gebeurt op dit apparaat. Je cloud krijgt dit wachtwoord niet.</p><p class="fout" role="alert">${esc(fout)}</p><div class="onder"><button class="primary">Bekijken</button></div></form>`;
    $("#terug").onclick = () => begin(); if (!k.inApp) $("form").elements.w.focus();
    if ($("#sleutel")) $("#sleutel").onclick = async () => { const [f] = await k.kiesBestand(); if (!f || !$("#sleutel")) return; if (f.size > 1e6) { $(".fout").textContent = "Dit is geen sleutelbestand"; return; } bestand = new Uint8Array(await f.arrayBuffer()); $("#sleutel span").textContent = f.name; };
    k.formulier($("form"), async (e) => { if (!e.w.value && !bestand) throw new Error(herstel ? "Vul de herstelcode in" : "Vul het wachtwoord in"); $(".fout").textContent = "Bezig met openen…"; await open(bron, { wachtwoord: e.w.value, sleutelbestand: bestand }); });
  }

  const maak = () => maakPlan(gelezen, [...k.alles().values()], { versies: Number(s.keus().versies) });
  /** Wat er niet meekomt staat er altijd bij: anders denk je dat alles over is. */
  const rest = (plan) => { const l = [
    gelezen.overgeslagen ? (gelezen.overgeslagen === 1 ? "1 ander gegeven, zoals een betaalkaart of een code met een teller, gaat niet mee." : `${gelezen.overgeslagen} andere gegevens, zoals betaalkaarten of codes met een teller, gaan niet mee.`) : "",
    gelezen.passkeys ? "Toegangssleutels (passkeys) kunnen niet mee. Maak die op de website zelf opnieuw aan." : "", gelezen.bijlagen ? "Bijlagen gaan niet mee. Zet die zelf als bestand in je kluis." : "",
    plan.weg ? (plan.weg === 1 ? "1 login gooide je hier al weg. Die blijft weg." : `${plan.weg} logins gooide je hier al weg. Die blijven weg.`) : "", plan.stuk ? (plan.stuk === 1 ? "1 leeg gegeven slaan we over." : `${plan.stuk} lege gegevens slaan we over.`) : ""].filter(Boolean);
    return l.length ? `<ul class="weet muted">${l.map((x) => `<li>${x}</li>`).join("")}</ul>` : ""; };
  async function vooraf(fout = "") {
    const plan = await maak(), codes = gelezen.items.filter((i) => i.totp).length, vol = k.alles().size + plan.nieuw > VOL; if (gestopt) return;
    const l = [["Nieuw", plan.nieuw, codes ? (codes === 1 ? "In dit bestand zit 1 inlogcode" : `In dit bestand zitten ${codes} inlogcodes`) : "Komt erbij in je kluis"], ...(plan.bij ? [["Aangevuld", plan.bij, "Hoe het was blijft bij Eerder staan"]] : []), ...(plan.stond ? [["Staat er al", plan.stond, "Daar verandert niets aan"]] : [])];
    main.innerHTML = `${kop("Dit zit erin")}<p class="muted">Uit ${esc(gelezen.naam)}</p>${cijfers(l)}${rest(plan)}${vol ? `<p class="bezig let-op">${icoon("let-op")}<span>Dit past niet: er is plaats voor ${VOL} dingen in je kluis.</span></p>` : ""}<p class="fout" role="status" id="stand">${esc(fout)}</p>
      <div class="onder"><button type="button" class="primary" id="ga" ${plan.schrijf.length && !vol ? "" : "disabled"}>${plan.schrijf.length ? "In de kluis zetten" : "Alles staat er al"}</button></div>`;
    $("#terug").onclick = () => { if (!bezig) begin(); }; $("#ga").onclick = () => zet(plan);
  }
  async function zet(plan) {
    if (bezig) return; bezig = true; $("#ga").disabled = true; const stand = (t) => { if (!gestopt && $("#stand")) $("#stand").textContent = t; }, klus = await k.begint(); let fout = "";
    try {
      if (!klus) throw new Error("Er is nog iets anders bezig in je kluis. Wacht even en probeer het dan opnieuw.");
      stand("Versleutelen…"); await k.schrijfVeel(plan.schrijf, (n) => stand(`Bezig: ${n} van ${plan.schrijf.length}`)); stand("Natellen…");
    } catch (err) { fout = `${err.message} Wat al binnen is, blijft staan.`; } finally { klus?.klaar(); bezig = false; }
    if (gestopt || !k.isOpen()) return; if (fout) return vooraf(fout);
    // Natellen in de kluis zelf, niet in wat we dachten te hebben gedaan: wat er dan nog nieuw of anders is, is niet gelukt.
    const na = await maak(), mis = na.nieuw + na.bij; if (gestopt) return;
    main.innerHTML = `${kop(mis ? "Niet alles is binnen" : "Alles is binnen")}${cijfers([["In je kluis", gelezen.items.length - mis - na.weg - na.stuk, `Van de ${gelezen.items.length} uit ${gelezen.naam}`, !mis], ...(mis ? [["Niet gelukt", mis, "Probeer het nog eens. Er komt niets dubbel.", false]] : [])])}${rest(na)}
      <p class="muted">Kijk een paar logins na. Gooi een bestand dat niet versleuteld was, zoals een csv, daarna weg. Leeg ook de prullenbak van dat apparaat.</p><div class="onder">${mis ? `<button type="button" id="nog">Nog eens proberen</button>` : ""}<button type="button" class="primary" id="af">Naar je logins</button></div>`;
    $("#terug").onclick = $("#af").onclick = () => s.naar(); if (mis) $("#nog").onclick = () => vooraf();
  }
  begin(); return () => { gestopt = true; bron = gelezen = null; };
}
