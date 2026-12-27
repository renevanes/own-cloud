import { INVULLEN } from "/shared/schrijfhulp.js";
import { JA_NEE, kies, maakKeuzes } from "/shared/gedrag.js";
import { icoon } from "/shared/iconen.js";
import { maakWeergavekiezer } from "/shared/weergavekiezer.js";
import { weergaveVan } from "/shared/weergavevan.js";
import { weekStart } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { kopjes, WEERGAVEN } from "./mailkopjes.js";
import { melding } from "./melding.js";

/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/mail/gedrag.ts. */
const STANDAARD = { gelezen: "meteen", afbeeldingen: "vragen", weergave: "opmaak", daarna: "lijst", rechts: "archive", links: "trash", voorbeeld: "ja", regels: "laatst", kopjes: "dag", rondje: "ja", leesvenster: "rechts", aantal: "50", ongedaan: "10", antwoord: "afzender", citaat: "ja", handtekening: "altijd", beantwoord: "laten", bijlage: "nee", bevestig: "nee", ochtend: "08:00", avond: "18:00" };
const VEGEN = [["archive", "Archiveren"], ["trash", "Verwijderen"], ["gelezen", "Gelezen of ongelezen"], ["ster", "Ster geven of weghalen"], ["later", "Later terugzien"], ["niets", "Niets doen"]];

/**
 * Het gedrag van Mail zelf kiezen: wat er gebeurt als je een bericht opent, wegveegt, beantwoordt of verstuurt. Wie een vaste keuze
 * in Mail wil wijzigen, zet hem hier en in src/mail/gedrag.ts bij; de rest van de app vraagt het met `is` of een van de functies.
 */
