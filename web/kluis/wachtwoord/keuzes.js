/** Hoe de Wachtwoordkluis en de Authenticator werken. Elke keuze geldt meteen, op al je apparaten. */
const JA = [["ja", "Ja"], ["nee", "Nee"]], KNOPPEN = [["wachtwoord", "Wachtwoord kopiëren"], ["gebruiker", "Gebruikersnaam kopiëren"], ["code", "Inlogcode kopiëren"], ["geen", "Geen knop"]];
const VOLGORDEN = [["naam", "Op naam"], ["laatst", "Laatst gewijzigd eerst"], ["nieuw", "Nieuwste eerst"]];
/** [naam van de keuze, wat er staat, waar je uit kiest] */
const BLADEN = {
  lijst: ["Lijst", [["volgorde", "Volgorde", VOLGORDEN], ["tik", "Tikken op een login", [["openen", "Opent de login"], ["kopieren", "Kopieert het wachtwoord"]]], ["knop", "Knop achter een login", KNOPPEN]]],
  veilig: ["Veilig", [["klembord", "Klembord leegmaken", [[15, "Na 15 seconden"], [30, "Na 30 seconden"], [45, "Na 45 seconden"], [90, "Na 90 seconden"], [0, "Niet vanzelf"]]], ["zien", "Een wachtwoord blijft in beeld", [[5, "5 seconden"], [15, "15 seconden"], [30, "30 seconden"], [60, "1 minuut"], [0, "Tot je het verbergt"]]],
    ["versies", "Eerdere versies bewaren", [[0, "Geen"], [3, "De laatste 3"], [10, "De laatste 10"], [25, "De laatste 25"], [50, "De laatste 50"]]], ["oud", "Een wachtwoord is oud na", [[90, "3 maanden"], [180, "Een half jaar"], [365, "Een jaar"], [730, "Twee jaar"], [0, "Nooit"]]], ["dubbel", "Dubbele wachtwoorden melden", JA]]],
  codes: ["Codes", [["codeTik", "Tikken op een code", [["kopieren", "Kopieert de code"], ["openen", "Opent de login"]]], ["codeZien", "Codes meteen laten zien", JA], ["codeVolgende", "De volgende code laten zien", [["eind", "Als de code bijna verandert"], ["altijd", "Altijd"], ["nooit", "Nooit"]]], ["codeVolgorde", "Volgorde", VOLGORDEN]]],
};
let blad = "lijst";

export function keuzes(k, s, eerst) {
  const { main, $, esc } = k, keus = s.keus(); if (eerst) blad = eerst;
  main.innerHTML = `${s.kop("Hoe het werkt")}${s.chips(Object.entries(BLADEN).map(([id, [naam]]) => [id, naam]), blad, "Onderwerp")}<div class="invul">${BLADEN[blad][1].map(([id, naam, l]) => `<label>${esc(naam)}<select data-keus="${id}">${s.opties(l, keus[id])}</select></label>`).join("")}</div>${blad === "veilig" && !k.inApp ? `<p class="muted ww-voet">In een browser gaat het klembord pas leeg als je weer op deze pagina bent.</p>` : ""}`;
  $("#terug").onclick = () => s.naar(); s.klikChips((c) => { blad = c; keuzes(k, s); });
  main.querySelectorAll("[data-keus]").forEach((b) => (b.onchange = async () => { const w = b.value; b.disabled = true; try { await s.opslag.zet({ [b.dataset.keus]: /^\d+$/.test(w) ? Number(w) : w }); s.zeg("Opgeslagen"); } catch (err) { s.zeg(err.message); } b.disabled = false; }));
}
