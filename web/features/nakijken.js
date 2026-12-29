import { icoon } from "/shared/iconen.js";

/**
 * Het venster vlak voor een bericht naar buiten gaat, als je cloud er iets in vond (src/lekken/mail.ts): een burgerservicenummer, verborgen gegevens in een
 * bijlage, veel zichtbare adressen, een adres dat niet klopt. De cloud zegt alleen welke soort en waar, nooit het nummer zelf. Hier staan de zinnen, en de
 * knoppen om het meteen goed te zetten.
 */
/** Per soort: één keer gevonden, vaker, en als het niet zeker is. */
const GEVOELIG = {
  bsn: ["Een burgerservicenummer", (n) => `${n} burgerservicenummers`, "Een nummer dat op een burgerservicenummer lijkt", (n) => `${n} nummers die op een burgerservicenummer lijken`],
  kaart: ["Het nummer van een bankpas of creditcard", (n) => `${n} nummers van een bankpas of creditcard`, "Een nummer dat op dat van een creditcard lijkt", (n) => `${n} nummers die op dat van een creditcard lijken`],
  pin: ["Een pincode of toegangscode", (n) => `${n} pincodes of toegangscodes`],
  wachtwoord: ["Een wachtwoord", (n) => `${n} wachtwoorden`, "Iets dat op een wachtwoord lijkt", (n) => `${n} keer iets dat op een wachtwoord lijkt`],
  sleutel: ["Een geheime sleutel", (n) => `${n} geheime sleutels`],
  identiteit: ["Het nummer van een paspoort, identiteitskaart of rijbewijs", (n) => `${n} nummers van een paspoort, identiteitskaart of rijbewijs`, "Aan de naam te zien een kopie van een paspoort, identiteitskaart of rijbewijs"],
};
const VERBORGEN = {
  bladen: ["Een verborgen werkblad", (n) => `${n} verborgen werkbladen`], rijen: ["Een verborgen rij of kolom", (n) => `${n} verborgen rijen of kolommen`],
  opmerkingen: ["Een opmerking", (n) => `${n} opmerkingen`], wijzigingen: ["Een wijziging waarvan de oude tekst nog te zien is", (n) => `${n} wijzigingen waarvan de oude tekst nog te zien is`],
  dias: ["Een verborgen dia", (n) => `${n} verborgen dia's`], notities: ["Een notitie bij een dia", (n) => `Notities bij ${n} dia's`],
};
const zin = (lijst, { soort, aantal, zeker = true }) => {
  const w = lijst[soort] ?? ["Iets gevoeligs", (n) => `${n} keer iets gevoeligs`], [een, meer] = zeker || !w[2] ? w : [w[2], w[3]];
  return aantal > 1 && meer ? meer(aantal) : een;
};

/** Wat er over één punt op het scherm komt: een icoon, een kop, regels, en als het kan een knop om het te herstellen. */
export function uitleg(p) {
  if (p.soort === "gevoelig") return { beeld: p.bestand ? "bijlage" : "let-op", kop: p.bestand ? `In ${p.bestand} staat:` : "In je bericht staat:", regels: p.wat.map((w) => zin(GEVOELIG, w)) };
  if (p.soort === "verborgen") return { beeld: "bijlage", kop: `De ontvanger kan dit in ${p.bestand} ook openen:`, regels: p.wat.map((w) => zin(VERBORGEN, w)) };
  if (p.soort === "label") return { beeld: "beveiligd", kop: `${p.bestand} is vertrouwelijk.`, regels: ["Wat je gemaild hebt, kun je niet meer terughalen."] };
  if (p.soort === "label") return { beeld: "beveiligd", kop: `${p.bestand} is vertrouwelijk.`, regels: ["Wat je gemaild hebt, kun je niet meer terughalen."] };
  if (p.soort === "adressen") return { beeld: "personen", kop: `Iedereen ziet alle ${p.aantal} adressen.`, regels: ["In Bcc ziet niemand het adres van een ander."], knop: "Zet ze in Bcc", herstel: { bcc: true } };
  if (p.soort === "tikfout") return { beeld: "persoon", kop: "Klopt dit adres?", regels: [`${p.adres} lijkt erg op ${p.bedoeld}.`], knop: `Wijzig in ${p.bedoeld}`, herstel: { van: p.adres, naar: p.bedoeld } };
  if (p.soort === "nieuw") return { beeld: "persoon", kop: p.adressen.length > 1 ? "Je mailt deze adressen voor het eerst:" : "Je mailt dit adres voor het eerst:", regels: p.adressen.slice(0, 5).concat(p.adressen.length > 5 ? [`En nog ${p.adressen.length - 5}`] : []) };
  return { beeld: "let-op", kop: "Je cloud vroeg iets wat deze versie van de app nog niet kent.", regels: [] };
}
/** Eén raad, bij wat het zwaarst telt. */
export function raad(punten) {
  const wat = punten.filter((p) => p.soort === "gevoelig"), soorten = wat.flatMap((p) => p.wat.map((w) => w.soort));
  if (soorten.some((s) => ["wachtwoord", "pin", "sleutel"].includes(s))) return "Geef een wachtwoord of code liever op een andere manier door, bijvoorbeeld door te bellen.";
  if (wat.length) return "Veiliger: zet het in een bestand en deel dat uit Bestanden, met een link en een wachtwoord.";
  if (punten.some((p) => p.soort === "label")) return "Mag de ontvanger dit hebben? Delen uit Bestanden kun je later weer stoppen.";
  if (punten.some((p) => p.soort === "label")) return "Mag de ontvanger dit hebben? Delen uit Bestanden kun je later weer stoppen.";
  if (punten.some((p) => p.soort === "verborgen")) return "Haal het weg in het document zelf, of stuur een pdf.";
  return "";
}

function maak({ esc }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "nakijkDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  /** Laat zien wat er is. Geeft "toch" (versturen zoals het is), "terug", of wat er hersteld moet worden: `{ bcc }` of `{ van, naar }`. */
  function vraag(punten) {
    const tegen = punten.some((p) => p.doe === "tegenhouden"), alles = punten.map(uitleg), tip = raad(punten);
    dialog.innerHTML = `<h3>${tegen ? "Dit bericht gaat niet weg" : "Klopt dit bericht?"}</h3>
      <ul class="nakijk">${alles.map((u, i) => `<li>${icoon(u.beeld)}<div><b>${esc(u.kop)}</b>${u.regels.map((r) => `<span>${esc(r)}</span>`).join("")}${u.knop ? `<button type="button" class="link" data-geen-icoon data-herstel="${i}">${esc(u.knop)}</button>` : ""}</div></li>`).join("")}</ul>
      ${tip ? `<p class="muted">${esc(tip)}</p>` : ""}
      ${tegen ? `<p class="muted">De eigenaar van je cloud koos dit bij Regels, Datalekken voorkomen.</p>` : ""}
      <div class="row omg-keuze"><button type="button" class="primary" data-geen-icoon data-uit="terug" autofocus>Terug naar je bericht</button>${tegen ? "" : '<button type="button" class="ghost" data-geen-icoon data-uit="toch">Toch versturen</button>'}</div>`;
    return new Promise((klaar) => {
      let uit = "terug"; dialog.addEventListener("close", () => klaar(uit), { once: true });
      dialog.onclick = (e) => { const b = e.target.closest("[data-uit], [data-herstel]"); if (!b) return; uit = b.dataset.uit ?? alles[b.dataset.herstel].herstel; dialog.close(); };
      dialog.showModal();
    });
  }
  return { vraag };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c) => maak(c) };
