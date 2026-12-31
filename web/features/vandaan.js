import { overstap } from "/shared/overstap.js";
import { icoon } from "/shared/iconen.js";

/**
 * Waar kom je vandaan? Per dienst wat er mee kan, of dat vanzelf blijft lopen, en waar je het doet. Het werk zelf doen de andere schermen.
 *   hoe    vanzelf = blijft bijgewerkt; keer = eenmalig, uit een bestand; app = in de app op je telefoon
 *   naar   het adres in de app; doe = een venster van een ander onderdeel; blok = het kopje op dat scherm waar het over gaat
 *   app    kan pas als Eigen Cloud bij die dienst is aangemeld (src/koppelingen/apps.ts); deels = wat er tot die tijd wel kan
 *   bij    de koppelingen (src/koppelingen) die erbij horen, om te laten zien dat je er al bent aangemeld
 */
const MAIL = { icoon: "mail", titel: "Mail", hoe: "vanzelf", naar: "instellingen/mailstart" }, LIJST = { icoon: "contacten", titel: "Contacten", hoe: "keer", doe: "contactlijst" };
const DAV = { icoon: "agenda", titel: "Agenda's, contacten en taken", hoe: "vanzelf", naar: "instellingen/bijhouden" }, OPSLAG = { icoon: "map", titel: "Bestanden", hoe: "vanzelf", sub: "Of laat ze daar staan en open ze hier.", naar: "instellingen/opslagdienst" };
const TELEFOON = [{ icoon: "agenda", titel: "Agenda's", hoe: "app", naar: "instellingen/telefoon" }, { icoon: "contacten", titel: "Contacten", hoe: "app", naar: "instellingen/telefoon" }];
/** Alleen voor de eigenaar: iedereen tegelijk (bedrijfover.js). */
const BEDRIJF = { icoon: "bedrijf", titel: "Je hele bedrijf in één keer", hoe: "vanzelf", sub: "Mail, agenda's en bestanden van iedereen, uit Microsoft 365.", naar: "instellingen/bedrijfover" };
const DIENSTEN = [
  { id: "google", icoon: "wereld", naam: "Google", sub: "Gmail, Drive, Agenda en Foto's", bij: /^(?:google|gdrive)/, wat: [
    { ...MAIL, titel: "Gmail" }, { icoon: "map", titel: "Google Drive", hoe: "vanzelf", sub: "Of laat ze daar staan en open ze hier.", naar: "instellingen/googledrive" }, ...TELEFOON,
    { icoon: "foto", titel: "Foto's, taken en notities", hoe: "keer", naar: "instellingen/importeren" } ] },
  { id: "microsoft", icoon: "computer", naam: "Microsoft", sub: "Outlook, Hotmail, To Do en OneDrive", deels: "Nu alleen agenda's via je telefoon, en contacten", bij: /^(?:onedrive|outlook)/, wat: [
    { ...MAIL, app: "onedrive" }, { icoon: "map", titel: "OneDrive", hoe: "vanzelf", sub: "Of laat ze daar staan en open ze hier.", naar: "instellingen/onedrive", app: "onedrive" }, { ...DAV, app: "outlook" }, { ...TELEFOON[0], titel: "Agenda's zonder inloggen", sub: "Als Outlook op je telefoon staat of je account daar is toegevoegd." }, { ...LIJST, titel: "Contacten uit een bestand" } ] },
  { id: "apple", icoon: "wolk", naam: "Apple iCloud", sub: "Mail, agenda, contacten en foto's", bij: /^dav-icloud/, wat: [MAIL, { ...DAV, titel: "Agenda's en contacten" }, { icoon: "foto", titel: "Foto's", hoe: "keer", sub: "Met datums, albums en favorieten.", naar: "instellingen/importeren", blok: "importApple" }], niet: "Herinneringen en notities geeft Apple niet door." },
  { id: "dropbox", icoon: "pakket", naam: "Dropbox", sub: "Al je bestanden", bij: /^dropbox/, wat: [{ ...OPSLAG, app: "dropbox" }] },
  { id: "opslag", icoon: "server", naam: "Nextcloud of andere opslag", sub: "STACK, Koofr, pCloud, kDrive, HiDrive en meer", bij: /^(?:opslag-|dav-nextcloud)/, wat: [OPSLAG, { ...DAV, sub: "Bij Nextcloud en ownCloud." }] },
  { id: "mail", icoon: "mail", naam: "Een ander mailadres", sub: "KPN, Ziggo, mailbox.org, Proton en meer", bij: /^dav-(?!icloud|nextcloud)/, wat: [MAIL, { ...DAV, sub: "Als je aanbieder die ook heeft, zoals Fastmail, GMX en mailbox.org." }, LIJST] },
  { id: "telefoon", icoon: "telefoon", naam: "Je telefoon", sub: "Foto's, agenda's en contacten", wat: [{ icoon: "foto", titel: "Foto's en video's", hoe: "app", naar: "instellingen/telefoon" }, ...TELEFOON] },
  { id: "bestand", icoon: "bestand", naam: "Losse bestanden", sub: "Van je computer of uit een export", wat: [
    { icoon: "ophalen", titel: "Een export", hoe: "keer", sub: "Zip, mail (mbox, eml), agenda (ics) of contacten (vcf, csv).", naar: "instellingen/importeren" }, LIJST, { icoon: "map", titel: "Mappen en bestanden", hoe: "keer", sub: "Zet ze er in Bestanden bij.", naar: "bestanden" } ] },
];
/** Op de telefoon is een kopje een uitklapblok (fold.js); op een groot scherm staat alles er al. */
const naarBlok = (id) => { const blok = document.getElementById(id); if (blok?.tagName === "DETAILS") blok.open = true; blok?.scrollIntoView({ block: "nearest" }); };
const HOE = { vanzelf: "Blijft vanzelf bijgewerkt", keer: "Eén keer overhalen", app: "Vanzelf, met de app op je telefoon" };

