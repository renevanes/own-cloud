/** Bestanden sturen via een link (src/bestanden/ontvangen.ts): één voor één, met voortgang. Zonder dit script werkt het formulier ook. */
const form = document.querySelector("form"), stand = document.querySelector("#stand"), klaar = document.querySelector("#klaar");

/** Eén bestand sturen. Geeft een foutmelding terug, of niets als het gelukt is. */
const stuur = (bestand, van, voortgang) => new Promise((af) => {
  const x = new XMLHttpRequest(), data = new FormData();
  data.append("van", van); data.append("bestand", bestand, bestand.name);
  x.open("POST", location.pathname); x.setRequestHeader("accept", "application/json");
  x.upload.onprogress = (e) => { if (e.lengthComputable) voortgang(Math.floor((e.loaded / e.total) * 100)); };
  x.onload = () => {
    if (x.status === 200) return af();
    let fout; try { fout = JSON.parse(x.responseText).error; } catch { /* geen antwoord van de cloud zelf */ }
    af(fout || "Dat lukte niet. Probeer het zo opnieuw.");
  };
  x.onerror = () => af("De verbinding viel weg. Probeer het zo opnieuw.");
  x.send(data);
});

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const veld = form.elements.bestand, knop = form.querySelector("button"), van = form.elements.van.value;
  const rijen = [...veld.files].map((bestand) => {
    const li = document.createElement("li"), naam = document.createElement("b"), tekst = document.createElement("small");
    naam.textContent = bestand.name; tekst.textContent = "Wacht"; li.append(naam, tekst); return { bestand, li, tekst };
  });
  stand.replaceChildren(...rijen.map((r) => r.li)); stand.hidden = false; klaar.hidden = true; knop.disabled = veld.disabled = true;
  const blijf = (ev) => ev.preventDefault(); addEventListener("beforeunload", blijf); // niet per ongeluk sluiten
  let over = Number(form.dataset.past), gelukt = 0;
  for (const r of rijen) {
    r.tekst.textContent = "0%";
    const fout = r.bestand.size > over ? "Dit bestand is te groot voor wat er nog bij past." : await stuur(r.bestand, van, (p) => { r.tekst.textContent = p < 100 ? `${p}%` : "Bijna klaar"; });
    if (fout) { r.tekst.textContent = fout; r.tekst.className = "fout"; } else { over -= r.bestand.size; gelukt++; r.tekst.textContent = "Aangekomen"; }
  }
  removeEventListener("beforeunload", blijf);
  form.dataset.past = over; knop.disabled = veld.disabled = false; veld.value = "";
  klaar.hidden = false; klaar.className = gelukt === rijen.length ? "" : "fout";
  klaar.textContent = gelukt === rijen.length ? "Gelukt, alles is aangekomen. Je kunt dit venster sluiten." : "Niet alles is aangekomen. Kies die bestanden opnieuw.";
});
