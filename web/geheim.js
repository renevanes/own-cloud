/**
 * De pagina voor wie een geheim krijgt (src/geheimlink/pagina.ts). De sleutel staat in het adres achter het hekje; die gaat nergens heen. Pas na een tik op
 * Openen vraagt de pagina de inhoud op, en maakt hem hier leesbaar.
 */
import { openDeel, openKop, sleutels, uitLink } from "/shared/geheimlink.js";

const $ = (s) => document.querySelector(s), form = $("#open"), vak = $("#inhoud"), mis = $("#mis"), pad = location.pathname.replace(/\/$/, "");
const maak = (soort, klas, tekst = "") => { const el = document.createElement(soort); el.className = klas; el.textContent = tekst; if (soort === "button") el.type = "button"; return el; };
const zeg = (tekst) => { mis.textContent = tekst; mis.hidden = !tekst; }, pauze = (ms) => new Promise((r) => setTimeout(r, ms));
/** Valt de verbinding weg, dan vraagt deze zelfde pagina het nog eens zonder dat het weer telt. */
const kaart = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const GEEN = "De verbinding viel weg. Probeer het zo opnieuw.", STUK = "Dit is niet goed aangekomen. Vraag een nieuwe link aan degene die hem stuurde.";
async function haal(adres, opties) {
  for (let keer = 1; ; keer++) {
    const r = await fetch(adres, { cache: "no-store", ...opties }).catch(() => null); if (r?.ok) return r;
    if ((!r || r.status >= 502) && keer < 5) { await pauze(700 * keer); continue; }
    throw new Error((await r?.json().catch(() => null))?.error ?? GEEN);
  }
}
const maat = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} kB` : `${(n / 1e6).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} MB`);

function toonTekst({ tekst, verberg }) {
  const blok = maak("div", "geheimtekst", tekst), rij = maak("p", "knoppen"), kopie = maak("button", "knop", "Kopiëren"), stand = maak("p", "klein"); stand.setAttribute("role", "status"); blok.tabIndex = 0;
  kopie.onclick = async () => { try { await navigator.clipboard.writeText(tekst); stand.textContent = "Gekopieerd."; } catch { getSelection().selectAllChildren(blok); stand.textContent = "Kopiëren mag hier niet. De tekst is nu geselecteerd."; } };
  rij.append(kopie);
  if (verberg) {
    const oog = maak("button", "knop"), zet = (dicht) => { blok.textContent = dicht ? "• • • • • • • •" : tekst; oog.textContent = dicht ? "Laten zien" : "Verbergen"; oog.onclick = () => zet(!dicht); }; oog.classList.add("licht"); zet(true); rij.append(oog);
  }
  vak.append(blok, rij, stand); blok.focus();
}
/** Wat er al binnen is, blijft bij opnieuw proberen staan. */
const stukken = [];
async function toonBestand(kop, delen, key) {
  vak.replaceChildren(); const naam = kop.naam.replace(/[\\/\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, "_"), titel = maak("p", "geheimnaam"), balk = document.createElement("progress"), stand = maak("p", "klein"); stand.setAttribute("role", "status");
  titel.append(maak("b", "", naam), maak("small", "", maat(kop.grootte))); balk.max = 100; balk.value = 0; balk.ariaLabel = "Ophalen"; vak.append(titel, balk, stand);
  try {
    for (let n = stukken.length; n < delen; n++) {
      balk.value = Math.round((n / delen) * 100); stand.textContent = `Ophalen, ${balk.value}%. Houd deze pagina open.`;
      const data = await (await haal(`${pad}/deel/${n}`, { headers: { "X-Kaart": kaart } })).arrayBuffer(); let open; try { open = await openDeel(key, n, delen, data); } catch { throw new Error(STUK); } stukken.push(new Blob([open]));
    }
  } catch (e) { balk.remove(); stand.className = "fout"; stand.textContent = e.message; if (e.message !== STUK) { const weer = maak("button", "knop", "Opnieuw proberen"); weer.onclick = () => toonBestand(kop, delen, key); vak.append(weer); } return; }
  // Altijd als los bestand opslaan en nooit hier openen: een webpagina die iemand je stuurt zou anders binnen het adres van deze cloud draaien.
  const a = maak("a", "knop", "Opslaan op dit apparaat"), rij = maak("p", "knoppen"); a.href = URL.createObjectURL(new Blob(stukken, { type: "application/octet-stream" })); a.download = naam; rij.append(a);
  balk.remove(); stand.textContent = "Klaar om op te slaan."; vak.append(rij); a.focus();
}

const sleutel = uitLink(location.hash);
if (!sleutel) vak.append(maak("p", "fout", "Deze link is niet compleet. Kopieer de hele link, ook het stuk achter het #."));
else {
  form.hidden = false; form.elements.wachtwoord?.focus();
  form.onsubmit = async (e) => {
    e.preventDefault(); const knop = form.querySelector("button"), veld = form.elements.wachtwoord; if (knop.disabled) return; zeg(""); knop.disabled = true;
    try {
      const k = await sleutels(sleutel, veld?.value ?? ""), r = await (await haal(`${pad}/open`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bewijs: k.bewijs, kaart }) })).json();
      let kop; try { kop = await openKop(k.kop, r.kop); } catch { throw new Error(STUK); }
      form.remove(); $("#grens").textContent = "Bewaar wat je nodig hebt voordat je deze pagina sluit."; if (r.delen) await toonBestand(kop, r.delen, k.inhoud); else toonTekst(kop);
    } catch (fout) { zeg(fout.message); knop.disabled = false; veld?.select(); }
  };
}
// Een ander adres achter het hekje (een tweede link van dezelfde afzender in hetzelfde tabblad) begint opnieuw.
addEventListener("hashchange", () => location.reload());
