/** Eén login bekijken. Tikken op een regel kopieert de waarde; een wachtwoord dat je laat zien gaat vanzelf weer dicht. */
import { codesVan, inhoudVan, isNotitie, siteAdres, siteNaam, streepCode, VELDEN, wijzig } from "./login.js";
import { logins } from "./gedeeld.js";
import { score, STERKTE } from "./sterkte.js";
import { toonQr } from "./qr.js";
import { verstuur } from "../versturen.js";

const NAMEN = { naam: "Naam", gebruiker: "Gebruikersnaam", wachtwoord: "Wachtwoord", sites: "Websites", notitie: "Notitie", totp: "Inlogcode", codes: "Herstelcodes" }, DICHT = "••••••••••";
/** Wat er anders was dan daarna. */
const anders = (oud, later) => { const a = inhoudVan(oud), b = inhoudVan(later); return VELDEN.filter((v) => JSON.stringify(a[v]) !== JSON.stringify(b[v])); };

export function maakItem(k, s) {
  const { main, $, esc, knop, icoon } = k, { naar, kop, zeg } = s; let tab = "login", dichtNa = 0;
  const kaal = ({ id, versie, delen, weg, ...inhoud }) => inhoud, max = () => Number(s.keus().versies);
  const probeer = async (f) => { try { return await f(); } catch (err) { zeg(err.message); } };
  const zet = (i, inhoud, klaar = "") => probeer(async () => { const nu = await k.schrijf(i, inhoud); if (location.hash === `#wachtwoorden/${i.id}`) { toon(nu); if (klaar) zeg(klaar); } });

  function toon(i) {
    clearTimeout(dichtNa);
    const codes = codesVan(i), over = codes.filter((c) => !c.op).length, eerder = i.versies ?? [], tabs = [["login", isNotitie(i) ? "Notitie" : "Login"], ...(codes.length ? [["codes", `Herstelcodes ${over}`]] : []), ["over", eerder.length ? `Eerder ${eerder.length}` : "Over"]]; if (!tabs.some(([t]) => t === tab)) tab = "login";
    main.innerHTML = `${kop(i.naam, knop("bewerk", "schrijf", "Bewerken") + knop("meer", "puntjes", "Meer"))}${s.chips(tabs, tab, "Onderdeel")}<ul class="lijst feiten"></ul><div class="ww-onder"></div>`;
    ({ login, codes: herstel, over: overig })[tab](i);
    s.klikChips((t) => { tab = t; toon(i); }); $("#terug").onclick = () => naar(); $("#bewerk").onclick = () => naar(`${i.id}/bewerk`); $("#meer").onclick = () => meer(i);
  }

  function login(i) {
    const feit = (id, naam, waarde, erbij = "") => `<li><button type="button" class="feit grow" data-feit="${id}"><small>${naam}</small><span>${waarde}</span></button>${erbij}</li>`, n = i.wachtwoord ? score(i.wachtwoord) : 0;
    const sites = (i.sites ?? []).map((x, nr) => `<li>${siteAdres(x) ? `<button type="button" class="feit grow" data-site="${nr}"><small>Website, tik om te openen</small><span>${esc(siteNaam(x))}</span></button>` : `<div class="feit grow"><small>Adres</small><span>${esc(x)}</span></div>`}<button type="button" class="kaal icoonknop" data-adres="${nr}" aria-label="Adres kopiëren">${icoon("kopieer")}</button></li>`).join("");
    $(".feiten").innerHTML = (i.gebruiker ? feit("gebruiker", "Gebruikersnaam", esc(i.gebruiker)) : "")
      + (i.wachtwoord ? feit("wachtwoord", "Wachtwoord", `<span class="ww-geheim" id="ww">${DICHT}</span>`, `${n < 2 ? `<span class="ww-zwak">${STERKTE[n]}</span>` : ""}${knop("zien", "oog", "Wachtwoord laten zien")}`) : "")
      + (i.totp ? feit("code", "Inlogcode", `${s.code(i, true)}<small class="ww-straks">Straks: <b data-straks="${i.id}" hidden></b></small>`) : "") + sites
      + (i.notitie ? `<li><div class="feit grow"><small>Notitie</small><span class="ww-notitie">${esc(i.notitie)}</span></div>${knop("notitie", "kopieer", "Notitie kopiëren")}</li>` : "")
      || `<li class="leeg">${icoon("sleutel")}Hier staat nog niets in.</li>`;
    // Staat de code van je eigen cloud alleen in je cloud, dan sluit je jezelf buiten.
    if (i.totp && /eigen ?cloud/i.test(i.naam)) $(".ww-onder").innerHTML = `<p class="bezig let-op">${icoon("let-op")}<span>Is dit de code van deze cloud? Bewaar de herstelcodes van je cloud dan ook op papier. Anders heb je deze code nodig om bij deze code te komen.</span></p>`;
    main.querySelectorAll("[data-feit]").forEach((b) => (b.onclick = () => { const wat = b.dataset.feit; if (wat === "code") s.kopieerCode(i); else s.kopieer(i[wat], wat === "gebruiker" ? "Gebruikersnaam" : "Wachtwoord"); }));
    main.querySelectorAll("[data-adres]").forEach((b) => (b.onclick = () => s.kopieer(i.sites[b.dataset.adres], "Adres")));
    main.querySelectorAll("[data-site]").forEach((b) => (b.onclick = async () => { const adres = siteAdres(i.sites[b.dataset.site]); if (!await k.open(adres)) s.kopieer(adres, "Adres"); }));
    if ($("#notitie")) $("#notitie").onclick = () => s.kopieer(i.notitie, "Notitie"); if ($("#zien")) oog($("#zien"), $("#ww"), i.wachtwoord);
    if (i.totp) s.loop();
  }
  /** Laten zien en weer verbergen; na een poosje vanzelf. */
  function oog(b, vak, w) {
    const dicht = () => { if (vak.isConnected) { vak.textContent = DICHT; b.setAttribute("aria-pressed", "false"); } };
    b.onclick = () => { clearTimeout(dichtNa); if (b.getAttribute("aria-pressed") === "true") return dicht(); vak.textContent = w; b.setAttribute("aria-pressed", "true"); const na = Number(s.keus().zien); if (na) dichtNa = setTimeout(dicht, na * 1000); };
  }

  function herstel(i) {
    const l = codesVan(i);
    $(".feiten").innerHTML = l.map((c, n) => `<li><button type="button" class="feit grow${c.op ? " ww-op" : ""}" data-kopie="${n}"><span class="ww-geheim">${esc(c.code)}</span></button><button type="button" class="link" data-streep="${n}">${c.op ? "Toch niet" : "Gebruikt"}</button></li>`).join("");
    $(".ww-onder").innerHTML = `<p class="muted">Elke code werkt één keer. Tik op Gebruikt als je hem hebt ingevuld.</p>`;
    main.querySelectorAll("[data-kopie]").forEach((b) => (b.onclick = () => s.kopieer(l[b.dataset.kopie].code, "Code")));
    main.querySelectorAll("[data-streep]").forEach((b) => (b.onclick = () => { b.disabled = true; zet(i, { ...kaal(i), codes: streepCode(i, Number(b.dataset.streep)) }); }));
  }

  function overig(i) {
    const eerder = i.versies ?? [], rij = (naam, w) => (w ? `<li><div class="feit grow"><small>${naam}</small><span>${esc(w)}</span></div></li>` : "");
    $(".feiten").innerHTML = eerder.slice(0, 8).map((v, n) => `<li><button type="button" class="regel" data-versie="${n}"><span class="tegel">${icoon("klok")}</span><span><b>Tot ${k.dag(v.tot)}</b><small>${esc(watAnders(v, n ? eerder[n - 1] : i))}</small></span></button></li>`).join("")
      + rij("Map", i.map) + rij("Wachtwoord sinds", i.wachtwoord && i.wwSinds ? k.dag(i.wwSinds) : "") + rij("Toegevoegd", k.dag(i.gemaakt)) + rij("Laatst gewijzigd", k.dag(i.gewijzigd)) + rij("Binnengehaald uit", i.herkomst);
    main.querySelectorAll("[data-versie]").forEach((b) => (b.onclick = () => versie(i, eerder[b.dataset.versie])));
  }
  const watAnders = (v, later) => { const a = anders(v, later).map((x) => NAMEN[x]); return [a.length ? `Toen anders: ${a.join(", ")}` : "Niets anders", v.door ? `uit ${v.door}` : ""].filter(Boolean).join(" · "); };
  function versie(i, v) {
    k.venster(`<h2>Tot ${k.dag(v.tot)}</h2><ul class="lijst feiten ww-schuif">${VELDEN.filter((x) => (x === "sites" ? v.sites?.length : v[x])).map((x) => `<li><button type="button" class="feit grow" data-was="${x}"><small>${NAMEN[x]}</small><span>${x === "wachtwoord" ? `<span class="ww-geheim" id="was">${DICHT}</span>` : x === "totp" ? "Ingesteld" : esc(x === "sites" ? v.sites.map(siteNaam).join(", ") : v[x])}</span></button>${x === "wachtwoord" ? knop("waszien", "oog", "Wachtwoord laten zien") : ""}</li>`).join("")}</ul>
      <p class="muted" id="wzeg" role="status">Tik op een regel om hem te kopiëren.</p><div class="rij"><button type="button" class="grow" data-dicht>Sluiten</button><button type="button" class="primary grow" id="terugzet">Terugzetten</button></div>`);
    const d = k.dialoog, zeg = (t) => { $("#wzeg", d).textContent = t; };
    d.querySelectorAll("[data-was]").forEach((b) => (b.onclick = async () => { const x = b.dataset.was; if (x === "totp") return; try { await k.kopieer(x === "sites" ? v.sites.join("\n") : v[x], Number(s.keus().klembord)); zeg("Gekopieerd"); } catch { zeg("Kopiëren lukte niet"); } }));
    if ($("#waszien", d)) oog($("#waszien", d), $("#was", d), v.wachtwoord);
    $("#terugzet", d).onclick = async () => { k.sluitVenster(); tab = "login"; await zet(i, wijzig(i, inhoudVan(v), { max: max() }), "Teruggezet. Hoe het net was staat bij Eerder."); };
  }

  /** Een inlogcode gaat nooit mee: wie het geheim daarvan heeft, kan voor altijd codes maken. */
  function stuur(i) {
    const alles = [["naam", "Naam", i.naam, true], ["gebruiker", "Gebruikersnaam", i.gebruiker, true], ["wachtwoord", "Wachtwoord", i.wachtwoord, true], ["site", "Website", (i.sites ?? []).filter(siteAdres).join(", "), true], ["notitie", "Notitie", i.notitie, isNotitie(i)]];
    return verstuur(k, { titel: i.naam, stukken: alles.filter(([, , tekst]) => tekst).map(([id, label, tekst, aan]) => ({ id, label, tekst, aan })) });
  }
  function meer(i) {
    const actie = (id, icon, label, cls = "") => `<button type="button" class="keuze ${cls}" data-doe="${id}">${icoon(icon)}${label}</button>`;
    k.venster(`<h2>${esc(i.naam)}</h2>${actie("ster", "ster", i.favoriet ? "Uit je favorieten halen" : "Bij je favorieten zetten")}${i.totp ? actie("qr", "scan", "Inlogcode naar een ander toestel") : ""}${k.kanVersturen() ? actie("stuur", "verzonden", "Versturen met een tijdelijke link") : ""}${actie("dubbel", "kopieer", "Nog zo een maken")}${actie("weg", "prullenbak", "Naar de prullenbak", "danger")}<p class="fout" role="alert"></p><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`);
    k.dialoog.querySelectorAll("[data-doe]").forEach((b) => (b.onclick = async () => {
      const doe = b.dataset.doe; if (doe === "qr") return toonQr(k, i); if (doe === "stuur") return stuur(i); if (doe === "ster") { const inhoud = kaal(i); if (i.favoriet) delete inhoud.favoriet; else inhoud.favoriet = true; k.sluitVenster(); return zet(i, inhoud, i.favoriet ? "Uit je favorieten gehaald" : "Bij je favorieten gezet"); } b.disabled = true;
      try {
        if (doe === "weg") { await k.wis(i); k.sluitVenster(); naar(); zeg("Naar de prullenbak"); return; }
        const { versies, bron, herkomst, gemaakt, ...inhoud } = kaal(i), er = new Set(logins(k).map((x) => x.naam)); let n = 2; while (er.has(`${i.naam} ${n}`)) n++;
        const nieuw = await k.schrijf(null, { ...inhoud, naam: `${i.naam} ${n}`, gemaakt: Date.now() }); k.sluitVenster(); naar(`${nieuw.id}/bewerk`);
      } catch (err) { b.disabled = false; $(".fout", k.dialoog).textContent = err.message; }
    }));
  }
  return { toon(i) { tab = "login"; toon(i); }, weg: () => clearTimeout(dichtNa) };
}