export function createVandaan({ api, esc, section, metTerugknop }, delen) {
  const root = section("vandaan", "Waar kom je vandaan?"), dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "vandaanDlg"; document.body.append(dlg);
  let gekoppeld = [], nogNiet = new Set(), knop = false, eigenaar = false;
  const dicht = (w) => nogNiet.has(w.app), stand = (d) => (d.wat.every(dicht) ? "Kan nog niet" : (d.wat.some(dicht) && d.deels) || d.sub);
  const rij = (attr, i, naam, sub) => `<li><button type="button" class="meer-row" ${attr}>${icoon(i)}<span class="grow">${esc(naam)}<small>${esc(sub)}</small></span>${icoon("rechts", "chev")}</button></li>`;
  /** Staat de knop van je aanbieder open, dan kan het bij Google ook door alleen in te loggen. */
  const watVan = (d) => (d.id === "google" && knop ? [...d.wat.slice(0, 2), { ...DAV, sub: "Je logt alleen in bij Google." }, ...d.wat.slice(2)] : d.id === "microsoft" && eigenaar ? [...d.wat, BEDRIJF] : d.wat);
  const van = (d) => (d.bij ? gekoppeld.filter((k) => d.bij.test(k.dienst)) : []);
  function teken() {
    root.innerHTML = `<header class="sec-head"><h2>Waar kom je vandaan?</h2><p class="muted">Kies een dienst en zie wat er mee kan. Daar verandert er niets.</p><button type="button" class="ghost" data-controle>Overstapcentrum</button></header>
      <ul class="meer-group">${DIENSTEN.map((d) => rij(`data-van="${d.id}"`, d.icoon, d.naam, van(d).length ? `Gekoppeld: ${van(d).map((k) => k.naam).join(" · ")}` : stand(d))).join("")}</ul>`;
  }
  function open(d) {
    const er = van(d), kan = [...watVan(d)].sort((a, b) => dicht(a) - dicht(b)); // wat nog niet kan staat onderaan
    dlg.innerHTML = `<div class="row"><h2 class="grow">${esc(d.naam)}</h2><button type="button" class="ghost icoonknop" data-sluit aria-label="Sluiten">${icoon("sluit")}</button></div>
      ${er.length ? `<p class="muted">Al gekoppeld: ${esc(er.map((k) => k.naam).join(" · "))}</p>` : ""}<ul class="meer-group">${kan.map((w, i) => rij(`data-wat="${i}"`, w.icoon, w.titel, dicht(w) ? "Kan nog niet. Eigen Cloud is daar nog niet aangemeld." : [`${HOE[w.hoe]}.`, w.sub].filter(Boolean).join(" "))).join("")}</ul>${d.niet ? `<p class="muted">${esc(d.niet)}</p>` : ""}`;
    dlg.querySelector("[data-sluit]").onclick = () => dlg.close();
    dlg.querySelectorAll("[data-wat]").forEach((b) => { b.onclick = () => {
      const w = kan[b.dataset.wat];
      // Eerst dit venster dicht (dat is een stap terug), dan pas verder.
      addEventListener("popstate", () => setTimeout(() => { if (w.doe) delen[w.doe].open(() => { location.hash = "contacten"; }); else { location.hash = w.naar; if (w.blok) setTimeout(() => naarBlok(w.blok), 50); } }), { once: true }); dlg.close();
    }; });
    dlg.showModal(); metTerugknop(dlg);
  }
  root.onclick = (e) => { if (e.target.closest("[data-controle]")) return overstap({ api, esc, metTerugknop }, dlg, eigenaar); const b = e.target.closest("[data-van]"); if (b) open(DIENSTEN.find((d) => d.id === b.dataset.van)); };
  return { show: async (naam) => {
    if (naam !== "vandaan") return; teken();
    try { const r = await api("/api/koppelingen"); gekoppeld = r.koppelingen; eigenaar = r.eigenaar; nogNiet = new Set(r.diensten.filter((d) => d.app && !d.zelfde).map((d) => d.id)); knop = r.diensten.some((d) => d.id === "google-agenda" && d.knop); teken(); } catch { /* zonder dit werkt de rest ook */ }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createVandaan, instellingen: (d, naam) => d.show(naam) };