export function createMailgedrag({ api, esc, me, section, lijst, ververs }, delen) {
  const root = section("mailgedrag", "Hoe Mail werkt"), fold = {}, reader = document.querySelector("#reader");
  let wacht;

  // ───────── Het scherm ─────────
  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Hoe Mail werkt</h2><p class="muted">Zo werkt Mail voor jou, op al je apparaten.</p></header><p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>
      <h3>Lezen</h3><div class="form">
        ${kies("gelezen", "Een geopende mail op gelezen zetten", [["meteen", "Meteen"], ["3", "Na 3 seconden"], ["10", "Na 10 seconden"], ["zelf", "Nee, dat doe ik zelf"]], "Zolang een mail ongelezen is, staat er een vinkje boven om hem op gelezen te zetten.")}
        ${kies("afbeeldingen", "Afbeeldingen van internet tonen", [["vragen", "Pas als ik erop tik"], ["contacten", "Meteen bij mijn contacten"], ["altijd", "Altijd meteen"]], "Een afzender kan aan zo'n afbeelding zien dat je de mail opent. In Spam en bij een verdachte afzender blijven ze dicht.")}
        ${kies("weergave", "Mail tonen", [["opmaak", "Met opmaak"], ["tekst", "Als gewone tekst"]])}
        ${kies("daarna", "Na archiveren of verwijderen", [["lijst", "Terug naar de lijst"], ["volgende", "De volgende mail openen"]])}</div>
      <h3>Lijst</h3><div class="form">
        ${kies("regels", "Mail openen met", [["laatst", "Wat ik het laatst koos"], ...Object.entries(WEERGAVEN).map(([id, w]) => [id, w.naam])], "Wisselen kan altijd met de knop Weergave naast de zoekbalk. Elk apparaat onthoudt zijn eigen weergave.")}
        ${kies("leesvenster", "Een mail openen op de computer", [["rechts", "Naast de lijst"], ["onder", "Onder de lijst"], ["uit", "Over de hele breedte"]])}
        ${kies("kopjes", "Kopjes tussen de berichten", [["dag", "Vandaag, gisteren, vorige week"], ["geen", "Geen"]])}
        ${kies("voorbeeld", "Begin van de tekst tonen", JA_NEE)}
        ${kies("rondje", "Rondje met de eerste letter", JA_NEE)}
        ${kies("aantal", "Berichten per keer laden", [["25", "25"], ["50", "50"], ["100", "100"]])}</div>
      <h3>Vegen op de telefoon</h3><div class="form">
        ${kies("rechts", "Naar rechts vegen", VEGEN)}
        ${kies("links", "Naar links vegen", VEGEN, "In het archief en de prullenbak zet Archiveren een mail terug in je inbox.")}</div>
      <h3>Beantwoorden</h3><div class="form">
        ${kies("antwoord", "Eerste knop bij meer ontvangers", [["afzender", "Beantwoorden"], ["allen", "Allen beantwoorden"]])}
        ${kies("citaat", "Het oude bericht onder je antwoord zetten", JA_NEE)}
        ${kies("handtekening", "Handtekening", [["altijd", "Onder elk bericht"], ["nieuw", "Alleen onder nieuwe berichten"]])}
        ${kies("beantwoord", "Na je antwoord", [["laten", "De mail in de inbox laten"], ["archive", "De mail archiveren"]])}</div>
      <h3>Versturen</h3><div class="form">
        ${kies("ongedaan", "Versturen nog ongedaan maken", [["0", "Niet"], ["5", "5 seconden"], ["10", "10 seconden"], ["20", "20 seconden"], ["30", "30 seconden"]], "Zo lang wacht een bericht voordat het echt weggaat.")}
        ${kies("bijlage", "Waarschuwen als je een bijlage vergeet", JA_NEE, "Je schrijft bijvoorbeeld “zie bijlage”, maar er zit niets bij.")}
        ${kies("bevestig", "Altijd eerst vragen of het weg mag", JA_NEE)}</div>
      <h3>Later terugzien en later versturen</h3><div class="form">
        <label>Tijd in de ochtend<input type="time" name="ochtend" required><small>Voor Morgen en Volgende week. In het weekend een uur later.</small></label>
        <label>Tijd in de avond<input type="time" name="avond" required><small>Voor Vanavond.</small></label></div>
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }
  const { alles, toon, is } = maakKeuzes({ api, me, root, id: "mailgedrag", standaard: STANDAARD, teken, na: (w) => { if ("regels" in w) beeld.opnieuw(); start(); if ("aantal" in w) lijst.changed(); else if ("kopjes" in w) lijst.draw(); } });

  // ───────── De lijst ─────────
  const berichten = document.querySelector("#messages"), beeld = weergaveVan({ id: "mail", weergaven: WEERGAVEN, standaard: "ruim", vast: () => (is("regels", "laatst") ? null : alles().regels) });
  const kiezer = maakWeergavekiezer({ knop: document.querySelector("#mailWeergave"), id: "mailWeergaveDlg", weergaven: WEERGAVEN, meer: { href: "#instellingen/mailgedrag", tekst: "Hoe Mail werkt" } });
  document.querySelector("#mailWeergave").onclick = () => kiezer.kies(beeld.nu(), (w) => { beeld.kies(w); start(); });
  function start() {
    const nu = beeld.nu(); kiezer.toon(nu); document.querySelector("#tab-mail").dataset.venster = alles().leesvenster;
    for (const [naam, aan] of [["compact", nu === "compact"], ["regel", nu === "regel"], ["zonder-voorbeeld", is("voorbeeld", "nee")], ["zonder-rondje", is("rondje", "nee")]]) berichten.classList.toggle(naam, aan);
  }
  /** Per bericht het kopje erboven. Niet bij wat je zocht of wat later terugkomt: dat lees je niet op volgorde van binnenkomst. */
  const koppen = ({ q, folder }, nieuw, vorige) => (is("kopjes", "dag") && !q && folder !== "snoozed" ? kopjes(nieuw, weekStart(), vorige) : []);
  const zet = (m, body) => api(`/api/mail/messages/${m.id}`, { method: "PATCH", body });
  const wissel = async (m, body) => { try { await zet(m, body); await lijst.changed(); } catch (err) { melding(err.message); lijst.draw(); } };
  /** Wat een veeg naar `kant` met dit bericht doet; `verplaats` zet het in een andere map. */
  function veeg(kant, m, verplaats) {
    const doe = alles()[kant], naar = (icoon, tekst, kleur, map) => ({ icoon, tekst, kleur, doe: () => verplaats(m, map) });
    if (doe === "archive") return m.folder === "inbox" ? naar("archief", "Archiveren", "goed", "archive") : ["archive", "trash"].includes(m.folder) ? naar("inbox", "Naar inbox", "goed", "inbox") : null;
    if (doe === "trash") return ["trash", "drafts"].includes(m.folder) ? null : naar("prullenbak", "Verwijderen", "weg", "trash");
    if (doe === "gelezen") return { icoon: m.is_read ? "ongelezen" : "vink", tekst: m.is_read ? "Ongelezen" : "Gelezen", kleur: "goed", doe: () => wissel(m, { is_read: !m.is_read }) };
    if (doe === "ster") return { icoon: "ster", tekst: m.is_starred ? "Ster weghalen" : "Ster geven", kleur: "goed", doe: () => wissel(m, { is_starred: !m.is_starred }) };
    if (doe === "later" && ["inbox", "archive"].includes(m.folder)) return { icoon: "klok", tekst: "Later terugzien", kleur: "goed", doe: async () => { if (await delen.gemak.snooze(m.id)) await lijst.changed(); } };
    return null;
  }

  // ───────── Een geopend bericht ─────────
  const knop = (m) => (m.is_read ? `<button class="ghost" data-act="unread" title="Ongelezen" aria-label="Markeren als ongelezen">${icoon("ongelezen")}</button>`
    : `<button class="ghost" data-act="read" title="Gelezen" aria-label="Markeren als gelezen">${icoon("vink")}</button>`);
  /** Wat de lijst laat zien loopt mee met wat de cloud over dit bericht zegt. */
  function inLijst(m) {
    const rij = lijst.items().find((x) => x.id === m.id); if (rij) rij.is_read = m.is_read;
    document.querySelector(`#messages li[data-id="${m.id}"]`)?.classList.toggle("unread", !m.is_read);
  }
  async function zetGelezen(m) {
    try { await zet(m, { is_read: true }); } catch (err) { return melding(err.message); }
    m.is_read = 1; inLijst(m);
    if (reader.dataset.bericht === String(m.id)) { const oud = reader.querySelector("[data-act=read]"); if (oud) oud.outerHTML = knop(m); }
    await ververs.mail();
  }
  /** Een bericht is net geopend. Met een wachttijd gaat het pas op gelezen als het dan nog openstaat. */
  function open(m) {
    clearTimeout(wacht); reader.dataset.bericht = m.id; inLijst(m);
    const na = Number(alles().gelezen); if (m.is_read || !na) return;
    const tab = document.querySelector("#tab-mail");
    wacht = setTimeout(() => { if (reader.dataset.bericht === String(m.id) && !reader.classList.contains("empty") && !tab.hidden && tab.classList.contains("reading") && !document.hidden) zetGelezen(m); }, na * 1000);
  }
  const verdacht = (m) => { try { return JSON.parse(m.security?.details || "[]").some((t) => /^Afzender/.test(t)); } catch { return true; } };

  // ───────── Versturen ─────────
  /** Mag dit bericht weg? Vraagt het na als je dat wilt, of als er een bijlage lijkt te missen. */
  function magWeg({ to, subject, text, attachments }) {
    const zelf = text.split(/^(?:>|-{5,})/m)[0]; // niet wat een ander schreef
    if (INVULLEN.test(zelf)) return confirm("In je bericht staat nog iets tussen haken dat je zelf moet invullen. Toch versturen?");
    if (is("bijlage", "ja") && !attachments.length && /\b(bijlagen?|bijgevoegde?|bijgaande?|attached|attachments?|enclosed)\b/i.test(`${subject}\n${zelf}`)) return confirm("Je schrijft over een bijlage, maar er zit niets bij. Toch versturen?");
    return !is("bevestig", "ja") || confirm(`Dit bericht versturen naar ${to.join(", ")}?`);
  }

  return {
    toon, start, koppen, is, alles, veeg, knop, open, zetGelezen, magWeg,
    aantal: () => Number(alles().aantal), ongedaan: () => Number(alles().ongedaan) * 1000,
    volgorde: (een, allen) => (is("antwoord", "allen") ? allen + een : een + allen),
    alsTekst: (m) => !!m.body_html && !!m.body_text?.trim() && !m.opmaak && is("weergave", "tekst"),
    toonAfbeeldingen: (m) => m.folder !== "spam" && !verdacht(m) && (is("afbeeldingen", "altijd") || is("afbeeldingen", "contacten") && !!m.contact),
    /** Welk bericht opengaat als dit uit de lijst verdwijnt: het volgende, en onderaan het vorige. */
    volgende(id) { if (!is("daarna", "volgende")) return null; const l = lijst.items(), i = l.findIndex((m) => m.id === id); return i < 0 ? null : (l[i + 1] ?? l[i - 1])?.id ?? null; },
    zonderHandtekening: (pre) => is("handtekening", "nieuw") && !!(pre.replyToId || pre.forward),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createMailgedrag(c, delen), instellingen: (d, naam) => { if (naam === "mailgedrag") d.toon(); } };
