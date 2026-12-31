/**
 * Wat een eigen apparaat voor je cloud doet, in gewone woorden: je telefoon die meebeslist of een kopie bewaart, of de NAS thuis (src/zekerheid/apparaten.ts).
 * Het zijn geen servers, maar er draait wel iets op. Servers, Eigen servers en Toestellen zeggen het zo op dezelfde manier.
 */
const GB = 1e9;
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
const groot = (b) => (b < 1e6 ? "minder dan 1 MB" : b < GB ? `${Math.round(b / 1e6)} MB` : `${(b / GB).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} GB`);

/** Per taak: wat het is, hoe het ermee gaat, waar je het regelt, en of er iets is om naar te kijken. */
export function takenVan(a) {
  const uit = [], b = a.beslist, k = a.kopie;
  if (b) uit.push({ naar: "meebeslissen", icoon: "recht", let: !b.er, wat: b.nu ? "Beslist mee als je hoofdserver uitvalt" : b.er ? "Staat klaar om mee te beslissen" : "Beslist nu niet mee",
    hoe: !b.er ? "Hij is niet bereikbaar." : b.procent === null ? "" : `${b.procent}% van de tijd bereikbaar.` });
  if (k) uit.push({ naar: a.soort === "kastje" ? "kastjes" : "thuiskopie", icoon: "bewaar", let: !!k.mis || (!!k.heel && !k.vers), wat: k.heel ? "Bewaart een kopie van je cloud" : "Haalt een kopie van je cloud op",
    hoe: k.mis === "vol" ? "Er is te weinig ruimte voor." : k.mis === "verlopen" ? "Hij heeft een nieuw wachtwoord nodig." : k.mis === "stuk" ? "De kopie loopt niet goed." : k.heel ? `Bijgewerkt op ${dag(k.heel)}, ${groot(k.bytes)}.` : "De eerste keer is nog niet klaar." });
  if (a.soort === "kastje" && !k) uit.push({ naar: "kastjes", icoon: "huis", let: false, wat: "Heeft nog geen taak", hoe: "Kies wat het voor je cloud gaat doen." });
  return uit;
}
/** Het icoon erbij: wat thuis staat is een huis, de rest een telefoon. */
export const beeldVan = (a) => (a.soort === "telefoon" ? "telefoon" : "huis");
/** In een paar woorden, voor achter een naam. */
export const kortVan = (a) => [a.beslist && (a.beslist.nu ? "beslist mee" : "kan meebeslissen"), a.kopie && "bewaart een kopie"].filter(Boolean);
